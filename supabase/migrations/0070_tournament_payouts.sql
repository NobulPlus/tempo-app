create or replace function request_host_payout(p_amount_kobo bigint)
returns host_payout_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_account host_bank_accounts%rowtype;
  v_balance bigint;
  v_earned bigint;
  v_reserved bigint;
  v_available bigint;
  v_reference text;
  v_local_date date := (now() at time zone 'Africa/Lagos')::date;
  v_scheduled_for date;
  v_request host_payout_requests%rowtype;
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_amount_kobo is null or p_amount_kobo < 100000 then raise exception 'minimum host payout is NGN 1,000' using errcode = 'P0001'; end if;
  if exists (select 1 from profiles where id = v_user and suspended) then raise exception 'account suspended' using errcode = '42501'; end if;

  select * into v_account from host_bank_accounts where user_id = v_user for update;
  if not found then raise exception 'add a bank account before requesting payout' using errcode = 'P0001'; end if;

  insert into wallets (user_id, balance_kobo) values (v_user, 0) on conflict (user_id) do nothing;
  select balance_kobo into v_balance from wallets where user_id = v_user for update;

  select coalesce(sum(amount_kobo), 0) into v_earned
    from wallet_transactions
   where user_id = v_user
     and status = 'completed'
     and type in ('host_reimbursement', 'host_game_earnings', 'tournament_earnings');
  select coalesce(sum(case
    when type = 'host_withdrawal' then -amount_kobo
    when type = 'host_withdrawal_reversal' then -amount_kobo
    else 0
  end), 0) into v_reserved
    from wallet_transactions
   where user_id = v_user
     and status = 'completed'
     and type in ('host_withdrawal', 'host_withdrawal_reversal');
  v_available := least(v_balance, greatest(0, v_earned - v_reserved));
  if p_amount_kobo > v_available then raise exception 'amount exceeds withdrawable host earnings' using errcode = 'P0001'; end if;

  -- Friday requests are queued for the following Friday. Thursday 23:59 WAT
  -- remains the cutoff for the upcoming weekly payout batch.
  v_scheduled_for := v_local_date + ((5 - extract(dow from v_local_date)::int + 7) % 7);
  if extract(dow from v_local_date)::int = 5 then v_scheduled_for := v_scheduled_for + 7; end if;

  v_reference := 'HWD-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));
  update wallets set balance_kobo = balance_kobo - p_amount_kobo, updated_at = now() where user_id = v_user;
  insert into wallet_transactions (user_id, type, status, amount_kobo, balance_after_kobo, reference)
  values (v_user, 'host_withdrawal', 'completed', -p_amount_kobo, v_balance - p_amount_kobo, v_reference);

  insert into host_payout_requests (
    user_id, bank_account_id, amount_kobo, scheduled_for, bank_name, account_name, account_number, reference
  ) values (
    v_user, v_account.id, p_amount_kobo, v_scheduled_for, v_account.bank_name, v_account.account_name, v_account.account_number, v_reference
  ) returning * into v_request;
  return v_request;
end;
$$;


