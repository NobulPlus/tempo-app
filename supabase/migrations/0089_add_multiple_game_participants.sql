-- Lets the caller add several players in one submit instead of repeating the
-- whole flow per person ("if I add 4 people, I pay for all 4" should be one
-- action, not four). Replaces the single-target add_game_participant(uuid,
-- uuid) with an array-based version: all-or-nothing (one insufficient-
-- balance, capacity, or invalid-player error rolls back the whole batch,
-- rather than leaving a partially-added group that's confusing to unwind),
-- one wallet debit for the batch total instead of one per person.
drop function if exists add_game_participant(uuid, uuid);

create or replace function add_game_participants(
  p_game_id uuid,
  p_target_user_ids uuid[]
)
returns setof game_participants
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_game games%rowtype;
  v_price bigint;
  v_balance bigint;
  v_count int;
  v_total bigint;
  v_n int;
  v_target uuid;
  v_row game_participants%rowtype;
  v_ref text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if exists (select 1 from profiles where id = v_user and suspended) then
    raise exception 'account suspended' using errcode = '42501';
  end if;

  v_n := coalesce(array_length(p_target_user_ids, 1), 0);
  if v_n = 0 then
    raise exception 'pick at least one player' using errcode = 'P0001';
  end if;
  if v_n > 20 then
    raise exception 'add players in smaller batches' using errcode = 'P0001';
  end if;
  if v_n <> (select count(distinct x) from unnest(p_target_user_ids) x) then
    raise exception 'the same player was picked twice' using errcode = 'P0001';
  end if;

  select * into v_game from games where id = p_game_id for update;
  if not found then
    raise exception 'game not found' using errcode = 'P0002';
  end if;
  if v_game.status not in ('open', 'locked') then
    raise exception 'game is not open' using errcode = 'P0001';
  end if;
  if lower(v_game.during) <= now() then
    raise exception 'game has already started' using errcode = 'P0001';
  end if;

  if v_user <> v_game.host_id and not is_admin() and not exists (
    select 1 from game_participants
     where game_id = p_game_id and user_id = v_user and status in ('confirmed', 'pending_payment')
  ) then
    raise exception 'join this game yourself before adding others' using errcode = '42501';
  end if;

  foreach v_target in array p_target_user_ids loop
    if v_target = v_user then
      raise exception 'you cannot add yourself' using errcode = 'P0001';
    end if;
    if not exists (select 1 from profiles where id = v_target) then
      raise exception 'player not found' using errcode = 'P0002';
    end if;
    if exists (select 1 from profiles where id = v_target and suspended) then
      raise exception 'that player''s account is suspended' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from game_participants
       where game_id = p_game_id and user_id = v_target and status <> 'withdrawn'
    ) then
      raise exception 'that player is already on this roster' using errcode = 'P0001';
    end if;
  end loop;

  select coalesce(v_game.preconfirmed_player_count, 0) + count(*) into v_count
    from game_participants where game_id = p_game_id and status in ('confirmed', 'pending_payment');
  if v_count + v_n > v_game.capacity then
    raise exception 'not enough spots left (only % available)', greatest(0, v_game.capacity - v_count) using errcode = 'P0001';
  end if;

  v_price := effective_price_per_player_kobo(v_game);
  v_total := v_price * v_n;

  if v_total > 0 then
    insert into wallets (user_id, balance_kobo) values (v_user, 0) on conflict (user_id) do nothing;
    select balance_kobo into v_balance from wallets where user_id = v_user for update;
    if v_balance < v_total then
      raise exception 'insufficient wallet balance:%', (v_total - v_balance) using errcode = 'P0001';
    end if;

    update wallets set balance_kobo = balance_kobo - v_total, updated_at = now() where user_id = v_user;

    v_ref := 'GAD-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, game_id)
    values (v_user, 'game_payment', 'completed', -v_total, v_balance - v_total, v_ref, p_game_id);
  end if;

  foreach v_target in array p_target_user_ids loop
    insert into game_participants (game_id, user_id, status, paid_kobo, payment_deadline)
    values (p_game_id, v_target, 'confirmed', v_price, null)
    on conflict (game_id, user_id) do update
      set status = case when game_participants.status = 'withdrawn' then excluded.status else game_participants.status end,
          paid_kobo = case when game_participants.status = 'withdrawn' then excluded.paid_kobo else game_participants.paid_kobo end,
          payment_deadline = case when game_participants.status = 'withdrawn' then excluded.payment_deadline else game_participants.payment_deadline end
    returning * into v_row;

    insert into user_notifications (user_id, kind, title, body, href)
    select
      v_target,
      'game',
      'Added to a game',
      coalesce(p.full_name, 'A player') || ' added you to "' || v_game.title || '" and paid for your spot.',
      '/games/' || v_game.slug
    from profiles p where p.id = v_user;

    return next v_row;
  end loop;

  if v_count + v_n >= v_game.capacity then
    update games set status = 'locked' where id = p_game_id;
  end if;
  perform refresh_game_minimum_status(p_game_id);

  return;
end;
$$;

revoke all on function add_game_participants(uuid, uuid[]) from public, anon;
grant execute on function add_game_participants(uuid, uuid[]) to authenticated;
