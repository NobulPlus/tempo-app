import type { MatchHeat } from "@/lib/types";
export type TournamentFormat = "knockout" | "round_robin" | "groups_knockout";
/** Same thresholds as getMatchState's game-fill heat, applied to team/roster fill. */
export function fillHeat(filled: number, capacity: number): MatchHeat {
  if (filled >= capacity) return "full";
  const percent = (filled / Math.max(1, capacity)) * 100;
  if (percent >= 75) return "hot";
  if (percent >= 45) return "warm";
  return "cold";
}
export interface TournamentTeam { id: string; name: string; captainId?: string; group: number }
export interface TournamentEntry {
  userId: string; name: string; teamId: string; paid: boolean; payerId?: string;
  ticket?: string; checkedInAt?: string; removedReason?: string;
}
export interface TournamentInvite { teamId: string; userId: string; name: string; invitedBy: string }
export interface TournamentMatch {
  id: string; stage: "group" | "knockout"; round: number; home: string; away?: string;
  homeScore?: number; awayScore?: number; winner?: string; complete: boolean;
  startsAt?: string; court?: string;
}
export interface Tournament {
  id: string; organizerId: string; title: string; description: string; venue: string;
  startsAt: string; endsAt: string; visibility: "public" | "private"; accessHash?: string;
  unlockedUsers: string[]; teamLimit: number; teamSize: number; minimumPlayers: number;
  priceKobo: number; format: TournamentFormat; groupCount: number; qualifiers: number;
  winPoints: number; drawPoints: number; rules: string;
  substitutionRules: string; tieBreakRules: string; formatDuration: string;
  status: "registration" | "live" | "completed" | "cancelled";
  teams: TournamentTeam[]; entries: TournamentEntry[]; matches: TournamentMatch[];
  teamInvites: TournamentInvite[];
  settled: boolean;
  checkInStaff?: { userId: string; handle: string }[];
  tieBreakOrder?: string[]; tieBreakReason?: string;
}
export interface Transfer { userId: string; amount: number; type: "tournament_payment" | "tournament_refund" | "tournament_earnings" }
export function projectTournament(t: Tournament, userId?: string) {
  const host = t.organizerId === userId;
  const staff = !!t.checkInStaff?.some(person => person.userId === userId);
  const unlocked = t.visibility === "public" || host || staff || t.unlockedUsers.includes(userId ?? "");
  const safe: Tournament = { ...t, accessHash: undefined, unlockedUsers: [],
    checkInStaff: host ? t.checkInStaff : undefined,
    teams: unlocked ? t.teams : [], matches: unlocked ? t.matches : [],
    tieBreakOrder: unlocked ? t.tieBreakOrder : undefined, tieBreakReason: unlocked ? t.tieBreakReason : undefined,
    entries: unlocked ? t.entries.filter(e => !e.removedReason || host || e.userId === userId).map(e => ({ ...e,
      payerId: undefined, ticket: e.userId === userId ? e.ticket : undefined })) : [],
    teamInvites: unlocked ? t.teamInvites.filter(i => host || i.userId === userId
      || t.teams.some(team => team.id === i.teamId && team.captainId === userId)) : [] };
  return { tournament: safe, unlocked, host, staff, userId };
}
export type TournamentCommand =
  | { kind: "tiebreak"; order: string[]; reason: string }
  | { kind: "add_team"; name: string; group: number }
  | { kind: "join"; teamId: string }
  | { kind: "captain"; teamId: string; userId: string }
  | { kind: "remove"; userId: string; reason: string }
  | { kind: "pay"; team: boolean }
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
  return rows.sort((a,b) => b.points-a.points || (b.scored-b.conceded)-(a.scored-a.conceded) || b.scored-a.scored || (t.tieBreakOrder ? t.tieBreakOrder.indexOf(a.teamId)-t.tieBreakOrder.indexOf(b.teamId) : a.name.localeCompare(b.name)));
}
