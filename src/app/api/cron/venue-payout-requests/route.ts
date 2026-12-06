import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Sweeps every venue's eligible settlements (pending, past their 24h hold)
 * into a venue_payout_requests row, so a venue owner never has to remember
 * to ask for their money — the cron is the only trigger (no self-serve
 * "request payout" button, unlike the host payout flow). An admin still
 * reviews the result from /admin/finance and executes the bank transfer
 * manually, same as host payouts — no provider transfer API exists anywhere
 * in this codebase.
 *
 * Intended weekly (e.g. Monday morning). Not registered in vercel.json —
 * scheduling is external today (cron-job.org), same as every other cron
 * route in this project; the Hobby plan rejects sub-daily schedules at
 * deploy time, and even daily-or-slower schedules are kept external for
 * consistency with the rest of this set.
 */

const MIN_PAYOUT_KOBO = 100000;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  if (!secret || authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: eligible, error } = await admin.rpc("list_venues_eligible_for_payout_request", {
    p_min_kobo: MIN_PAYOUT_KOBO,
  });
  if (error) {
    console.error("[cron/venue-payout-requests] load eligible venues failed:", error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  let created = 0;
  let failed = 0;

  for (const row of eligible ?? []) {
    try {
      const { error: createError } = await admin.rpc("admin_create_venue_payout_request", {
        p_venue_id: row.venue_id,
      });
      if (createError) {
        console.error("[cron/venue-payout-requests] create failed:", row.venue_id, createError.message);
        failed++;
        continue;
      }
      created++;
    } catch (err) {
      console.error("[cron/venue-payout-requests] venue failed:", row.venue_id, err);
      failed++;
    }
  }

  return NextResponse.json({ venuesChecked: eligible?.length ?? 0, created, failed });
}
