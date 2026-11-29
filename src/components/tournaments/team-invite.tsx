"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { searchTeamPlayersAction, inviteToTeamAction } from "@/app/tournaments/actions";

type Result = { id: string; handle: string; fullName: string; avatarUrl: string | null };

export function TeamInviteSearch({ tournamentId, teamId, onInvited }: { tournamentId: string; teamId: string; onInvited: () => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const requestId = useRef(0);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) return;
    const id = ++requestId.current;
    const timer = setTimeout(() => {
      startTransition(async () => {
        const result = await searchTeamPlayersAction(tournamentId, teamId, trimmed);
        if (id !== requestId.current) return;
        setResults(result.results ?? []);
        setOpen(true);
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [query, tournamentId, teamId]);

  const onChange = (value: string) => {
    setQuery(value);
    if (value.trim().length < 2) { setResults([]); setOpen(false); }
  };

  const invite = (player: Result) => {
    setError("");
    startTransition(async () => {
      const result = await inviteToTeamAction(tournamentId, teamId, player.id);
      if (result.error) setError(result.error);
      else { setQuery(""); setResults([]); setOpen(false); onInvited(); }
    });
  };

  return (
    <div className="relative mt-3">
      <input
        value={query}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => results.length && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="Search a Tempo player by name or handle to invite"
        className="w-full rounded-xl border border-white/12 bg-white/4 px-4 py-2.5 text-[13.5px] outline-none transition focus:border-green/50"
      />
      {open && (
        <div className="card-t animate-toast-in absolute inset-x-0 top-full z-10 mt-2 max-h-64 overflow-auto p-2">
          {pending && <p className="p-2 text-sm text-ink-muted">Searching…</p>}
          {!pending && !results.length && <p className="p-2 text-sm text-ink-muted">No matching players.</p>}
          {results.map((player) => (
            <button
              key={player.id}
              type="button"
              disabled={pending}
              onClick={() => invite(player)}
              className="flex w-full items-center justify-between gap-3 rounded-lg p-2 text-left text-sm transition hover:bg-glass"
            >
              <span>{player.fullName} <span className="text-ink-muted">@{player.handle}</span></span>
              <span className="text-green">Invite</span>
            </button>
          ))}
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-orange">{error}</p>}
    </div>
  );
}
