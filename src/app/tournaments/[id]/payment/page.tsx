import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTournament } from "@/lib/tournaments/repo";
import { isSupabaseConfigured } from "@/lib/supabase/server";
import { isKorapayConfigured } from "@/lib/payments/korapay";
import { isFlutterwaveConfigured } from "@/lib/payments/flutterwave";
import { TopupForm } from "@/components/wallet/topup-form";
export default async function TournamentPaymentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ amount?: string }>;
}) {
  const { id } = await params;
  const { amount } = await searchParams;
  if (!/^[a-f0-9-]{36}$/i.test(id)) notFound();
  const data = await getTournament(id);
  if (!data) notFound();
  if (!data.userId) redirect(`/login?next=${encodeURIComponent(`/tournaments/${id}/payment${amount ? `?amount=${amount}` : ""}`)}`);
  // Unlike before, no longer requires an existing entry — a player topping up
  // to cover the shortfall for their very first join needs this page too.
  if (!data.unlocked) redirect(`/tournaments/${id}`);
  const lockedNaira = Number(amount);
  const locked = Number.isInteger(lockedNaira) && lockedNaira >= 500 && lockedNaira <= 500_000 ? lockedNaira : undefined;
  return <main className="container-t max-w-2xl py-12"><Link href={`/tournaments/${id}`} className="text-green">← {data.tournament.title}</Link><h1 className="my-4 text-3xl font-bold">Add tournament payment credit</h1><p className="mb-5 text-ink-soft">{locked ? "Add exactly what you're short, then return to your tournament to finish joining." : "Add credit using the payment provider, then return to your tournament to pay for yourself or your team."} Adding credit alone does not issue a tournament ticket.</p><TopupForm providers={{ korapay: !isSupabaseConfigured() || isKorapayConfigured(), flutterwave: isFlutterwaveConfigured() }} lockedAmountNaira={locked} next={`/tournaments/${id}`} /><Link href={`/tournaments/${id}`} className="btn-t btn-ghost-t mt-5">Return to tournament and pay</Link></main>;
}
