import "server-only";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { createUserNotification } from "@/lib/notifications";

interface CompleteMembershipPaymentInput {
  reference: string;
  amountKobo: number;
  providerRef: string;
  raw: unknown;
}

type CompleteMembershipPaymentResult =
  | { ok: true; plan: "player" | "host" }
  | { ok: false; error: string };

/**
 * Completes a verified membership payment. Mirrors completeVerifiedWalletTopup
 * (wallet.ts) and completeVerifiedActionPayment (action-payments.ts) exactly —
 * look up the pending row, never trust the caller's amount without checking it
 * against what was actually invoiced, call the service-role RPC, then notify.
 */
export async function completeVerifiedMembershipPayment(
  input: CompleteMembershipPaymentInput,
): Promise<CompleteMembershipPaymentResult> {
  const admin = createAdminClient();
  const expected = await getExpectedMembershipPayment(admin, input.reference);
  if (!expected.ok) return expected;

  if (expected.completed) return { ok: true, plan: expected.plan };
  if (expected.amountKobo !== input.amountKobo) {
    return { ok: false, error: "Membership amount mismatch. Nothing was activated." };
  }

  const { error } = await admin.rpc("complete_membership_payment", {
    p_reference: input.reference,
    p_amount_kobo: input.amountKobo,
    p_provider_ref: input.providerRef,
    p_raw: input.raw as object,
  });
  if (error) return { ok: false, error: error.message };

  revalidateMembershipViews();

  const planLabel = expected.plan === "player" ? "Player" : "Host";
  await createUserNotification({
    userId: expected.userId,
    kind: "membership",
    title: `Tempo ${planLabel} membership active`,
    body: "Your membership payment was confirmed. Perks are live on your account now.",
    href: "/membership",
  });

  return { ok: true, plan: expected.plan };
}

/**
 * The nav's membership badge and the fee/points/placement perks it unlocks
 * all live in server-rendered pages cached under the shared layout — only
 * revalidatePath('/', 'layout') reliably busts that across the external
 * redirect back from checkout (same reasoning as wallet.ts's topup credit).
 */
function revalidateMembershipViews() {
  revalidatePath("/", "layout");
  revalidatePath("/membership");
  revalidatePath("/pitches");
  revalidatePath("/games");
}

async function getExpectedMembershipPayment(
  admin: ReturnType<typeof createAdminClient>,
  reference: string,
): Promise<
  | { ok: true; amountKobo: number; completed: boolean; userId: string; plan: "player" | "host" }
  | { ok: false; error: string }
> {
  const { data, error } = await admin
    .from("membership_payments")
    .select("amount_kobo, status, user_id, plan")
    .eq("reference", reference)
    .maybeSingle();

  if (error) return { ok: false, error: error.message };
  if (!data) return { ok: false, error: "Unknown Tempo membership reference." };

  return {
    ok: true,
    amountKobo: Number(data.amount_kobo),
    completed: data.status === "completed",
    userId: data.user_id as string,
    plan: data.plan as "player" | "host",
  };
}
