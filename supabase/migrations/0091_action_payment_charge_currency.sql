-- Players can now actually be charged in USD/GBP via Flutterwave (not just
-- shown a converted price) — see src/app/actions.ts's startExactPayment().
-- amount_kobo stays the untouched NGN source of truth that gets credited
-- into games/bookings/wallet; these two columns record what was actually
-- sent to Flutterwave for that specific charge, purely for initiating and
-- verifying the provider transaction.
alter table action_payment_intents
  add column charge_currency text not null default 'NGN'
    check (charge_currency in ('NGN', 'USD', 'GBP')),
  add column charge_amount_minor bigint not null default 0
    check (charge_amount_minor >= 0);

update action_payment_intents
   set charge_amount_minor = amount_kobo
 where charge_amount_minor = 0;
