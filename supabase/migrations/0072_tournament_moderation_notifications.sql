-- Extends commit_tournament's existing diff-based notifications (ticket-ready,
-- removed-from-team, invited) with two more cases that app code can't see from
-- the entries/teamInvites diff alone: a tournament going live, and any refund
-- or organiser-earnings transfer. The latter two reuse the loop already
-- walking p_transfers to post wallets, instead of re-deriving them from state.
create or replace function commit_tournament(p_id uuid, p_actor uuid, p_revision integer,
  p_state jsonb, p_transfers jsonb default '[]'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_revision integer; v_transfer jsonb; v_balance bigint; v_amount bigint; v_user uuid;
  v_old jsonb; v_entry jsonb; v_previous jsonb; v_naira text;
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
    v_naira := '₦' || to_char(abs(v_amount)/100, 'FM999,999,990');
    if v_transfer->>'type' = 'tournament_refund' then
      insert into user_notifications(user_id,kind,title,body,href)
      values(v_user,'payment','Tournament payment refunded',
        v_naira || ' was refunded to your wallet.','/tournaments/' || p_id);
    elsif v_transfer->>'type' = 'tournament_earnings' then
      insert into user_notifications(user_id,kind,title,body,href)
      values(v_user,'host_earnings','Tournament earnings settled',
        v_naira || ' from ticket sales was added to your wallet.','/tournaments/' || p_id);
    end if;
  end loop;
  update tournaments set state=p_state, revision=revision+1 where id=p_id;
  if p_state->>'status' = 'live' and v_old->>'status' is distinct from 'live' then
    for v_entry in select value from jsonb_array_elements(coalesce(p_state->'entries','[]'::jsonb)) loop
      if v_entry->>'removedReason' is null then
        insert into user_notifications(user_id,kind,title,body,href)
        values((v_entry->>'userId')::uuid,'system','Your tournament is live',
          'Registration is closed and fixtures are out — check when you play.','/tournaments/' || p_id);
      end if;
    end loop;
  end if;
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
  for v_entry in select value from jsonb_array_elements(coalesce(p_state->'teamInvites','[]'::jsonb)) loop
    if not exists (
      select 1 from jsonb_array_elements(coalesce(v_old->'teamInvites','[]'::jsonb)) old_invite
       where old_invite.value->>'teamId' = v_entry->>'teamId' and old_invite.value->>'userId' = v_entry->>'userId'
    ) then
      insert into user_notifications(user_id,kind,title,body,href)
      values((v_entry->>'userId')::uuid,'system','You''ve been invited to a tournament team',
        'Accept or decline the invite to join the roster.','/tournaments/' || p_id);
    end if;
  end loop;
end;
$$;
