import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { isSupabaseConfigured, createClient } from "@/lib/supabase/server";
import { issueSalesIqVisitorToken } from "@/lib/salesiq-token";

/** Lets the signed-in client prove its identity to the Zobot without handing
 * the widget a raw, forgeable user id — see salesiq-token.ts. */
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  let email: string | null = null;
  if (isSupabaseConfigured()) {
    const sb = await createClient();
    const {
      data: { user: authUser },
    } = await sb.auth.getUser();
    email = authUser?.email ?? null;
  }

  return NextResponse.json(
    { token: issueSalesIqVisitorToken(user.id), fullName: user.fullName, email },
    { headers: { "Cache-Control": "no-store" } },
  );
}
