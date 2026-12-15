-- Lets a host move a published game to a different open slot at the same
-- pitch without disturbing anyone already joined/paid — no re-payment, no
-- re-joining. Every confirmed/pending_payment/waitlisted player (other than
-- the host) gets an email with the new time and a time-boxed opt-out for a
-- full refund, since they didn't choose the new time themselves. Scoped to
-- platform-managed games only (not is_existing_session) — those aren't tied
-- to a real `slots` row, same split cancel_game_with_summary already makes.

alter table games
  add column if not exists rescheduled_from_starts_at timestamptz,
  add column if not exists reschedule_opt_out_deadline timestamptz;

create table if not exists game_reschedule_notices (
  id uuid primary key default uuid_generate_v4(),
  game_id uuid not null references games(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  old_starts_at timestamptz not null,
  new_starts_at timestamptz not null,
  created_at timestamptz not null default now(),
  notified_at timestamptz,

  unique (game_id, user_id)
);

create index if not exists game_reschedule_notices_pending_idx
  on game_reschedule_notices (game_id) where notified_at is null;

alter table game_reschedule_notices enable row level security;

create or replace function reschedule_game(p_game_id uuid, p_new_slot_id uuid)
returns games
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_game games%rowtype;
  v_new_slot slots%rowtype;
  v_opt_out_deadline timestamptz;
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
  if v_game.status not in ('open', 'locked') or lower(v_game.during) <= now() then
    raise exception 'game cannot be rescheduled' using errcode = 'P0001';
  end if;
  if coalesce(v_game.is_existing_session, false) then
    raise exception 'existing sessions are not tied to a Tempo slot and cannot be rescheduled here' using errcode = 'P0001';
  end if;

  select * into v_new_slot from slots where id = p_new_slot_id for update;
  if not found then
    raise exception 'slot not found' using errcode = 'P0002';
  end if;
  if v_new_slot.status <> 'open' then
    raise exception 'that slot is no longer available' using errcode = 'P0001';
  end if;
  if v_new_slot.pitch_id <> v_game.pitch_id then
    raise exception 'the new slot must be at the same pitch' using errcode = 'P0001';
  end if;
  if lower(v_new_slot.during) <= now() then
    raise exception 'that time has already passed' using errcode = 'P0001';
  end if;

  update slots set status = 'open' where pitch_id = v_game.pitch_id and during = v_game.during and status = 'booked';
  update slots set status = 'booked' where id = p_new_slot_id;

  v_opt_out_deadline := greatest(now(), least(now() + interval '24 hours', lower(v_new_slot.during) - interval '6 hours'));

  update games
     set during = v_new_slot.during,
         rescheduled_from_starts_at = lower(v_game.during),
         reschedule_opt_out_deadline = v_opt_out_deadline,
         minimum_decision_deadline = case
           when minimum_decision_status = 'pending'
             then greatest(now(), lower(v_new_slot.during) - interval '6 hours')
           else minimum_decision_deadline
         end
   where id = p_game_id
   returning * into v_game;

  insert into game_reschedule_notices (game_id, user_id, old_starts_at, new_starts_at)
  select p_game_id, gp.user_id, v_game.rescheduled_from_starts_at, lower(v_game.during)
    from game_participants gp
   where gp.game_id = p_game_id
     and gp.status in ('confirmed', 'pending_payment', 'waitlist')
     and gp.user_id <> v_game.host_id
  on conflict (game_id, user_id) do update
    set old_starts_at = excluded.old_starts_at,
        new_starts_at = excluded.new_starts_at,
        notified_at = null;

  return v_game;
end;
$$;

grant execute on function reschedule_game(uuid, uuid) to authenticated;

create or replace function opt_out_of_rescheduled_game(p_game_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_game games%rowtype;
  v_row game_participants%rowtype;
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
  if v_game.reschedule_opt_out_deadline is null or now() > v_game.reschedule_opt_out_deadline then
    raise exception 'the opt-out window for this reschedule has passed' using errcode = 'P0001';
  end if;

  select * into v_row from game_participants
    where game_id = p_game_id and user_id = v_user and status <> 'withdrawn'
    for update;
  if not found then
    raise exception 'not a participant in this game' using errcode = 'P0001';
  end if;
  if v_row.status not in ('confirmed', 'pending_payment') then
    raise exception 'not eligible to opt out' using errcode = 'P0001';
  end if;

  update game_participants set status = 'withdrawn', payment_deadline = null where id = v_row.id;

  if v_row.paid_kobo > 0 then
    insert into wallets (user_id, balance_kobo) values (v_user, 0)
      on conflict (user_id) do nothing;

    update wallets set balance_kobo = balance_kobo + v_row.paid_kobo, updated_at = now()
      where user_id = v_user
      returning balance_kobo into v_balance;

    v_ref := 'GRF-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));

    insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, game_id)
    values (v_user, 'game_refund', 'completed', v_row.paid_kobo, v_balance, v_ref, p_game_id);
  end if;

  perform promote_next_waitlisted(p_game_id);
  perform refresh_game_minimum_status(p_game_id);
end;
$$;

grant execute on function opt_out_of_rescheduled_game(uuid) to authenticated;
