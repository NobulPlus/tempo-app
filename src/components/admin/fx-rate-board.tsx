"use client";

import { useActionState } from "react";
import { setFxRateAction, type ActionState } from "@/app/actions";
import { useActionToast } from "@/components/toast/use-action-toast";
import type { FxRates } from "@/lib/currency";

const initial: ActionState = {};

export function FxRateBoard({ rates }: { rates: FxRates }) {
  return (
    <section className="mt-10 border-t border-glass-border pt-8">
      <div>
        <h2 className="text-[20px] font-bold">Display currency rates</h2>
        <p className="mt-1 text-[13.5px] text-ink-soft">
          Set by hand, not a live feed — bake in your own safety margin. Used
          to convert prices for display, and to work out exactly what a
          player&apos;s card is charged via Flutterwave in that currency.
          KoraPay still only accepts NGN, so Flutterwave becomes the only
          option once a player switches currency — keep that in mind if
          Flutterwave is ever disabled.
        </p>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <RateRow currency="USD" rate={rates.USD} />
        <RateRow currency="GBP" rate={rates.GBP} />
      </div>
    </section>
  );
}

function RateRow({ currency, rate }: { currency: "USD" | "GBP"; rate: number }) {
  const [state, action, pending] = useActionState(setFxRateAction, initial);
  useActionToast(state);

  return (
    <form action={action} className="card-t p-4">
      <input type="hidden" name="currency" value={currency} />
      <div className="text-[13px] font-semibold text-ink-soft">1 {currency} =</div>
      <div className="mt-2 flex gap-2">
        <input
          name="rate"
          type="number"
          step="0.01"
          min="0.01"
          defaultValue={rate}
          required
          className="input-t !py-2"
        />
        <button type="submit" disabled={pending} className="btn-t btn-primary-t !px-4 !py-2 !text-[12px]">
          {pending ? "Saving..." : "Save"}
        </button>
      </div>
      <div className="mt-1.5 text-[11.5px] text-ink-muted">Naira per {currency}</div>
    </form>
  );
}
