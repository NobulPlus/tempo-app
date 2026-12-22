import "server-only";
import { createHash } from "crypto";

/**
 * Thin Flutterwave v3 client — just the two calls the wallet top-up flow
 * needs. Lives outside repo.ts on purpose: repo.ts is the data access layer
 * (Postgres or the demo store), this is an external HTTP client, the same
 * separation session.ts already keeps from repo.ts.
 *
 * verifyFlutterwaveTransaction() is the only source of truth for whether a
 * payment actually happened — callers must never trust a redirect
 * query-string's `status` or a webhook body's amount directly.
 */

const FLW_BASE = "https://api.flutterwave.com/v3";

function secretKey(): string | null {
  return process.env.FLUTTERWAVE_SECRET_KEY || null;
}

export function isFlutterwaveConfigured(): boolean {
  // Temporarily paused — flip back to `Boolean(secretKey())` to re-enable.
  // The secret key/hash stay set in both environments on purpose: the
  // webhook and payment-reconciliation cron call verifyFlutterwaveTransaction()
  // directly (not gated by this flag), so any payment a user already started
  // before this paused still gets verified and completed normally.
  return false;
}

export async function initializeFlutterwavePayment(opts: {
  reference: string;
  // Amount in the charge currency's minor units — naira kobo when
  // currency is "NGN", but cents/pence when a player is charged in
  // USD/GBP (src/app/actions.ts's startExactPayment converts before
  // calling this). The name stuck from when this was NGN-only.
  amountKobo: number;
  currency: "NGN" | "USD" | "GBP";
  email: string;
  name: string;
  redirectUrl: string;
  title?: string;
  description?: string;
  metadata?: Record<string, string>;
}): Promise<{ ok: true; link: string } | { ok: false; error: string }> {
  const secret = secretKey();
  if (!secret) return { ok: false, error: "Payments are not configured yet." };

  const res = await fetch(`${FLW_BASE}/payments`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      tx_ref: opts.reference,
      // Flutterwave takes major currency units, never minor units.
      amount: amountInMajorUnits(opts.amountKobo),
      currency: opts.currency,
      redirect_url: opts.redirectUrl,
      customer: { email: opts.email, name: opts.name },
      meta: {
        product: "tempo",
        type: "action_payment",
        reference: opts.reference,
        ...opts.metadata,
      },
      customizations: {
        title: opts.title ?? "Tempo Payment",
        description: opts.description ?? "Pay securely on Tempo",
      },
      // Protect the amount, currency, customer email and Tempo reference from
      // alteration between payment-link creation and Flutterwave checkout.
      payload_hash: paymentPayloadHash({
        amount: amountInMajorUnits(opts.amountKobo),
        currency: opts.currency,
        email: opts.email,
        reference: opts.reference,
        secret,
      }),
    }),
  });

  const json = await res.json().catch(() => null);
  if (!res.ok || json?.status !== "success" || !json?.data?.link) {
    return { ok: false, error: json?.message ?? "Could not start payment." };
  }
  return { ok: true, link: json.data.link as string };
}

function amountInMajorUnits(amountMinor: number) {
  return (amountMinor / 100).toFixed(2);
}

function paymentPayloadHash(input: { amount: string; currency: string; email: string; reference: string; secret: string }) {
  const secretHash = createHash("sha256").update(input.secret, "utf8").digest("hex");
  return createHash("sha256")
    .update(`${input.amount}${input.currency}${input.email}${input.reference}${secretHash}`, "utf8")
    .digest("hex");
}

export async function verifyFlutterwaveTransaction(transactionId: string): Promise<
  | {
      ok: true;
      amountKobo: number;
      currency: string;
      txRef: string;
      status: string;
      raw: unknown;
    }
  | { ok: false; error: string }
> {
  const secret = secretKey();
  if (!secret) return { ok: false, error: "Payments are not configured yet." };

  const res = await fetch(`${FLW_BASE}/transactions/${transactionId}/verify`, {
    headers: { Authorization: `Bearer ${secret}` },
  });

  const json = await res.json().catch(() => null);
  const data = json?.data;
  if (!res.ok || json?.status !== "success" || !data) {
    return { ok: false, error: json?.message ?? "Could not verify payment." };
  }

  return {
    ok: true,
    amountKobo: Math.round(Number(data.amount) * 100),
    currency: String(data.currency ?? ""),
    txRef: String(data.tx_ref ?? ""),
    status: String(data.status ?? ""),
    raw: data,
  };
}

/** Recovery lookup for a callback/webhook that never reached Tempo. Flutterwave
 * lets merchants filter their transaction list by the merchant tx_ref; we still
 * verify the returned id with the canonical verification endpoint before use. */
export async function findFlutterwaveTransactionByReference(reference: string, createdAt: string): Promise<
  | { ok: true; transactionId: string }
  | { ok: false; error: string }
> {
  const secret = secretKey();
  if (!secret) return { ok: false, error: "Payments are not configured yet." };
  const from = new Date(createdAt).toISOString().slice(0, 10);
  const to = new Date().toISOString().slice(0, 10);
  const url = new URL(`${FLW_BASE}/transactions`);
  url.searchParams.set("from", from);
  url.searchParams.set("to", to);
  url.searchParams.set("status", "successful");
  url.searchParams.set("tx_ref", reference);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${secret}` } });
  const json = await res.json().catch(() => null);
  const row = Array.isArray(json?.data) ? json.data.find((item: { tx_ref?: unknown }) => item.tx_ref === reference) : null;
  if (!res.ok || !row?.id) return { ok: false, error: json?.message ?? "No successful Flutterwave payment found yet." };
  return { ok: true, transactionId: String(row.id) };
}
