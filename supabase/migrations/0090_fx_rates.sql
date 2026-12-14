-- Admin-set NGN exchange rates so players can view prices in USD/GBP. The
-- actual charge always stays in NGN (Korapay/Flutterwave both hardcode
-- "NGN" and every verify path rejects anything else) — this table only
-- feeds the display-layer conversion in src/lib/currency.ts. Rates are set
-- by hand, not pulled from a live API, so the admin can bake in their own
-- safety margin when entering a number.
create table if not exists fx_rates (
  currency    text primary key check (currency in ('USD', 'GBP')),
  rate_to_ngn numeric not null check (rate_to_ngn > 0),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references profiles(id)
);

-- Placeholder seed rates — an admin must set the real ones via the admin
-- currency screen before launch; these only exist so the table is never
-- empty (an absent row would otherwise silently fall back to NGN).
insert into fx_rates (currency, rate_to_ngn)
values ('USD', 1600), ('GBP', 2000)
on conflict (currency) do nothing;

alter table fx_rates enable row level security;

-- Prices must render for signed-out visitors browsing in USD/GBP too.
create policy fx_rates_read on fx_rates for select using (true);
-- No write policy: the table is only ever mutated through set_fx_rate().

create or replace function set_fx_rate(p_currency text, p_rate numeric)
returns fx_rates
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fx_rates%rowtype;
begin
  if not is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_currency not in ('USD', 'GBP') then
    raise exception 'unsupported currency' using errcode = 'P0001';
  end if;
  if p_rate <= 0 then
    raise exception 'rate must be positive' using errcode = 'P0001';
  end if;

  insert into fx_rates (currency, rate_to_ngn, updated_at, updated_by)
  values (p_currency, p_rate, now(), auth.uid())
  on conflict (currency) do update
    set rate_to_ngn = excluded.rate_to_ngn,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function set_fx_rate(text, numeric) from public, anon;
grant execute on function set_fx_rate(text, numeric) to authenticated;
