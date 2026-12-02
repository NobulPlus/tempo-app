"use client";

import { useActionState } from "react";
import { claimMembershipCreditAction, type ActionState } from "@/app/actions";
import { useActionToast } from "@/components/toast/use-action-toast";

const initial: ActionState = {};

export function ClaimCreditButton() {
  const [state, action, pending] = useActionState(claimMembershipCreditAction, initial);
  useActionToast(state);

  return (
    <form action={action}>
      <button type="submit" disabled={pending} className="btn-t btn-ghost-t w-full">
        {pending ? "Claiming…" : "Claim this month's free off-peak credit (₦25,000)"}
      </button>
    </form>
  );
}
