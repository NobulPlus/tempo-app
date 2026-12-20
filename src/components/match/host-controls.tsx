"use client";

import { useActionState, useEffect, useState } from "react";
import {
  decideGameMinimumAction,
  settleGameHostReimbursementAction,
  setGameVenueCostAction,
  type ActionState,
} from "@/app/actions";
import { formatNaira } from "@/lib/format";
import { ShieldIcon, CheckIcon, WalletIcon } from "@/components/icons";
import { useActionToast } from "@/components/toast/use-action-toast";

const initial: ActionState = {};

/**
 * Replaces the plain "X more players needed" text with a real decision
 * once the minimum-decision deadline passes — only the host (or admin) can
 * act on it; everyone else just sees who's waiting on what.
 */
export function MinimumDecisionBanner({
  gameId,
  slug,
  isHost,
  spotsNeeded,
  minimum,
  deadline,
}: {
  gameId: string;
  slug: string;
  isHost: boolean;
  spotsNeeded: number;
  minimum: number;
  deadline: string | null;
}) {
  const [state, action, pending] = useActionState(decideGameMinimumAction, initial);
  useActionToast(state);

  // Render the "not yet passed" copy on the server, then check the real
  // clock once mounted — avoids a server/client time mismatch, same
  // pattern Countdown uses below.
  const [deadlinePassed, setDeadlinePassed] = useState(false);
  useEffect(() => {
    if (!deadline) return;
    const delay = Math.min(Math.max(0, new Date(deadline).getTime() - Date.now()), 2_147_483_647);
    const id = window.setTimeout(() => setDeadlinePassed(true), delay);
    return () => window.clearTimeout(id);
  }, [deadline]);

  if (!deadlinePassed) {
    return (
      <p className="mt-4 flex items-start gap-2 rounded-lg border border-gold/25 bg-gold/8 px-3.5 py-2.5 text-[13px] text-gold">
        <ShieldIcon size={14} className="mt-0.5 shrink-0" />
        {spotsNeeded} more {spotsNeeded === 1 ? "player" : "players"} and this game is
        guaranteed. {isHost ? "You'll" : "The host will"} decide whether to go ahead or
        cancel{deadline ? ` by ${new Date(deadline).toLocaleString("en-NG", { weekday: "short", hour: "numeric", minute: "2-digit" })}` : ""}.
      </p>
    );
  }

  if (!isHost) {
    return (
      <p className="mt-4 flex items-start gap-2 rounded-lg border border-gold/25 bg-gold/8 px-3.5 py-2.5 text-[13px] text-gold">
        <ShieldIcon size={14} className="mt-0.5 shrink-0" />
        This game is below its {minimum}-player minimum. Waiting on the host to decide
        whether it goes ahead.
      </p>
    );
  }

  return (
    <div className="mt-4 rounded-lg border border-gold/25 bg-gold/8 p-3.5">
      <p className="flex items-start gap-2 text-[13px] text-gold">
        <ShieldIcon size={14} className="mt-0.5 shrink-0" />
        Only {minimum - spotsNeeded} of {minimum} minimum joined, and the decision
        deadline has passed. Go ahead anyway, or cancel and refund everyone who&apos;s paid
        in?
      </p>
      <form action={action} className="mt-3 flex flex-wrap gap-2.5">
        <input type="hidden" name="gameId" value={gameId} />
        <input type="hidden" name="slug" value={slug} />
        <button
          type="submit"
          name="decision"
          value="go_ahead"
          disabled={pending}
          className="btn-t btn-green-t !px-4 !py-2 !text-[13px]"
        >
          {pending ? "Working…" : "Go ahead anyway"}
        </button>
        <button
          type="submit"
          name="decision"
          value="cancel"
          disabled={pending}
          className="btn-t btn-ghost-t !border-orange/40 !px-4 !py-2 !text-[13px] !text-orange"
        >
          {pending ? "Working…" : "Cancel & refund players"}
        </button>
      </form>
    </div>
  );
}

/**
 * Player money is settled after the game ends: the host first recovers the
 * pitch cost, then receives any surplus. Tempo's booking fee is excluded.
 */
export function HostReimbursementCard({
  gameId,
  slug,
  hostPaidKobo,
  hostReimbursedKobo,
  hostPitchCostKobo,
  hostEarningsKobo,
  collectedKobo = 0,
  isOffPlatform = false,
}: {
  gameId: string;
  slug: string;
  hostPaidKobo: number;
  hostReimbursedKobo: number;
  hostPitchCostKobo?: number;
  hostEarningsKobo?: number;
  collectedKobo?: number;
  isOffPlatform?: boolean;
}) {
  const [state, action, pending] = useActionState(settleGameHostReimbursementAction, initial);
  useActionToast(state);

  const pitchCost = hostPitchCostKobo || Math.max(0, hostPaidKobo - Math.round(hostPaidKobo * 0.05));
  const earnings = hostEarningsKobo ?? 0;
  const remaining = Math.max(0, pitchCost - hostReimbursedKobo);
  const percent = pitchCost > 0 ? Math.min(100, Math.round((hostReimbursedKobo / pitchCost) * 100)) : 100;

  const venueCost = hostPitchCostKobo ?? 0;
  const profit = Math.max(0, collectedKobo - venueCost);
  const projectedCommission = Math.round(profit * 0.75);
  const projectedEarnings = profit - projectedCommission;

  return (
    <div className="card-t p-6">
      <h3 className="flex items-center gap-2 text-[15px] font-bold">
        <WalletIcon size={17} className="text-green" />
        {isOffPlatform ? "Your host earnings" : "Your pitch deposit"}
      </h3>
      {!isOffPlatform && (
        <>
          <div className="mt-3 flex items-end justify-between text-[13px]">
            <span className="text-ink-soft">Recovered</span>
            <span className="font-semibold">
              {formatNaira(hostReimbursedKobo)} <span className="text-ink-muted">of {formatNaira(pitchCost)}</span>
            </span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/8">
            <div className="h-full rounded-full bg-green transition-all" style={{ width: `${percent}%` }} />
          </div>
        </>
      )}

      {isOffPlatform && <VenueCostEditor gameId={gameId} slug={slug} hostPitchCostKobo={hostPitchCostKobo ?? 0} />}

      {isOffPlatform && collectedKobo > 0 && (
        <div className="mt-3 space-y-1 border-t border-glass-border pt-3 text-[12.5px]">
          <Row label="Collected from players" value={formatNaira(collectedKobo)} />
          <Row label="Paid to venue" value={`− ${formatNaira(venueCost)}`} />
          <Row label="Tempo's share (75% of profit)" value={`− ${formatNaira(projectedCommission)}`} />
          <Row label="Your profit" value={formatNaira(projectedEarnings)} bold />
        </div>
      )}

      {remaining <= 0 && !isOffPlatform ? (
        <p className="mt-3 flex items-center gap-1.5 text-[12.5px] text-green">
          <CheckIcon size={13} />
          Pitch cost recovered{earnings > 0 ? ` · ${formatNaira(earnings)} earned` : ""}.
        </p>
      ) : (
        <form action={action} className="mt-3">
          <input type="hidden" name="gameId" value={gameId} />
          <input type="hidden" name="slug" value={slug} />
          <button type="submit" disabled={pending} className="btn-t btn-ghost-t w-full !py-2.5 !text-[13px]">
          {pending ? "Checking…" : isOffPlatform ? "Settle host earnings" : "Check for reimbursement"}
          </button>
          <p className="mt-2 text-[11.5px] text-ink-muted">
            {isOffPlatform
              ? "Player payments are released to your Tempo credit after the game ends."
              : "The booking fee is not part of the recovery. Any player money above the pitch cost is paid to you as hosting earnings."}
          </p>
        </form>
      )}
    </div>
  );
}

function Row({ label, value, bold = false }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex items-center justify-between ${bold ? "font-bold text-green" : "text-ink-soft"}`}>
      <span>{label}</span>
      <span className={bold ? "" : "font-semibold text-ink"}>{value}</span>
    </div>
  );
}

function VenueCostEditor({
  gameId,
  slug,
  hostPitchCostKobo,
}: {
  gameId: string;
  slug: string;
  hostPitchCostKobo: number;
}) {
  const [state, action, pending] = useActionState(setGameVenueCostAction, initial);
  useActionToast(state);

  return (
    <form action={action} className="mt-3 border-t border-glass-border pt-3">
      <input type="hidden" name="gameId" value={gameId} />
      <input type="hidden" name="slug" value={slug} />
      <label htmlFor="amountNaira" className="block text-[12px] font-semibold uppercase tracking-[.6px] text-ink-muted">
        Amount paid to venue
      </label>
      <div className="mt-1.5 flex gap-2">
        <input
          id="amountNaira"
          name="amountNaira"
          type="number"
          min="0"
          max="10000000"
          step="1"
          inputMode="numeric"
          defaultValue={hostPitchCostKobo ? hostPitchCostKobo / 100 : ""}
          placeholder="0"
          className="input-t !py-2"
        />
        <button type="submit" disabled={pending} className="btn-t btn-ghost-t shrink-0 !px-3 !py-2 !text-[12px]">
          {pending ? "Saving…" : "Save"}
        </button>
      </div>
      <p className="mt-1.5 text-[11.5px] text-ink-muted">
        What you actually paid this host-arranged venue — used to work out your real profit below.
      </p>
    </form>
  );
}
