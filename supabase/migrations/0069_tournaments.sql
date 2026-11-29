-- Tournament aggregates are private. The server's domain layer authorizes and
-- projects reads; clients cannot read access hashes, tickets or payment owners.
create table tournaments (
  id uuid primary key,
  organizer_id uuid not null references profiles(id),
  state jsonb not null,
  revision integer not null default 0,
  created_at timestamptz not null default now()
);
alter table tournaments enable row level security;
revoke all on tournaments from anon, authenticated;
grant all on tournaments to service_role;
alter table wallet_transactions add column tournament_id uuid references tournaments(id);

-- Compare-and-swap plus all ledger movements in ONE transaction. Concurrent
-- registrations/payments cannot oversell, lose updates or charge twice.
create function commit_tournament(p_id uuid, p_actor uuid, p_revision integer,
  p_state jsonb, p_transfers jsonb default '[]'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_revision integer; v_transfer jsonb; v_balance bigint; v_amount bigint; v_user uuid;
  v_old jsonb; v_entry jsonb; v_previous jsonb;
begin
  if not exists(select 1 from profiles where id=p_actor and not suspended) then
    raise exception 'Account unavailable';
  end if;
  select revision,state into v_revision,v_old from tournaments where id=p_id for update;
  if not found or v_revision <> p_revision then
    raise exception 'Tournament changed. Refresh and try again.';
  end if;
  -- Stable wallet lock order also prevents deadlocks with multi-player refunds.
  for v_user in select distinct (value->>'userId')::uuid from jsonb_array_elements(p_transfers) order by 1 loop
    insert into wallets(user_id) values(v_user) on conflict do nothing;
    perform 1 from wallets where user_id=v_user for update;
  end loop;
  for v_transfer in select value from jsonb_array_elements(p_transfers) loop
    v_user := (v_transfer->>'userId')::uuid;
    v_amount := (v_transfer->>'amount')::bigint;
    if v_amount < 0 and v_user <> p_actor then raise exception 'Cannot debit another player'; end if;
    update wallets set balance_kobo=balance_kobo+v_amount, updated_at=now()
      where user_id=v_user and balance_kobo+v_amount >= 0 returning balance_kobo into v_balance;
    if not found then raise exception 'Insufficient Tempo credit. Top up your wallet first.'; end if;
    insert into wallet_transactions(user_id,type,amount_kobo,balance_after_kobo,reference,tournament_id)
      values(v_user,(v_transfer->>'type')::wallet_txn_type,v_amount,v_balance,
        'TOURN-' || gen_random_uuid()::text,p_id);
  end loop;
  update tournaments set state=p_state, revision=revision+1 where id=p_id;
  for v_entry in select value from jsonb_array_elements(p_state->'entries') loop
    select value into v_previous from jsonb_array_elements(v_old->'entries') where value->>'userId'=v_entry->>'userId';
    if v_entry->>'ticket' is not null and v_previous->>'ticket' is distinct from v_entry->>'ticket' then
      insert into user_notifications(user_id,kind,title,body,href)
      values((v_entry->>'userId')::uuid,'payment','Your tournament ticket is ready',
        'Open your tournament to view your individual entry QR code.','/tournaments/' || p_id);
    end if;
    if v_entry->>'removedReason' is not null and v_previous->>'removedReason' is null then
      insert into user_notifications(user_id,kind,title,body,href)
      values((v_entry->>'userId')::uuid,'system','Tournament team membership updated',
        left(v_entry->>'removedReason',500),'/tournaments/' || p_id);
    end if;
  end loop;
end;
$$;
revoke all on function commit_tournament(uuid,uuid,integer,jsonb,jsonb) from public, anon, authenticated;
grant execute on function commit_tournament(uuid,uuid,integer,jsonb,jsonb) to service_role;

create table tournament_access_attempts (
  tournament_id uuid references tournaments(id) on delete cascade,
  user_id uuid references profiles(id) on delete cascade,
  attempts integer not null default 0,
  started_at timestamptz not null default now(),
  primary key(tournament_id,user_id)
);
alter table tournament_access_attempts enable row level security;
revoke all on tournament_access_attempts from anon, authenticated;
create function attempt_tournament_access(p_id uuid,p_user uuid) returns boolean
language plpgsql security definer set search_path=public as $$
declare v_attempts integer;
begin
  insert into tournament_access_attempts(tournament_id,user_id,attempts) values(p_id,p_user,1)
  on conflict(tournament_id,user_id) do update set
    attempts=case when tournament_access_attempts.started_at < now()-interval '15 minutes' then 1 else tournament_access_attempts.attempts+1 end,
    started_at=case when tournament_access_attempts.started_at < now()-interval '15 minutes' then now() else tournament_access_attempts.started_at end
  returning attempts into v_attempts;
  return v_attempts <= 5;
end;
$$;
revoke all on function attempt_tournament_access(uuid,uuid) from public,anon,authenticated;
grant execute on function attempt_tournament_access(uuid,uuid) to service_role;
