import "server-only";
import { randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/server";
import { requireUser, getCurrentUser } from "@/lib/session";
import { store } from "@/lib/data/store";
import { getWalletBalance } from "@/lib/data/repo";
import { applyCommand } from "./engine";
import { createTournamentSchema, commandSchema } from "./validation";
import { projectTournament, type Tournament, type Transfer } from "./model";

/** Thrown instead of letting a debit hit commit_tournament's generic
 * "Insufficient Tempo credit" exception, so the caller can send the player
 * straight to a top-up for the exact shortfall instead of a dead-end toast. */
export class InsufficientWalletError extends Error {
  constructor(public readonly shortfallKobo: number) {
    super("You don't have enough Tempo credit for this yet.");
  }
}

type Row = { id: string; state: Tournament; revision: number };
const globalStore = globalThis as typeof globalThis & { tournamentDemo?: Map<string, Row> };
function demo() { return globalStore.tournamentDemo ??= new Map(); }
function normalize(row: Row | null): Row | null {
  if (row) {
    row.state.teamInvites ??= [];
    row.state.teamReserves ??= [];
    row.state.substitutionRules ??= "";
    row.state.tieBreakRules ??= "";
    row.state.formatDuration ??= "";
    row.state.matchPoints ??= 24;
    row.state.rounds ??= 1;
  }
  return row;
}
async function read(id: string): Promise<Row | null> {
  if (!isSupabaseConfigured()) return normalize(structuredClone(demo().get(id) ?? null));
  const { data, error } = await createAdminClient().from("tournaments").select("id,state,revision").eq("id", id).maybeSingle();
  if (error) throw new Error("Tournament storage is unavailable. Apply the tournament migrations.");
  return normalize(data as Row | null);
}
async function commit(row: Row, actor: string, state: Tournament, transfers: Transfer[] = []) {
  if (isSupabaseConfigured()) {
    const { error } = await createAdminClient().rpc("commit_tournament", { p_id: row.id, p_actor: actor, p_revision: row.revision, p_state: state, p_transfers: transfers });
    if (error) throw new Error(error.message);
    return;
  }
  if (demo().get(row.id)?.revision !== row.revision) throw new Error("Tournament changed. Refresh and try again.");
  const s = store();
  const balances = { ...s.wallets };
  for (const transfer of transfers) {
    balances[transfer.userId] = (balances[transfer.userId] ?? 0) + transfer.amount;
    if (balances[transfer.userId] < 0) throw new Error("Insufficient Tempo credit. Top up your wallet first.");
  }
  for (const transfer of transfers) {
    s.wallets[transfer.userId] = (s.wallets[transfer.userId] ?? 0) + transfer.amount;
    s.walletTransactions.push({ id: randomUUID(), userId: transfer.userId, type: transfer.type, amountKobo: transfer.amount,
      balanceAfterKobo: s.wallets[transfer.userId], status: "completed", reference: `TOURN-${randomUUID()}`, provider: null,
      providerRef: null, bookingId: null, gameId: null, createdAt: new Date().toISOString() });
  }
  demo().set(row.id, { ...row, state, revision: row.revision + 1 });
}
export async function createTournament(input: unknown) {
  const user = await requireUser();
  if (!user.identityVerified) throw new Error("Complete identity verification before hosting a tournament.");
  const parsed = createTournamentSchema.safeParse(input);
  if (!parsed.success) throw new Error(parsed.error.issues[0].message);
  const { accessCode, ...fields } = parsed.data;
  const id = randomUUID();
  const state: Tournament = { ...fields, id, organizerId: user.id, status: "registration", teams: [], entries: [], matches: [],
    teamInvites: [], teamReserves: [], unlockedUsers: [], settled: false, groupCount: fields.format === "groups_knockout" ? fields.groupCount : 1,
    accessHash: fields.visibility === "private" ? scryptSync(accessCode.trim(), id, 32).toString("hex") : undefined };
  if (isSupabaseConfigured()) {
    const { error } = await createAdminClient().from("tournaments").insert({ id, organizer_id: user.id, state });
    if (error) throw new Error("Unable to create tournament. Check that tournament migrations are applied.");
  } else demo().set(id, { id, state, revision: 0 });
  return id;
}
export async function mutateTournament(id: string, input: unknown) {
  const user = await requireUser();
  const parsed = commandSchema.safeParse(input);
  if (!parsed.success) throw new Error(parsed.error.issues[0].message);
  const row = await read(id);
  if (!row) throw new Error("Tournament not found.");
  const { tournament, transfers } = applyCommand(row.state, user, parsed.data, new Date(), user.role === "admin");
  const debitKobo = -transfers
    .filter((t) => t.userId === user.id && t.amount < 0)
    .reduce((sum, t) => sum + t.amount, 0);
  if (debitKobo > 0) {
    const balance = await getWalletBalance(user.id);
    if (balance < debitKobo) throw new InsufficientWalletError(debitKobo - balance);
  }
  await commit(row, user.id, tournament, transfers);
}
export async function assignTournamentStaff(id: string, handle: string, remove: boolean) {
  const actor = await requireUser();
  const row = await read(id);
  if (!row || row.state.organizerId !== actor.id) throw new Error("Only the organiser can assign check-in staff.");
  const normalized = handle.trim().replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9_.-]{2,40}$/.test(normalized)) throw new Error("Enter an existing Tempo handle.");
  let profile: { id: string; handle: string } | undefined;
  if (isSupabaseConfigured()) {
    const { data, error } = await createAdminClient().from("profiles").select("id,handle").eq("handle", normalized).eq("suspended", false).maybeSingle();
    if (error) throw new Error("Unable to look up that account.");
    profile = data ?? undefined;
  } else profile = store().profiles.find(p => p.handle === normalized && !p.suspended);
  if (!profile) throw new Error("Account not found.");
  const staff = row.state.checkInStaff ?? [];
  row.state.checkInStaff = staff.filter(person => person.userId !== profile.id);
  if (!remove) {
    if (row.state.checkInStaff.length >= 10) throw new Error("A maximum of 10 check-in staff is supported.");
    row.state.checkInStaff.push({ userId: profile.id, handle: profile.handle });
  }
  await commit(row, actor.id, row.state);
}
function escapeLike(value: string) {
  return value.replace(/[%_\\]/g, (char) => `\\${char}`);
}
export async function searchTournamentPlayers(id: string, teamId: string, query: string) {
  const actor = await requireUser();
  const row = await read(id);
  if (!row) throw new Error("Tournament not found.");
  const team = row.state.teams.find((team) => team.id === teamId);
  if (!team) throw new Error("Team not found.");
  const host = row.state.organizerId === actor.id;
  if (!host && team.captainId !== actor.id) throw new Error("Only the organiser or this team's captain can search players.");
  const q = query.trim();
  if (q.length < 2) return [];
  const exclude = new Set([
    ...row.state.entries.map((e) => e.userId),
    ...row.state.teamInvites.map((i) => i.userId),
  ]);
  type Result = { id: string; handle: string; fullName: string; avatarUrl: string | null };
  let matches: Result[];
  if (isSupabaseConfigured()) {
    const pattern = `%${escapeLike(q)}%`;
    const [byHandle, byName] = await Promise.all([
      createAdminClient().from("profiles").select("id,handle,full_name,avatar_url").eq("suspended", false).ilike("handle", pattern).limit(8),
      createAdminClient().from("profiles").select("id,handle,full_name,avatar_url").eq("suspended", false).ilike("full_name", pattern).limit(8),
    ]);
    if (byHandle.error || byName.error) throw new Error("Search is unavailable right now.");
    const byId = new Map<string, Result>();
    for (const profileRow of [...(byHandle.data ?? []), ...(byName.data ?? [])]) {
      byId.set(profileRow.id, { id: profileRow.id, handle: profileRow.handle, fullName: profileRow.full_name, avatarUrl: profileRow.avatar_url });
    }
    matches = [...byId.values()];
  } else {
    const needle = q.toLowerCase();
    matches = store().profiles.filter((p) => !p.suspended && (p.handle.includes(needle) || p.fullName.toLowerCase().includes(needle)))
      .map((p) => ({ id: p.id, handle: p.handle, fullName: p.fullName, avatarUrl: p.avatarUrl }));
  }
  return matches.filter((p) => !exclude.has(p.id) && p.id !== actor.id).slice(0, 8);
}
export async function inviteToTeam(id: string, teamId: string, targetUserId: string) {
  const actor = await requireUser();
  const row = await read(id);
  if (!row) throw new Error("Tournament not found.");
  const t = row.state;
  if (t.status !== "registration" || new Date() >= new Date(t.startsAt)) throw new Error("Registration is closed.");
  const team = t.teams.find((team) => team.id === teamId);
  if (!team) throw new Error("Team not found.");
  const host = t.organizerId === actor.id;
  if (!host && team.captainId !== actor.id) throw new Error("Only the organiser or this team's captain can invite players.");
  if (t.entries.some((e) => e.userId === targetUserId)) throw new Error("That player already joined or was removed from this tournament.");
  if (t.teamInvites.some((i) => i.userId === targetUserId)) throw new Error("That player already has a pending invite.");
  const active = t.entries.filter((e) => !e.removedReason);
  const spotsTaken = active.filter((e) => e.teamId === teamId).length + t.teamInvites.filter((i) => i.teamId === teamId).length;
  if (spotsTaken >= t.teamSize) throw new Error("This team is full.");

  let profile: { id: string; fullName: string } | undefined;
  if (isSupabaseConfigured()) {
    const { data, error } = await createAdminClient().from("profiles").select("id,full_name").eq("id", targetUserId).eq("suspended", false).maybeSingle();
    if (error) throw new Error("Unable to look up that player.");
    profile = data ? { id: data.id, fullName: data.full_name } : undefined;
  } else {
    const found = store().profiles.find((p) => p.id === targetUserId && !p.suspended);
    profile = found ? { id: found.id, fullName: found.fullName } : undefined;
  }
  if (!profile) throw new Error("Player not found.");

  const next = structuredClone(t);
  next.teamInvites.push({ teamId, userId: profile.id, name: profile.fullName, invitedBy: actor.id });
  if (next.visibility === "private" && !next.unlockedUsers.includes(profile.id)) next.unlockedUsers.push(profile.id);
  await commit(row, actor.id, next);
}
/** Organiser-only: place a real Tempo player straight onto a roster, vouching they
    already paid outside the app. Looks the profile up server-side like inviteToTeam,
    rather than trusting a client-supplied name, then runs it through the same engine
    command path (and its capacity/registration checks) as every other roster change. */
export async function addPlayerDirectly(id: string, teamId: string, targetUserId: string) {
  const actor = await requireUser();
  const row = await read(id);
  if (!row) throw new Error("Tournament not found.");
  if (row.state.organizerId !== actor.id) throw new Error("Only the organiser can add a player directly.");
  if (row.state.entries.some((e) => e.userId === targetUserId)) throw new Error("That player already joined or was removed from this tournament.");
  if (row.state.teamInvites.some((i) => i.userId === targetUserId)) throw new Error("That player already has a pending invite.");
  let profile: { id: string; fullName: string } | undefined;
  if (isSupabaseConfigured()) {
    const { data, error } = await createAdminClient().from("profiles").select("id,full_name").eq("id", targetUserId).eq("suspended", false).maybeSingle();
    if (error) throw new Error("Unable to look up that player.");
    profile = data ? { id: data.id, fullName: data.full_name } : undefined;
  } else {
    const found = store().profiles.find((p) => p.id === targetUserId && !p.suspended);
    profile = found ? { id: found.id, fullName: found.fullName } : undefined;
  }
  if (!profile) throw new Error("Player not found.");
  const { tournament, transfers } = applyCommand(row.state, actor, { kind: "host_add", teamId, userId: profile.id, name: profile.fullName });
  await commit(row, actor.id, tournament, transfers);
}
export async function unlockTournament(id: string, code: string) {
  const user = await requireUser();
  if (code.length > 100) throw new Error("Invalid access code.");
  const row = await read(id);
  if (!row) throw new Error("Tournament not found.");
  if (row.state.visibility === "public" || row.state.unlockedUsers.includes(user.id)) return;
  if (isSupabaseConfigured()) {
    const { data, error } = await createAdminClient().rpc("attempt_tournament_access", { p_id: id, p_user: user.id });
    if (error) throw new Error("Unable to verify access right now.");
    if (!data) throw new Error("Too many access attempts. Try again in 15 minutes.");
  }
  const hash = scryptSync(code.trim(), id, 32);
  if (!row.state.accessHash || !timingSafeEqual(hash, Buffer.from(row.state.accessHash, "hex"))) throw new Error("Invalid access code.");
  row.state.unlockedUsers.push(user.id);
  await commit(row, user.id, row.state);
}
async function readAllRows(): Promise<Row[]> {
  if (!isSupabaseConfigured()) return [...demo().values()];
  const { data, error } = await createAdminClient().from("tournaments").select("id,state,revision").order("created_at", { ascending: false });
  if (error) throw new Error("Tournament storage is unavailable. Apply the tournament migrations.");
  return data as Row[];
}
/** Every tournament is listed for anyone to discover, signed in or not —
 * a private one just shows a lock badge. Viewing the full board still
 * needs sign-in, and joining a team still needs the organiser's access
 * code (see projectTournament / unlockTournament). */
export async function listTournaments() {
  const rows = await readAllRows();
  return rows.filter(({ state: t }) => !t.unlisted)
    .map(({ state: t }) => ({ id: t.id, title: t.title, venue: t.venue, startsAt: t.startsAt, status: t.status, teams: t.teams.length, teamLimit: t.teamLimit, priceKobo: t.priceKobo, visibility: t.visibility }));
}
export interface UpcomingTournamentMatch {
  id: string; tournamentId: string; tournamentTitle: string; venue: string;
  home: string; away: string; startsAt: string; court?: string; stage: "group" | "knockout";
}
/** Scheduled, not-yet-played matches from public tournaments only — feeds the
 * homepage "Starting soon" rail and the /games list alongside hosted pickup
 * games. Private tournaments are deliberately excluded: their team names and
 * schedule stay behind sign-in + the organiser's access code, same as the
 * tournament page itself, so this feed can never leak that. */
export async function getUpcomingTournamentMatches(limit = 3): Promise<UpcomingTournamentMatch[]> {
  const rows = await readAllRows();
  const now = Date.now();
  const items = rows.flatMap(({ state: t }) => {
    if (t.visibility !== "public" || t.unlisted) return [];
    const teamName = (id?: string) => t.teams.find((team) => team.id === id)?.name ?? "Bye";
    return t.matches
      .filter((m) => !m.complete && m.startsAt && new Date(m.startsAt).getTime() > now)
      .map((m) => ({
        id: m.id, tournamentId: t.id, tournamentTitle: t.title, venue: t.venue,
        home: teamName(m.home), away: teamName(m.away), startsAt: m.startsAt!, court: m.court, stage: m.stage,
      }));
  });
  return items.sort((a, b) => a.startsAt.localeCompare(b.startsAt)).slice(0, limit);
}
export interface UpcomingRegistrationTournament {
  id: string; title: string; venue: string; startsAt: string;
  teams: number; teamLimit: number; priceKobo: number; visibility: "public" | "private";
}
/** Tournaments still taking registrations, soonest first — the "teaser"
 * counterpart to getUpcomingTournamentMatches for tournaments that haven't
 * started yet. Private tournaments are included (same safe fields already
 * shown in the public /tournaments listing - no team names, no schedule
 * detail beyond kickoff time), just not unlisted ones. */
export async function getUpcomingRegistrationTournaments(limit = 3): Promise<UpcomingRegistrationTournament[]> {
  const rows = await readAllRows();
  const now = Date.now();
  return rows
    .map(({ state: t }) => t)
    .filter((t) => !t.unlisted && t.status === "registration" && new Date(t.startsAt).getTime() > now)
    .map((t) => ({ id: t.id, title: t.title, venue: t.venue, startsAt: t.startsAt, teams: t.teams.length, teamLimit: t.teamLimit, priceKobo: t.priceKobo, visibility: t.visibility }))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .slice(0, limit);
}
/** Upcoming tournaments this user organises or has a live (non-removed) roster spot in — for personal reminders, not the public listing. */
export async function listMyTournaments(userId: string) {
  const rows = await readAllRows();
  return rows
    .map(({ state: t }) => {
      if (t.status === "completed" || t.status === "cancelled") return null;
      const entry = t.entries.find((e) => e.userId === userId && !e.removedReason);
      const role: "organizer" | "player" | null = t.organizerId === userId ? "organizer" : entry ? "player" : null;
      if (!role) return null;
      return { id: t.id, title: t.title, venue: t.venue, startsAt: t.startsAt, status: t.status, teams: t.teams.length, teamLimit: t.teamLimit, priceKobo: t.priceKobo, role, paid: entry?.paid ?? true };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}
export async function getTournament(id: string) {
  const [row, user] = await Promise.all([read(id), getCurrentUser()]);
  if (!row) return null;
  return projectTournament(row.state, user?.id, user?.role === "admin");
}
/** Full admin view — every tournament including private/unlisted ones,
 * with the revenue and settlement numbers the public listing never shows. */
export async function listTournamentsAdmin() {
  const rows = await readAllRows();
  return rows.map(({ state: t }) => {
    const active = t.entries.filter((e) => !e.removedReason);
    const paid = active.filter((e) => e.paid);
    const collectedKobo = (paid.filter((e) => !e.offlinePaid && !e.waived).length + t.teamReserves.length) * t.priceKobo;
    return {
      id: t.id, title: t.title, venue: t.venue, organizerId: t.organizerId,
      startsAt: t.startsAt, endsAt: t.endsAt, status: t.status, visibility: t.visibility, unlisted: !!t.unlisted,
      teams: t.teams.length, teamLimit: t.teamLimit, freeTeams: t.teams.filter((team) => team.freeEntry).length,
      entries: active.length, paidEntries: paid.length, priceKobo: t.priceKobo, collectedKobo,
      settled: t.settled, needsSettlement: t.status === "completed" && !t.settled,
    };
  }).sort((a, b) => b.startsAt.localeCompare(a.startsAt));
}
