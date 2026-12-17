import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getGameReport, gameVenueSummary } from "@/lib/data/repo";
import { getCurrentUser } from "@/lib/session";
import { formatNaira, formatDayShort, formatTime } from "@/lib/format";
import { TXN_LABELS } from "@/components/admin/finance-board";
import { ReportPrintButton } from "@/components/match/report-print-button";

export const dynamic = "force-dynamic";

export default async function GameReportPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=/games/${slug}/report`);

  const report = await getGameReport(slug);
  if (!report) notFound();
  const { game, transactions } = report;

  const isHost = user.id === game.hostId;
  if (!isHost && user.role !== "admin") redirect(`/games/${slug}`);

  const venue = gameVenueSummary(game);
  const collectedKobo = game.participants
    .filter((p) => ["confirmed", "played", "no_show"].includes(p.status))
    .reduce((sum, p) => sum + p.paidKobo, 0);
  const markupKobo = game.joinerMarkupKobo ?? 0;
  const venueCostKobo = game.hostPitchCostKobo ?? 0;
  const commissionKobo = game.platformCommissionKobo ?? 0;
  const hostEarningsKobo = game.hostEarningsKobo ?? 0;
  const hostReimbursedKobo = game.hostReimbursedKobo ?? 0;
  const tempoRevenueKobo = markupKobo + commissionKobo;
  const hostProfitKobo = hostReimbursedKobo + hostEarningsKobo;

  const STATUS_LABEL: Record<string, string> = {
    confirmed: "Confirmed",
    waitlist: "Waitlisted",
    withdrawn: "Withdrawn",
    no_show: "No-show",
    played: "Played",
    pending_payment: "Payment pending",
  };

  return (
    <div className="container-t max-w-3xl py-8">
      <div className="no-print flex items-center justify-between">
        <Link href={`/games/${game.slug}`} className="text-[13px] font-semibold text-ink-muted hover:text-ink">
          ← Back to game
        </Link>
        <ReportPrintButton />
      </div>

      <div className="mt-5">
        <h1 className="text-[24px] font-bold">{game.title} — session report</h1>
        <p className="mt-1 text-[13.5px] text-ink-soft">
          {venue.name} · {venue.area} · {formatDayShort(game.startsAt)} {formatTime(game.startsAt)}–{formatTime(game.endsAt)}
        </p>
        <p className="mt-1 text-[12.5px] capitalize text-ink-muted">
          Status: {game.status}
          {game.rescheduledFromStartsAt && ` · moved from ${formatDayShort(game.rescheduledFromStartsAt)} ${formatTime(game.rescheduledFromStartsAt)}`}
        </p>
      </div>

      <section className="mt-6 card-t p-5">
        <h2 className="text-[16px] font-bold">Roster ({game.participants.length})</h2>
        <div className="mt-3 space-y-1.5">
          {game.participants.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-3 text-[13.5px]">
              <span className="min-w-0 truncate">
                {p.player?.fullName ?? "Unknown"} {p.userId === game.hostId && <span className="text-ink-muted">(host)</span>}
              </span>
              <span className="shrink-0 text-ink-muted">{STATUS_LABEL[p.status] ?? p.status}</span>
              <span className="w-24 shrink-0 text-right font-semibold">{formatNaira(p.paidKobo)}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-5 card-t p-5">
        <h2 className="text-[16px] font-bold">Finances</h2>
        <div className="mt-3 space-y-1.5 text-[13.5px]">
          <FinRow label="Collected from players" value={formatNaira(collectedKobo)} />
          <FinRow label="Joiner markup (Tempo revenue)" value={formatNaira(markupKobo)} />
          {!game.pitch && (
            <>
              <FinRow label="Paid to venue" value={`− ${formatNaira(venueCostKobo)}`} />
              <FinRow label="Tempo commission (25% of profit)" value={`− ${formatNaira(commissionKobo)}`} />
            </>
          )}
          <FinRow label="Host earnings settled" value={formatNaira(hostEarningsKobo)} />
          <FinRow label="Host pitch cost reimbursed" value={formatNaira(hostReimbursedKobo)} />
          <div className="my-2 border-t border-glass-border" />
          <FinRow label="Host's take so far" value={formatNaira(hostProfitKobo)} bold />
          <FinRow label="Tempo's revenue from this session" value={formatNaira(tempoRevenueKobo)} bold />
        </div>
      </section>

      <section className="mt-5 card-t p-5">
        <h2 className="text-[16px] font-bold">Transaction ledger ({transactions.length})</h2>
        {transactions.length === 0 ? (
          <p className="mt-2 text-[13px] text-ink-soft">No wallet transactions recorded for this game.</p>
        ) : (
          <div className="mt-3 space-y-1.5">
            {transactions.map((t) => {
              const isCredit = t.amountKobo >= 0;
              return (
                <div key={t.id} className="flex items-center justify-between gap-3 text-[12.5px]">
                  <span className="min-w-0 truncate text-ink-soft">
                    {TXN_LABELS[t.type] ?? t.type} · {formatDayShort(t.createdAt)} {formatTime(t.createdAt)}
                  </span>
                  <span className={`shrink-0 font-semibold ${isCredit ? "text-green" : ""}`}>
                    {isCredit ? "+" : "−"}
                    {formatNaira(Math.abs(t.amountKobo))}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

function FinRow({ label, value, bold = false }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex items-center justify-between ${bold ? "font-bold text-green" : ""}`}>
      <span className={bold ? "" : "text-ink-soft"}>{label}</span>
      <span>{value}</span>
    </div>
  );
}
