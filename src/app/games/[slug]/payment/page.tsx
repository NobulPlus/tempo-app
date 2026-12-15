import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getGameBySlug } from "@/lib/data/repo";
import { getCurrentUser } from "@/lib/session";
import { isSupabaseConfigured } from "@/lib/supabase/server";
import { isKorapayConfigured } from "@/lib/payments/korapay";
import { isFlutterwaveConfigured } from "@/lib/payments/flutterwave";
import { TopupForm } from "@/components/wallet/topup-form";

export default async function GamePaymentPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ amount?: string }>;
}) {
  const { slug } = await params;
  const { amount } = await searchParams;
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/games/${slug}/payment${amount ? `?amount=${amount}` : ""}`)}`);
  const game = await getGameBySlug(slug);
  if (!game) notFound();

  const lockedNaira = Number(amount);
  const locked = Number.isInteger(lockedNaira) && lockedNaira >= 500 && lockedNaira <= 500_000 ? lockedNaira : undefined;

  return (
    <main className="container-t max-w-2xl py-12">
      <Link href={`/games/${slug}`} className="text-green">
        ← {game.title}
      </Link>
      <h1 className="my-4 text-3xl font-bold">Add Tempo credit</h1>
      <p className="mb-5 text-ink-soft">
        {locked
          ? "Add exactly what you're short, then return to the game to finish joining."
          : "Add Tempo credit using the payment provider, then return to the game to join."}{" "}
        A spot on the roster is only reserved once you&apos;ve paid in full.
      </p>
      <TopupForm
        providers={{ korapay: !isSupabaseConfigured() || isKorapayConfigured(), flutterwave: isFlutterwaveConfigured() }}
        lockedAmountNaira={locked}
        next={`/games/${slug}`}
      />
      <Link href={`/games/${slug}`} className="btn-t btn-ghost-t mt-5">
        Return to game and join
      </Link>
    </main>
  );
}
