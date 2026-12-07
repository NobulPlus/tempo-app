"use client";

import { useActionState } from "react";
import { removeGameParticipantAction, type ActionState } from "@/app/actions";
import { useActionToast } from "@/components/toast/use-action-toast";

const initial: ActionState = {};

export function RemovePlayerButton({
  gameId,
  slug,
  userId,
  playerName,
}: {
  gameId: string;
  slug: string;
  userId: string;
  playerName: string;
}) {
  const [state, formAction, pending] = useActionState(removeGameParticipantAction, initial);
  useActionToast(state);

  return (
    <details className="mt-1.5 text-[12px]">
      <summary className="cursor-pointer text-orange">Remove</summary>
      <form action={formAction} className="mt-1.5 space-y-1.5">
        <input type="hidden" name="gameId" value={gameId} />
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="userId" value={userId} />
        <label className="field-t block">
          Reason (shown to {playerName.split(" ")[0]})
          <input name="reason" required minLength={5} maxLength={500} />
        </label>
        <p className="text-ink-muted">Any payment is refunded to their wallet in full.</p>
        <button type="submit" className="btn-t btn-ghost-t !py-1.5 !text-[12px]" disabled={pending}>
          {pending ? "Removing…" : "Remove and refund"}
        </button>
      </form>
    </details>
  );
}
