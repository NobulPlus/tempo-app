-- Fix 0074: sum(bigint) returns numeric in Postgres, which doesn't match
-- the function's declared `returns table (venue_id uuid, amount_kobo bigint)`
-- — caught immediately by a smoke test against staging
-- ("structure of query does not match function result type").

create or replace function list_venues_eligible_for_payout_request(p_min_kobo bigint default 100000)
returns table (venue_id uuid, amount_kobo bigint)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  select vs.venue_id, sum(vs.venue_amount_kobo)::bigint
    from venue_settlements vs
    join venue_bank_accounts vb on vb.venue_id = vs.venue_id
   where vs.status = 'pending'
     and vs.available_at <= now()
   group by vs.venue_id
  having sum(vs.venue_amount_kobo) >= p_min_kobo;
end;
$$;
