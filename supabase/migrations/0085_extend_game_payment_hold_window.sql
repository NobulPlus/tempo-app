-- ============================================================================
-- 0082 reserved a game spot the instant checkout starts, but only held it for
-- 20 minutes before expire_unpaid_game_holds() released it back. That's too
-- tight for Korapay's real-world webhook delivery, which can legitimately lag
-- by hours when their notification service is degraded. Two more players
-- (Eloka, Tomi) hit exactly this: card charge genuinely succeeded, webhook
-- hadn't landed yet, and without reconciliation running on a schedule the
-- spot would eventually have been silently released out from under them.
--
-- Decided: extend the hold to 24 hours (still capped at kickoff, so a game
-- starting sooner never holds a spot past its own start time) to give the
-- payment-reconciliation cron a realistic window to confirm the charge with
-- Korapay directly and promote the hold to 'confirmed' on its own, with no
-- manual DB intervention needed. The participant still shows as
-- "Joined · payment processing" on the roster for that whole window.
-- ============================================================================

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

  insert into game_participants (game_id, user_id, status, paid_kobo, payment_deadline)
  values (
    p_game_id, v_user, v_status, 0,
    case when v_status = 'pending_payment'
      then least(now() + interval '24 hours', lower(v_game.during))
      else null
    end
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
