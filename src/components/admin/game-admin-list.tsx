"use client";

import { useState } from "react";
import Link from "next/link";
import { formatRelativeDay, formatTime, formatNaira } from "@/lib/format";
import { SearchIcon, GroupIcon, PinIcon } from "@/components/icons";
import type { GameFull } from "@/lib/data/repo";

type ScopeFilter = "all" | "public" | "squad";

export function GameAdminList({ games }: { games: GameFull[] }) {
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<ScopeFilter>("all");
  const [now] = useState(() => Date.now());

  const filtered = games.filter((g) => {
    const venue = g.pitch?.venue.name ?? g.offPlatformVenue?.name ?? "";
    const hay = `${g.title} ${g.host?.fullName ?? ""} ${venue} ${g.squad?.name ?? ""}`.toLowerCase();
    if (!hay.includes(q.toLowerCase())) return false;
    if (scope === "public" && g.squad) return false;
    if (scope === "squad" && !g.squad) return false;
    return true;
  });

  return (
    <div>
      <div className="card-t p-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="relative min-w-0 flex-1">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-muted">
              <SearchIcon size={15} />
            </span>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by title, host, venue or squad"
              className="w-full rounded-full border border-glass-border bg-glass py-2.5 pl-9 pr-4 text-[13.5px] outline-none transition focus:border-green/50"
            />
          </div>
          <div className="flex shrink-0 overflow-x-auto rounded-full border border-glass-border bg-glass p-1" aria-label="Scope">
            {(["all", "public", "squad"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setScope(s)}
                className={`rounded-full px-3 py-1.5 text-[12px] font-bold capitalize transition ${
                  scope === s ? "bg-green text-[#051530]" : "text-ink-muted hover:text-ink"
                }`}
              >
                {s === "all" ? "All games" : s}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-3 text-[12.5px] text-ink-muted">
          Showing {filtered.length} of {games.length} games
        </div>
      </div>

      <div className="mt-4 space-y-2.5">
        {filtered.map((g) => (
          <GameAdminRow key={g.id} game={g} now={now} />
        ))}
        {filtered.length === 0 && (
          <p className="py-6 text-center text-[13.5px] text-ink-soft">No games match those filters.</p>
        )}
      </div>
    </div>
  );
}

function GameAdminRow({ game, now }: { game: GameFull; now: number }) {
  const venueName = game.pitch?.venue.name ?? game.offPlatformVenue?.name ?? "Host-provided venue";
  const venueArea = game.pitch?.venue.area ?? game.offPlatformVenue?.area ?? "";
  const live = now >= new Date(game.startsAt).getTime() && now < new Date(game.endsAt).getTime();
  const ended = now >= new Date(game.endsAt).getTime();

  return (
    <div className="card-t card-t-hover flex items-center gap-3 p-3.5">
      <Link href={`/games/${game.slug}`} className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {live && <span className="live-dot" />}
          <span className="truncate text-[14px] font-semibold">{game.title}</span>
          {game.squad && (
            <span className="chip-t !border-purple/35 !bg-purple/12 !text-purple">
              <GroupIcon size={11} />
              {game.squad.name}
            </span>
          )}
          {ended && <span className="chip-t !text-ink-muted">Ended</span>}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-ink-muted">
          <span>Hosted by {game.host?.fullName ?? "Unknown"}</span>
          <span className="flex items-center gap-1">
            <PinIcon size={12} />
            {venueName}
            {venueArea ? ` · ${venueArea}` : ""}
          </span>
          <span>
            {formatRelativeDay(game.startsAt)} {formatTime(game.startsAt)}
          </span>
          <span>
            {game.filled}/{game.capacity} filled
          </span>
          <span>{formatNaira(game.pricePerPlayerKobo)}/player</span>
        </div>
      </Link>
      <Link href={`/games/${game.slug}/report`} className="btn-t btn-ghost-t shrink-0 !px-3 !py-2 !text-[12px]">
        Report
      </Link>
    </div>
  );
}
