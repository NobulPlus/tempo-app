"use client";

import { useActionState, useContext, useState, useTransition } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  joinGameAction,
  leaveGameAction,
  payGameBalanceAction,
  cancelGameAction,
  createGameSlotTransferOfferAction,
  setDisplayCurrencyAction,
  type ActionState,
} from "@/app/actions";
import { formatNaira, formatDayShort, formatTime, GAME_JOIN_MARKUP_KOBO } from "@/lib/format";
import { CheckIcon, CloseIcon, ClockIcon } from "@/components/icons";
import { ToastContext } from "@/components/toast/toast-provider";
import { useActionToast } from "@/components/toast/use-action-toast";
import { useCurrency } from "@/components/currency-provider";
import { formatMoney as formatMoneyIn, DISPLAY_CURRENCIES, type DisplayCurrency } from "@/lib/currency";

const initial: ActionState = {};

export function JoinButton({
  gameId,
  slug,
  priceKobo,
  originalPriceKobo,
  isMember,
  isWaitlisted,
  isPendingPayment,
  paidKobo,
  paymentDeadline,
  isHost,
  isCancelled,
  refundCount,
  refundKobo,
  spotsLeft,
  signedIn,
  hasEnded,
  walletBalanceKobo,
  canHostCancel,
  flutterwaveEnabled,
}: {
  gameId: string;
  slug: string;
  priceKobo: number;
  originalPriceKobo?: number;
  isMember: boolean;
  isWaitlisted: boolean;
  isPendingPayment: boolean;
  paidKobo: number;
  paymentDeadline: string | null;
  isHost: boolean;
  isCancelled: boolean;
  refundCount: number;
  refundKobo: number;
  spotsLeft: number;
  signedIn: boolean;
  hasEnded: boolean;
  walletBalanceKobo: number;
  canHostCancel: boolean;
  flutterwaveEnabled: boolean;
}) {
  const router = useRouter();
  const toast = useContext(ToastContext);
  const { currency, formatMoney, rates, setCurrency } = useCurrency();
  const [pending, start] = useTransition();
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [selectedProvider, setProvider] = useState<"korapay" | "flutterwave" | "wallet">("korapay");
  // Flutterwave is the only provider that can charge non-NGN, so it's the
  // only path worth interrupting with a currency choice before checkout —
  // KoraPay/wallet are always NGN and go straight through.
  const [currencyPrompt, setCurrencyPrompt] = useState<
    null | { kind: "join"; amountKobo: number } | { kind: "balance"; amountKobo: number }
  >(null);
  const [pickedCurrency, setPickedCurrency] = useState<DisplayCurrency>(currency);
  // KoraPay can't charge non-NGN — if the player picked it, then switched
  // currency away from NGN (or Flutterwave stopped being an option), fall
  // back instead of submitting an unpayable choice.
  const provider =
    currency !== "NGN" && selectedProvider === "korapay"
      ? flutterwaveEnabled
        ? "flutterwave"
        : "wallet"
      : selectedProvider;
  const [cancelState, cancelAction, cancelPending] = useActionState(cancelGameAction, initial);
  useActionToast(cancelState);

  if (isCancelled) {
    return (
      <p className="rounded-full border border-white/10 bg-white/4 px-5 py-3.5 text-center text-[14px] text-ink-soft">
        This game was cancelled.
      </p>
    );
  }

  if (hasEnded) {
    return (
      <button disabled className="btn-t btn-ghost-t w-full">
        This game has finished
      </button>
    );
  }

  if (!signedIn) {
    return (
      <a href={`/login?next=${encodeURIComponent(`/games/${slug}`)}`} className="btn-t btn-green-t w-full">
        Sign in to join
      </a>
    );
  }

  const run = (fn: () => Promise<{ ok?: boolean; error?: string; message?: string; shortfallKobo?: number }>) => {
    start(async () => {
      const res = await fn();
      if (res.error === "AUTH_REQUIRED") {
        router.push(`/login?next=${encodeURIComponent(`/games/${slug}`)}`);
        return;
      }
      if (res.shortfallKobo) {
        toast?.push("error", res.error ?? "Not enough Tempo credit — top up to continue.");
        router.push(`/games/${slug}/payment?amount=${Math.ceil(res.shortfallKobo / 100)}`);
        return;
      }
      if (res.error) toast?.push("error", res.error);
      else if (res.message) toast?.push("success", res.message);
      router.refresh();
    });
  };

  const confirmCurrencyAndPay = () => {
    if (!currencyPrompt) return;
    const { kind } = currencyPrompt;
    const chosen = pickedCurrency;
    setCurrencyPrompt(null);
    run(async () => {
      if (chosen !== currency) {
        await setDisplayCurrencyAction(chosen);
        setCurrency(chosen);
      }
      return kind === "join"
        ? joinGameAction(gameId, slug, priceKobo, "flutterwave")
        : payGameBalanceAction(gameId, slug, "flutterwave");
    });
  };

  if (isHost) {
    return (
      <div>
        <div className="flex items-center justify-center gap-2 rounded-full border border-green/35 bg-green/12 px-5 py-3.5 text-[15px] font-semibold text-green">
          <CheckIcon size={17} />
          You&apos;re hosting this game
        </div>

        {!canHostCancel ? (
          <p className="mt-3 text-center text-[12.5px] text-ink-muted">
            This session is 80% full or above and will proceed as planned.
          </p>
        ) : !confirmingCancel ? (
          <button
            type="button"
            onClick={() => setConfirmingCancel(true)}
            className="mt-2.5 flex w-full items-center justify-center gap-1.5 text-[13.5px] font-semibold text-ink-muted transition hover:text-orange"
          >
            <CloseIcon size={13} />
            Cancel this game
          </button>
        ) : (
          <form action={cancelAction} className="mt-3 rounded-xl border border-orange/25 bg-orange/6 p-4 text-center">
            <input type="hidden" name="gameId" value={gameId} />
            <input type="hidden" name="slug" value={slug} />
            <p className="text-[13.5px] text-ink-soft">
              {refundCount > 0
                ? `${refundCount} player${refundCount === 1 ? "" : "s"} will be refunded ${formatNaira(refundKobo)} total.`
                : "No players have paid in yet — nothing to refund."}
            </p>
            <div className="mt-3 flex justify-center gap-2.5">
              <button
                type="submit"
                disabled={cancelPending}
                className="btn-t btn-ghost-t !border-orange/40 !text-orange"
              >
                {cancelPending ? "Cancelling…" : "Confirm cancellation"}
              </button>
              <button type="button" onClick={() => setConfirmingCancel(false)} className="btn-t btn-ghost-t">
                Never mind
              </button>
            </div>
          </form>
        )}
      </div>
    );
  }

  return (
    <div>
      {isPendingPayment ? (
        (() => {
          const dueKobo = Math.max(0, priceKobo - paidKobo);
          const canUseCredit = walletBalanceKobo >= dueKobo;
          const checkoutDueKobo = dueKobo > 0 && provider !== "wallet" ? dueKobo + GAME_JOIN_MARKUP_KOBO : dueKobo;
          return (
        <>
          <div className="rounded-xl border border-gold/35 bg-gold/12 px-4 py-3.5 text-center">
            <p className="flex items-center justify-center gap-1.5 text-[14px] font-semibold text-gold">
              <ClockIcon size={15} />
              {formatMoney(checkoutDueKobo)} still due
            </p>
            <p className="mt-1 text-[12.5px] text-ink-soft">
              {paidKobo > 0 ? `You've paid ${formatMoney(paidKobo)} of ${formatMoney(priceKobo)}. ` : ""}
              {paymentDeadline
                ? `Complete it by ${formatDayShort(paymentDeadline)}, ${formatTime(paymentDeadline)} to keep your spot.`
                : "Complete it soon to keep your spot."}
            </p>
          </div>
          <button
            onClick={() => {
              if (provider === "flutterwave") {
                setPickedCurrency(currency);
                setCurrencyPrompt({ kind: "balance", amountKobo: checkoutDueKobo });
              } else {
                run(() => payGameBalanceAction(gameId, slug, provider));
              }
            }}
            disabled={pending}
            className="btn-t btn-green-t mt-2.5 w-full"
          >
            {pending ? "Opening checkout..." : `Complete payment — ${formatMoney(checkoutDueKobo)}`}
          </button>
          <PaymentChannelPicker
            value={provider}
            onChange={setProvider}
            canUseCredit={canUseCredit}
            walletBalanceKobo={walletBalanceKobo}
            flutterwaveEnabled={flutterwaveEnabled}
          />
          <button
            onClick={() => run(() => leaveGameAction(gameId, slug))}
            disabled={pending}
            className="mt-2.5 w-full text-[13.5px] text-ink-muted underline underline-offset-4 transition hover:text-orange"
          >
            {pending ? "Updating…" : "Can't make it? Drop out"}
          </button>
        </>
          );
        })()
      ) : isMember ? (
        <>
          <div className="flex items-center justify-center gap-2 rounded-full border border-green/35 bg-green/12 px-5 py-3.5 text-[15px] font-semibold text-green">
            <CheckIcon size={17} />
            {isWaitlisted ? "You're on the waitlist" : "You're in this game"}
          </div>
          <button
            onClick={() => run(() => leaveGameAction(gameId, slug))}
            disabled={pending}
            className="mt-2.5 w-full text-[13.5px] text-ink-muted underline underline-offset-4 transition hover:text-orange"
          >
            {pending ? "Updating…" : "Can't make it? Drop out"}
          </button>
          {!isWaitlisted && (
            <button
              onClick={() => run(() => createGameSlotTransferOfferAction(gameId, slug))}
              disabled={pending}
              className="mt-2 w-full text-[13.5px] text-ink-muted underline underline-offset-4 transition hover:text-green"
            >
              {pending ? "Creating transfer…" : "Create transfer code"}
            </button>
          )}
        </>
      ) : (
        <>
          {(() => {
            const canUseCredit = walletBalanceKobo >= priceKobo;
            const discounted = Boolean(originalPriceKobo && originalPriceKobo > priceKobo);
            const checkoutPriceKobo = priceKobo > 0 && provider !== "wallet" ? priceKobo + GAME_JOIN_MARKUP_KOBO : priceKobo;
            return (
              <>
                {discounted && spotsLeft > 0 && (
                  <p className="mb-2 flex items-center justify-center gap-2 text-center text-[13px] font-semibold text-orange">
                    <span className="text-ink-muted line-through">{formatMoney(originalPriceKobo!)}</span>
                    {priceKobo === 0 ? "Free — last spots!" : `${formatMoney(checkoutPriceKobo)} — filling up fast`}
                  </p>
                )}
                <button
                  onClick={() => {
                    if (provider === "flutterwave" && spotsLeft > 0) {
                      setPickedCurrency(currency);
                      setCurrencyPrompt({ kind: "join", amountKobo: checkoutPriceKobo });
                    } else {
                      run(() => joinGameAction(gameId, slug, priceKobo, provider));
                    }
                  }}
                  disabled={pending}
                  className={`btn-t w-full ${spotsLeft === 0 ? "btn-ghost-t" : "btn-green-t"}`}
                >
                  {pending
                    ? "Joining…"
                    : spotsLeft === 0
                      ? "Join the waitlist"
                      : priceKobo === 0
                        ? "Join game — free"
                        : `Join game — ${formatMoney(checkoutPriceKobo)}`}
                </button>
                {spotsLeft > 0 && (
                  <PaymentChannelPicker
                    value={provider}
                    onChange={setProvider}
                    canUseCredit={canUseCredit}
                    walletBalanceKobo={walletBalanceKobo}
                    flutterwaveEnabled={flutterwaveEnabled}
                  />
                )}
              </>
            );
          })()}
        </>
      )}

      {currencyPrompt && (
        <div
          className="fixed inset-0 z-[2100] grid place-items-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Choose payment currency"
        >
          <div className="absolute inset-0 bg-[rgba(5,10,20,0.6)]" onClick={() => setCurrencyPrompt(null)} />
          <div className="card-t relative w-full max-w-[360px] p-5">
            <h3 className="text-[16px] font-bold">Pay in which currency?</h3>
            <p className="mt-1 text-[13px] text-ink-soft">
              You&apos;ll be charged this on Flutterwave&apos;s checkout page.
            </p>
            <div className="mt-4 grid grid-cols-3 gap-2">
              {DISPLAY_CURRENCIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setPickedCurrency(c)}
                  className={`rounded-xl border p-3 text-center transition ${
                    pickedCurrency === c
                      ? "border-green/45 bg-green/12 text-green"
                      : "border-white/10 bg-white/4 text-ink-soft hover:text-ink"
                  }`}
                >
                  <div className="text-[11px] font-semibold uppercase tracking-wide">{c}</div>
                  <div className="mt-1 text-[14px] font-bold">
                    {formatMoneyIn(currencyPrompt.amountKobo, c, rates)}
                  </div>
                </button>
              ))}
            </div>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setCurrencyPrompt(null)}
                disabled={pending}
                className="btn-t btn-ghost-t flex-1"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmCurrencyAndPay}
                disabled={pending}
                className="btn-t btn-green-t flex-1"
              >
                {pending ? "Opening checkout…" : `Pay ${formatMoneyIn(currencyPrompt.amountKobo, pickedCurrency, rates)}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PaymentChannelPicker({
  value,
  onChange,
  canUseCredit,
  walletBalanceKobo,
  flutterwaveEnabled,
}: {
  value: "korapay" | "flutterwave" | "wallet";
  onChange: (value: "korapay" | "flutterwave" | "wallet") => void;
  canUseCredit: boolean;
  walletBalanceKobo: number;
  flutterwaveEnabled: boolean;
}) {
  const { currency, formatMoney } = useCurrency();
  const options: Array<{
    value: "korapay" | "flutterwave" | "wallet";
    label: string;
    logo?: string;
    hint?: string;
  }> = [];
  if (currency === "NGN") {
    options.push({ value: "korapay", label: "KoraPay", logo: "/payments/korapay.png" });
  }
  if (flutterwaveEnabled) {
    options.push({ value: "flutterwave", label: "Flutterwave", logo: "/payments/flutterwave.png" });
  }
  if (canUseCredit) {
    options.push({
      value: "wallet",
      label: "Tempo credit",
      hint: `${formatMoney(walletBalanceKobo)} available`,
    });
  }

  return (
    <div className="mt-2">
      {currency !== "NGN" && !flutterwaveEnabled && (
        <p className="mb-2 text-[11.5px] text-orange">
          Flutterwave isn&apos;t set up in this environment — switch to NGN to pay.
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
      {options.map((provider) => (
        <button
          key={provider.value}
          type="button"
          onClick={() => onChange(provider.value)}
          className={`min-h-[74px] rounded-xl border p-2.5 text-left text-[12px] font-semibold transition ${
            value === provider.value
              ? "border-green/45 bg-green/12 text-green"
              : "border-white/10 bg-white/4 text-ink-soft hover:text-ink"
          }`}
        >
          {provider.logo ? (
            <span className="flex h-12 w-full items-center justify-center rounded-lg bg-white px-3 shadow-[inset_0_0_0_1px_rgba(10,20,35,0.06)]">
              <Image
                src={provider.logo}
                alt={provider.label}
                width={190}
                height={44}
                className={`w-full object-contain ${
                  provider.value === "flutterwave" ? "max-h-6" : "max-h-9"
                }`}
              />
            </span>
          ) : (
            <span>{provider.label}</span>
          )}
          {provider.hint && <span className="mt-0.5 block text-[10.5px] font-normal text-ink-muted">{provider.hint}</span>}
        </button>
      ))}
      </div>
      {walletBalanceKobo > 0 && !canUseCredit && value !== "wallet" && (
        <p className="mt-2 text-[11.5px] leading-relaxed text-ink-muted">
          {formatMoney(walletBalanceKobo)} Tempo credit will be applied first; checkout will request the remaining balance.
        </p>
      )}
    </div>
  );
}
