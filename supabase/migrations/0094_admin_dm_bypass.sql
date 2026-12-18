-- Admins can open a direct-message thread with any player, bypassing the
-- shared-game eligibility rule (and the self-suspension check) that applies
-- to everyone else. Blocks still apply either way — an admin can't force a
-- thread open with someone who has blocked them.
create or replace function get_or_create_dm_thread(p_other_user_id uuid)
returns dm_threads
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_a    uuid;
  v_b    uuid;
  v_row  dm_threads%rowtype;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_other_user_id = v_user then
    raise exception 'cannot message yourself' using errcode = 'P0001';
  end if;
  if not is_admin() and exists (select 1 from profiles where id = v_user and suspended) then
    raise exception 'account suspended' using errcode = '42501';
  end if;

  v_a := least(v_user, p_other_user_id);
  v_b := greatest(v_user, p_other_user_id);

  select * into v_row from dm_threads where user_a = v_a and user_b = v_b;
  if found then
    return v_row;
  end if;

  if is_blocked_between(v_user, p_other_user_id) then
    raise exception 'cannot message this player' using errcode = 'P0001';
  end if;

  if not is_admin() then
    if exists (select 1 from profiles where id = p_other_user_id and suspended) then
      raise exception 'that account is suspended' using errcode = 'P0001';
    end if;

    -- Shared-game eligibility: both were real participants together at
    -- 'confirmed'/'played' (not 'pending_payment' — see migration header), or
    -- one hosted a game the other actually played in.
    if not (
      exists (
        select 1 from game_participants gp1
        join game_participants gp2 on gp1.game_id = gp2.game_id
        where gp1.user_id = v_a and gp2.user_id = v_b
          and gp1.status in ('confirmed', 'played') and gp2.status in ('confirmed', 'played')
      )
      or exists (
        select 1 from games g join game_participants gp on gp.game_id = g.id
        where ((g.host_id = v_a and gp.user_id = v_b) or (g.host_id = v_b and gp.user_id = v_a))
          and gp.status in ('confirmed', 'played')
      )
    ) then
      raise exception 'you can only message players you have shared a game with' using errcode = 'P0001';
    end if;
  end if;

  insert into dm_threads (user_a, user_b) values (v_a, v_b)
    on conflict (user_a, user_b) do nothing
    returning * into v_row;

  if not found then
    select * into v_row from dm_threads where user_a = v_a and user_b = v_b;
  end if;

  return v_row;
end;
$$;

grant execute on function get_or_create_dm_thread(uuid) to authenticated;
