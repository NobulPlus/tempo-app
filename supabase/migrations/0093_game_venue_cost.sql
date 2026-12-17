-- Off-platform hosted games (pitch_id is null — host-arranged venue) had no
-- way to record what the host actually pays the real-world venue, so
-- games.host_pitch_cost_kobo stayed permanently 0 for them even though it
-- already drives settle_game_host_reimbursement's profit math exactly right
-- (profit = collected - host_pitch_cost_kobo, 25% of that to Tempo per
-- 0083_off_platform_host_commission.sql). This lets the host (or admin)
-- set it directly.

create or replace function set_game_venue_cost(p_game_id uuid, p_amount_kobo bigint)
returns games
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_game games%rowtype;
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
  if v_game.pitch_id is not null then
    raise exception 'this game is tied to a Tempo pitch booking, its cost is tracked automatically' using errcode = 'P0001';
  end if;
  if p_amount_kobo < 0 or p_amount_kobo > 1000000000 then
    raise exception 'enter a realistic amount' using errcode = 'P0001';
  end if;

  update games set host_pitch_cost_kobo = p_amount_kobo
    where id = p_game_id
    returning * into v_game;

  return v_game;
end;
$$;

grant execute on function set_game_venue_cost(uuid, bigint) to authenticated;
