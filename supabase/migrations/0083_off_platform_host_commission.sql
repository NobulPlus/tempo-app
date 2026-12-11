-- Off-platform hosted games currently pay Tempo nothing at settlement — the
-- host keeps 100% of whatever players paid, because host_pitch_cost_kobo is
-- always 0 with no Tempo-booked slot to recover. Platform-booked games
-- already generate real Tempo revenue via the 5% booking fee charged up
-- front at host_game() time (0080); off-platform games have no equivalent.
--
-- This adds the 25%-of-profit commission from the internal monetisation
-- doc, scoped to off-platform games only (pitch_id is null) so platform
-- hosts aren't double-charged on top of the fee they already pay upfront.
-- The ₦300-per-joiner markup from the same doc is deliberately NOT
-- implemented — Korapay's real ~4% gateway fee is already passed to the
-- player at checkout, so an extra flat markup would double-charge the same
-- thing.
--
-- Deliberately NOT retroactive: both functions below only ever credit the
-- gap between a freshly computed target total and whatever was already
-- paid out (host_earnings_kobo / platform_commission_kobo so far). A game
-- that already settled in full under the old 100%-to-host formula has
-- nothing left for this new formula to claw back.

alter table games
  add column if not exists platform_commission_kobo bigint not null default 0
    check (platform_commission_kobo >= 0);

create or replace function settle_game_host_reimbursement(p_game_id uuid)
returns games
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_game games%rowtype;
  v_collected bigint;
  v_profit bigint;
  v_commission_total bigint;
  v_earnings_total bigint;
  v_recovery_due bigint;
  v_earnings_due bigint;
  v_commission_due bigint;
  v_balance bigint;
  v_ref text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_game from games where id = p_game_id for update;
  if not found then
    raise exception 'game not found' using errcode = 'P0002';
  end if;
  if v_game.host_id <> v_user and not is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if v_game.status not in ('open', 'locked', 'played') then
    raise exception 'game cannot be settled' using errcode = 'P0001';
  end if;
  if upper(v_game.during) > now() then
    raise exception 'game has not ended yet' using errcode = 'P0001';
  end if;
  if v_game.minimum_decision_status not in ('go_ahead', 'not_needed') then
    raise exception 'host has not committed this game' using errcode = 'P0001';
  end if;

  select coalesce(sum(paid_kobo), 0) into v_collected
    from game_participants
   where game_id = p_game_id
     and status in ('confirmed', 'played', 'no_show');

  v_recovery_due := greatest(
    0,
    least(v_collected, v_game.host_pitch_cost_kobo) - v_game.host_reimbursed_kobo
  );

  -- Commission is carved out of profit before earnings, not added on top,
  -- so the two always sum exactly to v_profit with no rounding leak.
  v_profit := greatest(0, v_collected - v_game.host_pitch_cost_kobo);
  v_commission_total := case when v_game.pitch_id is null then round(v_profit * 0.25) else 0 end;
  v_earnings_total := v_profit - v_commission_total;

  v_earnings_due := greatest(0, v_earnings_total - v_game.host_earnings_kobo);
  v_commission_due := greatest(0, v_commission_total - v_game.platform_commission_kobo);

  if v_recovery_due > 0 then
    insert into wallets (user_id, balance_kobo) values (v_game.host_id, 0)
      on conflict (user_id) do nothing;
    update wallets set balance_kobo = balance_kobo + v_recovery_due, updated_at = now()
      where user_id = v_game.host_id
      returning balance_kobo into v_balance;
    update games set host_reimbursed_kobo = host_reimbursed_kobo + v_recovery_due
      where id = p_game_id returning * into v_game;
    v_ref := 'HRB-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, game_id)
    values (v_game.host_id, 'host_reimbursement', 'completed', v_recovery_due, v_balance, v_ref, p_game_id);
  end if;

  if v_earnings_due > 0 then
    insert into wallets (user_id, balance_kobo) values (v_game.host_id, 0)
      on conflict (user_id) do nothing;
    update wallets set balance_kobo = balance_kobo + v_earnings_due, updated_at = now()
      where user_id = v_game.host_id
      returning balance_kobo into v_balance;
    update games set host_earnings_kobo = host_earnings_kobo + v_earnings_due
      where id = p_game_id returning * into v_game;
    v_ref := 'HPE-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, game_id)
    values (v_game.host_id, 'host_game_earnings', 'completed', v_earnings_due, v_balance, v_ref, p_game_id);
  end if;

  if v_commission_due > 0 then
    update games set platform_commission_kobo = platform_commission_kobo + v_commission_due
      where id = p_game_id returning * into v_game;
  end if;

  select * into v_game from games where id = p_game_id;
  return v_game;
end;
$$;

create or replace function settle_ended_host_games()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game games%rowtype;
  v_collected bigint;
  v_profit bigint;
  v_commission_total bigint;
  v_earnings_total bigint;
  v_recovery bigint;
  v_earnings bigint;
  v_commission bigint;
  v_balance bigint;
  v_count int := 0;
  v_ref text;
begin
  for v_game in
    select * from games
     where upper(during) <= now()
       and status in ('open', 'locked', 'played')
       and minimum_decision_status in ('go_ahead', 'not_needed')
       and (host_paid_kobo > 0 or pitch_id is null)
     for update skip locked
  loop
    select coalesce(sum(paid_kobo), 0) into v_collected
      from game_participants
     where game_id = v_game.id and status in ('confirmed', 'played', 'no_show');

    v_recovery := greatest(0, least(v_collected, v_game.host_pitch_cost_kobo) - v_game.host_reimbursed_kobo);

    v_profit := greatest(0, v_collected - v_game.host_pitch_cost_kobo);
    v_commission_total := case when v_game.pitch_id is null then round(v_profit * 0.25) else 0 end;
    v_earnings_total := v_profit - v_commission_total;

    v_earnings := greatest(0, v_earnings_total - v_game.host_earnings_kobo);
    v_commission := greatest(0, v_commission_total - v_game.platform_commission_kobo);

    if v_recovery = 0 and v_earnings = 0 and v_commission = 0 then continue; end if;

    insert into wallets (user_id, balance_kobo) values (v_game.host_id, 0) on conflict (user_id) do nothing;
    if v_recovery > 0 then
      update wallets set balance_kobo = balance_kobo + v_recovery, updated_at = now() where user_id = v_game.host_id returning balance_kobo into v_balance;
      update games set host_reimbursed_kobo = host_reimbursed_kobo + v_recovery where id = v_game.id;
      v_ref := 'HRB-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
      insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, game_id)
      values (v_game.host_id, 'host_reimbursement', 'completed', v_recovery, v_balance, v_ref, v_game.id);
    end if;
    if v_earnings > 0 then
      update wallets set balance_kobo = balance_kobo + v_earnings, updated_at = now() where user_id = v_game.host_id returning balance_kobo into v_balance;
      update games set host_earnings_kobo = host_earnings_kobo + v_earnings where id = v_game.id;
      v_ref := 'HPE-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
      insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, game_id)
      values (v_game.host_id, 'host_game_earnings', 'completed', v_earnings, v_balance, v_ref, v_game.id);
    end if;
    if v_commission > 0 then
      update games set platform_commission_kobo = platform_commission_kobo + v_commission where id = v_game.id;
    end if;
    insert into user_notifications (user_id, kind, title, body, href)
    values (v_game.host_id, 'host_earnings', 'Host earnings settled', 'Your completed game earnings are now available in Tempo credit.', '/wallet');
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
