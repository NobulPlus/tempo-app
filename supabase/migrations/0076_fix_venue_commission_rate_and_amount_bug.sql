-- ============================================================================
-- Two fixes to the venue settlement ledger (0029_venue_settlement_ledger.sql):
--
-- 1. create_venue_settlement_for_slot() inserted venue_amount_kobo as the
--    FULL gross price, not gross minus the platform fee -- so every venue
--    settlement ever created has recorded the venue as owed 100% of the
--    booking while separately tracking a platform_fee_kobo that was never
--    actually subtracted anywhere. Confirmed no venue_payouts or
--    venue_payout_requests rows exist yet, so nothing has actually been
--    paid out on the wrong amount -- this corrects the bookkeeping before
--    the payout automation (0074/0075) ever runs for real.
-- 2. The platform fee on venue bookings/hosted games was 5% (0.05); the
--    real commission is 15%.
-- ============================================================================

create or replace function create_venue_settlement_for_slot(
  p_source venue_settlement_source,
  p_slot_id uuid,
  p_booking_id uuid,
  p_game_id uuid
)
returns venue_settlements
language plpgsql
security definer
set search_path = public
as $$
declare
  v_slot slots%rowtype;
  v_venue venues%rowtype;
  v_fee bigint;
  v_settlement venue_settlements%rowtype;
begin
  select * into v_slot from slots where id = p_slot_id;
  if not found then
    raise exception 'slot not found' using errcode = 'P0002';
  end if;

  select v.* into v_venue
    from pitches p
    join venues v on v.id = p.venue_id
   where p.id = v_slot.pitch_id;

  if not found then
    raise exception 'venue not found' using errcode = 'P0002';
  end if;

  v_fee := round(v_slot.price_kobo * 0.15);

  insert into venue_settlements (
    venue_id, owner_id, source, booking_id, game_id, slot_id,
    gross_kobo, platform_fee_kobo, venue_amount_kobo, available_at
  ) values (
    v_venue.id, v_venue.owner_id, p_source, p_booking_id, p_game_id, p_slot_id,
    v_slot.price_kobo, v_fee, v_slot.price_kobo - v_fee, upper(v_slot.during) + interval '24 hours'
  )
  returning * into v_settlement;

  return v_settlement;
end;
$$;

revoke all on function create_venue_settlement_for_slot(venue_settlement_source, uuid, uuid, uuid) from public;
revoke all on function create_venue_settlement_for_slot(venue_settlement_source, uuid, uuid, uuid) from authenticated;
revoke all on function create_venue_settlement_for_slot(venue_settlement_source, uuid, uuid, uuid) from anon;

-- Backfill: every existing settlement is still 'pending' or 'cancelled' (no
-- payout has ever been generated or paid), so correct them to the real 15%
-- rate and the fixed gross-minus-fee amount rather than leaving stale 5%
-- bookkeeping sitting in the ledger.
update venue_settlements
   set platform_fee_kobo = round(gross_kobo * 0.15),
       venue_amount_kobo = gross_kobo - round(gross_kobo * 0.15),
       updated_at = now()
 where status in ('pending', 'cancelled');
