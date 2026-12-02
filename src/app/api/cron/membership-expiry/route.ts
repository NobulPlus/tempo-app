import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createUserNotification } from "@/lib/notifications";
import { sendMail } from "@/lib/mail/transport";
import { membershipExpiryReminderEmail } from "@/lib/mail/templates";

/**
 * Intended to run daily (not registered in vercel.json — scheduling is
 * external today, same as every other cron route in this project).
 *
 * Billing is manual renewal only — no card tokenization exists anywhere in
 * this codebase — so there is no status to flip here. "Active" is always
 * computed live as `expires_at > now()` wherever a perk is checked
 * (platform fee waiver, 2x points, waitlist priority, search placement).
 * This cron's only job is reminding a member before that happens, once,
 * via the *_reminded_at guard column.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  if (!secret || authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const windowEnd = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  const now = new Date().toISOString();

  let sent = 0;
  for (const plan of ["player", "host"] as const) {
    const expiresColumn = plan === "player" ? "player_membership_expires_at" : "host_membership_expires_at";
    const remindedColumn = plan === "player" ? "player_membership_reminded_at" : "host_membership_reminded_at";

    const { data: rows, error } = await admin
      .from("profiles")
      .select(`id, full_name, ${expiresColumn}`)
      .gt(expiresColumn, now)
      .lte(expiresColumn, windowEnd)
      .is(remindedColumn, null);

    if (error) {
      console.error(`[cron/membership-expiry] ${plan} query failed:`, error.message);
      continue;
    }

    for (const row of (rows ?? []) as Record<string, unknown>[]) {
      const userId = row.id as string;
      const fullName = (row.full_name as string | null) ?? "there";
      const expiresAt = row[expiresColumn] as string;

      try {
        const { data: authUser } = await admin.auth.admin.getUserById(userId);
        const email = authUser?.user?.email;
        if (email) {
          const { subject, html, text } = membershipExpiryReminderEmail({ fullName, plan, expiresAtISO: expiresAt });
          await sendMail({ to: email, subject, html, text });
        }
        await createUserNotification({
          userId,
          kind: "membership",
          title: `Your Tempo ${plan === "player" ? "Player" : "Host"} membership expires soon`,
          body: "Renew to keep your perks without a gap.",
          href: "/membership",
        });
        await admin.from("profiles").update({ [remindedColumn]: new Date().toISOString() }).eq("id", userId);
        sent += 1;
      } catch (err) {
        console.error(`[cron/membership-expiry] reminder failed for ${userId}:`, err);
      }
    }
  }

  return NextResponse.json({ sent });
}
