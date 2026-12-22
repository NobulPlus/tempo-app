import "server-only";
import { createHmac, timingSafeEqual } from "crypto";

/**
 * Short-lived, HMAC-signed proof of identity passed from the logged-in
 * client into the SalesIQ widget's visitor.info(), then forwarded by the
 * Zobot script back to /api/bots/salesiq/lookup. Nothing stops a visitor
 * from calling $zoho.salesiq.visitor.info() directly in devtools, so the
 * lookup endpoint can never trust a plain user id there — only a token it
 * can verify came from Tempo's own server for that exact id.
 */

const TTL_MS = 10 * 60 * 1000;

function secret(): string {
  const value = process.env.ZOBOT_API_SECRET;
  if (!value) throw new Error("ZOBOT_API_SECRET is not configured.");
  return value;
}

export function issueSalesIqVisitorToken(userId: string): string {
  const payload = Buffer.from(JSON.stringify({ uid: userId, exp: Date.now() + TTL_MS })).toString("base64url");
  const sig = createHmac("sha256", secret()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySalesIqVisitorToken(token: string): { ok: true; userId: string } | { ok: false; error: string } {
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return { ok: false, error: "Malformed token." };

  const expectedSig = createHmac("sha256", secret()).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, error: "Invalid token." };

  let parsed: { uid?: unknown; exp?: unknown };
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return { ok: false, error: "Invalid token." };
  }
  if (typeof parsed.uid !== "string" || typeof parsed.exp !== "number") return { ok: false, error: "Invalid token." };
  if (Date.now() > parsed.exp) return { ok: false, error: "Token expired — ask the visitor to refresh the page." };

  return { ok: true, userId: parsed.uid };
}
