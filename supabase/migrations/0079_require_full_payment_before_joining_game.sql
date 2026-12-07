-- ============================================================================
-- Games used to let a player "join" (occupy a roster/capacity slot) before
-- they'd actually paid in full: join_game() would charge whatever the wallet
-- had and leave the rest as a 'pending_payment' IOU with a 48h grace period,
-- and start_external_game_join() reserved a slot the instant a card checkout
-- began, before the gateway had confirmed anything. Decided (after fixing
-- the unrelated 0073 regression that made already-paid players show stuck on
-- "pending") that joining should require full payment up front -- nobody
-- occupies a seat on the roster until the money has actually cleared.
--
-- Trade-off accepted knowingly: without a checkout-time hold, two players
-- can both reach checkout for the last paid spot; whichever payment clears
-- first gets the seat, the second is refunded straight to their Tempo
-- wallet by complete_action_payment_legacy's new "spot filled while you were
-- checking out" branch below. Waitlist joins are unaffected -- that was
-- never a paid/occupied state.
-- ============================================================================

-- ---------------------------------------------------------------- join_game
-- Wallet path. Was: charge whatever's available, land in pending_payment for
-- the rest. Now: full balance or no seat at all -- callers should pre-check
-- wallet balance and send the player to top up the exact shortfall instead
-- of calling this when it can't be covered (same pattern as tournaments'
-- InsufficientWalletError), but this still enforces it server-side either
-- way via the encoded "insufficient wallet balance:<shortfall_kobo>" message.
create or replace function join_game(p_game_id uuid)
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
  v_balance bigint;
  v_ref text;
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if exists (select 1 from profiles where id = v_user and suspended) then raise exception 'account suspended' using errcode = '42501'; end if;

  select * into v_game from games where id = p_game_id for update;
  if not found then raise exception 'game not found' using errcode = 'P0002'; end if;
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

  if v_status = 'confirmed' and v_game.price_per_player_kobo > 0 then
    insert into wallets (user_id, balance_kobo) values (v_user, 0) on conflict (user_id) do nothing;
    select balance_kobo into v_balance from wallets where user_id = v_user for update;
    if v_balance < v_game.price_per_player_kobo then
      raise exception 'insufficient wallet balance:%', (v_game.price_per_player_kobo - v_balance) using errcode = 'P0001';
    end if;
    update wallets set balance_kobo = balance_kobo - v_game.price_per_player_kobo, updated_at = now() where user_id = v_user;
    v_ref := 'GPY-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, game_id)
    values (v_user, 'game_payment', 'completed', -v_game.price_per_player_kobo, v_balance - v_game.price_per_player_kobo, v_ref, p_game_id);
  end if;

  insert into game_participants (game_id, user_id, status, paid_kobo, payment_deadline)
  values (
    p_game_id, v_user, v_status,
    case when v_status = 'confirmed' then v_game.price_per_player_kobo else 0 end,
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
-- Card/Korapay/Flutterwave path. Was: reserve a 'pending_payment' seat the
-- instant checkout starts, before any money has moved. Now: only the free
-- (price = 0) and waitlist cases actually touch game_participants; a paid
-- join returns a throwaway, never-persisted row just so the caller can read
-- the amount due and open checkout. The real seat is created by
-- complete_action_payment_legacy() once the gateway charge is verified.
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
    when v_game.price_per_player_kobo <= 0 then 'confirmed'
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

grant execute on function start_external_game_join(uuid) to authenticated;

-- ------------------------------------------------------- promote_next_waitlisted
-- Was: promote the longest-waiting player and charge whatever their wallet
-- covers, landing them in 'pending_payment' for the rest. Now: only promote
-- someone who can pay in full right now; if they can't, leave them on the
-- waitlist (don't create a new IOU) and try the next person in line instead.
create or replace function promote_next_waitlisted(p_game_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game games%rowtype;
  v_next game_participants%rowtype;
  v_count int;
  v_balance bigint;
  v_ref text;
  v_promoted boolean := false;
begin
  select * into v_game from games where id = p_game_id for update;
  if not found then return; end if;

  select coalesce(v_game.preconfirmed_player_count, 0) + count(*) into v_count
    from game_participants
   where game_id = p_game_id and status in ('confirmed', 'pending_payment');
  if v_count >= v_game.capacity then
    update games set status = 'locked' where id = p_game_id and status = 'open';
    perform refresh_game_minimum_status(p_game_id);
    return;
  end if;

  for v_next in
    select * from game_participants
     where game_id = p_game_id and status = 'waitlist'
     order by
       (exists (select 1 from profiles where id = game_participants.user_id and player_membership_expires_at > now())) desc,
       joined_at
     for update
  loop
    if v_game.price_per_player_kobo <= 0 then
      update game_participants set status = 'confirmed', paid_kobo = 0, payment_deadline = null where id = v_next.id;
      v_promoted := true;
      exit;
    end if;

    insert into wallets (user_id, balance_kobo) values (v_next.user_id, 0) on conflict (user_id) do nothing;
    select balance_kobo into v_balance from wallets where user_id = v_next.user_id for update;

    if coalesce(v_balance, 0) >= v_game.price_per_player_kobo then
      update wallets set balance_kobo = balance_kobo - v_game.price_per_player_kobo, updated_at = now()
       where user_id = v_next.user_id;
      v_ref := 'GPY-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
      insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, game_id)
      values (v_next.user_id, 'game_payment', 'completed', -v_game.price_per_player_kobo, v_balance - v_game.price_per_player_kobo, v_ref, p_game_id);
      update game_participants set status = 'confirmed', paid_kobo = v_game.price_per_player_kobo, payment_deadline = null where id = v_next.id;
      v_promoted := true;
      exit;
    end if;
  end loop;

  if v_promoted then
    if v_count + 1 >= v_game.capacity then update games set status = 'locked' where id = p_game_id; end if;
  else
    update games set status = 'open' where id = p_game_id and status = 'locked';
  end if;
  perform refresh_game_minimum_status(p_game_id);
end;
$$;

revoke all on function promote_next_waitlisted(uuid) from public;
revoke all on function promote_next_waitlisted(uuid) from authenticated;
revoke all on function promote_next_waitlisted(uuid) from anon;

-- --------------------------------------------- complete_action_payment_legacy
-- join_game/game_balance branch rewrite. Was: require a pre-existing
-- 'pending_payment' hold row (created at checkout start) and flip it to
-- confirmed. Now: that hold no longer exists for a fresh join, so this
-- creates the participant row itself, re-checking capacity at the moment the
-- money actually clears (not when checkout merely began) -- and refunds to
-- the player's wallet if the spot filled in the meantime. The booking and
-- host_game branches are untouched (copied verbatim from 0077).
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

    v_slug := lower(regexp_replace(coalesce(v_intent.payload->>'title', 'tempo-game'), '[^a-zA-Z0-9]+', '-', 'g'))
              || '-' || substr(md5(random()::text), 1, 6);

    insert into games (
      slug, pitch_id, host_id, title, description, level, during,
      capacity, minimum_to_guarantee, price_per_player_kobo, status,
      bibs_provided, host_paid_kobo, host_reimbursed_kobo,
      host_pitch_cost_kobo, host_booking_fee_kobo, host_earnings_kobo,
      minimum_decision_deadline, minimum_decision_status, activity_type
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
        when 1 >= coalesce((v_intent.payload->>'minimum_to_guarantee')::int, 1) then 'not_needed'
        else 'pending'
      end,
      coalesce(v_activity_type, 'football')
    )
    returning * into v_game;

    v_pay_ref := 'PAY-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    insert into payments (reference, user_id, amount_kobo, method, status, provider, provider_ref, raw_response, settled_at)
    values (v_pay_ref, v_intent.user_id, p_amount_kobo, 'card', 'succeeded', v_intent.provider, p_provider_ref, p_raw, now());

    insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, provider, provider_ref, game_id)
    values (v_intent.user_id, 'host_game_deposit', 'completed', -p_amount_kobo, v_balance, v_pay_ref, v_intent.provider, p_provider_ref, v_game.id);

    perform create_venue_settlement_for_slot('game', v_slot.id, null, v_game.id);
    update slots set status = 'booked' where id = v_slot.id;

    insert into game_participants (game_id, user_id, status, paid_kobo)
    values (v_game.id, v_intent.user_id, 'confirmed', 0);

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

    select * into v_participant
      from game_participants
     where game_id = v_game.id and user_id = v_intent.user_id and status <> 'withdrawn'
     for update;

    if found then
      -- Backward-compatible path: a pre-existing hold (data from before this
      -- migration) or a genuine game_balance top-up against a partial row.
      if v_participant.status <> 'pending_payment' then
        raise exception 'no payment is due' using errcode = 'P0001';
      end if;
      if p_amount_kobo <> v_game.price_per_player_kobo - v_participant.paid_kobo then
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
      -- New flow: no seat was reserved during checkout. This can only be a
      -- fresh join clearing now -- there's no existing row to top up.
      if v_intent.kind = 'game_balance' then
        raise exception 'no payment is due' using errcode = 'P0001';
      end if;
      if p_amount_kobo <> v_game.price_per_player_kobo then
        raise exception 'game payment amount mismatch' using errcode = 'P0001';
      end if;

      select coalesce(v_game.preconfirmed_player_count, 0) + count(*) into v_count
        from game_participants where game_id = v_game.id and status in ('confirmed', 'pending_payment');

      if v_count >= v_game.capacity then
        -- The spot filled while they were at checkout. The charge already
        -- cleared -- refund it to their Tempo wallet rather than leaving
        -- them paid with no seat.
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

revoke all on function complete_action_payment_legacy(text, bigint, text, jsonb) from public, authenticated, anon;
grant execute on function complete_action_payment_legacy(text, bigint, text, jsonb) to service_role;
