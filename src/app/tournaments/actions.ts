"use server";
import { revalidatePath } from "next/cache";
import { createTournament, mutateTournament, unlockTournament, assignTournamentStaff, searchTournamentPlayers, inviteToTeam, addPlayerDirectly, InsufficientWalletError } from "@/lib/tournaments/repo";

const UUID_RE = /^[a-f0-9-]{36}$/i;

export async function createTournamentAction(input: unknown) {
  try {
    const id = await createTournament(input);
    revalidatePath("/tournaments");
    return { id };
  } catch (error) { return { error: error instanceof Error ? error.message : "Unable to create tournament." }; }
}
export async function tournamentAction(id: string, input: unknown) {
  try {
    if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error("Invalid tournament.");
    await mutateTournament(id, input);
    revalidatePath(`/tournaments/${id}`); revalidatePath("/tournaments"); revalidatePath("/wallet"); revalidatePath("/", "layout");
    return { ok: true };
  } catch (error) {
    if (error instanceof InsufficientWalletError) return { error: error.message, shortfallKobo: error.shortfallKobo };
    return { error: error instanceof Error ? error.message : "Unable to update tournament." };
  }
}
export async function unlockTournamentAction(id: string, code: string) {
  try {
    if (!/^[a-f0-9-]{36}$/i.test(id) || typeof code !== "string") throw new Error("Invalid tournament or code.");
    await unlockTournament(id, code);
    revalidatePath(`/tournaments/${id}`);
    return { ok: true };
  } catch (error) { return { error: error instanceof Error ? error.message : "Unable to unlock registration." }; }
}
export async function searchTeamPlayersAction(id: string, teamId: string, query: string) {
  try {
    if (!UUID_RE.test(id) || !UUID_RE.test(teamId) || typeof query !== "string") throw new Error("Invalid request.");
    const results = await searchTournamentPlayers(id, teamId, query);
    return { results };
  } catch (error) { return { error: error instanceof Error ? error.message : "Search failed.", results: [] as never[] }; }
}
export async function inviteToTeamAction(id: string, teamId: string, userId: string) {
  try {
    if (!UUID_RE.test(id) || !UUID_RE.test(teamId) || !UUID_RE.test(userId)) throw new Error("Invalid request.");
    await inviteToTeam(id, teamId, userId);
    revalidatePath(`/tournaments/${id}`);
    return { ok: true };
  } catch (error) { return { error: error instanceof Error ? error.message : "Unable to send invite." }; }
}
export async function addPlayerDirectlyAction(id: string, teamId: string, userId: string) {
  try {
    if (!UUID_RE.test(id) || !UUID_RE.test(teamId) || !UUID_RE.test(userId)) throw new Error("Invalid request.");
    await addPlayerDirectly(id, teamId, userId);
    revalidatePath(`/tournaments/${id}`);
    return { ok: true };
  } catch (error) { return { error: error instanceof Error ? error.message : "Unable to add player." }; }
}
export async function tournamentStaffAction(id: string, handle: string, remove: boolean) {
  try {
    if (!/^[a-f0-9-]{36}$/i.test(id) || typeof handle !== "string" || typeof remove !== "boolean") throw new Error("Invalid staff request.");
    await assignTournamentStaff(id, handle, remove);
    revalidatePath(`/tournaments/${id}`);
    return { ok: true };
  } catch (error) { return { error: error instanceof Error ? error.message : "Unable to update staff." }; }
}
