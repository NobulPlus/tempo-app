-- ============================================================================
-- 0081 (the fill-rate discount broadcast feature) was deliberately never
-- cherry-picked to production alongside 0083/0084/0085 — the broadcast
-- feature itself still isn't wanted there yet. But 0083's and 0084's full
-- function bodies were authored on top of a repo state that already had
-- 0081, so production's deployed complete_action_payment_legacy()
-- (card/bank join_game and game_balance payments) and host_game branch, plus
-- 0085's start_external_game_join(), all call effective_price_per_player_
-- kobo() and reference games.fill_broadcast_enabled — neither of which was
-- ever created there. A CREATE OR REPLACE FUNCTION doesn't validate column
-- or function references inside a plpgsql body at creation time, so this
-- shipped silently: every join_game/game_balance card payment's webhook has
-- been failing with a Postgres "does not exist" error since 0084 went live,
-- and every card-paid host_game (new game creation) has been failing the
-- same way. This is what actually happened to Eloka's and Tomi's payments —
-- genuinely successful at Korapay, rejected by our own webhook with a 500.
--
-- Fix: add just the schema effective_price_per_player_kobo() depends on,
-- and the function itself, with no discount ever actually active (percent
-- defaults to 0, expiry defaults to null, so this is a no-op price-wise —
-- identical to reading price_per_player_kobo directly) and no broadcast
-- machinery (tiers, cron list function, admin apply function) turned on.
-- Safe to run on staging too: 0081 already created all of this there, so
-- every clause below is a no-op given the "if not exists" guards and the
-- identical function body.
-- ============================================================================

alter table games add column if not exists discount_percent smallint not null default 0
  check (discount_percent between 0 and 100);
alter table games add column if not exists discount_expires_at timestamptz;
alter table games add column if not exists fill_broadcast_enabled boolean not null default true;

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
