"use client";

import { useActionState } from "react";
import { saveVenueBankAccountAction, type ActionState } from "@/app/actions";
import { useActionToast } from "@/components/toast/use-action-toast";
import { formatNaira } from "@/lib/format";
import type { VenueBankAccount, VenuePayoutRequest } from "@/lib/types";

const initial: ActionState = {};

export function VenuePayoutPanel({
  venueId,
  bankAccount,
  requests,
  pendingKobo,
}: {
  venueId: string;
  bankAccount: VenueBankAccount | null;
  requests: VenuePayoutRequest[];
  pendingKobo: number;
}) {
  const [bankState, bankAction, bankPending] = useActionState(saveVenueBankAccountAction, initial);
  useActionToast(bankState);

  return (
    <section className="mt-8 border-t border-glass-border pt-8">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-[18px] font-bold">Payouts</h2>
          <p className="mt-1 text-[13.5px] leading-relaxed text-ink-soft">
            Earnings from bookings and hosted games on this venue, swept into a payout automatically once
            the 24-hour hold clears — no need to request anything yourself.
          </p>
        </div>
        <div className="text-left sm:text-right">
          <div className="text-[12px] text-ink-muted">Pending</div>
          <div className="text-[20px] font-extrabold text-green">{formatNaira(pendingKobo)}</div>
        </div>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <form action={bankAction} className="card-t space-y-3 p-5">
          <input type="hidden" name="venueId" value={venueId} />
          <div>
            <h3 className="text-[15px] font-bold">Bank account</h3>
            <p className="mt-1 text-[12.5px] text-ink-muted">Used only for this venue&apos;s payouts.</p>
          </div>
          <input name="bankName" required defaultValue={bankAccount?.bankName ?? ""} placeholder="Bank name" className="input-t" />
          <input name="accountName" required defaultValue={bankAccount?.accountName ?? ""} placeholder="Account holder name" className="input-t" />
          <input
            name="accountNumber"
            required
            inputMode="numeric"
            pattern="[0-9]{10}"
            maxLength={10}
            defaultValue={bankAccount?.accountNumber ?? ""}
            placeholder="10-digit account number"
            className="input-t"
          />
          {bankState.error && <p className="text-[12.5px] text-red-400">{bankState.error}</p>}
          <button type="submit" disabled={bankPending} className="btn-t btn-ghost-t w-full">
            {bankPending ? "Saving..." : bankAccount ? "Update bank details" : "Save bank details"}
          </button>
        </form>

        <div className="card-t p-5">
          <h3 className="text-[15px] font-bold">Payout history</h3>
          {requests.length === 0 ? (
            <p className="mt-3 text-[13px] text-ink-soft">
              {bankAccount
                ? "No payouts yet — once your pending balance clears its 24-hour hold, it's included automatically."
                : "Save a bank account above so a payout can be sent once one is due."}
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {requests.map((request) => (
                <li key={request.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-glass-border pt-3 text-[13px] first:border-t-0 first:pt-0">
                  <span className="font-bold text-green">{formatNaira(request.amountKobo)}</span>
                  <span className="text-ink-soft">{maskAccount(request.accountNumber)}</span>
                  <span className="ml-auto font-semibold capitalize text-ink">{statusLabel(request.status)}</span>
                  <span className="w-full text-[12px] text-ink-muted">
                    {request.status === "requested"
                      ? "Awaiting bank transfer"
                      : request.transferReference
                        ? `Transfer: ${request.transferReference}`
                        : request.adminNote ?? ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

function maskAccount(number: string) {
  return `••••••${number.slice(-4)}`;
}

function statusLabel(status: VenuePayoutRequest["status"]) {
  if (status === "requested") return "Queued";
  return status;
}
