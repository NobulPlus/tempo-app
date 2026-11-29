import { randomUUID } from "node:crypto";
import { standings, type Tournament, type TournamentCommand, type Transfer } from "./model";

function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
function knockout(t: Tournament, ids: string[], round: number) {
  // First round uses a power-of-two bracket. Byes advance automatically.
  const size = 2 ** Math.ceil(Math.log2(ids.length));
  const byes = size - ids.length;
  let index = 0;
  for (let i = 0; i < size / 2; i++) {
    const home = ids[index++];
    const away = i < byes ? undefined : ids[index++];
    t.matches.push({ id: randomUUID(), stage: "knockout", round, home, away,
      complete: !away, winner: !away ? home : undefined });
  }
}
function league(t: Tournament, ids: string[]) {
  const rotation: (string | null)[] = [...ids];
  if (rotation.length % 2) rotation.push(null);
  for (let round = 1; round < rotation.length; round++) {
    for (let i = 0; i < rotation.length / 2; i++) {
      const home = rotation[i], away = rotation[rotation.length - 1 - i];
      if (home && away) t.matches.push({ id: randomUUID(), stage: "group", round, home, away, complete: false });
    }
    rotation.splice(1, 0, rotation.pop()!);
  }
}
export function applyCommand(original: Tournament, actor: { id: string; fullName: string }, command: TournamentCommand, now = new Date()) {
  const t = structuredClone(original);
  const transfers: Transfer[] = [];
  const host = actor.id === t.organizerId;
  const active = t.entries.filter(e => !e.removedReason);
  const mine = active.find(e => e.userId === actor.id);
  const registration = () => assert(t.status === "registration" && now < new Date(t.startsAt), "Registration is closed.");
  const hostOnly = () => assert(host, "Only the organiser can do this.");
  const refund = (entry: typeof t.entries[number]) => {
    if (entry.paid && entry.payerId && t.priceKobo) transfers.push({ userId: entry.payerId, amount: t.priceKobo, type: "tournament_refund" });
    entry.paid = false; delete entry.ticket; delete entry.payerId;
  };
  assert(t.status !== "cancelled", "This tournament was cancelled.");
  switch (command.kind) {
    case "tiebreak": {
      hostOnly();
      assert(t.status === "live" && t.matches.every(m => m.stage === "group" && m.complete), "Finish group matches before resolving ties.");
      assert(command.order.length === t.teams.length && new Set(command.order).size === t.teams.length && command.order.every(id => t.teams.some(team => team.id === id)), "Rank every team exactly once.");
      assert(command.reason.trim().length >= 5, "Explain the tie-break decision.");
      t.tieBreakOrder = command.order; t.tieBreakReason = command.reason.trim(); break;
    }
    case "add_team": {
      hostOnly(); registration();
      const name = command.name.trim();
      assert(name.length >= 2 && name.length <= 80, "Team names must be 2–80 characters.");
      assert(t.teams.length < t.teamLimit, "All team spots are filled.");
      assert(!t.teams.some(team => team.name.toLowerCase() === name.toLowerCase()), "That team already exists.");
      assert(Number.isInteger(command.group) && command.group >= 1 && command.group <= t.groupCount, "Invalid group.");
      t.teams.push({ id: randomUUID(), name, group: command.group }); break;
    }
    case "join": {
      registration();
      assert(t.visibility === "public" || host || t.unlockedUsers.includes(actor.id), "Enter the private access code first.");
      assert(!t.entries.some(e => e.userId === actor.id), "You already joined or were removed. Contact the organiser.");
      assert(t.teams.some(team => team.id === command.teamId), "Team not found.");
      assert(active.filter(e => e.teamId === command.teamId).length < t.teamSize, "This team is full.");
      t.entries.push({ userId: actor.id, name: actor.fullName, teamId: command.teamId, paid: t.priceKobo === 0,
        ticket: t.priceKobo === 0 ? randomUUID() : undefined }); break;
    }
    case "captain": {
      hostOnly(); registration();
      const team = t.teams.find(team => team.id === command.teamId);
      assert(team && active.some(e => e.teamId === team.id && e.userId === command.userId), "Choose a current team member.");
      team.captainId = command.userId; break;
    }
    case "remove": {
      registration();
      const entry = active.find(e => e.userId === command.userId);
      assert(entry, "Player not found.");
      const team = t.teams.find(team => team.id === entry.teamId)!;
      assert(host || team.captainId === actor.id, "Only the organiser or this team's captain can remove a player.");
      assert(command.reason.trim().length >= 5 && command.reason.trim().length <= 500, "Provide a removal reason of 5–500 characters.");
      refund(entry); entry.removedReason = command.reason.trim();
      if (team.captainId === entry.userId) delete team.captainId;
      break;
    }
    case "pay": {
      registration(); assert(mine, "Join a team before paying.");
      const entries = command.team ? active.filter(e => e.teamId === mine.teamId && !e.paid) : [mine].filter(e => !e.paid);
      assert(entries.length, "Already paid.");
      transfers.push({ userId: actor.id, amount: -t.priceKobo * entries.length, type: "tournament_payment" });
      for (const e of entries) { e.paid = true; e.payerId = actor.id; e.ticket = randomUUID(); }
      break;
    }
    case "start": {
      hostOnly(); assert(t.status === "registration", "Fixtures already generated.");
      assert(t.teams.length >= 2, "At least two teams are needed.");
      assert(t.teams.every(team => active.filter(e => e.teamId === team.id && e.paid).length >= t.minimumPlayers), "Every team needs the minimum number of paid players.");
      assert(active.every(e => e.paid), "Remove unpaid registrations or collect payment before starting.");
      if (t.format === "knockout") knockout(t, t.teams.map(team => team.id), 1);
      else if (t.format === "round_robin") league(t, t.teams.map(team => team.id));
      else {
        for (let group = 1; group <= t.groupCount; group++) {
          const ids = t.teams.filter(team => team.group === group).map(team => team.id);
          assert(ids.length > t.qualifiers, "Each group needs more teams than qualifying places.");
          league(t, ids);
        }
      }
      t.status = "live"; break;
    }
    case "result": {
      hostOnly(); assert(t.status === "live", "Tournament is not live.");
      const m = t.matches.find(m => m.id === command.matchId);
      assert(m && m.away, "Match not found or is a bye.");
      assert(!m.complete, "This result is final and cannot be overwritten.");
      assert([command.home, command.away].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 10000), "Enter valid non-negative scores.");
      if (m.stage === "knockout") {
        m.winner = command.home > command.away ? m.home : command.away > command.home ? m.away : command.winner;
        assert(m.winner === m.home || m.winner === m.away, "Choose the tie-break winner.");
      }
      m.homeScore = command.home; m.awayScore = command.away; m.complete = true;
      if (t.format === "round_robin" && t.matches.every(m => m.complete)) t.status = "completed";
      break;
    }
    case "advance": {
      hostOnly(); assert(t.status === "live", "Tournament is not live.");
      const bracket = t.matches.filter(m => m.stage === "knockout");
      if (!bracket.length) {
        assert(t.format === "groups_knockout" && t.matches.every(m => m.complete), "Finish all group matches first.");
        const groups = Array.from({ length: t.groupCount }, (_, i) => standings(t, i + 1));
        for (const rows of groups) {
          const a = rows[t.qualifiers - 1], b = rows[t.qualifiers];
          assert(t.tieBreakOrder || !b || a.points !== b.points || a.scored-a.conceded !== b.scored-b.conceded || a.scored !== b.scored,
            "Qualification is tied on points, score difference and scores for. A tie-break is required before advancing.");
        }
        const ids = Array.from({ length: t.qualifiers }, (_, rank) => groups.map(rows => rows[rank].teamId)).flat();
        knockout(t, ids, 1);
      } else {
        const round = Math.max(...bracket.map(m => m.round));
        const current = bracket.filter(m => m.round === round);
        assert(current.every(m => m.complete), "Finish this round first.");
        if (current.length === 1) t.status = "completed";
        else knockout(t, current.map(m => m.winner!), round + 1);
      }
      break;
    }
    case "schedule": {
      hostOnly(); assert(t.status === "live", "Generate fixtures first.");
      const m = t.matches.find(m => m.id === command.matchId);
      assert(m && !m.complete, "Only upcoming matches can be scheduled.");
      const start = new Date(command.startsAt);
      assert(start >= new Date(t.startsAt) && start < new Date(t.endsAt), "Schedule the match within the event hours.");
      assert(command.court.trim().length > 0 && command.court.length <= 80, "Enter the court or pitch.");
      assert(!t.matches.some(other => other.id !== m.id && other.startsAt === start.toISOString() && (other.court === command.court.trim() || [other.home,other.away].some(id => id === m.home || id === m.away))), "Court or team already scheduled at this time.");
      m.startsAt = start.toISOString(); m.court = command.court.trim(); break;
    }
    case "accept_invite": {
      registration();
      const invite = t.teamInvites.find(i => i.teamId === command.teamId && i.userId === actor.id);
      assert(invite, "Invite not found or already resolved.");
      assert(!t.entries.some(e => e.userId === actor.id), "You already joined or were removed. Contact the organiser.");
      assert(active.filter(e => e.teamId === command.teamId).length < t.teamSize, "This team is full.");
      t.entries.push({ userId: actor.id, name: invite.name, teamId: command.teamId, paid: t.priceKobo === 0,
        ticket: t.priceKobo === 0 ? randomUUID() : undefined });
      t.teamInvites = t.teamInvites.filter(i => i !== invite);
      break;
    }
    case "decline_invite": {
      const invite = t.teamInvites.find(i => i.teamId === command.teamId && i.userId === actor.id);
      assert(invite, "Invite not found or already resolved.");
      t.teamInvites = t.teamInvites.filter(i => i !== invite);
      break;
    }
    case "revoke_invite": {
      const invite = t.teamInvites.find(i => i.teamId === command.teamId && i.userId === command.userId);
      assert(invite, "Invite not found or already resolved.");
      const team = t.teams.find(team => team.id === command.teamId)!;
      assert(host || team.captainId === actor.id, "Only the organiser or this team's captain can revoke invites.");
      t.teamInvites = t.teamInvites.filter(i => i !== invite);
      break;
    }
    case "checkin": {
      assert(host || t.checkInStaff?.some(person => person.userId === actor.id), "Only the organiser or assigned check-in staff can do this.");
      assert(now >= new Date(t.startsAt) && now <= new Date(t.endsAt), "Check-in is available during event hours.");
      const code = command.code.replace(/^TEMPO-CHECKIN:/, "").trim();
      const entry = active.find(e => e.ticket === code && e.paid);
      assert(entry, "Invalid or revoked ticket.");
      assert(!entry.checkedInAt, "Player is already checked in.");
      entry.checkedInAt = now.toISOString(); break;
    }
    case "cancel": {
      hostOnly(); assert(!t.settled && t.status !== "completed", "Completed or settled tournaments cannot be cancelled.");
      active.forEach(refund); t.status = "cancelled"; break;
    }
    case "settle": {
      hostOnly(); assert(t.status === "completed" && now >= new Date(t.endsAt) && !t.settled, "Settle once, after the completed event ends.");
      const amount = active.filter(e => e.paid).length * t.priceKobo;
      if (amount) transfers.push({ userId: t.organizerId, amount, type: "tournament_earnings" });
      t.settled = true; break;
    }
  }
  return { tournament: t, transfers };
}
