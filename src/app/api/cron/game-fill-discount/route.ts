import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendMail } from "@/lib/mail/transport";
import { gameFillDiscountEmail } from "@/lib/mail/templates";

/**
 * Fill-rate discount broadcast — as a hosted game gets close to kickoff
 * while still under-filled, escalate the price down (30% off at 3h, 45%
 * off at 2h30m, free for the last ~2% of spots at 45m) and email every
 * notifiable user who isn't already in it. Each tier fires at most once
 * per game — see 0081_game_fill_discount.sql's list_games_for_discount_tier()
 * and admin_apply_game_discount().
 *
 * Intended cadence: every 10-15 minutes, via the same external scheduler
 * every other cron in this repo uses (CRON_SECRET bearer header) — not
 * registered in vercel.json, same Hobby-plan limitation as the rest.
 *
 * Live mode only: service-role client throughout, no demo-mode branch —
 * there's no real inbox to broadcast to in the in-memory store.
 */

const TIER_PERCENT: Record<1 | 2 | 3, number> = { 1: 30, 2: 45, 3: 100 };
const SEND_CONCURRENCY = 10;
const LIST_USERS_PAGE_SIZE = 1000;

const site = () => process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

type AdminClient = ReturnType<typeof createAdminClient>;

type DiscountGameRow = {
  game_id: string;
  slug: string;
  title: string;
  venue_name: string | null;
  venue_address: string | null;
  starts_at: string;
  effective_price_kobo: number;
};

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const summary: Record<string, { matched: number; applied: number; emailed: number }> = {};

  for (const tier of [1, 2, 3] as const) {
    const { data: games, error } = await admin.rpc("list_games_for_discount_tier", { p_tier: tier });
    if (error) {
      console.error(`[cron/game-fill-discount] tier ${tier} query failed:`, error.message);
      summary[`tier${tier}`] = { matched: 0, applied: 0, emailed: 0 };
      continue;
    }

    let applied = 0;
    let emailed = 0;
    for (const game of (games ?? []) as DiscountGameRow[]) {
      try {
        const { error: applyError } = await admin.rpc("admin_apply_game_discount", {
          p_game_id: game.game_id,
          p_tier: tier,
          p_percent: TIER_PERCENT[tier],
          p_expires_at: game.starts_at,
        });
        if (applyError) {
          console.error(`[cron/game-fill-discount] apply ${game.game_id}: ${applyError.message}`);
          continue;
        }
        applied++;
        emailed += await broadcastGameDiscount(admin, game, tier);
      } catch (err) {
        console.error(`[cron/game-fill-discount] ${game.game_id}:`, err);
      }
    }
    summary[`tier${tier}`] = { matched: (games ?? []).length, applied, emailed };
  }

  return NextResponse.json(summary);
}

async function broadcastGameDiscount(
  admin: AdminClient,
  game: DiscountGameRow,
  tier: 1 | 2 | 3,
): Promise<number> {
  const { data: participants } = await admin
    .from("game_participants")
    .select("user_id")
    .eq("game_id", game.game_id)
    .neq("status", "withdrawn");
  const excluded = new Set((participants ?? []).map((p) => p.user_id as string));

  let sent = 0;
  let page = 1;
  // Every notifiable user on the platform, paginated — there's no existing
  // "list every user" precedent in this codebase (every other cron emails a
  // small targeted row set), so this walks the Admin API directly rather
  // than inventing an unverified direct read of auth.users from SQL.
  while (true) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: LIST_USERS_PAGE_SIZE });
    if (error || !data) break;

    const candidates = data.users.filter((u) => u.email && !excluded.has(u.id));
    if (candidates.length > 0) {
      const { data: prefs } = await admin
        .from("profiles")
        .select("id, full_name, email_notifications_enabled, suspended")
        .in("id", candidates.map((u) => u.id));
      const prefById = new Map((prefs ?? []).map((p) => [p.id as string, p]));

      const recipients = candidates.filter((u) => {
        const pref = prefById.get(u.id);
        return pref && pref.email_notifications_enabled !== false && !pref.suspended;
      });

      for (let i = 0; i < recipients.length; i += SEND_CONCURRENCY) {
        const batch = recipients.slice(i, i + SEND_CONCURRENCY);
        const results = await Promise.all(
          batch.map(async (u) => {
            try {
              const pref = prefById.get(u.id)!;
              const { subject, html, text } = gameFillDiscountEmail({
                fullName: (pref.full_name as string) ?? "there",
                tier,
                title: game.title,
                venueName: game.venue_name ?? "Venue to be confirmed",
                address: game.venue_address ?? "",
                kickoffISO: game.starts_at,
                priceKobo: game.effective_price_kobo,
                viewUrl: `${site()}/games/${game.slug}`,
              });
              await sendMail({ to: u.email!, subject, html, text });
              return true;
            } catch (err) {
              console.error(`[cron/game-fill-discount] email to ${u.id} failed:`, err);
              return false;
            }
          }),
        );
        sent += results.filter(Boolean).length;
      }
    }

    if (data.users.length < LIST_USERS_PAGE_SIZE) break;
    page++;
  }

  return sent;
}
