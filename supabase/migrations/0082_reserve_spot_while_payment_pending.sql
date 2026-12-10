-- ============================================================================
-- 0079 made external (card/bank) game joins reserve nothing until Korapay's
-- webhook (or the return-redirect) confirmed the charge — deliberately, to
-- stop an abandoned checkout from permanently occupying a roster slot. In
-- practice this also means: whenever that webhook is slow, lost, or the
-- player closes their banking app without returning to the browser, the
-- player is stuck invisible — no participant row, no roster entry, nothing
-- for a host to act on — even though they genuinely paid. This has now hit
-- two different players on the same game and needed a manual DB fix each
-- time.
--
-- Decided: reserve the spot the instant checkout starts, as 'pending_payment'
-- (shows as "Payment pending" on the roster — see games/[slug]/page.tsx — and
-- the host can already remove any participant, including this one, via the
-- existing host_remove_game_participant()). Give it a real payment_deadline
-- (20 minutes, capped at kickoff — the same checkout-hold window already
-- used for slot holds in 0063/0073) so expire_unpaid_game_holds() (already
-- running on the game-payment-holds cron) auto-releases it and promotes the
-- next waitlisted player if the payment never lands, instead of leaving it
-- stuck until a host notices.
--
-- Trade-off reopened knowingly: this reintroduces the exact race 0079's
-- header describes (two players both reach checkout for the last spot,
-- second one's payment gets refunded straight to wallet). Accepted again —
-- a bounded 20-minute, auto-cleaned-up hold with a host override is a much
-- smaller problem than a payment that can get permanently stuck invisible.
-- ============================================================================

-- ------------------------------------------------------- start_external_game_join
-- Identical to 0081's version except the paid-spot branch now inserts a real
-- 'pending_payment' row (with a deadline) instead of handing back an
-- unpersisted throwaway row.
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
      then least(now() + interval '20 minutes', lower(v_game.during))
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

-- ---------------------------------------------- complete_action_payment_legacy
-- Identical to 0081's version except the join_game "no existing participant"
-- branch now upserts instead of a bare insert. That branch used to be the
-- common case (nothing was reserved at checkout); now a participant row
-- almost always already exists (inserted above), so this path is only hit
-- when a webhook arrives late, after expire_unpaid_game_holds() already
-- marked that same row 'withdrawn' — a bare insert would violate
-- game_participants' (game_id, user_id) unique constraint and strand the
-- payment exactly like the bug this migration exists to fix.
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
        on conflict (game_id, user_id) do update
          set status = 'confirmed', paid_kobo = excluded.paid_kobo, payment_deadline = null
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
