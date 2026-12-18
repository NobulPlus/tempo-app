import type { MatchHeat } from "@/lib/types";
export type TournamentFormat = "knockout" | "round_robin" | "groups_knockout" | "americano";
/** Same thresholds as getMatchState's game-fill heat, applied to team/roster fill. */
export function fillHeat(filled: number, capacity: number): MatchHeat {
  if (filled >= capacity) return "full";
  const percent = (filled / Math.max(1, capacity)) * 100;
  if (percent >= 75) return "hot";
  if (percent >= 45) return "warm";
  return "cold";
}
/** `freeEntry` teams don't charge members to join — set by the organiser or an
    admin via the `set_team_free` command. Toggling it on refunds anyone already
    paid on that team; toggling it off never retroactively charges past joiners. */
export interface TournamentTeam { id: string; name: string; captainId?: string; group: number; freeEntry?: boolean }
export interface TournamentEntry {
  userId: string; name: string; teamId: string; paid: boolean; payerId?: string;
  /** Organiser vouched this player already paid them outside the app (cash, bank transfer).
      No wallet transfer backs this, so refunds and settlement must never touch it. */
  offlinePaid?: boolean;
  /** Joined (or was refunded into) a free-entry team — paid is true but no wallet
      transfer backs it, so settlement must exclude this from organiser earnings. */
  waived?: boolean;
  ticket?: string; checkedInAt?: string; removedReason?: string;
}
export interface TournamentInvite { teamId: string; userId: string; name: string; invitedBy: string }
/** A team slot paid for before anyone has filled it — "pay for team" tops these up to
    teamSize, and the next player(s) to join that team consume one for free. */
export interface TeamReserve { teamId: string; payerId: string }
export interface TournamentMatch {
  id: string; stage: "group" | "knockout"; round: number; home: string; away?: string;
  homeScore?: number; awayScore?: number; winner?: string; complete: boolean;
  startsAt?: string; court?: string;
}
export interface Tournament {
  id: string; organizerId: string; title: string; description: string; venue: string;
  startsAt: string; endsAt: string; visibility: "public" | "private"; accessHash?: string;
  unlockedUsers: string[]; teamLimit: number; teamSize: number; minimumPlayers: number;
  priceKobo: number; format: TournamentFormat; groupCount: number;
  /** Teams qualifying for the knockout stage — per group for groups_knockout, overall for americano. */
  qualifiers: number;
  winPoints: number; drawPoints: number; rules: string;
  /** Americano only: the fixed total two teams' scores must sum to in a group match. */
  matchPoints: number;
  /** Americano only: how many rotation rounds of pairings to generate at start(). */
  rounds: number;
  substitutionRules: string; tieBreakRules: string; formatDuration: string;
  status: "registration" | "live" | "completed" | "cancelled";
  teams: TournamentTeam[]; entries: TournamentEntry[]; matches: TournamentMatch[];
  teamInvites: TournamentInvite[]; teamReserves: TeamReserve[];
  settled: boolean;
  checkInStaff?: { userId: string; handle: string }[];
  tieBreakOrder?: string[]; tieBreakReason?: string;
  /** Keeps a tournament out of the public /tournaments listing without touching
   * its status or visibility — for test/throwaway tournaments that still have
   * real entries or wallet transactions tied to them, so they can't just be
   * deleted or cancelled. Direct links and admin still work as normal. */
  unlisted?: boolean;
}
export interface Transfer { userId: string; amount: number; type: "tournament_payment" | "tournament_refund" | "tournament_earnings" }
/** `isAdmin` grants read-only visibility into every tournament regardless of privacy —
    it never sets `host`, so admin never gains organiser write-controls (lock registration,
    record results, settle, etc.) just by being able to see what's happening. */
export function projectTournament(t: Tournament, userId?: string, isAdmin = false) {
  const host = t.organizerId === userId;
  const staff = !!t.checkInStaff?.some(person => person.userId === userId);
  const unlocked = t.visibility === "public" || host || staff || isAdmin || t.unlockedUsers.includes(userId ?? "");
  const safe: Tournament = { ...t, accessHash: undefined, unlockedUsers: [],
    checkInStaff: host || isAdmin ? t.checkInStaff : undefined,
    teams: unlocked ? t.teams : [], matches: unlocked ? t.matches : [],
    tieBreakOrder: unlocked ? t.tieBreakOrder : undefined, tieBreakReason: unlocked ? t.tieBreakReason : undefined,
    entries: unlocked ? t.entries.filter(e => !e.removedReason || host || isAdmin || e.userId === userId).map(e => ({ ...e,
      payerId: undefined, ticket: e.userId === userId ? e.ticket : undefined })) : [],
    teamInvites: unlocked ? t.teamInvites.filter(i => host || isAdmin || i.userId === userId
      || t.teams.some(team => team.id === i.teamId && team.captainId === userId)) : [],
    teamReserves: unlocked ? t.teamReserves : [] };
  return { tournament: safe, unlocked, host, staff, userId, isAdmin };
}
export type TournamentCommand =
  | { kind: "tiebreak"; order: string[]; reason: string }
  | { kind: "add_team"; name: string; group: number }
  | { kind: "join"; teamId: string }
  | { kind: "captain"; teamId: string; userId: string }
  | { kind: "remove"; userId: string; reason: string }
  | { kind: "leave" }
  | { kind: "pay"; team: boolean }
  | { kind: "host_add"; teamId: string; userId: string; name: string }
  | { kind: "remove_team"; teamId: string }
  | { kind: "set_team_free"; teamId: string; free: boolean }
  | { kind: "start" } | { kind: "advance" } | { kind: "cancel" } | { kind: "settle" }
  | { kind: "result"; matchId: string; home: number; away: number; winner?: string }
  | { kind: "schedule"; matchId: string; startsAt: string; court: string }
  | { kind: "checkin"; code: string }
  | { kind: "accept_invite"; teamId: string }
  | { kind: "decline_invite"; teamId: string }
  | { kind: "revoke_invite"; teamId: string; userId: string };

export function standings(t: Tournament, group?: number) {
  const rows = t.teams.filter(team => group === undefined || team.group === group).map(team => ({
    teamId: team.id, name: team.name, played: 0, won: 0, drawn: 0, lost: 0, scored: 0, conceded: 0, points: 0,
  }));
  for (const m of t.matches.filter(m => m.stage === "group" && m.complete)) {
    for (const row of rows) {
      if (row.teamId !== m.home && row.teamId !== m.away) continue;
      const own = row.teamId === m.home ? m.homeScore! : m.awayScore!;
      const other = row.teamId === m.home ? m.awayScore! : m.homeScore!;
      row.played++; row.scored += own; row.conceded += other;
      if (own > other) { row.won++; row.points += t.winPoints; }
      else if (own === other) { row.drawn++; row.points += t.drawPoints; }
      else row.lost++;
    }
  }
  const tiebreak = (a: typeof rows[number], b: typeof rows[number]) =>
    t.tieBreakOrder ? t.tieBreakOrder.indexOf(a.teamId) - t.tieBreakOrder.indexOf(b.teamId) : a.name.localeCompare(b.name);
  // Americano ranks by raw points scored, not a win/draw/loss table — a mid-stage
  // cutover and odd-count byes mean teams won't all have played the same number of
  // matches, so scored-conceded (which only matches scored when play counts are equal)
  // would disagree with the real leaderboard.
  return rows.sort((a,b) => t.format === "americano" ? b.scored-a.scored || tiebreak(a,b)
    : b.points-a.points || (b.scored-b.conceded)-(a.scored-a.conceded) || b.scored-a.scored || tiebreak(a,b));
}
