import Link from "next/link";
import { formatNaira, formatRelativeDay, formatTime } from "@/lib/format";
import { fillHeat } from "@/lib/tournaments/model";
import { FillBar } from "@/components/match/match-day";
import { ShieldIcon } from "@/components/icons";

export interface TournamentMiniSummary {
  id: string; title: string; venue: string; startsAt: string; status: string;
  teams: number; teamLimit: number; priceKobo: number;
  /** Only set when rendering a personal "yours" reminder, not the public teaser. */
  role?: "organizer" | "player"; paid?: boolean;
}

export function TournamentCardMini({ tournament: t }: { tournament: TournamentMiniSummary }) {
  const percent = Math.round((t.teams / Math.max(1, t.teamLimit)) * 100);
  return (
    <Link href={`/tournaments/${t.id}`} className="card-t card-t-hover relative block overflow-hidden p-4">
      <span className="spokes-t" />
      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-[15px] font-bold">{t.title}</div>
          <div className="mt-0.5 truncate text-[12.5px] text-ink-soft">
            {t.venue} · {formatRelativeDay(t.startsAt)} {formatTime(t.startsAt)}
          </div>
        </div>
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-orange/10 text-orange">
          <ShieldIcon size={20} />
        </span>
      </div>
      <div className="relative mt-3"><FillBar percent={percent} heat={fillHeat(t.teams, t.teamLimit)} /></div>
      <div className="relative mt-2 flex items-center justify-between text-[12.5px]">
        <span className="text-ink-soft">
          {t.role === "organizer" ? "You're organising" : t.role === "player" && t.paid === false ? "Payment required" : `${t.teams}/${t.teamLimit} teams`}
        </span>
        <span className="font-semibold">{formatNaira(t.priceKobo, { compact: true })}</span>
      </div>
    </Link>
  );
}
