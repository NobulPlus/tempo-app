-- Venue payout automation. The settlement ledger (0029_venue_settlement_ledger.sql)
-- already records what's owed to a venue on every booking/hosted game, but
-- nothing in the app ever read it or paid it out — no bank account storage,
-- no UI, no automation. This wires it up, mirroring the existing host payout
-- pattern (0040/0041) almost exactly, with one deliberate difference: there
-- is no owner-initiated "request payout" button. A weekly cron is the only
-- trigger that sweeps eligible settlements into a payout request; an admin
-- still reviews it from /admin/finance and executes the actual bank transfer
-- manually, same as host payouts do today (no provider transfer API exists
-- anywhere in this codebase).

alter type venue_settlement_status add value if not exists 'requested';

create table venue_bank_accounts (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null unique references venues(id) on delete cascade,
  bank_name text not null check (char_length(trim(bank_name)) between 2 and 100),
  account_name text not null check (char_length(trim(account_name)) between 2 and 120),
  account_number text not null check (account_number ~ '^[0-9]{10}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table venue_payout_requests (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venues(id) on delete restrict,
  owner_id uuid references profiles(id) on delete set null,
  bank_account_id uuid not null references venue_bank_accounts(id) on delete restrict,
  amount_kobo bigint not null check (amount_kobo >= 100000),
  status text not null default 'requested'
    check (status in ('requested', 'paid', 'rejected')),
  bank_name text not null,
  account_name text not null,
  account_number text not null,
  reference text unique not null,
  transfer_reference text,
  admin_note text,
  requested_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references profiles(id) on delete set null
);

create index venue_payout_requests_status_idx on venue_payout_requests (status, requested_at);
create index venue_payout_requests_venue_idx on venue_payout_requests (venue_id, requested_at desc);

-- Ties the specific settlements swept into a request, so a later sweep can't
-- re-claim them and a rejection can cleanly put them back.
alter table venue_settlements add column if not exists payout_request_id uuid references venue_payout_requests(id) on delete set null;

alter table venue_bank_accounts enable row level security;
alter table venue_payout_requests enable row level security;

create policy venue_bank_accounts_read_owner_admin on venue_bank_accounts
  for select using (
    is_admin()
    or exists (
      select 1 from venues v
       where v.id = venue_bank_accounts.venue_id
         and v.owner_id = auth.uid()
    )
  );

create policy venue_payout_requests_read_owner_admin on venue_payout_requests
  for select using (
    is_admin()
    or exists (
      select 1 from venues v
       where v.id = venue_payout_requests.venue_id
         and v.owner_id = auth.uid()
    )
  );

create or replace function set_venue_bank_account(
  p_venue_id uuid,
  p_bank_name text,
  p_account_name text,
  p_account_number text
)
returns venue_bank_accounts
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_account venue_bank_accounts%rowtype;
  v_number text := regexp_replace(coalesce(p_account_number, ''), '\s+', '', 'g');
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not exists (select 1 from venues where id = p_venue_id and owner_id = v_user) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if char_length(trim(coalesce(p_bank_name, ''))) < 2
     or char_length(trim(coalesce(p_account_name, ''))) < 2
     or v_number !~ '^[0-9]{10}$' then
    raise exception 'enter a valid Nigerian bank account' using errcode = 'P0001';
  end if;

  insert into venue_bank_accounts (venue_id, bank_name, account_name, account_number)
  values (p_venue_id, trim(p_bank_name), trim(p_account_name), v_number)
  on conflict (venue_id) do update
    set bank_name = excluded.bank_name,
        account_name = excluded.account_name,
        account_number = excluded.account_number,
        updated_at = now()
  returning * into v_account;
  return v_account;
end;
$$;

grant execute on function set_venue_bank_account(uuid, text, text, text) to authenticated;

-- Cron-only. Finds every venue with a bank account on file and at least
-- p_min_kobo of pending, past-hold settlements, so the cron route knows
-- which venues to sweep without needing to lock anything itself.
create or replace function list_venues_eligible_for_payout_request(p_min_kobo bigint default 100000)
returns table (venue_id uuid, amount_kobo bigint)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  select vs.venue_id, sum(vs.venue_amount_kobo)
    from venue_settlements vs
    join venue_bank_accounts vb on vb.venue_id = vs.venue_id
   where vs.status = 'pending'
     and vs.available_at <= now()
   group by vs.venue_id
  having sum(vs.venue_amount_kobo) >= p_min_kobo;
end;
$$;

revoke all on function list_venues_eligible_for_payout_request(bigint) from public, authenticated, anon;
grant execute on function list_venues_eligible_for_payout_request(bigint) to service_role;

-- Cron-only. No auth.uid() ownership check — the caller is the trusted
-- backend (service role), not the venue owner. Sweeps every pending,
-- past-hold settlement for this venue into one new payout request.
create or replace function admin_create_venue_payout_request(p_venue_id uuid)
returns venue_payout_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_venue venues%rowtype;
  v_account venue_bank_accounts%rowtype;
  v_amount bigint;
  v_settlement_ids uuid[];
  v_reference text;
  v_request venue_payout_requests%rowtype;
begin
  select * into v_venue from venues where id = p_venue_id for update;
  if not found then raise exception 'venue not found' using errcode = 'P0002'; end if;

  select * into v_account from venue_bank_accounts where venue_id = p_venue_id for update;
  if not found then raise exception 'venue has no bank account on file' using errcode = 'P0001'; end if;

  select coalesce(array_agg(id), '{}'::uuid[]), coalesce(sum(venue_amount_kobo), 0)
    into v_settlement_ids, v_amount
    from (
      select id, venue_amount_kobo
        from venue_settlements
       where venue_id = p_venue_id
         and status = 'pending'
         and available_at <= now()
       for update
    ) payable;

  if v_amount < 100000 then
    raise exception 'no payable venue settlements are available' using errcode = 'P0001';
  end if;

  v_reference := 'VPR-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));

  insert into venue_payout_requests (
    venue_id, owner_id, bank_account_id, amount_kobo, bank_name, account_name, account_number, reference
  ) values (
    p_venue_id, v_venue.owner_id, v_account.id, v_amount,
    v_account.bank_name, v_account.account_name, v_account.account_number, v_reference
  ) returning * into v_request;

  update venue_settlements
     set status = 'requested',
         payout_request_id = v_request.id,
         updated_at = now()
   where id = any(v_settlement_ids);

  return v_request;
end;
$$;

revoke all on function admin_create_venue_payout_request(uuid) from public, authenticated, anon;
grant execute on function admin_create_venue_payout_request(uuid) to service_role;

create or replace function admin_complete_venue_payout(
  p_request_id uuid,
  p_transfer_reference text default null,
  p_note text default null
)
returns venue_payout_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin uuid := auth.uid();
  v_request venue_payout_requests%rowtype;
  v_payout venue_payouts%rowtype;
begin
  if v_admin is null or not is_admin() then raise exception 'not authorized' using errcode = '42501'; end if;
  select * into v_request from venue_payout_requests where id = p_request_id for update;
  if not found then raise exception 'payout request not found' using errcode = 'P0002'; end if;
  if v_request.status <> 'requested' then raise exception 'payout request has already been reviewed' using errcode = 'P0001'; end if;
  if nullif(trim(coalesce(p_transfer_reference, '')), '') is null then
    raise exception 'enter the bank transfer reference' using errcode = 'P0001';
  end if;

  insert into venue_payouts (venue_id, owner_id, amount_kobo, reference, created_by)
  values (v_request.venue_id, v_request.owner_id, v_request.amount_kobo, v_request.reference, v_admin)
  returning * into v_payout;

  update venue_settlements
     set status = 'paid',
         payout_id = v_payout.id,
         paid_at = v_payout.paid_at,
         updated_at = now()
   where payout_request_id = v_request.id;

  update venue_payout_requests
     set status = 'paid',
         transfer_reference = trim(p_transfer_reference),
         admin_note = nullif(trim(coalesce(p_note, '')), ''),
         reviewed_at = now(),
         reviewed_by = v_admin
   where id = v_request.id
   returning * into v_request;

  return v_request;
end;
$$;

create or replace function admin_reject_venue_payout(p_request_id uuid, p_note text)
returns venue_payout_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin uuid := auth.uid();
  v_request venue_payout_requests%rowtype;
begin
  if v_admin is null or not is_admin() then raise exception 'not authorized' using errcode = '42501'; end if;
  if nullif(trim(coalesce(p_note, '')), '') is null then
    raise exception 'add a reason before rejecting payout' using errcode = 'P0001';
  end if;
  select * into v_request from venue_payout_requests where id = p_request_id for update;
  if not found then raise exception 'payout request not found' using errcode = 'P0002'; end if;
  if v_request.status <> 'requested' then raise exception 'payout request has already been reviewed' using errcode = 'P0001'; end if;

  update venue_settlements
     set status = 'pending',
         payout_request_id = null,
         updated_at = now()
   where payout_request_id = v_request.id;

  update venue_payout_requests
     set status = 'rejected',
         admin_note = trim(p_note),
         reviewed_at = now(),
         reviewed_by = v_admin
   where id = v_request.id
   returning * into v_request;

  return v_request;
end;
$$;

grant execute on function admin_complete_venue_payout(uuid, text, text) to authenticated;
grant execute on function admin_reject_venue_payout(uuid, text) to authenticated;
