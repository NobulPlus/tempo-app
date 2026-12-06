import Link from "next/link";
import { formatNaira, formatRelativeDay, formatTime } from "@/lib/format";
import { PinIcon, ClockIcon, ShieldIcon } from "@/components/icons";
import { fillHeat } from "@/lib/tournaments/model";
import { FillBar } from "@/components/match/match-day";
import type { UpcomingTournamentMatch, UpcomingRegistrationTournament } from "@/lib/tournaments/repo";

/** Same visual weight as GameCard, so the two interleave cleanly in
 * "Starting soon" and /games — but a tournament match has no host, price
 * or join button, so it links back to the tournament instead. */
export function TournamentMatchCard({ match }: { match: UpcomingTournamentMatch }) {
  return (
    <article className="card-t card-t-hover relative flex flex-col overflow-hidden p-5">
      <span className="spokes-t" />

      <div className="relative flex flex-wrap items-center gap-2">
        <span className="chip-t !border !border-orange/35 !bg-orange/10 !text-orange">
          <ShieldIcon size={13} className="mr-1 inline" />
          Tournament
        </span>
        <span className="chip-t capitalize">{match.stage === "knockout" ? "Knockout" : "Group stage"}</span>
      </div>

      <Link href={`/tournaments/${match.tournamentId}`} className="relative mt-3.5 block">
        <h3 className="text-[19px] font-bold leading-snug transition-colors hover:text-green">
          {match.home} vs {match.away}
        </h3>
      </Link>

      <div className="relative mt-1.5 flex items-center gap-1.5 text-[13.5px] text-ink-soft">
        <PinIcon size={14} />
        {match.venue}
        {match.court ? ` · Court ${match.court}` : ""}
      </div>

      <p className="relative mt-3 text-[14px] text-ink-soft">{match.tournamentTitle}</p>

      <div className="relative mt-4 flex items-center gap-1.5 text-[13.5px] text-ink-soft">
        <ClockIcon size={14} />
        {formatRelativeDay(match.startsAt)} · {formatTime(match.startsAt)}
      </div>

      <Link
        href={`/tournaments/${match.tournamentId}`}
        className="btn-t btn-ghost-t relative mt-4 w-full !py-3.5 !text-[14.5px]"
      >
        View tournament
      </Link>
    </article>
  );
}

/** Same slot, for a tournament that's still taking registrations rather
 * than one with an actual scheduled match yet — soonest-kickoff teaser. */
export function TournamentRegistrationCard({ tournament: t }: { tournament: UpcomingRegistrationTournament }) {
  const percent = Math.round((t.teams / Math.max(1, t.teamLimit)) * 100);
  return (
    <article className="card-t card-t-hover relative flex flex-col overflow-hidden p-5">
      <span className="spokes-t" />

      <div className="relative flex flex-wrap items-center gap-2">
        <span className="chip-t !border !border-orange/35 !bg-orange/10 !text-orange">
          <ShieldIcon size={13} className="mr-1 inline" />
          Tournament
        </span>
        <span className="chip-t">Registration open</span>
        {t.visibility === "private" && (
          <span className="chip-t !border !border-white/15 !bg-white/6">Private · sign in to view</span>
        )}
      </div>

      <Link href={`/tournaments/${t.id}`} className="relative mt-3.5 block">
        <h3 className="text-[19px] font-bold leading-snug transition-colors hover:text-green">{t.title}</h3>
      </Link>

      <div className="relative mt-1.5 flex items-center gap-1.5 text-[13.5px] text-ink-soft">
        <PinIcon size={14} />
        {t.venue}
      </div>

      <div className="relative mt-4 flex items-center gap-1.5 text-[13.5px] text-ink-soft">
        <ClockIcon size={14} />
        {formatRelativeDay(t.startsAt)} · {formatTime(t.startsAt)}
      </div>

      <div className="relative mt-4">
        <div className="mb-2 flex items-center justify-between text-[13px] text-ink-soft">
          <span>
            {t.teams}/{t.teamLimit} teams
          </span>
          <span className="font-semibold">{formatNaira(t.priceKobo)} per player</span>
        </div>
        <FillBar percent={percent} heat={fillHeat(t.teams, t.teamLimit)} />
      </div>

      <Link
        href={`/tournaments/${t.id}`}
        className="btn-t btn-green-t relative mt-4 w-full !py-3.5 !text-[14.5px]"
      >
        View tournament
      </Link>
    </article>
  );
}

/** Compact variant for dense grids / the homepage rail when space is tight. */
export function TournamentMatchCardMini({ match }: { match: UpcomingTournamentMatch }) {
  return (
    <Link
      href={`/tournaments/${match.tournamentId}`}
      className="card-t card-t-hover relative block overflow-hidden p-4"
    >
      <span className="spokes-t" />
      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-[15px] font-bold">
            {match.home} vs {match.away}
          </div>
          <div className="mt-0.5 truncate text-[12.5px] text-ink-soft">
            {match.venue} · {formatTime(match.startsAt)}
          </div>
        </div>
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-orange/10 text-orange">
          <ShieldIcon size={20} />
        </span>
      </div>
      <div className="relative mt-2.5 truncate text-[12.5px] text-ink-muted">{match.tournamentTitle}</div>
    </Link>
  );
}
