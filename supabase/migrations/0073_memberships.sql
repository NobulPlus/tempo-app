-- Paid membership — Player (waived booking fee, 2x points, priority
-- waitlist, monthly off-peak credit) and Host (featured search placement).
-- Billing is manual renewal only (no card tokenization anywhere in this
-- codebase): a membership runs 30 days from a verified payment, a cron
-- reminds before expiry, and lapsing just stops perks — "active" is always
-- computed live as `expires_at > now()`, never a stored status to flip.
--
-- Deliberately NOT in scope here: Host membership's "commission lowered a
-- further 3%" — that's a discount on Tempo's 25%-of-host-profit cut, which
-- doesn't exist in code at all yet (settle_game_host_reimbursement pays the
-- host 100% of collected minus pitch cost). Building that changes real
-- payouts for every host, not just members, so it's a separate decision.

-- ------------------------------------------------------------ profiles --
alter table profiles add column if not exists player_membership_expires_at timestamptz;
alter table profiles add column if not exists host_membership_expires_at timestamptz;
alter table profiles add column if not exists player_membership_reminded_at timestamptz;
alter table profiles add column if not exists host_membership_reminded_at timestamptz;
-- Not added to the UPDATE column allowlist in 0002_auth_hardening.sql, so
-- these are automatically un-updatable by any direct client update — same
-- protection host_tier already relies on. They only ever change via
-- complete_membership_payment() and the membership-expiry cron below.

alter type wallet_txn_type add value if not exists 'membership_credit';

-- --------------------------------------------------- membership_payments --
-- Both the "intent" row (inserted pending when checkout opens) and the
-- permanent audit history (flipped to completed on verified payment) —
-- deliberately its own table, not wallet_transactions, since a membership
-- purchase is an external payment, not a wallet movement.
create table membership_payments (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references profiles(id) on delete cascade,
  plan          text not null check (plan in ('player', 'host')),
  status        text not null default 'pending' check (status in ('pending', 'completed', 'failed')),
  amount_kobo   bigint not null check (amount_kobo > 0),
  reference     text not null unique,
  provider      text,
  provider_ref  text,
  period_start  timestamptz,
  period_end    timestamptz,
  raw           jsonb,
  created_at    timestamptz not null default now(),
  completed_at  timestamptz
);

create index membership_payments_user_idx on membership_payments (user_id, created_at desc);

alter table membership_payments enable row level security;
create policy membership_payments_read_own on membership_payments
  for select using (user_id = auth.uid());
-- No insert/update policy for authenticated — the pending row is inserted
-- via the service-role admin client from the purchase server action (same
-- pattern action_payment_intents already uses), everything else is
-- service-role only via the function below.
revoke all on membership_payments from anon, authenticated;
grant select on membership_payments to authenticated;

-- ------------------------------------------------- complete_membership_payment
create or replace function complete_membership_payment(
  p_reference text,
  p_amount_kobo bigint,
  p_provider_ref text,
  p_raw jsonb
)
returns membership_payments
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row membership_payments%rowtype;
  v_current timestamptz;
  v_new_expiry timestamptz;
begin
  select * into v_row from membership_payments where reference = p_reference for update;
  if not found then
    raise exception 'membership payment not found' using errcode = 'P0002';
  end if;
  if v_row.status = 'completed' then
    return v_row;
  end if;
  if v_row.amount_kobo <> p_amount_kobo then
    raise exception 'membership amount mismatch' using errcode = 'P0001';
  end if;

  if v_row.plan = 'player' then
    select player_membership_expires_at into v_current from profiles where id = v_row.user_id;
    v_new_expiry := greatest(now(), coalesce(v_current, now())) + interval '30 days';
    update profiles
       set player_membership_expires_at = v_new_expiry,
           player_membership_reminded_at = null
     where id = v_row.user_id;
  else
    select host_membership_expires_at into v_current from profiles where id = v_row.user_id;
    v_new_expiry := greatest(now(), coalesce(v_current, now())) + interval '30 days';
    update profiles
       set host_membership_expires_at = v_new_expiry,
           host_membership_reminded_at = null
     where id = v_row.user_id;
  end if;

  update membership_payments
     set status = 'completed',
         provider_ref = p_provider_ref,
         raw = p_raw,
         completed_at = now(),
         period_start = now(),
         period_end = v_new_expiry
   where reference = p_reference
   returning * into v_row;

  return v_row;
end;
$$;

revoke all on function complete_membership_payment(text, bigint, text, jsonb) from public, authenticated, anon;
grant execute on function complete_membership_payment(text, bigint, text, jsonb) to service_role;

-- ------------------------------------------- claim_monthly_membership_credit
-- Reuses the same "flat wallet credit" simplification the 250-point free
-- off-peak reward already uses (redeem_points, 0061) rather than a separate
-- booking-level gate. Idempotent per calendar month via a reference string,
-- same convention as the lifetime-reward rows read in getPlayerPointsSummary.
create or replace function claim_monthly_membership_credit()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_ref text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not exists (select 1 from profiles where id = v_user and player_membership_expires_at > now()) then
    raise exception 'no active player membership' using errcode = 'P0001';
  end if;

  v_ref := 'membership-credit:' || v_user || ':' || to_char(now(), 'YYYY-MM');
  if exists (select 1 from wallet_transactions where reference = v_ref) then
    raise exception 'already claimed this month' using errcode = 'P0001';
  end if;

  perform credit_wallet(v_user, 2500000, 'membership_credit', v_ref, 'Player membership — free off-peak game credit');
  return 2500000;
end;
$$;

revoke all on function claim_monthly_membership_credit() from public, anon;
grant execute on function claim_monthly_membership_credit() to authenticated;

-- ------------------------------------------------- booking fee waiver -----
-- Buyer-side 5% service fee, waived for an active Player member. Only the
-- three buyer-context fee sites change; host-context sites (host_game,
-- create_squad_recurring_game, and start_external_slot_payment's host_game
-- branch) are untouched — the Host membership commission perk is out of
-- scope this pass, and a host's own player membership must not accidentally
-- discount their own pitch reservation surcharge.

create or replace function create_booking(p_slot_id uuid)
returns bookings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user    uuid := auth.uid();
  v_slot    slots%rowtype;
  v_fee     bigint;
  v_total   bigint;
  v_balance bigint;
  v_ref     text;
  v_pay_ref text;
  v_booking bookings%rowtype;
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if exists (select 1 from profiles where id = v_user and suspended) then
    raise exception 'account suspended' using errcode = '42501';
  end if;

  select * into v_slot from slots where id = p_slot_id for update;
  if not found then raise exception 'slot not found' using errcode = 'P0002'; end if;

  if v_slot.status = 'held' and v_slot.held_for_user_id = v_user and v_slot.held_until > now() then
    null; -- reserved for this exact caller, still within the window: proceed
  elsif v_slot.status <> 'open' then
    raise exception 'slot is no longer available' using errcode = 'P0001';
  end if;
  if lower(v_slot.during) <= now() then raise exception 'that time has already passed' using errcode = 'P0001'; end if;

  v_fee := case
    when exists (select 1 from profiles where id = v_user and player_membership_expires_at > now()) then 0
    else round(v_slot.price_kobo * 0.05)
  end;
  v_total := v_slot.price_kobo + v_fee;

  insert into wallets (user_id, balance_kobo) values (v_user, 0) on conflict (user_id) do nothing;
  select balance_kobo into v_balance from wallets where user_id = v_user for update;
  if v_balance < v_total then raise exception 'insufficient wallet balance' using errcode = 'P0001'; end if;

  update wallets set balance_kobo = balance_kobo - v_total, updated_at = now() where user_id = v_user;

  v_ref     := 'TMP-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
  v_pay_ref := 'PAY-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));

  insert into bookings (reference, slot_id, user_id, status, total_kobo, paid_kobo, payment_method)
  values (v_ref, p_slot_id, v_user, 'confirmed', v_total, v_total, 'wallet')
  returning * into v_booking;

  insert into payments (reference, user_id, booking_id, amount_kobo, method, status, provider)
  values (v_pay_ref, v_user, v_booking.id, v_total, 'wallet', 'succeeded', 'wallet');

  insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, booking_id)
  values (v_user, 'booking_payment', 'completed', -v_total, v_balance - v_total, v_pay_ref, v_booking.id);

  perform create_venue_settlement_for_slot('booking', p_slot_id, v_booking.id, null);

  update slots set status = 'booked', held_for_user_id = null, held_until = null where id = p_slot_id;
  return v_booking;
end;
$$;

create or replace function start_external_slot_payment(
  p_reference text,
  p_kind action_payment_kind,
  p_provider text,
  p_amount_kobo bigint,
  p_slot_id uuid,
  p_payload jsonb default '{}'::jsonb
)
returns action_payment_intents
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_slot slots%rowtype;
  v_intent action_payment_intents%rowtype;
  v_total bigint;
  v_hold_until timestamptz;
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if exists (select 1 from profiles where id = v_user and suspended) then
    raise exception 'account suspended' using errcode = '42501';
  end if;
  if p_kind not in ('booking', 'host_game') then
    raise exception 'unsupported slot payment' using errcode = 'P0001';
  end if;
  if p_provider not in ('korapay', 'flutterwave') then
    raise exception 'unsupported payment provider' using errcode = 'P0001';
  end if;

  select * into v_slot from slots where id = p_slot_id for update;
  if not found then raise exception 'slot not found' using errcode = 'P0002'; end if;
  if lower(v_slot.during) <= now() then raise exception 'that time has already passed' using errcode = 'P0001'; end if;

  select * into v_intent
    from action_payment_intents
   where slot_id = p_slot_id
     and kind in ('booking', 'host_game')
     and status = 'pending'
   order by created_at desc
   limit 1
   for update;

  if found then
    if v_intent.user_id = v_user and v_intent.provider = p_provider then
      return v_intent;
    end if;
    raise exception 'that slot is already being checked out' using errcode = 'P0001';
  end if;

  if v_slot.status = 'held'
     and v_slot.held_for_user_id = v_user
     and v_slot.held_until > now() then
    v_hold_until := greatest(v_slot.held_until, least(now() + interval '20 minutes', lower(v_slot.during)));
  elsif v_slot.status = 'open' then
    v_hold_until := least(now() + interval '20 minutes', lower(v_slot.during));
  else
    raise exception 'slot is no longer available' using errcode = 'P0001';
  end if;

  v_total := v_slot.price_kobo + case
    when p_kind = 'booking'
      and exists (select 1 from profiles where id = v_user and player_membership_expires_at > now())
    then 0
    else round(v_slot.price_kobo * 0.05)
  end;
  if p_amount_kobo <> v_total then raise exception 'payment amount mismatch' using errcode = 'P0001'; end if;

  update slots
     set status = 'held', held_for_user_id = v_user, held_until = v_hold_until
   where id = v_slot.id;

  insert into action_payment_intents (
    reference, user_id, kind, provider, amount_kobo, slot_id, payload
  ) values (
    p_reference, v_user, p_kind, p_provider, p_amount_kobo, p_slot_id, coalesce(p_payload, '{}'::jsonb)
  ) returning * into v_intent;

  return v_intent;
end;
$$;

-- complete_action_payment_legacy's booking branch: same waiver, keyed off
-- v_intent.user_id (the booker). The host_game branch a few lines below is
-- untouched on purpose.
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

    v_slug := lower(regexp_replace(coalesce(v_intent.payload->>'title', 'tempo-game'), '[^a-zA-Z0-9]+', '-', 'g'))
              || '-' || substr(md5(random()::text), 1, 6);

    insert into games (
      slug, pitch_id, host_id, title, description, level, during,
      capacity, minimum_to_guarantee, price_per_player_kobo, status,
      bibs_provided, host_paid_kobo, host_reimbursed_kobo,
      host_pitch_cost_kobo, host_booking_fee_kobo, host_earnings_kobo,
      minimum_decision_deadline, minimum_decision_status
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
      least(now() + interval '48 hours', lower(v_slot.during) - interval '2 hours'),
      'pending'
    )
    returning * into v_game;

    v_pay_ref := 'PAY-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    insert into payments (reference, user_id, amount_kobo, method, status, provider, provider_ref, raw_response, settled_at)
    values (v_pay_ref, v_intent.user_id, p_amount_kobo, 'card', 'succeeded', v_intent.provider, p_provider_ref, p_raw, now());

    insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, provider, provider_ref, game_id)
    values (v_intent.user_id, 'host_game_deposit', 'completed', -p_amount_kobo, v_balance, v_pay_ref, v_intent.provider, p_provider_ref, v_game.id);

    update slots set status = 'booked' where id = v_slot.id;

    v_intent.payload := v_intent.payload || jsonb_build_object('game_id', v_game.id, 'game_slug', v_game.slug);

  end if;

  update action_payment_intents
     set status = 'completed', completed_at = now(), payload = v_intent.payload
   where reference = p_reference
   returning * into v_intent;

  return v_intent;
end;
$$;

revoke all on function complete_action_payment_legacy(text, bigint, text, jsonb) from public, authenticated, anon;
grant execute on function complete_action_payment_legacy(text, bigint, text, jsonb) to service_role;

-- --------------------------------------------------------- 2x points ------
-- Player perk, joined_game/solo_booking only — never hosted_game, that's a
-- host action unaffected by Player membership.
create or replace function mark_game_attendance(
  p_participant_id uuid,
  p_event attendance_event_type,
  p_minutes_late int default null,
  p_note text default null,
  p_check_in_code text default null
)
returns game_participants
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_participant game_participants%rowtype;
  v_game games%rowtype;
  v_token text;
  v_status participant_status;
  v_old_status participant_status;
  v_attendance text;
begin
  if v_actor is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  if p_event not in ('checked_in', 'late', 'no_show', 'flagged') then
    raise exception 'unsupported attendance event' using errcode = 'P0001';
  end if;

  select * into v_participant from game_participants where id = p_participant_id for update;
  if not found then
    raise exception 'participant not found' using errcode = 'P0002';
  end if;

  select * into v_game from games where id = v_participant.game_id for update;
  if not found then
    raise exception 'game not found' using errcode = 'P0002';
  end if;

  if not can_manage_game_attendance(v_game.id, v_actor) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select code into v_token
    from game_participant_check_in_codes
   where participant_id = v_participant.id;

  if p_check_in_code is not null and upper(trim(p_check_in_code)) <> upper(v_token) then
    raise exception 'invalid check-in code' using errcode = 'P0001';
  end if;

  if v_participant.status not in ('confirmed', 'played', 'no_show') then
    raise exception 'participant cannot be checked in' using errcode = 'P0001';
  end if;

  v_old_status := v_participant.status;

  v_status := case
    when p_event = 'no_show' then 'no_show'::participant_status
    when p_event in ('checked_in', 'late') and upper(v_game.during) <= now() then 'played'::participant_status
    else v_participant.status
  end;

  v_attendance := case
    when p_event = 'checked_in' then 'checked_in'
    when p_event = 'late' then 'late'
    when p_event = 'no_show' then 'no_show'
    else 'flagged'
  end;

  update game_participants
     set status = v_status,
         checked_in_at = case when p_event in ('checked_in', 'late') then coalesce(checked_in_at, now()) else checked_in_at end,
         checked_in_by = case when p_event in ('checked_in', 'late') then v_actor else checked_in_by end,
         minutes_late = case when p_event = 'late' then greatest(0, coalesce(p_minutes_late, 0)) else minutes_late end,
         attendance_status = v_attendance,
         attendance_note = nullif(p_note, '')
   where id = p_participant_id
   returning * into v_participant;

  insert into session_attendance_logs (
    session_type, participant_id, game_id, actor_id, target_user_id,
    event_type, minutes_late, note
  ) values (
    'game', v_participant.id, v_participant.game_id, v_actor, v_participant.user_id,
    p_event, case when p_event = 'late' then greatest(0, coalesce(p_minutes_late, 0)) else null end, nullif(p_note, '')
  );

  if v_status = 'played' and v_old_status <> 'played' then
    perform award_points(
      v_participant.user_id,
      case
        when v_participant.user_id = v_game.host_id then 30
        when exists (select 1 from profiles where id = v_participant.user_id and player_membership_expires_at > now()) then 30
        else 15
      end,
      case when v_participant.user_id = v_game.host_id then 'hosted_game' else 'joined_game' end,
      v_game.id
    );
  end if;

  if v_status in ('played', 'no_show') then
    perform recompute_reputation(v_participant.user_id);
  end if;

  return v_participant;
end;
$$;

create or replace function mark_booking_attendance(
  p_booking_id uuid,
  p_event attendance_event_type,
  p_minutes_late int default null,
  p_note text default null,
  p_check_in_code text default null
)
returns bookings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_booking bookings%rowtype;
  v_slot slots%rowtype;
  v_attendance text;
  v_completed boolean;
begin
  if v_actor is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  if p_event not in ('checked_in', 'late', 'no_show', 'flagged') then
    raise exception 'unsupported attendance event' using errcode = 'P0001';
  end if;

  select * into v_booking from bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;

  select * into v_slot from slots where id = v_booking.slot_id;

  if not can_manage_booking_attendance(v_booking.id, v_actor) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_check_in_code is not null and upper(trim(p_check_in_code)) <> upper(v_booking.check_in_code) then
    raise exception 'invalid check-in code' using errcode = 'P0001';
  end if;

  v_attendance := case
    when p_event = 'checked_in' then 'checked_in'
    when p_event = 'late' then 'late'
    when p_event = 'no_show' then 'no_show'
    else 'flagged'
  end;

  v_completed := p_event in ('checked_in', 'late') and upper(v_slot.during) <= now() and v_booking.status <> 'completed';

  update bookings
     set status = case when v_completed then 'completed' else status end,
         checked_in_at = case when p_event in ('checked_in', 'late') then coalesce(checked_in_at, now()) else checked_in_at end,
         checked_in_by = case when p_event in ('checked_in', 'late') then v_actor else checked_in_by end,
         attendance_status = v_attendance,
         attendance_note = nullif(p_note, '')
   where id = p_booking_id
   returning * into v_booking;

  insert into session_attendance_logs (
    session_type, booking_id, actor_id, target_user_id,
    event_type, minutes_late, note
  ) values (
    'booking', v_booking.id, v_actor, v_booking.user_id,
    p_event, case when p_event = 'late' then greatest(0, coalesce(p_minutes_late, 0)) else null end, nullif(p_note, '')
  );

  if v_completed then
    perform award_points(
      v_booking.user_id,
      case when exists (select 1 from profiles where id = v_booking.user_id and player_membership_expires_at > now())
        then 20 else 10 end,
      'solo_booking',
      v_booking.id
    );
  end if;

  return v_booking;
end;
$$;

-- -------------------------------------------------- priority waitlist -----
-- Player perk, game waitlist only — the separate booking-slot waitlist
-- table has no promotion logic at all today (it's a pure "notify me" list),
-- so there's nothing to prioritize there.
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
  v_charge bigint := 0;
  v_status participant_status := 'confirmed';
  v_ref text;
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

  select * into v_next from game_participants
   where game_id = p_game_id and status = 'waitlist'
   order by
     (exists (select 1 from profiles where id = game_participants.user_id and player_membership_expires_at > now())) desc,
     joined_at
   limit 1 for update;
  if not found then
    update games set status = 'open' where id = p_game_id and status = 'locked';
    perform refresh_game_minimum_status(p_game_id);
    return;
  end if;

  if v_game.price_per_player_kobo > 0 then
    insert into wallets (user_id, balance_kobo) values (v_next.user_id, 0) on conflict (user_id) do nothing;
    select balance_kobo into v_balance from wallets where user_id = v_next.user_id for update;
    v_charge := least(v_balance, v_game.price_per_player_kobo);
    if v_charge > 0 then
      update wallets set balance_kobo = balance_kobo - v_charge, updated_at = now() where user_id = v_next.user_id;
      v_ref := 'GPY-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
      insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, game_id)
      values (v_next.user_id, 'game_payment', 'completed', -v_charge, v_balance - v_charge, v_ref, p_game_id);
    end if;
    if v_charge < v_game.price_per_player_kobo then v_status := 'pending_payment'; end if;
  end if;

  update game_participants set status = v_status, paid_kobo = v_charge,
    payment_deadline = case when v_status = 'pending_payment' then least(now() + interval '48 hours', lower(v_game.during) - interval '2 hours') else null end
   where id = v_next.id;
  if v_count + 1 >= v_game.capacity then update games set status = 'locked' where id = p_game_id; end if;
  perform refresh_game_minimum_status(p_game_id);
end;
$$;

revoke all on function promote_next_waitlisted(uuid) from public;
revoke all on function promote_next_waitlisted(uuid) from authenticated;
revoke all on function promote_next_waitlisted(uuid) from anon;

-- ----------------------------------------------- notification kinds -------
alter table user_notifications drop constraint user_notifications_kind_check;
alter table user_notifications add constraint user_notifications_kind_check
  check (kind in (
    'payment', 'waitlist_promoted', 'host_earnings', 'payout', 'game', 'system', 'booking',
    'reward_earned', 'tier_promoted', 'squad_game_scheduled', 'squad_invite_accepted', 'membership'
  ));
