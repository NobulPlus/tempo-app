"use client";

import { useActionState, useState } from "react";
import { purchaseMembershipAction, type ActionState } from "@/app/actions";
import { useActionToast } from "@/components/toast/use-action-toast";

const initial: ActionState = {};
type PaymentProvider = "korapay" | "flutterwave";

export function MembershipPurchaseForm({
  plan,
  label,
  providers,
}: {
  plan: "player" | "host";
  label: string;
  providers: Record<PaymentProvider, boolean>;
}) {
  const [state, action, pending] = useActionState(purchaseMembershipAction, initial);
  useActionToast(state);
  const availableProviders = (Object.entries(providers) as [PaymentProvider, boolean][])
    .filter(([, configured]) => configured)
    .map(([provider]) => provider);
  const [provider, setProvider] = useState<PaymentProvider>(availableProviders[0] ?? "korapay");
  const hasProvider = availableProviders.length > 0;

  return (
    <form action={action}>
      {availableProviders.length > 1 && (
        <div className="mb-3 flex gap-2">
          {availableProviders.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setProvider(p)}
              aria-pressed={provider === p}
              className={`rounded-full border px-3 py-1.5 text-[12px] font-semibold capitalize transition ${
                provider === p
                  ? "border-green/50 bg-green/12 text-green"
                  : "border-glass-border text-ink-muted hover:text-ink"
              }`}
            >
              {p}
            </button>
          ))}
        </div>
      )}
      {!hasProvider && (
        <p className="mb-3 rounded-lg border border-orange/30 bg-orange/10 px-3 py-2 text-[12.5px] text-orange">
          No payment channel is configured yet.
        </p>
      )}
      <input type="hidden" name="plan" value={plan} />
      <input type="hidden" name="provider" value={provider} />
      <button type="submit" disabled={pending || !hasProvider} className="btn-t btn-green-t w-full">
        {pending ? "Starting…" : label}
      </button>
    </form>
  );
}
