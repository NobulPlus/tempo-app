-- Lets a game's host remove a single confirmed/pending/waitlisted player from
-- the roster -- distinct from cancel_game_with_summary() (the whole session)
-- and leave_game() (self-removal). Host-initiated, so the refund is always
-- full and unconditional, unlike leave_game()'s 6-hour-before-kickoff cutoff
-- (the player didn't choose to drop out, so they shouldn't eat a late fee).
create or replace function remove_game_participant(
  p_game_id uuid,
  p_user_id uuid,
  p_reason text
)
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
  if length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'give a reason for the player' using errcode = 'P0001';
  end if;

  select * into v_game from games where id = p_game_id for update;
  if not found then
    raise exception 'game not found' using errcode = 'P0002';
  end if;
  if v_game.host_id <> v_user and not is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if v_game.status = 'cancelled' then
    raise exception 'game is already cancelled' using errcode = 'P0001';
  end if;
  if p_user_id = v_game.host_id then
    raise exception 'the host cannot remove themselves -- cancel the game instead' using errcode = 'P0001';
  end if;

  select * into v_row from game_participants
   where game_id = p_game_id and user_id = p_user_id and status <> 'withdrawn'
   for update;
  if not found then
    raise exception 'that player is not on this roster' using errcode = 'P0002';
  end if;

  update game_participants
     set status = 'withdrawn', payment_deadline = null
   where id = v_row.id;

  if v_row.paid_kobo > 0 then
    insert into wallets (user_id, balance_kobo) values (p_user_id, 0)
      on conflict (user_id) do nothing;

    update wallets set balance_kobo = balance_kobo + v_row.paid_kobo, updated_at = now()
      where user_id = p_user_id
      returning balance_kobo into v_balance;

    v_ref := 'GRF-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));

    insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference, game_id)
    values (p_user_id, 'game_refund', 'completed', v_row.paid_kobo, v_balance, v_ref, p_game_id);
  end if;

  insert into user_notifications (user_id, kind, title, body, href)
  values (
    p_user_id,
    'game',
    'Removed from a game',
    'The host removed you from "' || v_game.title || '": ' || btrim(p_reason) ||
      case when v_row.paid_kobo > 0 then '. Your payment was refunded to your Tempo wallet.' else '.' end,
    '/games/' || v_game.slug
  );

  perform promote_next_waitlisted(p_game_id);
  perform refresh_game_minimum_status(p_game_id);
end;
$$;

revoke all on function remove_game_participant(uuid, uuid, text) from public, anon;
grant execute on function remove_game_participant(uuid, uuid, text) to authenticated;
