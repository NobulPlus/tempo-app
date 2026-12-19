import { NextResponse } from "next/server";
import { getCurrentUser, getDisplayCurrency } from "@/lib/session";
import { getWalletBalance, getUnreadDmThreadCount, getUserNotifications, getFxRates } from "@/lib/data/repo";

/**
 * Feeds the client-side nav (SessionProvider) its per-user data — wallet
 * balance, unread badges, notifications, display currency — so the root
 * layout itself never reads cookies(). That previously forced every route
 * in the app to render dynamically on every request, regardless of each
 * page's own caching config (see the Hobby Active-CPU pause this fixes).
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  const [walletBalanceKobo, unreadDmCount, notifications, displayCurrency, fxRates] = await Promise.all([
    user ? getWalletBalance(user.id) : Promise.resolve(0),
    user ? getUnreadDmThreadCount(user.id) : Promise.resolve(0),
    user ? getUserNotifications(user.id) : Promise.resolve([]),
    getDisplayCurrency(),
    getFxRates(),
  ]);

  return NextResponse.json(
    { user, walletBalanceKobo, unreadDmCount, notifications, displayCurrency, fxRates },
    { headers: { "Cache-Control": "no-store" } },
  );
}
