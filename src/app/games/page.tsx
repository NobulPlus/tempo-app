import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { listGames } from "@/lib/data/repo";
import { getUpcomingTournamentMatches, getUpcomingRegistrationTournaments } from "@/lib/tournaments/repo";
import { GameCard } from "@/components/match/game-card";
import { TournamentMatchCard, TournamentRegistrationCard } from "@/components/tournaments/tournament-match-card";
import { GameFilters } from "@/components/match/game-filters";
import { Reveal } from "@/components/ui/reveal";
import { FlameIcon, ShieldIcon } from "@/components/icons";
import type { SkillLevel } from "@/lib/types";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Join an open game in Lagos",
  description:
    "Open football games across Lagos you can join solo. See who's playing, how many spots are left, and whether the game is guaranteed to go ahead.",
};

export default async function GamesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]) as string | undefined;

  const sport = (one("sport") as "all" | "football" | "other") ?? "all";
  const [games, tournamentMatches, tournamentRegistrations] = await Promise.all([
    listGames({
      q: one("q"),
      level: (one("level") as SkillLevel) ?? "all",
      when: (one("when") as "all" | "today" | "tomorrow" | "week") ?? "all",
      side: (one("side") as "all" | "island" | "mainland") ?? "all",
      sport,
    }),
    getUpcomingTournamentMatches(6),
    getUpcomingRegistrationTournaments(6),
  ]);
  // Tournament matches/registrations aren't covered by the pickup-game
  // filters above (no level/price/side), so they're shown as their own
  // section rather than merged into the filtered grid.
  const tournamentItems = [
    ...tournamentMatches.map((m) => ({ kind: "match" as const, startsAt: m.startsAt, match: m })),
    ...tournamentRegistrations.map((t) => ({ kind: "registration" as const, startsAt: t.startsAt, tournament: t })),
  ].sort((a, b) => a.startsAt.localeCompare(b.startsAt)).slice(0, 6);
  const showTournamentItems = tournamentItems.length > 0 && !one("q");

  return (
    <div className="py-12">
      <div className="container-t">
        <div className="grain-t relative overflow-hidden rounded-2xl">
          <span className="spokes-t" />
          <div className="relative flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="font-display text-[clamp(32px,6vw,50px)] font-extrabold tracking-[-.02em]">
                Join a <span className="text-gradient-brand">game</span>
              </h1>
              <p className="mt-3 max-w-2xl text-[17px] text-ink-soft">
                Turn up alone, leave with a team. Every game shows how many players it
                needs to be guaranteed — hit the number and it&apos;s definitely on.
              </p>
            </div>
            <Link href="/host" className="btn-t btn-ghost-t">
              Host your own
            </Link>
          </div>
        </div>

        <Suspense fallback={<div className="mt-8 h-40" />}>
          <GameFilters resultCount={games.length} />
        </Suspense>

        {showTournamentItems && (
          <Reveal className="mt-8">
            <div className="mb-3 flex items-center gap-2 text-[13px] font-bold tracking-[1.5px] text-ink-muted">
              <ShieldIcon size={15} className="text-orange" />
              TOURNAMENTS
            </div>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {tournamentItems.map((item, i) => (
                <Reveal key={item.kind === "match" ? item.match.id : item.tournament.id} delay={Math.min(i, 6) * 60}>
                  {item.kind === "match" ? (
                    <TournamentMatchCard match={item.match} />
                  ) : (
                    <TournamentRegistrationCard tournament={item.tournament} />
                  )}
                </Reveal>
              ))}
            </div>
          </Reveal>
        )}

        {games.length === 0 ? (
          <div className="card-t mt-10 p-12 text-center">
            <h2 className="text-[20px] font-bold">No games match that</h2>
            <p className="mx-auto mt-2 max-w-md text-ink-soft">
              Nothing on with those filters. Widen the search — or host a game
              yourself and let people come to you.
            </p>
            <Link href="/host" className="btn-t btn-green-t mt-6">
              Host a game
            </Link>
          </div>
        ) : (
          <>
            {games.length > 1 && (
              <Reveal className="mt-8">
                <div className="mb-3 flex items-center gap-2 text-[13px] font-bold tracking-[1.5px] text-ink-muted">
                  <FlameIcon size={15} className="text-orange" />
                  KICKING OFF SOONEST
                </div>
                <div className="mx-auto max-w-xl">
                  <GameCard game={games[0]} />
                </div>
              </Reveal>
            )}

            {(() => {
              const rest = games.length > 1 ? games.slice(1) : games;
              if (sport !== "all") {
                return (
                  <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                    {rest.map((g, i) => (
                      <Reveal key={g.id} delay={Math.min(i, 6) * 60}>
                        <GameCard game={g} />
                      </Reveal>
                    ))}
                  </div>
                );
              }
              const football = rest.filter((g) => g.activityType === "football");
              const other = rest.filter((g) => g.activityType !== "football");
              return (
                <>
                  {football.length > 0 && (
                    <div className="mt-8">
                      <h2 className="text-[13px] font-bold tracking-[1.5px] text-ink-muted">FOOTBALL</h2>
                      <div className="mt-3 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                        {football.map((g, i) => (
                          <Reveal key={g.id} delay={Math.min(i, 6) * 60}>
                            <GameCard game={g} />
                          </Reveal>
                        ))}
                      </div>
                    </div>
                  )}
                  {other.length > 0 && (
                    <div className="mt-10">
                      <h2 className="text-[13px] font-bold tracking-[1.5px] text-ink-muted">OTHER SPORTS</h2>
                      <div className="mt-3 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                        {other.map((g, i) => (
                          <Reveal key={g.id} delay={Math.min(i, 6) * 60}>
                            <GameCard game={g} />
                          </Reveal>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </>
        )}
      </div>
    </div>
  );
}
