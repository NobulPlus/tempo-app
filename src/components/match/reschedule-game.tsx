"use client";

import { useActionState, useMemo, useState } from "react";
import { rescheduleGameAction, optOutOfRescheduleAction, type ActionState } from "@/app/actions";
import { formatRelativeDay, formatTime, formatDayShort } from "@/lib/format";
import { CalendarIcon, AlertIcon } from "@/components/icons";
import { useActionToast } from "@/components/toast/use-action-toast";
import type { Slot } from "@/lib/types";

const initial: ActionState = {};

/**
 * Host-only control to move a published game to a different open slot at
 * the same pitch. Reuses the day-strip + hour-grid pattern from
 * src/components/pitch/slot-picker.tsx, trimmed to just picking a time.
 */
export function RescheduleGameModal({
  gameId,
  slug,
  slots,
}: {
  gameId: string;
  slug: string;
  slots: Slot[];
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(rescheduleGameAction, initial);
  useActionToast(state);

  const days = useMemo(() => {
    const map = new Map<string, Slot[]>();
    for (const s of slots) {
      if (s.status !== "open") continue;
      const key = new Date(s.startsAt).toDateString();
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(s);
    }
    return [...map.entries()];
  }, [slots]);

  const [dayIndex, setDayIndex] = useState(0);
  const [selected, setSelected] = useState<Slot | null>(null);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-2.5 flex w-full items-center justify-center gap-1.5 text-[13.5px] font-semibold text-ink-muted transition hover:text-green"
      >
        <CalendarIcon size={13} />
        Move to another day
      </button>
    );
  }

  return (
    <div className="mt-3 rounded-xl border border-white/10 bg-white/4 p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-[14px] font-bold">Move this game</h3>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setSelected(null);
          }}
          className="text-[12.5px] text-ink-muted hover:text-ink"
        >
          Close
        </button>
      </div>

      {days.length === 0 ? (
        <p className="mt-3 text-[13px] text-ink-soft">
          No other open slots published for this pitch yet.
        </p>
      ) : (
        <>
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
            {days.map(([key, list], i) => {
              const active = i === dayIndex;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setDayIndex(i);
                    setSelected(null);
                  }}
                  aria-pressed={active}
                  className={`shrink-0 rounded-lg border px-3 py-2 text-left transition ${
                    active ? "border-green/50 bg-green/12" : "border-white/10 bg-white/4 hover:border-white/25"
                  }`}
                >
                  <div className={`text-[12.5px] font-semibold ${active ? "text-green" : ""}`}>
                    {formatRelativeDay(list[0].startsAt)}
                  </div>
                  <div className="text-[11px] text-ink-muted">{list.length} open</div>
                </button>
              );
            })}
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
            {days[dayIndex][1].map((s) => {
              const isSelected = selected?.id === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSelected(s)}
                  aria-pressed={isSelected}
                  className={`rounded-lg border px-2 py-2.5 text-center text-[13px] font-semibold transition ${
                    isSelected
                      ? "border-green bg-green/16 text-green"
                      : "border-white/12 bg-white/4 hover:border-green/40"
                  }`}
                >
                  {formatTime(s.startsAt)}
                </button>
              );
            })}
          </div>
        </>
      )}

      {selected && (
        <form action={action} className="mt-4 border-t border-white/8 pt-3.5">
          <input type="hidden" name="gameId" value={gameId} />
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="slotId" value={selected.id} />
          <p className="flex items-start gap-2 text-[12.5px] text-ink-soft">
            <AlertIcon size={13} className="mt-0.5 shrink-0 text-gold" />
            Everyone already joined stays on the roster and keeps what they&apos;ve paid — they&apos;ll
            get an email about the new time with the option to opt out for a full refund.
          </p>
          <div className="mt-3 flex justify-center gap-2.5">
            <button type="submit" disabled={pending} className="btn-t btn-green-t !py-2.5 !text-[13px]">
              {pending
                ? "Moving…"
                : `Move to ${formatDayShort(selected.startsAt)}, ${formatTime(selected.startsAt)}`}
            </button>
            <button type="button" onClick={() => setSelected(null)} className="btn-t btn-ghost-t !py-2.5 !text-[13px]">
              Pick a different time
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

/**
 * Shown to everyone once a game has been moved — informational for the
 * host, with a time-boxed opt-out (full refund) for anyone who was already
 * joined/paid and can't make the new time.
 */
export function RescheduleNoticeBanner({
  gameId,
  slug,
  rescheduledFromStartsAt,
  startsAt,
  canOptOut,
}: {
  gameId: string;
  slug: string;
  rescheduledFromStartsAt: string;
  startsAt: string;
  canOptOut: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [state, action, pending] = useActionState(optOutOfRescheduleAction, initial);
  useActionToast(state);

  return (
    <div className="mt-4 rounded-lg border border-gold/25 bg-gold/8 p-3.5 text-[13px] text-gold">
      <p className="flex items-start gap-2">
        <CalendarIcon size={14} className="mt-0.5 shrink-0" />
        This game was moved from {formatDayShort(rescheduledFromStartsAt)},{" "}
        {formatTime(rescheduledFromStartsAt)} to{" "}
        <strong>
          {formatDayShort(startsAt)}, {formatTime(startsAt)}
        </strong>
        .
      </p>

      {canOptOut &&
        (!confirming ? (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="mt-2.5 text-[12.5px] font-semibold underline underline-offset-2 hover:text-orange"
          >
            Can&apos;t make it? Opt out for a full refund
          </button>
        ) : (
          <form action={action} className="mt-2.5 rounded-lg border border-orange/25 bg-orange/6 p-3">
            <input type="hidden" name="gameId" value={gameId} />
            <input type="hidden" name="slug" value={slug} />
            <p className="text-[12.5px] text-ink-soft">
              You&apos;ll be withdrawn and anything you&apos;ve paid will be credited back to your
              Tempo wallet.
            </p>
            <div className="mt-2.5 flex gap-2">
              <button
                type="submit"
                disabled={pending}
                className="btn-t btn-ghost-t !border-orange/40 !px-3.5 !py-1.5 !text-[12.5px] !text-orange"
              >
                {pending ? "Working…" : "Confirm opt-out"}
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="btn-t btn-ghost-t !px-3.5 !py-1.5 !text-[12.5px]"
              >
                Never mind
              </button>
            </div>
          </form>
        ))}
    </div>
  );
}
