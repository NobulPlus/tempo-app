import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { verifySalesIqVisitorToken } from "@/lib/salesiq-token";
import { getWalletBalance, getBookingsForUser, getGamesForUser, gameVenueSummary } from "@/lib/data/repo";

/**
 * The only thing the Zobot script is allowed to call. Two layers of auth:
 * a shared secret proving the caller is really our Zobot (not a random
 * internet client), and a signed per-visitor token proving which Tempo
 * account the chat is actually for (see salesiq-token.ts) — nobody can get
 * another player's balance by typing a different id into devtools.
 */
export const dynamic = "force-dynamic";

function isAuthorizedBot(request: Request): boolean {
  const expected = process.env.ZOBOT_API_SECRET;
  const provided = request.headers.get("x-bot-secret");
  if (!expected || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  if (!isAuthorizedBot(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const body = await request.json().catch(() => null);
  const token = typeof body?.token === "string" ? body.token : null;
  if (!token) return NextResponse.json({ error: "Missing token." }, { status: 400 });

  const verified = verifySalesIqVisitorToken(token);
  if (!verified.ok) return NextResponse.json({ error: verified.error }, { status: 401 });

  const now = Date.now();
  const [walletBalanceKobo, bookings, games] = await Promise.all([
    getWalletBalance(verified.userId),
    getBookingsForUser(verified.userId),
    getGamesForUser(verified.userId),
  ]);

  const nextBooking = bookings
    .filter((b) => b.status === "confirmed" && b.slot && new Date(b.slot.startsAt).getTime() > now)
    .sort((a, b) => new Date(a.slot!.startsAt).getTime() - new Date(b.slot!.startsAt).getTime())[0];

  const nextGame = games
    .filter((g) => (g.status === "open" || g.status === "locked") && new Date(g.startsAt).getTime() > now)
    .sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())[0];

  return NextResponse.json({
    walletBalanceKobo,
    nextBooking: nextBooking
      ? { venueName: nextBooking.slot!.pitch?.venue.name ?? "a venue", startsAt: nextBooking.slot!.startsAt, reference: nextBooking.reference }
      : null,
    nextGame: nextGame
      ? { title: nextGame.title, venueName: gameVenueSummary(nextGame).name, startsAt: nextGame.startsAt, isHost: nextGame.hostId === verified.userId }
      : null,
  });
}
