-- Fill-rate discount broadcast: as a hosted game gets close to kickoff
-- while still under-filled, escalating discounts (up to free) get applied
-- to the game itself and broadcast to every user by email, to maximize the
-- chance it fills. The discount lives on the game row with an expiry, so
-- any join path (wallet credit, card/bank checkout) just has to read the
-- effective price instead of the nominal one — nothing about settlement,
-- host reimbursement or the free-join path below needs to change.

alter table games add column if not exists discount_percent smallint not null default 0
  check (discount_percent between 0 and 100);
alter table games add column if not exists discount_expires_at timestamptz;
alter table games add column if not exists fill_broadcast_enabled boolean not null default true;
alter table games add column if not exists discount_tier1_sent_at timestamptz;
alter table games add column if not exists discount_tier2_sent_at timestamptz;
alter table games add column if not exists discount_tier3_sent_at timestamptz;

-- Single source of truth for "what does this game actually cost right now",
-- used by every join path and by list_games_for_discount_tier(). Mirrors the
-- inline membership-fee-waiver pattern already used for bookings
-- (complete_action_payment_legacy's booking branch: a flat case/when on an
-- expiry column), just named so it isn't duplicated three times.
create or replace function effective_price_per_player_kobo(g games)
returns bigint
language sql
stable
as $$
  select case
    when g.discount_expires_at is not null and g.discount_expires_at > now()
    then round(g.price_per_player_kobo * (100 - g.discount_percent) / 100.0)::bigint
    else g.price_per_player_kobo
  end;
$$;

grant execute on function effective_price_per_player_kobo(games) to authenticated;

-- ------------------------------------------------------------- join_game --
-- Tempo-credit path. Identical to 0079's version except every charge now
-- reads the discounted price (v_price) instead of the nominal column.
create or replace function join_game(p_game_id uuid)
returns game_participants
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_game games%rowtype;
  v_price bigint;
  v_count int;
  v_status participant_status;
  v_row game_participants%rowtype;
  v_balance bigint;
  v_ref text;
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if exists (select 1 from profiles where id = v_user and suspended) then raise exception 'account suspended' using errcode = '42501'; end if;

  select * into v_game from games where id = p_game_id for update;
  if not found then raise exception 'game not found' using errcode = 'P0002'; end if;
  v_price := effective_price_per_player_kobo(v_game);
  if v_game.squad_id is not null and not is_squad_member(v_game.squad_id, v_user) and not is_admin() then
    raise exception 'this game is private to squad members' using errcode = '42501';
  end if;
  if v_game.status not in ('open', 'locked') then raise exception 'game is not open' using errcode = 'P0001'; end if;
  if lower(v_game.during) <= now() then raise exception 'game has already started' using errcode = 'P0001'; end if;
  if exists (select 1 from game_participants where game_id = p_game_id and user_id = v_user and status <> 'withdrawn') then
    raise exception 'already a participant in this game' using errcode = 'P0001';
  end if;

  select coalesce(v_game.preconfirmed_player_count, 0) + count(*) into v_count
    from game_participants
   where game_id = p_game_id and status in ('confirmed', 'pending_payment');
  v_status := case when v_count >= v_game.capacity then 'waitlist' else 'confirmed' end;

  if v_status = 'confirmed' and v_price > 0 then
    insert into wallets (user_id, balance_kobo) values (v_user, 0) on conflict (user_id) do nothing;
    select balance_kobo into v_balance from wallets where user_id = v_user for update;
    if v_balance < v_price then
      raise exception 'insufficient wallet balance:%', (v_price - v_balance) using errcode = 'P0001';
    end if;
    update wallets set balance_kobo = balance_kobo - v_price, updated_at = now() where user_id = v_user;
    v_ref := 'GPY-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, game_id)
    values (v_user, 'game_payment', 'completed', -v_price, v_balance - v_price, v_ref, p_game_id);
  end if;

  insert into game_participants (game_id, user_id, status, paid_kobo, payment_deadline)
  values (
    p_game_id, v_user, v_status,
    case when v_status = 'confirmed' then v_price else 0 end,
    null
  )
  on conflict (game_id, user_id) do update
    set status = case when game_participants.status = 'withdrawn' then excluded.status else game_participants.status end,
        paid_kobo = case when game_participants.status = 'withdrawn' then excluded.paid_kobo else game_participants.paid_kobo end,
        payment_deadline = case when game_participants.status = 'withdrawn' then excluded.payment_deadline else game_participants.payment_deadline end
  returning * into v_row;

  if v_status = 'confirmed' and v_count + 1 >= v_game.capacity then
    update games set status = 'locked' where id = p_game_id;
  end if;
  if v_status = 'confirmed' then perform refresh_game_minimum_status(p_game_id); end if;
  return v_row;
end;
$$;

-- ------------------------------------------------------- start_external_game_join
-- Card/Korapay/Flutterwave path. Identical to 0079's version except the
-- free-game shortcut now checks the discounted price, not just a
-- permanently-free (price = 0) game — so a 100%-off tier-3 discount reuses
-- this exact "confirmed directly, no payment intent" branch for free.
create or replace function start_external_game_join(p_game_id uuid)
returns game_participants
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_game games%rowtype;
  v_count int;
  v_status participant_status;
  v_row game_participants%rowtype;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if exists (select 1 from profiles where id = v_user and suspended) then
    raise exception 'account suspended' using errcode = '42501';
  end if;

  select * into v_game from games where id = p_game_id for update;
  if not found then
    raise exception 'game not found' using errcode = 'P0002';
  end if;
  if v_game.status <> 'open' then
    raise exception 'game is not open' using errcode = 'P0001';
  end if;
  if lower(v_game.during) <= now() then
    raise exception 'game has already started' using errcode = 'P0001';
  end if;
  if v_game.host_id = v_user then
    raise exception 'host is already in this game' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from game_participants
     where game_id = p_game_id
       and user_id = v_user
       and status in ('confirmed', 'pending_payment', 'waitlist', 'played', 'no_show')
  ) then
    raise exception 'already joined this game' using errcode = 'P0001';
  end if;

  select count(*) into v_count
    from game_participants
   where game_id = p_game_id
     and status in ('confirmed', 'pending_payment');

  v_status := case
    when v_count >= v_game.capacity then 'waitlist'
    when effective_price_per_player_kobo(v_game) <= 0 then 'confirmed'
    else 'pending_payment'
  end;

  if v_status in ('waitlist', 'confirmed') then
    insert into game_participants (game_id, user_id, status, paid_kobo, payment_deadline)
    values (p_game_id, v_user, v_status, 0, null)
    on conflict (game_id, user_id) do update
      set status = case when game_participants.status = 'withdrawn' then excluded.status else game_participants.status end,
          paid_kobo = case when game_participants.status = 'withdrawn' then excluded.paid_kobo else game_participants.paid_kobo end,
          payment_deadline = case when game_participants.status = 'withdrawn' then excluded.payment_deadline else game_participants.payment_deadline end
    returning * into v_row;

    if v_status = 'confirmed' and v_count + 1 >= v_game.capacity then
      update games set status = 'locked' where id = p_game_id;
    end if;
    if v_status = 'confirmed' then perform refresh_game_minimum_status(p_game_id); end if;
    return v_row;
  end if;

  -- Paid spot, nothing reserved yet: hand back the amount due without
  -- writing anything. The id is a throwaway, not a real participant row.
  v_row.id := gen_random_uuid();
  v_row.game_id := p_game_id;
  v_row.user_id := v_user;
  v_row.status := 'pending_payment';
  v_row.paid_kobo := 0;
  v_row.payment_deadline := null;
  return v_row;
end;
$$;

-- ---------------------------------------------- complete_action_payment_legacy
-- Identical to 0080's version except: (1) the host_game branch now threads
-- fill_broadcast_enabled through from the intent payload, same place
-- bibs_provided already is, and (2) the join_game/game_balance branch's two
-- amount-match checks read the discounted price instead of the nominal
-- column. Booking branch is untouched.
create or replace function complete_action_payment_legacy(
  p_reference text,
  p_amount_kobo bigint,
  p_provider_ref text,
  p_raw jsonb
)
returns action_payment_intents
language plpgsql
security definer
set search_path = public
as $$
declare
  v_intent action_payment_intents%rowtype;
  v_slot slots%rowtype;
  v_booking bookings%rowtype;
  v_game games%rowtype;
  v_participant game_participants%rowtype;
  v_balance bigint;
  v_ref text;
  v_pay_ref text;
  v_slug text;
  v_count int;
  v_fee bigint;
  v_activity_type text;
  v_host_playing boolean;
  v_effective_price bigint;
begin
  select * into v_intent
    from action_payment_intents
   where reference = p_reference
   for update;

  if not found then
    raise exception 'payment intent not found' using errcode = 'P0002';
  end if;
  if v_intent.status = 'completed' then
    return v_intent;
  end if;
  if v_intent.status <> 'pending' then
    raise exception 'payment intent is not pending' using errcode = 'P0001';
  end if;
  if v_intent.amount_kobo <> p_amount_kobo then
    raise exception 'payment amount mismatch' using errcode = 'P0001';
  end if;

  insert into wallets (user_id, balance_kobo) values (v_intent.user_id, 0)
    on conflict (user_id) do nothing;
  select balance_kobo into v_balance from wallets where user_id = v_intent.user_id for update;

  if v_intent.kind = 'booking' then
    select * into v_slot from slots where id = v_intent.slot_id for update;
    if not found then
      raise exception 'slot not found' using errcode = 'P0002';
    end if;
    if v_slot.status <> 'open' then
      raise exception 'slot is no longer available' using errcode = 'P0001';
    end if;
    if lower(v_slot.during) <= now() then
      raise exception 'that time has already passed' using errcode = 'P0001';
    end if;

    v_fee := case
      when exists (select 1 from profiles where id = v_intent.user_id and player_membership_expires_at > now()) then 0
      else round(v_slot.price_kobo * 0.05)
    end;
    if p_amount_kobo <> v_slot.price_kobo + v_fee then
      raise exception 'booking amount mismatch' using errcode = 'P0001';
    end if;

    v_ref := 'TMP-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    v_pay_ref := 'PAY-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));

    insert into bookings (reference, slot_id, user_id, status, total_kobo, paid_kobo, payment_method)
    values (v_ref, v_slot.id, v_intent.user_id, 'confirmed', p_amount_kobo, p_amount_kobo, 'card')
    returning * into v_booking;

    insert into payments (reference, user_id, booking_id, amount_kobo, method, status, provider, provider_ref, raw_response, settled_at)
    values (v_pay_ref, v_intent.user_id, v_booking.id, p_amount_kobo, 'card', 'succeeded', v_intent.provider, p_provider_ref, p_raw, now());

    insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, provider, provider_ref, booking_id)
    values (v_intent.user_id, 'booking_payment', 'completed', -p_amount_kobo, v_balance, v_pay_ref, v_intent.provider, p_provider_ref, v_booking.id);

    perform create_venue_settlement_for_slot('booking', v_slot.id, v_booking.id, null);
    update slots set status = 'booked' where id = v_slot.id;

    v_intent.payload := v_intent.payload || jsonb_build_object('booking_id', v_booking.id, 'booking_reference', v_booking.reference);

  elsif v_intent.kind = 'host_game' then
    select * into v_slot from slots where id = v_intent.slot_id for update;
    if not found then
      raise exception 'slot not found' using errcode = 'P0002';
    end if;
    if v_slot.status <> 'open' then
      raise exception 'slot is no longer available' using errcode = 'P0001';
    end if;
    if lower(v_slot.during) <= now() then
      raise exception 'that time has already passed' using errcode = 'P0001';
    end if;
    if p_amount_kobo <> v_slot.price_kobo + round(v_slot.price_kobo * 0.05) then
      raise exception 'host booking amount mismatch' using errcode = 'P0001';
    end if;

    select activity_type into v_activity_type from pitches where id = v_slot.pitch_id;
    v_host_playing := coalesce((v_intent.payload->>'host_playing')::boolean, true);

    v_slug := lower(regexp_replace(coalesce(v_intent.payload->>'title', 'tempo-game'), '[^a-zA-Z0-9]+', '-', 'g'))
              || '-' || substr(md5(random()::text), 1, 6);

    insert into games (
      slug, pitch_id, host_id, title, description, level, during,
      capacity, minimum_to_guarantee, price_per_player_kobo, status,
      bibs_provided, host_paid_kobo, host_reimbursed_kobo,
      host_pitch_cost_kobo, host_booking_fee_kobo, host_earnings_kobo,
      minimum_decision_deadline, minimum_decision_status, activity_type,
      fill_broadcast_enabled
    ) values (
      v_slug,
      v_slot.pitch_id,
      v_intent.user_id,
      coalesce(v_intent.payload->>'title', 'Tempo game'),
      coalesce(v_intent.payload->>'description', ''),
      coalesce(v_intent.payload->>'level', 'casual')::skill_level,
      v_slot.during,
      coalesce((v_intent.payload->>'capacity')::int, 10),
      coalesce((v_intent.payload->>'minimum_to_guarantee')::int, 1),
      coalesce((v_intent.payload->>'price_per_player_kobo')::bigint, 0),
      'open',
      coalesce((v_intent.payload->>'bibs_provided')::boolean, false),
      p_amount_kobo,
      0,
      v_slot.price_kobo,
      round(v_slot.price_kobo * 0.05),
      0,
      greatest(now(), lower(v_slot.during) - interval '6 hours'),
      case
        when (case when v_host_playing then 1 else 0 end) >= coalesce((v_intent.payload->>'minimum_to_guarantee')::int, 1) then 'not_needed'
        else 'pending'
      end,
      coalesce(v_activity_type, 'football'),
      coalesce((v_intent.payload->>'fill_broadcast_enabled')::boolean, true)
    )
    returning * into v_game;

    v_pay_ref := 'PAY-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    insert into payments (reference, user_id, amount_kobo, method, status, provider, provider_ref, raw_response, settled_at)
    values (v_pay_ref, v_intent.user_id, p_amount_kobo, 'card', 'succeeded', v_intent.provider, p_provider_ref, p_raw, now());

    insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, provider, provider_ref, game_id)
    values (v_intent.user_id, 'host_game_deposit', 'completed', -p_amount_kobo, v_balance, v_pay_ref, v_intent.provider, p_provider_ref, v_game.id);

    perform create_venue_settlement_for_slot('game', v_slot.id, null, v_game.id);
    update slots set status = 'booked' where id = v_slot.id;

    if v_host_playing then
      insert into game_participants (game_id, user_id, status, paid_kobo)
      values (v_game.id, v_intent.user_id, 'confirmed', 0);
    end if;

    v_intent.payload := v_intent.payload || jsonb_build_object('game_id', v_game.id, 'game_slug', v_game.slug);

  elsif v_intent.kind in ('join_game', 'game_balance') then
    select * into v_game from games where id = v_intent.game_id for update;
    if not found then
      raise exception 'game not found' using errcode = 'P0002';
    end if;
    if v_game.status not in ('open', 'locked') then
      raise exception 'game is not open' using errcode = 'P0001';
    end if;
    if lower(v_game.during) <= now() then
      raise exception 'game has already started' using errcode = 'P0001';
    end if;
    v_effective_price := effective_price_per_player_kobo(v_game);

    select * into v_participant
      from game_participants
     where game_id = v_game.id and user_id = v_intent.user_id and status <> 'withdrawn'
     for update;

    if found then
      if v_participant.status <> 'pending_payment' then
        raise exception 'no payment is due' using errcode = 'P0001';
      end if;
      if p_amount_kobo <> v_effective_price - v_participant.paid_kobo then
        raise exception 'game payment amount mismatch' using errcode = 'P0001';
      end if;

      v_ref := 'GPY-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
      insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, provider, provider_ref, game_id)
      values (v_intent.user_id, 'game_payment', 'completed', -p_amount_kobo, v_balance, v_ref, v_intent.provider, p_provider_ref, v_game.id);

      update game_participants
         set paid_kobo = paid_kobo + p_amount_kobo, status = 'confirmed', payment_deadline = null
       where id = v_participant.id
       returning * into v_participant;

      select count(*) into v_count
        from game_participants where game_id = v_game.id and status in ('confirmed', 'pending_payment');
      if v_count >= v_game.capacity then update games set status = 'locked' where id = v_game.id; end if;
      if v_count >= v_game.minimum_to_guarantee then
        update games set minimum_decision_status = 'not_needed'
         where id = v_game.id and minimum_decision_status = 'pending';
      end if;

      v_intent.participant_id := v_participant.id;
      v_intent.payload := v_intent.payload || jsonb_build_object('participant_id', v_participant.id, 'game_slug', v_game.slug);
    else
      if v_intent.kind = 'game_balance' then
        raise exception 'no payment is due' using errcode = 'P0001';
      end if;
      if p_amount_kobo <> v_effective_price then
        raise exception 'game payment amount mismatch' using errcode = 'P0001';
      end if;

      select coalesce(v_game.preconfirmed_player_count, 0) + count(*) into v_count
        from game_participants where game_id = v_game.id and status in ('confirmed', 'pending_payment');

      if v_count >= v_game.capacity then
        update wallets set balance_kobo = balance_kobo + p_amount_kobo, updated_at = now()
          where user_id = v_intent.user_id returning balance_kobo into v_balance;
        v_ref := 'GRF-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
        insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, game_id)
        values (v_intent.user_id, 'game_refund', 'completed', p_amount_kobo, v_balance, v_ref, v_game.id);
        v_intent.payload := v_intent.payload || jsonb_build_object('game_slug', v_game.slug, 'spot_unavailable', true);
      else
        v_ref := 'GPY-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
        insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, provider, provider_ref, game_id)
        values (v_intent.user_id, 'game_payment', 'completed', -p_amount_kobo, v_balance, v_ref, v_intent.provider, p_provider_ref, v_game.id);

        insert into game_participants (game_id, user_id, status, paid_kobo)
        values (v_game.id, v_intent.user_id, 'confirmed', p_amount_kobo)
        returning * into v_participant;

        if v_count + 1 >= v_game.capacity then update games set status = 'locked' where id = v_game.id; end if;
        if v_count + 1 >= v_game.minimum_to_guarantee then
          update games set minimum_decision_status = 'not_needed'
           where id = v_game.id and minimum_decision_status = 'pending';
        end if;

        v_intent.participant_id := v_participant.id;
        v_intent.payload := v_intent.payload || jsonb_build_object('participant_id', v_participant.id, 'game_slug', v_game.slug);
      end if;
    end if;
  end if;

  update action_payment_intents
     set status = 'completed',
         provider_ref = p_provider_ref,
         raw_response = p_raw,
         completed_at = now(),
         payload = v_intent.payload,
         participant_id = v_intent.participant_id
   where id = v_intent.id
   returning * into v_intent;

  return v_intent;
end;
$$;

-- ------------------------------------------------- list_games_for_discount_tier
-- Cron/service-role only: which open, not-yet-started games qualify for the
-- given tier right now (within the tier's lead-time window, under that
-- tier's fill-rate threshold, broadcast not opted out, not already sent).
create or replace function list_games_for_discount_tier(p_tier int)
returns table (
  game_id uuid,
  slug text,
  title text,
  venue_name text,
  venue_address text,
  starts_at timestamptz,
  price_per_player_kobo bigint,
  effective_price_kobo bigint,
  spots_left int,
  capacity int
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lead_minutes int;
  v_tolerance_minutes int := 8;
begin
  if p_tier not in (1, 2, 3) then
    raise exception 'invalid discount tier' using errcode = 'P0001';
  end if;

  v_lead_minutes := case p_tier when 1 then 180 when 2 then 150 else 45 end;

  return query
  select
    g.id,
    g.slug,
    g.title,
    coalesce(v.name, g.venue_name) as venue_name,
    coalesce(v.address, g.venue_address) as venue_address,
    lower(g.during) as starts_at,
    g.price_per_player_kobo,
    effective_price_per_player_kobo(g) as effective_price_kobo,
    greatest(0, g.capacity - counts.filled)::int as spots_left,
    g.capacity
  from games g
  left join pitches p on p.id = g.pitch_id
  left join venues v on v.id = p.venue_id
  cross join lateral (
    select coalesce(g.preconfirmed_player_count, 0) + count(*) as filled
      from game_participants gp
     where gp.game_id = g.id and gp.status in ('confirmed', 'pending_payment')
  ) as counts
  where g.status = 'open'
    and g.fill_broadcast_enabled
    and lower(g.during) > now()
    and lower(g.during) <= now() + ((v_lead_minutes + v_tolerance_minutes) * interval '1 minute')
    and lower(g.during) >= now() + ((v_lead_minutes - v_tolerance_minutes) * interval '1 minute')
    and (
      (p_tier = 1 and g.discount_tier1_sent_at is null and counts.filled::numeric < g.capacity * 0.70)
      or
      (p_tier = 2 and g.discount_tier2_sent_at is null and counts.filled::numeric <= g.capacity * 0.50)
      or
      (p_tier = 3 and g.discount_tier3_sent_at is null and counts.filled::numeric >= g.capacity * 0.98)
    );
end;
$$;

revoke all on function list_games_for_discount_tier(int) from public, authenticated, anon;
grant execute on function list_games_for_discount_tier(int) to service_role;

-- --------------------------------------------------- admin_apply_game_discount
-- Cron/service-role only: activates (or escalates) a tier's discount on a
-- game and stamps that tier as sent, so the cron never re-fires it. The
-- percent only ever goes up, never down, so a later tier can't undercut an
-- earlier one that already fired.
create or replace function admin_apply_game_discount(
  p_game_id uuid,
  p_tier int,
  p_percent int,
  p_expires_at timestamptz
)
returns games
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game games%rowtype;
begin
  if p_tier not in (1, 2, 3) then
    raise exception 'invalid discount tier' using errcode = 'P0001';
  end if;
  if p_percent < 0 or p_percent > 100 then
    raise exception 'invalid discount percent' using errcode = 'P0001';
  end if;

  select * into v_game from games where id = p_game_id for update;
  if not found then
    raise exception 'game not found' using errcode = 'P0002';
  end if;

  update games set
    discount_percent = greatest(discount_percent, p_percent),
    discount_expires_at = p_expires_at,
    discount_tier1_sent_at = case when p_tier = 1 then now() else discount_tier1_sent_at end,
    discount_tier2_sent_at = case when p_tier = 2 then now() else discount_tier2_sent_at end,
    discount_tier3_sent_at = case when p_tier = 3 then now() else discount_tier3_sent_at end
  where id = p_game_id
  returning * into v_game;

  return v_game;
end;
$$;

revoke all on function admin_apply_game_discount(uuid, int, int, timestamptz) from public, authenticated, anon;
grant execute on function admin_apply_game_discount(uuid, int, int, timestamptz) to service_role;

-- ------------------------------------------------------------ pay_game_balance
-- Tempo-credit top-up for an existing 'pending_payment' participant.
-- Identical to 0025's version except the remaining-balance math reads the
-- discounted price, not the nominal column.
create or replace function pay_game_balance(p_game_id uuid)
returns game_participants
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user      uuid := auth.uid();
  v_game      games%rowtype;
  v_price     bigint;
  v_row       game_participants%rowtype;
  v_balance   bigint;
  v_remaining bigint;
  v_charge    bigint;
  v_ref       text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_game from games where id = p_game_id for update;
  if not found then
    raise exception 'game not found' using errcode = 'P0002';
  end if;
  v_price := effective_price_per_player_kobo(v_game);

  select * into v_row from game_participants
    where game_id = p_game_id and user_id = v_user for update;

  if not found then
    raise exception 'not a participant in this game' using errcode = 'P0001';
  end if;
  if v_row.status <> 'pending_payment' then
    raise exception 'no payment is due' using errcode = 'P0001';
  end if;

  v_remaining := v_price - v_row.paid_kobo;

  insert into wallets (user_id, balance_kobo) values (v_user, 0)
    on conflict (user_id) do nothing;

  select balance_kobo into v_balance from wallets where user_id = v_user for update;
  v_charge := least(v_balance, v_remaining);

  if v_charge <= 0 then
    raise exception 'insufficient wallet balance' using errcode = 'P0001';
  end if;

  update wallets set balance_kobo = balance_kobo - v_charge, updated_at = now()
    where user_id = v_user;

  v_ref := 'GPY-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));

  insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, game_id)
  values (v_user, 'game_payment', 'completed', -v_charge, v_balance - v_charge, v_ref, p_game_id);

  update game_participants
     set paid_kobo = paid_kobo + v_charge,
         status = case when paid_kobo + v_charge >= v_price then 'confirmed' else status end,
         payment_deadline = case when paid_kobo + v_charge >= v_price then null else payment_deadline end
   where id = v_row.id
   returning * into v_row;

  perform refresh_game_minimum_status(p_game_id);
  return v_row;
end;
$$;

-- ------------------------------------------------------------------ host_game
-- Wallet-pay "new slot" creation path. Identical to 0080's version plus one
-- more trailing parameter so the host's broadcast opt-out (set in
-- host-form.tsx, same place as "I'll be playing too") reaches the new game
-- row. New trailing parameter changes the signature — drop the old 10-arg
-- overload first, same reasoning 0080's own header comment already gives.
drop function if exists host_game(uuid, text, text, skill_level, int, int, bigint, boolean, int, boolean);

create or replace function host_game(
  p_slot_id uuid,
  p_title text,
  p_description text,
  p_level skill_level,
  p_capacity int,
  p_minimum_to_guarantee int,
  p_price_per_player_kobo bigint,
  p_bibs_provided boolean,
  p_preconfirmed_player_count int default 0,
  p_host_playing boolean default true,
  p_fill_broadcast_enabled boolean default true
)
returns games
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_slot slots%rowtype;
  v_game games%rowtype;
  v_slug text;
  v_fee bigint;
  v_total bigint;
  v_balance bigint;
  v_ref text;
  v_activity_type text;
  v_host_seat int := case when p_host_playing then 1 else 0 end;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  if exists (select 1 from profiles where id = v_user and suspended) then
    raise exception 'account suspended' using errcode = '42501';
  end if;

  if p_minimum_to_guarantee > p_capacity then
    raise exception 'minimum cannot exceed capacity' using errcode = 'P0001';
  end if;
  if p_preconfirmed_player_count < 0 or p_preconfirmed_player_count > p_capacity - v_host_seat then
    raise exception 'invalid player counts' using errcode = 'P0001';
  end if;

  select * into v_slot from slots where id = p_slot_id for update;
  if not found then
    raise exception 'slot not found' using errcode = 'P0002';
  end if;
  if v_slot.status <> 'open' then
    raise exception 'slot is no longer available' using errcode = 'P0001';
  end if;
  if lower(v_slot.during) <= now() then
    raise exception 'that time has already passed' using errcode = 'P0001';
  end if;

  select activity_type into v_activity_type from pitches where id = v_slot.pitch_id;

  v_fee := round(v_slot.price_kobo * 0.05);
  v_total := v_slot.price_kobo + v_fee;

  insert into wallets (user_id, balance_kobo) values (v_user, 0)
    on conflict (user_id) do nothing;

  select balance_kobo into v_balance from wallets where user_id = v_user for update;
  if v_balance < v_total then
    raise exception 'insufficient wallet balance to reserve this pitch' using errcode = 'P0001';
  end if;

  update wallets
     set balance_kobo = balance_kobo - v_total, updated_at = now()
   where user_id = v_user;

  v_slug := lower(regexp_replace(p_title, '[^a-zA-Z0-9]+', '-', 'g'))
            || '-' || substr(md5(random()::text), 1, 6);

  insert into games (
    slug, pitch_id, host_id, title, description, level, during,
    capacity, minimum_to_guarantee, price_per_player_kobo, status,
    bibs_provided, host_paid_kobo, host_reimbursed_kobo,
    minimum_decision_deadline, minimum_decision_status,
    preconfirmed_player_count, activity_type, fill_broadcast_enabled
  ) values (
    v_slug, v_slot.pitch_id, v_user, p_title, coalesce(p_description, ''), p_level,
    v_slot.during, p_capacity, p_minimum_to_guarantee, p_price_per_player_kobo,
    'open', p_bibs_provided, v_total, 0,
    greatest(now(), lower(v_slot.during) - interval '6 hours'),
    case when (v_host_seat + p_preconfirmed_player_count) >= p_minimum_to_guarantee then 'not_needed' else 'pending' end,
    p_preconfirmed_player_count, coalesce(v_activity_type, 'football'), p_fill_broadcast_enabled
  )
  returning * into v_game;

  v_ref := 'HST-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));

  insert into wallet_transactions (
    user_id, type, status, amount_kobo, balance_after_kobo, reference, game_id
  ) values (
    v_user, 'host_game_deposit', 'completed', -v_total, v_balance - v_total,
    v_ref, v_game.id
  );

  update slots set status = 'booked' where id = p_slot_id;

  if p_host_playing then
    -- Host counts as a confirmed player, but does not pay the per-player
    -- join price because they already funded the venue reservation.
    insert into game_participants (game_id, user_id, status, paid_kobo)
    values (v_game.id, v_user, 'confirmed', 0);
  end if;

  return v_game;
end;
$$;

grant execute on function host_game(uuid, text, text, skill_level, int, int, bigint, boolean, int, boolean, boolean) to authenticated;

-- --------------------------------------------------------- host_off_platform_game
-- Identical to 0080's version plus the same trailing broadcast-opt-out
-- parameter as host_game() above.
drop function if exists host_off_platform_game(
  text, text, skill_level, int, int, bigint, boolean, text, text, text, timestamptz, timestamptz, text, int, boolean
);

create or replace function host_off_platform_game(
  p_title text,
  p_description text,
  p_level skill_level,
  p_capacity int,
  p_minimum_to_guarantee int,
  p_price_per_player_kobo bigint,
  p_bibs_provided boolean,
  p_venue_name text,
  p_venue_area text,
  p_venue_address text,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_activity_type text default 'football',
  p_preconfirmed_player_count int default 0,
  p_host_playing boolean default true,
  p_fill_broadcast_enabled boolean default true
)
returns games
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_game games%rowtype;
  v_slug text;
  v_venue_name text := btrim(coalesce(p_venue_name, ''));
  v_venue_area text := btrim(coalesce(p_venue_area, ''));
  v_venue_address text := btrim(coalesce(p_venue_address, ''));
  v_activity_type text := btrim(coalesce(p_activity_type, 'football'));
  v_host_seat int := case when p_host_playing then 1 else 0 end;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if exists (select 1 from profiles where id = v_user and suspended) then
    raise exception 'account suspended' using errcode = '42501';
  end if;

  if p_minimum_to_guarantee > p_capacity then
    raise exception 'minimum cannot exceed capacity' using errcode = 'P0001';
  end if;
  if p_preconfirmed_player_count < 0 or p_preconfirmed_player_count > p_capacity - v_host_seat then
    raise exception 'invalid player counts' using errcode = 'P0001';
  end if;
  if p_starts_at <= now() then
    raise exception 'that time has already passed' using errcode = 'P0001';
  end if;
  if p_ends_at <= p_starts_at then
    raise exception 'end time must be after the start time' using errcode = 'P0001';
  end if;
  if p_ends_at - p_starts_at > interval '4 hours' then
    raise exception 'a hosted session cannot be longer than 4 hours' using errcode = 'P0001';
  end if;
  if length(v_venue_name) not between 2 and 120 then
    raise exception 'enter the venue name' using errcode = 'P0001';
  end if;
  if length(v_venue_area) not between 2 and 60 then
    raise exception 'enter the venue area' using errcode = 'P0001';
  end if;
  if length(v_venue_address) not between 5 and 240 then
    raise exception 'enter the venue address' using errcode = 'P0001';
  end if;
  if length(v_activity_type) = 0 then
    raise exception 'choose a sport' using errcode = 'P0001';
  end if;

  v_slug := lower(regexp_replace(p_title, '[^a-zA-Z0-9]+', '-', 'g'))
            || '-' || substr(md5(random()::text), 1, 6);

  insert into games (
    slug, pitch_id, host_id, title, description, level, during,
    capacity, minimum_to_guarantee, price_per_player_kobo, status,
    bibs_provided, host_paid_kobo, host_reimbursed_kobo,
    minimum_decision_deadline, minimum_decision_status,
    venue_name, venue_area, venue_address, preconfirmed_player_count, activity_type,
    fill_broadcast_enabled
  ) values (
    v_slug, null, v_user, p_title, coalesce(p_description, ''), p_level,
    tstzrange(p_starts_at, p_ends_at), p_capacity, p_minimum_to_guarantee,
    p_price_per_player_kobo, 'open', p_bibs_provided, 0, 0,
    greatest(now(), p_starts_at - interval '6 hours'),
    case when (v_host_seat + p_preconfirmed_player_count) >= p_minimum_to_guarantee then 'not_needed' else 'pending' end,
    v_venue_name, v_venue_area, v_venue_address, p_preconfirmed_player_count, v_activity_type,
    p_fill_broadcast_enabled
  )
  returning * into v_game;

  if p_host_playing then
    -- The host is automatically a confirmed player. They paid Tempo
    -- nothing to create this game, so there's no deposit to net against.
    insert into game_participants (game_id, user_id, status, paid_kobo)
    values (v_game.id, v_user, 'confirmed', 0);
  end if;

  return v_game;
end;
$$;

grant execute on function host_off_platform_game(
  text, text, skill_level, int, int, bigint, boolean, text, text, text, timestamptz, timestamptz, text, int, boolean, boolean
) to authenticated;

-- ------------------------------------------------------- publish_existing_session
-- Identical to 0067's version plus the same trailing broadcast-opt-out
-- parameter. This mode has no "host playing" toggle (preconfirmed_player_count
-- already covers the host's own participation), but still creates a games
-- row, so it still needs the opt-out threaded through.
drop function if exists publish_existing_session(uuid, text, text, skill_level, int, int, bigint, int, boolean);

create or replace function publish_existing_session(
  p_booking_id uuid,
  p_title text,
  p_description text,
  p_level skill_level,
  p_capacity int,
  p_minimum_to_guarantee int,
  p_price_per_player_kobo bigint,
  p_preconfirmed_player_count int,
  p_bibs_provided boolean,
  p_fill_broadcast_enabled boolean default true
)
returns games
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_booking bookings%rowtype;
  v_slot slots%rowtype;
  v_game games%rowtype;
  v_slug text;
  v_activity_type text;
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if exists (select 1 from profiles where id = v_user and suspended) then
    raise exception 'account suspended' using errcode = '42501';
  end if;
  if p_capacity < 2 or p_capacity > 30 or p_preconfirmed_player_count < 1
     or p_preconfirmed_player_count >= p_capacity then
    raise exception 'invalid player counts' using errcode = 'P0001';
  end if;
  if p_minimum_to_guarantee < 2 or p_minimum_to_guarantee > p_capacity then
    raise exception 'minimum cannot exceed capacity' using errcode = 'P0001';
  end if;

  select * into v_booking from bookings
   where id = p_booking_id and user_id = v_user
   for update;
  if not found or v_booking.status <> 'confirmed' then
    raise exception 'confirmed booking not found' using errcode = 'P0002';
  end if;
  if exists (select 1 from games where booking_id = p_booking_id) then
    raise exception 'this booking is already published as a game' using errcode = 'P0001';
  end if;
  select * into v_slot from slots where id = v_booking.slot_id for update;
  if not found or lower(v_slot.during) <= now() then
    raise exception 'booking is no longer eligible to publish' using errcode = 'P0001';
  end if;

  select activity_type into v_activity_type from pitches where id = v_slot.pitch_id;

  v_slug := lower(regexp_replace(p_title, '[^a-zA-Z0-9]+', '-', 'g'))
    || '-' || substr(md5(random()::text), 1, 6);

  insert into games (
    slug, pitch_id, host_id, booking_id, title, description, level, during,
    capacity, minimum_to_guarantee, price_per_player_kobo, status, bibs_provided,
    host_paid_kobo, host_reimbursed_kobo, host_pitch_cost_kobo, host_booking_fee_kobo,
    host_earnings_kobo, preconfirmed_player_count, is_existing_session,
    minimum_decision_deadline, minimum_decision_status, activity_type, fill_broadcast_enabled
  ) values (
    v_slug, v_slot.pitch_id, v_user, v_booking.id, p_title, coalesce(p_description, ''), p_level, v_slot.during,
    p_capacity, p_minimum_to_guarantee, p_price_per_player_kobo, 'open', p_bibs_provided,
    v_booking.total_kobo, 0, v_slot.price_kobo, greatest(0, v_booking.total_kobo - v_slot.price_kobo),
    0, p_preconfirmed_player_count, true,
    greatest(now(), lower(v_slot.during) - interval '6 hours'),
    case when p_preconfirmed_player_count >= p_minimum_to_guarantee then 'not_needed' else 'pending' end,
    coalesce(v_activity_type, 'football'), p_fill_broadcast_enabled
  ) returning * into v_game;

  return v_game;
end;
$$;

grant execute on function publish_existing_session(uuid, text, text, skill_level, int, int, bigint, int, boolean, boolean) to authenticated;
