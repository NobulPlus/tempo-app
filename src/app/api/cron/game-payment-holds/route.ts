import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendMail } from "@/lib/mail/transport";
import { accountUpdateEmail, gameCancelledEmail, gameHoldExpiredEmail } from "@/lib/mail/templates";
import { replenishSavedPitchAvailability } from "@/lib/data/repo";

/**
 * Expires payment holds — a player who joined a paid game but couldn't
 * cover the full price gets 48h (capped to 2h before kickoff) to top up
 * the rest via pay_game_balance(). Past that deadline, expire_unpaid_game_
 * holds() (supabase/migrations/0023) refunds what they'd paid, drops them,
 * and promotes the next waitlisted player — this route just triggers that
 * and emails whoever got bumped. Same CRON_SECRET-first, service-role-
 * throughout pattern as src/app/api/cron/reminders/route.ts; added as a
 * second entry in vercel.json's crons array, same 10-minute cadence.
 */

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  if (!secret || authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const [
    { data: expired, error },
    { data: settledGames, error: settlementError },
  ] = await Promise.all([
    admin.rpc("expire_unpaid_game_holds"),
    admin.rpc("settle_ended_host_games"),
  ]);
  if (error) {
    console.error("[cron/game-payment-holds] rpc failed:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (settlementError) {
    console.error("[cron/game-payment-holds] host settlement rpc failed:", settlementError);
    return NextResponse.json({ error: settlementError.message }, { status: 500 });
  }
  // Expire the checkout intent before reassigning its slot. Otherwise a
  // re-assigned slot would leave its old paid-intent record pending forever.
  const { data: expiredCheckoutIntents, error: checkoutIntentError } = await admin.rpc(
    "expire_external_slot_payment_intents",
  );
  if (checkoutIntentError) {
    console.error("[cron/game-payment-holds] checkout intent expiry failed:", checkoutIntentError);
    return NextResponse.json({ error: checkoutIntentError.message }, { status: 500 });
  }

  const { data: bookingHoldsExpired, error: bookingHoldsError } = await admin.rpc("expire_booking_slot_holds");
  if (bookingHoldsError) {
    console.error("[cron/game-payment-holds] booking slot hold expiry failed:", bookingHoldsError);
    return NextResponse.json({ error: bookingHoldsError.message }, { status: 500 });
  }

  // Temporarily disabled: this auto-cancelled games before the fill-rate
  // discount broadcast (0081_game_fill_discount.sql) ever got a chance to
  // run, since its fixed deadline+2h cancellation point lands earlier than
  // every discount tier. Re-enable once the timing is reconciled with that
  // feature.
  const staleMinimumGames: { game_id: string; game_title: string; venue_name: string; kickoff_at: string }[] = [];

  let notified = 0;
  for (const row of expired ?? []) {
    try {
      const [{ data: authUser }, { data: profile }] = await Promise.all([
        admin.auth.admin.getUserById(row.user_id),
        admin.from("profiles").select("full_name").eq("id", row.user_id).maybeSingle(),
      ]);
      const email = authUser?.user?.email;
      if (!email) continue;

      const { subject, html, text } = gameHoldExpiredEmail({
        fullName: profile?.full_name ?? "there",
        title: row.game_title,
        venueName: row.venue_name,
        kickoffISO: row.kickoff_at,
        refundedKobo: Number(row.refunded_kobo ?? 0),
      });
      await sendMail({ to: email, subject, html, text });
      notified++;
    } catch (err) {
      console.error("[cron/game-payment-holds] notify failed:", err);
    }
  }

  let cancelledMinimumGamesNotified = 0;
  for (const row of staleMinimumGames ?? []) {
    cancelledMinimumGamesNotified += await notifyCancelledGameRefunds(admin, {
      gameId: row.game_id,
      title: row.game_title,
      venueName: row.venue_name,
      kickoffISO: row.kickoff_at,
    });
  }

  const queuedNotificationsEmailed = await deliverImportantNotifications(admin);
  let availabilitySchedules = 0;
  let availabilitySlotsCreated = 0;
  try {
    const replenished = await replenishSavedPitchAvailability();
    availabilitySchedules = replenished.schedules;
    availabilitySlotsCreated = replenished.slotsCreated;
  } catch (error) {
    console.error("[cron/game-payment-holds] availability replenishment failed:", error);
  }

  return NextResponse.json({
    expired: expired?.length ?? 0,
    hostGamesSettled: settledGames ?? 0,
    bookingSlotHoldsExpired: bookingHoldsExpired ?? 0,
    externalCheckoutIntentsExpired: expiredCheckoutIntents ?? 0,
    staleMinimumGamesCancelled: staleMinimumGames?.length ?? 0,
    notified,
    cancelledMinimumGamesNotified,
    queuedNotificationsEmailed,
    availabilitySchedules,
    availabilitySlotsCreated,
  });
}

/** Waitlist promotion and post-game host earnings originate in database
 * triggers. This small outbox keeps those triggers provider-agnostic while
 * guaranteeing a successful email is recorded only once. */
async function deliverImportantNotifications(admin: ReturnType<typeof createAdminClient>): Promise<number> {
  const { data: rows, error } = await admin
    .from("user_notifications")
    .select("id, user_id, kind, title, body, href")
    .in("kind", ["waitlist_promoted", "host_earnings", "booking", "squad_game_scheduled"])
    .is("email_sent_at", null)
    .order("created_at", { ascending: true })
    .limit(50);
  if (error) {
    console.error("[cron/game-payment-holds] notification email queue failed:", error.message);
    return 0;
  }

  let delivered = 0;
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  for (const row of rows ?? []) {
    try {
      const [{ data: authUser }, { data: profile }] = await Promise.all([
        admin.auth.admin.getUserById(row.user_id),
        admin.from("profiles").select("full_name").eq("id", row.user_id).maybeSingle(),
      ]);
      const email = authUser?.user?.email;
      if (!email) continue;
      const content = accountUpdateEmail({
        fullName: profile?.full_name ?? "there",
        title: row.title,
        body: row.body,
        ctaLabel:
          row.kind === "waitlist_promoted" || row.kind === "squad_game_scheduled"
            ? "View game"
            : row.kind === "booking"
              ? "View booking"
              : "View wallet",
        ctaUrl: `${site}${row.href ?? "/dashboard"}`,
      });
      if (!await sendMail({ to: email, ...content })) continue;
      await admin.from("user_notifications").update({ email_sent_at: new Date().toISOString() }).eq("id", row.id);
      delivered++;
    } catch (err) {
      console.error("[cron/game-payment-holds] notification email failed:", err);
    }
  }
  return delivered;
}

async function notifyCancelledGameRefunds(
  admin: ReturnType<typeof createAdminClient>,
  game: { gameId: string; title: string; venueName: string; kickoffISO: string },
): Promise<number> {
  const { data: rows } = await admin
    .from("game_cancellation_refunds")
    .select("id, user_id, amount_kobo")
    .eq("game_id", game.gameId)
    .is("notified_at", null);

  let notified = 0;
  for (const row of rows ?? []) {
    try {
      const [{ data: authUser }, { data: profile }] = await Promise.all([
        admin.auth.admin.getUserById(row.user_id),
        admin.from("profiles").select("full_name").eq("id", row.user_id).maybeSingle(),
      ]);
      const email = authUser?.user?.email;
      if (!email) continue;

      const content = gameCancelledEmail({
        fullName: profile?.full_name ?? "there",
        title: game.title,
        venueName: game.venueName,
        kickoffISO: game.kickoffISO,
        refundedKobo: Math.max(0, Number(row.amount_kobo ?? 0)),
      });
      await sendMail({ to: email, ...content });
      await admin
        .from("game_cancellation_refunds")
        .update({ notified_at: new Date().toISOString() })
        .eq("id", row.id);
      notified++;
    } catch (err) {
      console.error("[cron/game-payment-holds] cancellation notify failed:", err);
    }
  }
  return notified;
}
