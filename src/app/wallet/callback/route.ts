import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { verifyFlutterwaveTransaction } from "@/lib/payments/flutterwave";
import { verifyKorapayTransaction } from "@/lib/payments/korapay";
import { completeVerifiedWalletTopup } from "@/lib/payments/wallet";
import { completeVerifiedActionPayment } from "@/lib/payments/action-payments";
import { completeVerifiedMembershipPayment } from "@/lib/payments/membership";
import { safeNext } from "@/lib/url";

/**
 * Where Flutterwave sends the browser back after checkout. A Route Handler,
 * not a page — completeVerifiedWalletTopup() calls revalidatePath() once the
 * credit lands (so the nav's wallet-balance chip picks it up immediately
 * instead of showing the pre-top-up amount until a manual refresh), and
 * Next.js only allows revalidatePath from a genuine Server Action or Route
 * Handler execution context. A plain page component doesn't qualify, even
 * when the call happens inside an imported "use server" function — that was
 * the earlier version of this file, which is why the previous fix attempt
 * (routing through a Server Action wrapper) still crashed with "revalidatePath
 * ... used during render" instead of fixing the staleness.
 *
 * The redirect query string is never trusted directly — status/amount are
 * re-verified server-side with the secret key before anything is credited.
 * This is a convenience path on top of that boundary, not a second copy of
 * it; the webhook route (api/webhooks/flutterwave) is the durable path if
 * the user closes the tab before this runs.
 */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.redirect(new URL("/login?next=/wallet", request.url));
  }

  const provider = request.nextUrl.searchParams.get("provider");
  if (provider === "korapay") {
    return handleKorapayCallback(request);
  }

  const transactionId = request.nextUrl.searchParams.get("transaction_id");
  const txRef = request.nextUrl.searchParams.get("tx_ref");

  if (!transactionId || !txRef) {
    return errorRedirect(request, "We didn't get a transaction reference back from the payment page.");
  }

  const verified = await verifyFlutterwaveTransaction(transactionId);
  if (!verified.ok) {
    return errorRedirect(request, `Couldn't verify that payment — ${verified.error}`);
  }
  if (verified.status !== "successful" || verified.txRef !== txRef) {
    return errorRedirect(request, "That payment wasn't successful, so nothing was added to your wallet.");
  }
  // Wallet top-ups and membership never charge outside NGN — only the
  // action-payment branch below can legitimately be a USD/GBP charge.
  const isActionPayment = !verified.txRef.startsWith("TOPUP-") && !verified.txRef.startsWith("MBR-");
  if (!isActionPayment && verified.currency !== "NGN") {
    return errorRedirect(request, "That payment wasn't successful, so nothing was added to your wallet.");
  }

  const completed = verified.txRef.startsWith("TOPUP-")
    ? await completeVerifiedWalletTopup({
        reference: verified.txRef,
        amountKobo: verified.amountKobo,
        providerRef: transactionId,
        raw: verified.raw,
      })
    : verified.txRef.startsWith("MBR-")
      ? await completeVerifiedMembershipPayment({
          reference: verified.txRef,
          amountKobo: verified.amountKobo,
          providerRef: transactionId,
          raw: verified.raw,
        })
      : await completeVerifiedActionPayment({
          reference: verified.txRef,
          amountKobo: verified.amountKobo,
          currency: verified.currency,
          providerRef: transactionId,
          raw: verified.raw,
        });

  if (!completed.ok) {
    return errorRedirect(request, completed.error);
  }

  const nextPath = safeNext(request.nextUrl.searchParams.get("next"), "");
  return NextResponse.redirect(new URL(paymentSuccessPath(completed, nextPath), request.url));
}

async function handleKorapayCallback(request: NextRequest) {
  const tempoReference = request.nextUrl.searchParams.get("tempo_reference");
  const callbackReference = request.nextUrl.searchParams.get("reference") ?? tempoReference;
  if (!callbackReference) {
    return errorRedirect(request, "We didn't get a Korapay reference back from the payment page.");
  }

  const verified = await verifyKorapayTransaction(callbackReference);
  if (!verified.ok) {
    return errorRedirect(request, `Couldn't verify that payment — ${verified.error}`);
  }
  if (verified.status !== "success" || verified.currency !== "NGN") {
    return errorRedirect(request, "That payment wasn't successful, so nothing was added to your wallet.");
  }

  const tempoPaymentReference = tempoReference ?? verified.merchantReference;
  const completed = tempoPaymentReference.startsWith("TOPUP-")
    ? await completeVerifiedWalletTopup({
        reference: tempoPaymentReference,
        amountKobo: verified.amountKobo,
        providerRef: verified.providerRef,
        raw: verified.raw,
      })
    : tempoPaymentReference.startsWith("MBR-")
      ? await completeVerifiedMembershipPayment({
          reference: tempoPaymentReference,
          amountKobo: verified.amountKobo,
          providerRef: verified.providerRef,
          raw: verified.raw,
        })
      : await completeVerifiedActionPayment({
          reference: tempoPaymentReference,
          amountKobo: verified.amountKobo,
          currency: verified.currency,
          providerRef: verified.providerRef,
          raw: verified.raw,
        });

  if (!completed.ok) {
    return errorRedirect(request, completed.error);
  }

  const nextPath = safeNext(request.nextUrl.searchParams.get("next"), "");
  return NextResponse.redirect(new URL(paymentSuccessPath(completed, nextPath), request.url));
}

function paymentSuccessPath(
  completed: { ok: true } | { ok: true; redirectPath: string } | { ok: true; plan: "player" | "host" },
  nextPath: string,
) {
  if ("redirectPath" in completed) return completed.redirectPath;
  if ("plan" in completed) return "/membership?purchase=success";
  return nextPath ? `${nextPath}?topup=success` : "/wallet?topup=success";
}

function errorRedirect(request: NextRequest, reason: string) {
  const url = new URL("/wallet", request.url);
  url.searchParams.set("topup", "error");
  url.searchParams.set("reason", reason);
  return NextResponse.redirect(url);
}
