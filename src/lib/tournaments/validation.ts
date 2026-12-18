import { z } from "zod";
const uuid = z.string().uuid();
// Demo profiles use stable p-* identifiers; the engine checks roster membership.
const profileId = z.string().min(1).max(100);
const score = z.number().int().min(0).max(10000);
export const createTournamentSchema = z.object({
  title: z.string().trim().min(3).max(120), description: z.string().trim().max(5000),
  venue: z.string().trim().min(3).max(240), startsAt: z.iso.datetime({ offset: true }), endsAt: z.iso.datetime({ offset: true }),
  visibility: z.enum(["public", "private"]), accessCode: z.string().max(100),
  teamLimit: z.number().int().min(2).max(64), teamSize: z.number().int().min(1).max(30),
  minimumPlayers: z.number().int().min(1).max(30), priceKobo: z.number().int().min(0).max(100000000),
  format: z.enum(["knockout", "round_robin", "groups_knockout", "americano"]),
  groupCount: z.number().int().min(1).max(16), qualifiers: z.number().int().min(1).max(8),
  winPoints: z.number().int().min(1).max(100), drawPoints: z.number().int().min(0).max(100),
  matchPoints: z.number().int().min(2).max(1000), rounds: z.number().int().min(1).max(60),
  rules: z.string().trim().min(10).max(5000),
  substitutionRules: z.string().trim().max(500), tieBreakRules: z.string().trim().max(500), formatDuration: z.string().trim().max(500),
}).superRefine((v, ctx) => {
  const error = (message: string) => ctx.addIssue({ code: "custom", message });
  if (new Date(v.startsAt) <= new Date()) error("Choose a future start time.");
  if (new Date(v.endsAt) <= new Date(v.startsAt)) error("End time must follow start time.");
  if (v.minimumPlayers > v.teamSize) error("Minimum players cannot exceed team size.");
  if (v.visibility === "private" && v.accessCode.trim().length < 8) error("Private access codes need at least 8 characters.");
  if (v.drawPoints >= v.winPoints) error("Win points must exceed draw points.");
  if (v.format === "groups_knockout" && (v.groupCount < 2 || v.groupCount * (v.qualifiers + 1) > v.teamLimit)) error("Allow at least two groups, each with more teams than qualifiers.");
  if (v.format === "americano" && v.qualifiers < 2) error("At least two teams must be able to qualify for the knockout stage.");
});
export const commandSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("add_team"), name: z.string().max(80), group: z.number().int().min(1).max(16) }),
  z.object({ kind: z.literal("join"), teamId: uuid }),
  z.object({ kind: z.literal("captain"), teamId: uuid, userId: profileId }),
  z.object({ kind: z.literal("remove"), userId: profileId, reason: z.string().trim().min(5).max(500) }),
  z.object({ kind: z.literal("leave") }),
  z.object({ kind: z.literal("pay"), team: z.boolean() }),
  z.object({ kind: z.literal("remove_team"), teamId: uuid }),
  z.object({ kind: z.literal("set_team_free"), teamId: uuid, free: z.boolean() }),
  z.object({ kind: z.literal("start") }), z.object({ kind: z.literal("advance") }),
  z.object({ kind: z.literal("cancel") }), z.object({ kind: z.literal("settle") }),
  z.object({ kind: z.literal("result"), matchId: uuid, home: score, away: score, winner: uuid.optional() }),
  z.object({ kind: z.literal("schedule"), matchId: uuid, startsAt: z.iso.datetime({ offset: true }), court: z.string().trim().min(1).max(80) }),
  z.object({ kind: z.literal("checkin"), code: z.string().min(1).max(100) }),
  z.object({ kind: z.literal("accept_invite"), teamId: uuid }),
  z.object({ kind: z.literal("decline_invite"), teamId: uuid }),
  z.object({ kind: z.literal("revoke_invite"), teamId: uuid, userId: profileId }),
  z.object({ kind: z.literal("tiebreak"), order: z.array(uuid).min(2).max(64), reason: z.string().trim().min(5).max(500) }),
]);
