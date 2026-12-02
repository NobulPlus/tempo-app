import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { isSupabaseConfigured } from "@/lib/supabase/server";
import { isKorapayConfigured } from "@/lib/payments/korapay";
import { isFlutterwaveConfigured } from "@/lib/payments/flutterwave";
import { MembershipPurchaseForm } from "@/components/membership/membership-purchase-form";
import { ClaimCreditButton } from "@/components/membership/claim-credit-button";
import { formatDayShort } from "@/lib/format";
import { CheckIcon, StarIcon, CloseIcon } from "@/components/icons";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Membership",
  robots: { index: false, follow: false },
};

export default async function MembershipPage({
  searchParams,
}: {
  searchParams: Promise<{ purchase?: string; reason?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/membership");

  const { purchase, reason } = await searchParams;
  const providers = {
    korapay: !isSupabaseConfigured() || isKorapayConfigured(),
    flutterwave: isFlutterwaveConfigured(),
  };

  const playerActive = Boolean(
    user.playerMembershipExpiresAt && new Date(user.playerMembershipExpiresAt) > new Date(),
  );
  const hostActive = Boolean(
    user.hostMembershipExpiresAt && new Date(user.hostMembershipExpiresAt) > new Date(),
  );

  return (
    <div className="py-12">
      <div className="container-t max-w-4xl">
        <h1 className="font-display text-[clamp(26px,4.5vw,36px)] font-extrabold tracking-[-.02em]">
          Membership
        </h1>
        <p className="mt-2 text-[15px] text-ink-soft">
          Two independent monthly plans — subscribe to either, both, or neither. Manual
          renewal: each plan runs 30 days from payment, with a reminder before it lapses.
        </p>

        {purchase === "success" && (
          <p className="mt-4 flex items-center gap-2 rounded-lg border border-green/30 bg-green/10 px-4 py-3 text-[13.5px] text-green">
            <CheckIcon size={15} />
            Payment successful — your membership is active.
          </p>
        )}
        {purchase === "error" && (
          <p className="mt-4 flex items-center gap-2 rounded-lg border border-orange/30 bg-orange/10 px-4 py-3 text-[13.5px] text-orange">
            <CloseIcon size={15} />
            {reason || "That payment didn't go through — nothing was activated."}
          </p>
        )}

        <div className="mt-8 grid gap-6 md:grid-cols-2">
          <MembershipCard
            title="Player"
            priceLabel="₦25,000/month"
            active={playerActive}
            expiresAt={user.playerMembershipExpiresAt}
            perks={[
              "Waived Tempo service fee on every booking",
              "1 free off-peak game credit per month",
              "2x points earn rate",
              "Priority waitlist — first in line when a spot opens",
            ]}
          >
            {playerActive ? (
              <>
                <ClaimCreditButton />
                <div className="mt-2.5">
                  <MembershipPurchaseForm plan="player" label="Renew now (₦25,000)" providers={providers} />
                </div>
              </>
            ) : (
              <MembershipPurchaseForm plan="player" label="Subscribe — ₦25,000/month" providers={providers} />
            )}
          </MembershipCard>

          <MembershipCard
            title="Host"
            priceLabel="₦35,000/month"
            active={hostActive}
            expiresAt={user.hostMembershipExpiresAt}
            perks={[
              "Featured placement above non-member hosts in search",
              "Commission lowered a further 3% — coming soon",
            ]}
          >
            <MembershipPurchaseForm
              plan="host"
              label={hostActive ? "Renew now (₦35,000)" : "Subscribe — ₦35,000/month"}
              providers={providers}
            />
          </MembershipCard>
        </div>
      </div>
    </div>
  );
}

function MembershipCard({
  title,
  priceLabel,
  active,
  expiresAt,
  perks,
  children,
}: {
  title: string;
  priceLabel: string;
  active: boolean;
  expiresAt: string | null;
  perks: string[];
  children: React.ReactNode;
}) {
  return (
    <div className="card-t p-6 md:p-7">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-[18px] font-bold">
          <StarIcon size={17} className="text-green" />
          {title}
        </h2>
        <span className="text-[13px] font-semibold text-ink-muted">{priceLabel}</span>
      </div>

      {active ? (
        <p className="mt-2 text-[13px] font-semibold text-green">
          Active — renews or lapses {expiresAt ? formatDayShort(expiresAt) : ""}
        </p>
      ) : (
        <p className="mt-2 text-[13px] text-ink-muted">Not subscribed</p>
      )}

      <ul className="mt-4 space-y-2">
        {perks.map((perk) => (
          <li key={perk} className="flex items-start gap-2 text-[13.5px] text-ink-soft">
            <CheckIcon size={14} className="mt-0.5 shrink-0 text-green" />
            {perk}
          </li>
        ))}
      </ul>

      <div className="mt-5">{children}</div>
    </div>
  );
}
