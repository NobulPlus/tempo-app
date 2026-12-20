"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { DEMO_COOKIE, CURRENCY_COOKIE } from "@/lib/session";
import { getCurrentUser, isVenueOwner, getDisplayCurrency } from "@/lib/session";
import { isDisplayCurrency, type DisplayCurrency } from "@/lib/currency";
import {
  joinGame,
  leaveGame,
  payGameBalance,
  cancelGame,
  rescheduleGame,
  optOutOfReschedule,
  removeGameParticipant,
  addGameParticipants,
  decideGameMinimum,
  settleGameHostReimbursement,
  setGameVenueCost,
  markGameAttendance,
  markBookingAttendance,
  createGameSlotTransferOffer,
  acceptGameSlotTransfer,
  getGameBySlug,
  createBooking,
  cancelBooking,
  getBookingByReference,
  joinBookingWaitlist,
  leaveBookingWaitlist,
  isOnBookingWaitlist,
  offerBookingTransfer,
  acceptBookingTransfer,
  cancelBookingTransferOffer,
  getBookingsForUser,
  getSlot,
  getGameById,
  getProfileById,
  listProfiles,
  verifyVenue,
  createVenue,
  updateVenue,
  getVenueById,
  createPitch,
  updatePitch,
  getPitchById,
  generateSlots,
  savePitchAvailabilitySchedule,
  togglePitchAvailabilityScheduleEnabled,
  redeemPoints,
  claimLifetimeReward,
  setSlotStatus,
  uploadVenuePhoto,
  uploadIdentityDocument,
  submitIdentityVerification,
  reviewIdentityVerification,
  submitVenueOwnerApplication,
  reviewVenueOwnerApplication,
  uploadProfilePhoto,
  updateAvatarUrl,
  updateEmailNotificationPreference,
  updateProfileDetails,
  updatePhone,
  sendGameChatMessage,
  getOrCreateDmThread,
  sendDmMessage,
  markDmThreadRead,
  blockUser,
  unblockUser,
  hasBlockedUser,
  reportMessage,
  reviewMessageReport,
  markUserNotificationsRead,
  gameVenueSummary,
  createSquad,
  createSquadInvite,
  joinSquadByCode,
  leaveSquad,
  removeSquadMember,
  saveSquadRecurringTemplate,
  toggleSquadRecurringTemplateEnabled,
  getSquadBySlug,
  getFxRates,
} from "@/lib/data/repo";
import type { UserRole, PitchSize, PitchSurface, MessageReportSource, PlayerProfile } from "@/lib/types";
import { normalisePhone, formatNaira, generateReference, formatDayShort, formatTime, GAME_JOIN_MARKUP_KOBO } from "@/lib/format";
import { isSupabaseConfigured, createClient } from "@/lib/supabase/server";
import { store } from "@/lib/data/store";
import { redirect } from "next/navigation";
import { safeNext } from "@/lib/url";
import { initializeFlutterwavePayment, isFlutterwaveConfigured } from "@/lib/payments/flutterwave";
import { initializeKorapayPayment, isKorapayConfigured, verifyKorapayTransaction } from "@/lib/payments/korapay";
import { completeVerifiedWalletTopup } from "@/lib/payments/wallet";
import { sendMail } from "@/lib/mail/transport";
import {
  bookingConfirmationEmail,
  bookingCancelledEmail,
  welcomeEmail,
  gameCancelledEmail,
  gameRescheduledEmail,
  reviewStatusEmail,
} from "@/lib/mail/templates";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  ACTIVITY_VALUES,
  AMENITY_VALUES,
  RESOURCE_FEATURE_VALUES,
  RESOURCE_TYPE_VALUES,
} from "@/lib/venue-options";
import { isCoordinateInLagos } from "@/lib/lagos";

export type ActionState = { ok?: boolean; error?: string; message?: string; shortfallKobo?: number };

// Matches the grandfather cutoff in supabase/migrations/0049 exactly —
// 0048 shipped this requirement with no grace period, locking out every
// pre-existing account. Accounts created before the cutoff are exempt here
// too, or the app layer would keep blocking them even after the DB-level
// fix. New signups from the cutoff onward still require a photo.
const PROFILE_PHOTO_REQUIREMENT_CUTOFF = new Date("2026-09-20T16:02:06Z").getTime();

function requireMarketplaceProfilePhoto(user: Awaited<ReturnType<typeof getCurrentUser>>): ActionState | null {
  if (!user) return null;
  const isGrandfathered = new Date(user.joinedAt).getTime() < PROFILE_PHOTO_REQUIREMENT_CUTOFF;
  if (!isGrandfathered && !user.avatarUrl) {
    return { ok: false, error: "Add a clear profile photo before booking, hosting, or joining a game." };
  }
  return null;
}

/* ------------------------------------------------------------- waitlist -- */

const waitlistSchema = z.object({
  contact: z.string().min(3, "Enter your email or phone number"),
  area: z.string().optional(),
});

export async function joinWaitlist(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = waitlistSchema.safeParse({
    contact: formData.get("contact"),
    area: formData.get("area"),
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }

  const { contact, area } = parsed.data;
  const isEmail = contact.includes("@");
  const phone = isEmail ? null : normalisePhone(contact);

  if (!isEmail && !phone) {
    return { ok: false, error: "That doesn't look like a Nigerian phone number." };
  }

  if (isSupabaseConfigured()) {
    const sb = await createClient();
    const { error } = await sb.from("waitlist").insert({
      email: isEmail ? contact : null,
      phone,
      area: area || null,
    });
    if (error) return { ok: false, error: "Couldn't save that — try again in a moment." };
  }

  return {
    ok: true,
    message: area
      ? `Got it. We'll let you know as soon as we verify a pitch in ${area}.`
      : "Got it. We'll be in touch when we're live in your area.",
  };
}

/* ---------------------------------------------------- launch notify list -- */

const launchNotifySchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
});

export async function joinLaunchNotifyListAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = launchNotifySchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }

  if (isSupabaseConfigured()) {
    const sb = await createClient();
    const { error } = await sb
      .from("launch_notify_signups")
      .insert({ email: parsed.data.email.toLowerCase() });
    if (error && error.code !== "23505") {
      return { ok: false, error: "Couldn't save that — try again in a moment." };
    }
  }

  return { ok: true, message: "You're on the list — we'll email you the moment we launch." };
}

/**
 * Venue-owner interest, via the same waitlist table as the player waitlist
 * above — just tagged role: 'venue_owner' so we know to follow up about
 * listing a pitch rather than playing on one. No dedicated venues-lead
 * table exists yet; this is enough for a human to follow up from.
 */
const partnerSchema = z.object({
  contact: z.string().min(3, "Enter your email or phone number"),
  area: z.string().min(1, "Tell us where your venue is"),
});

const venueOwnerApplicationSchema = z.object({
  venueName: z.string().min(2, "Enter your venue name").max(120),
  area: z.string().min(1, "Tell us the venue area").max(80),
  address: z.string().min(4, "Enter the venue address").max(220),
  phone: z.string().optional(),
  notes: z.string().max(800).optional(),
});

export async function joinPartnerWaitlist(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = partnerSchema.safeParse({
    contact: formData.get("contact"),
    area: formData.get("area"),
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }

  const { contact, area } = parsed.data;
  const isEmail = contact.includes("@");
  const phone = isEmail ? null : normalisePhone(contact);

  if (!isEmail && !phone) {
    return { ok: false, error: "That doesn't look like a Nigerian phone number." };
  }

  if (isSupabaseConfigured()) {
    const sb = await createClient();
    const { error } = await sb.from("waitlist").insert({
      email: isEmail ? contact : null,
      phone,
      area,
      role: "venue_owner",
    });
    if (error) return { ok: false, error: "Couldn't save that — try again in a moment." };
  }

  return {
    ok: true,
    message: "Got it. Someone from Tempo will reach out to arrange a visit.",
  };
}

export async function submitVenueOwnerApplicationAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!isSupabaseConfigured()) {
    return { ok: false, error: "Venue owner applications need a live database." };
  }

  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  if (isVenueOwner(user)) return { ok: false, error: "Your account already has venue owner access." };

  const parsed = venueOwnerApplicationSchema.safeParse({
    venueName: formData.get("venueName"),
    area: formData.get("area"),
    address: formData.get("address"),
    phone: formData.get("phone") || undefined,
    notes: formData.get("notes") || undefined,
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };
  }

  const phone = parsed.data.phone ? normalisePhone(parsed.data.phone) : null;
  if (parsed.data.phone && !phone) {
    return { ok: false, error: "That doesn't look like a Nigerian phone number." };
  }

  const result = await submitVenueOwnerApplication(user.id, {
    venueName: parsed.data.venueName,
    area: parsed.data.area,
    address: parsed.data.address,
    phone,
    notes: parsed.data.notes ?? null,
  });
  if (!result.ok) {
    const message = result.error.toLowerCase().includes("pending")
      ? "You already have a pending venue owner application."
      : result.error;
    return { ok: false, error: message };
  }

  const email = await currentUserEmail();
  if (email) {
    const content = reviewStatusEmail({
      fullName: user.fullName,
      subject: "Your Tempo venue owner application was received",
      heading: "Your venue owner application is with the Tempo team.",
      message: "We will email you as soon as the review is complete.",
      ctaLabel: "View application",
      ctaUrl: `${process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"}/partner`,
    });
    await sendMail({ to: email, ...content });
  }

  revalidatePath("/partner");
  revalidatePath("/admin/leads");
  return { ok: true, message: "Application submitted. Tempo will review your venue owner access request." };
}

/* ----------------------------------------------------------------- games -- */

export async function joinGameAction(
  gameId: string,
  slug: string,
  priceKobo: number = 0,
  providerInput: "korapay" | "flutterwave" | "wallet" = "korapay",
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  const photoRequired = requireMarketplaceProfilePhoto(user);
  if (photoRequired) return photoRequired;

  if (isSupabaseConfigured()) {
    const parsedProvider = parsePaymentProvider(providerInput);
    if (!parsedProvider.ok) return { ok: false, error: parsedProvider.error };
    const provider = parsedProvider.provider;
    const game = await getGameById(gameId);
    if (!game) return { ok: false, error: "Game not found." };

    if (provider === "wallet") {
      const result = await joinGame(gameId, user.id);
      if (!result.ok) return { ok: false, error: result.error, shortfallKobo: result.shortfallKobo };
      revalidatePath(`/games/${slug}`);
      revalidatePath("/games");
      revalidatePath("/dashboard");
      revalidatePath("/", "layout");
      return result.status === "waitlist"
        ? {
            ok: true,
            message: "Game is full — you're on the waitlist. We'll message you the moment a spot opens.",
          }
        : { ok: true, message: "Tempo credit applied. You're in." };
    }

    const sb = await createClient();
    const { data, error } = await sb.rpc("start_external_game_join", { p_game_id: gameId });
    if (error) return { ok: false, error: friendlyPaymentSetupError(error.message) };

    const participant = data as { id: string; status: string; paid_kobo?: number | string | null };
    if (participant.status === "waitlist") {
      revalidatePath(`/games/${slug}`);
      revalidatePath("/games");
      revalidatePath("/dashboard");
      return {
        ok: true,
        message: "Game is full — you're on the waitlist. We'll message you the moment a spot opens.",
      };
    }

    const paidKobo = Number(participant.paid_kobo ?? 0);
    const dueKobo = Math.max(0, (game.effectivePricePerPlayerKobo ?? game.pricePerPlayerKobo) - paidKobo);
    if (dueKobo <= 0) {
      revalidatePath(`/games/${slug}`);
      return { ok: true, message: "You're in. See you on the pitch." };
    }

    // participant.id is a throwaway value here, not a real game_participants
    // row (see start_external_game_join) -- passing it as participantId
    // would violate action_payment_intents' FK to game_participants, so it's
    // only still useful in the payload as a breadcrumb, not as the FK value.
    return startExactPayment({
      kind: "join_game",
      provider,
      amountKobo: dueKobo + GAME_JOIN_MARKUP_KOBO,
      gameId,
      referencePrefix: "GPY",
      title: "Tempo game spot",
      description: `Join ${game.title}`,
      payload: {
        game_id: gameId,
        game_slug: slug,
      },
    });
  }

  const result = await joinGame(gameId, user.id);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/games/${slug}`);
  revalidatePath("/games");
  revalidatePath("/dashboard");

  if (result.status === "waitlist") {
    return {
      ok: true,
      message: "Game is full — you're on the waitlist. We'll message you the moment a spot opens.",
    };
  }
  if (result.status === "pending_payment") {
    const dueKobo = priceKobo - result.paidKobo;
    const deadline = result.paymentDeadline
      ? `${formatDayShort(result.paymentDeadline)}, ${formatTime(result.paymentDeadline)}`
      : "soon";
    return {
      ok: true,
      message:
        result.paidKobo > 0
          ? `You're in — Tempo credit covered ${formatNaira(result.paidKobo)} of ${formatNaira(priceKobo)}. Pay ${formatNaira(dueKobo)} by ${deadline} to keep your spot.`
          : `You're in, on hold — pay ${formatNaira(dueKobo)} by ${deadline} to keep your spot.`,
    };
  }
  return { ok: true, message: "You're in. See you on the pitch." };
}

export async function leaveGameAction(gameId: string, slug: string): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const result = await leaveGame(gameId, user.id);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/games/${slug}`);
  revalidatePath("/games");
  revalidatePath("/dashboard");
  return { ok: true, message: "You've left the game. Your spot went to the next person waiting." };
}

export async function payGameBalanceAction(
  gameId: string,
  slug: string,
  providerInput: "korapay" | "flutterwave" | "wallet" = "korapay",
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  if (isSupabaseConfigured()) {
    const parsedProvider = parsePaymentProvider(providerInput);
    if (!parsedProvider.ok) return { ok: false, error: parsedProvider.error };
    const provider = parsedProvider.provider;
    const game = await getGameById(gameId);
    if (!game) return { ok: false, error: "Game not found." };

    if (provider === "wallet") {
      const result = await payGameBalance(gameId, user.id);
      if (!result.ok) return { ok: false, error: result.error };
      revalidatePath(`/games/${slug}`);
      revalidatePath("/dashboard");
      revalidatePath("/", "layout");
      return {
        ok: true,
        message:
          result.status === "confirmed"
            ? "Tempo credit applied. You're all paid up."
            : "Tempo credit applied — still a balance left on this one.",
      };
    }
    const participant = game.participants.find((p) => p.userId === user.id);
    if (!participant || participant.status !== "pending_payment") {
      return { ok: false, error: "No payment is due." };
    }
    const dueKobo = Math.max(0, (game.effectivePricePerPlayerKobo ?? game.pricePerPlayerKobo) - participant.paidKobo);
    if (dueKobo <= 0) return { ok: true, message: "You're all paid up. See you on the pitch." };

    return startExactPayment({
      kind: "game_balance",
      provider,
      amountKobo: dueKobo + GAME_JOIN_MARKUP_KOBO,
      gameId,
      participantId: participant.id,
      referencePrefix: "GBL",
      title: "Tempo game balance",
      description: `Complete payment for ${game.title}`,
      payload: {
        game_id: gameId,
        game_slug: slug,
        participant_id: participant.id,
      },
    });
  }

  const result = await payGameBalance(gameId, user.id);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/games/${slug}`);
  revalidatePath("/dashboard");

  return {
    ok: true,
    message:
      result.status === "confirmed"
        ? "You're all paid up. See you on the pitch."
        : "Payment received — still a balance left on this one.",
  };
}

export async function cancelGameAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const gameId = String(formData.get("gameId") ?? "");
  const slug = String(formData.get("slug") ?? "");

  const result = await cancelGame(gameId, user.id, user.role === "admin");
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/games/${slug}`);
  revalidatePath("/games");
  revalidatePath("/dashboard");

  if (isSupabaseConfigured() && result.refundedCount > 0) {
    await notifyGameCancelled(gameId, slug);
  }

  return {
    ok: true,
    message:
      result.refundedCount > 0
        ? `Game cancelled — ${result.refundedCount} player${result.refundedCount === 1 ? "" : "s"} refunded ${formatNaira(result.refundedKobo)} total.`
        : "Game cancelled.",
  };
}

export async function rescheduleGameAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const gameId = String(formData.get("gameId") ?? "");
  const slotId = String(formData.get("slotId") ?? "");
  const slug = String(formData.get("slug") ?? "");

  const result = await rescheduleGame(gameId, slotId, user.id, user.role === "admin");
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/games/${slug}`);
  revalidatePath("/games");
  revalidatePath("/dashboard");

  if (isSupabaseConfigured()) {
    await notifyGameRescheduled(gameId, slug);
  }

  return {
    ok: true,
    message: `Game moved to ${formatDayShort(result.newStartsAt)}, ${formatTime(result.newStartsAt)}. Everyone already joined has been notified.`,
  };
}

export async function optOutOfRescheduleAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const gameId = String(formData.get("gameId") ?? "");
  const slug = String(formData.get("slug") ?? "");

  const result = await optOutOfReschedule(gameId, user.id);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/games/${slug}`);
  revalidatePath("/games");
  revalidatePath("/dashboard");
  return { ok: true, message: "You're out — any payment has been refunded to your Tempo wallet." };
}

export async function removeGameParticipantAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const gameId = String(formData.get("gameId") ?? "");
  const targetUserId = String(formData.get("userId") ?? "");
  const slug = String(formData.get("slug") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();

  const result = await removeGameParticipant(gameId, targetUserId, reason, user.id, user.role === "admin");
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/games/${slug}`);
  revalidatePath("/games");
  revalidatePath("/dashboard");
  return { ok: true, message: "Player removed and refunded." };
}

export async function addGameParticipantAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const gameId = String(formData.get("gameId") ?? "");
  const slug = String(formData.get("slug") ?? "");
  const targetUserIds = formData.getAll("targetUserId").map(String).filter(Boolean);
  if (targetUserIds.length === 0) return { ok: false, error: "Pick at least one player to add." };

  const result = await addGameParticipants(gameId, targetUserIds, user.id, user.role === "admin");
  if (!result.ok) return { ok: false, error: result.error, shortfallKobo: result.shortfallKobo };

  revalidatePath(`/games/${slug}`);
  revalidatePath("/games");
  revalidatePath("/dashboard");
  revalidatePath("/", "layout");
  return {
    ok: true,
    message:
      targetUserIds.length === 1
        ? "Player added — you paid for their spot."
        : `${targetUserIds.length} players added — you paid for their spots.`,
  };
}

export async function decideGameMinimumAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const gameId = String(formData.get("gameId") ?? "");
  const slug = String(formData.get("slug") ?? "");
  const decision = formData.get("decision") === "cancel" ? "cancel" : "go_ahead";

  const result = await decideGameMinimum(gameId, user.id, user.role === "admin", decision);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/games/${slug}`);
  revalidatePath("/games");
  revalidatePath("/dashboard");

  if (isSupabaseConfigured() && result.status === "cancelled") {
    await notifyGameCancelled(gameId, slug);
  }

  return {
    ok: true,
    message:
      result.decisionStatus === "cancelled"
        ? "Game cancelled — players have been refunded."
        : result.decisionStatus === "not_needed"
          ? "This game has already reached its minimum."
          : "Game marked to go ahead, even below the original minimum.",
  };
}

export async function settleGameHostReimbursementAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const gameId = String(formData.get("gameId") ?? "");
  const slug = String(formData.get("slug") ?? "");

  const result = await settleGameHostReimbursement(gameId, user.id, user.role === "admin");
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/games/${slug}`);
  revalidatePath("/dashboard");
  revalidatePath("/", "layout");

  return {
    ok: true,
    message:
      result.reimbursedKobo > 0
        ? `${formatNaira(result.reimbursedKobo)} moved back to the host wallet.`
        : "No new host funds are due yet.",
  };
}

export async function setGameVenueCostAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const gameId = String(formData.get("gameId") ?? "");
  const slug = String(formData.get("slug") ?? "");
  const amountNaira = Number(formData.get("amountNaira") ?? 0);
  if (!Number.isFinite(amountNaira) || amountNaira < 0) {
    return { ok: false, error: "Enter a valid amount." };
  }

  const result = await setGameVenueCost(gameId, Math.round(amountNaira * 100), user.id, user.role === "admin");
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/games/${slug}`);
  revalidatePath(`/games/${slug}/report`);
  return { ok: true, message: `Venue cost set to ${formatNaira(Math.round(amountNaira * 100))}.` };
}

export async function markGameAttendanceAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const participantId = String(formData.get("participantId") ?? "");
  const slug = String(formData.get("slug") ?? "");
  const event = String(formData.get("event") ?? "checked_in") as "checked_in" | "late" | "no_show" | "flagged";
  const minutesLateRaw = String(formData.get("minutesLate") ?? "");
  const minutesLate = minutesLateRaw ? Number(minutesLateRaw) : null;
  const note = String(formData.get("note") ?? "");
  const code = String(formData.get("code") ?? "");

  const result = await markGameAttendance(participantId, user.id, event, minutesLate, note, code);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/games/${slug}`);
  revalidatePath("/dashboard");
  return { ok: true, message: "Attendance updated." };
}

export async function declinePlayerForFutureGamesAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  const playerId = String(formData.get("playerId") ?? "");
  if (!playerId) return { ok: false, error: "Missing player." };
  const sb = await createClient();
  const { error } = await sb.rpc("set_host_player_exclusion", { p_player_id: playerId, p_excluded: true });
  if (error) return { ok: false, error: error.message };
  return { ok: true, message: "This player will not be able to join your future games." };
}

export async function scanGameCheckInAction(participantId: string, slug: string, code: string): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  const result = await markGameAttendance(participantId, user.id, "checked_in", 0, "", code);
  if (!result.ok) return { ok: false, error: result.error };
  revalidatePath(`/games/${slug}`);
  return { ok: true, message: "Player checked in." };
}

export async function setVenueStaffAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  const venueId = String(formData.get("venueId") ?? "");
  const handle = String(formData.get("handle") ?? "");
  const active = String(formData.get("active") ?? "true") === "true";
  if (!venueId || !handle) return { ok: false, error: "Enter a Tempo handle." };
  const sb = await createClient();
  const { error } = await sb.rpc("set_venue_staff", { p_venue_id: venueId, p_handle: handle, p_active: active });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/venue");
  return { ok: true, message: active ? "Staff access added." : "Staff access removed." };
}

export async function markBookingAttendanceAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  if (!isVenueOwner(user) && user.role !== "admin") return { ok: false, error: "Venue owner access required." };

  const bookingId = String(formData.get("bookingId") ?? "");
  const reference = String(formData.get("reference") ?? "");
  const event = String(formData.get("event") ?? "checked_in") as "checked_in" | "late" | "no_show" | "flagged";
  const minutesLateRaw = String(formData.get("minutesLate") ?? "");
  const minutesLate = minutesLateRaw ? Number(minutesLateRaw) : null;
  const note = String(formData.get("note") ?? "");
  const code = String(formData.get("code") ?? "");

  const result = await markBookingAttendance(bookingId, user.id, event, minutesLate, note, code);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/bookings/${reference}`);
  revalidatePath("/venue");
  return { ok: true, message: "Booking attendance updated." };
}

export async function markBookingAttendanceFormAction(formData: FormData): Promise<void> {
  await markBookingAttendanceAction({}, formData);
}

export async function createGameSlotTransferOfferAction(gameId: string, slug: string): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const result = await createGameSlotTransferOffer(gameId, user.id);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/games/${slug}`);
  return {
    ok: true,
    message: `Transfer code created: ${result.code}. It expires ${formatDayShort(result.expiresAt)}, ${formatTime(result.expiresAt)}.`,
  };
}

export async function acceptGameSlotTransferAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const code = String(formData.get("code") ?? "");
  const slug = String(formData.get("slug") ?? "");
  const result = await acceptGameSlotTransfer(code);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/games/${slug}`);
  revalidatePath("/dashboard");
  return { ok: true, message: "Spot transferred. You are now on the roster." };
}

/** Emails every refunded player, not just the host who triggered the
 * cancellation — needs the service-role client to resolve their emails,
 * same trust boundary the reminders cron already relies on. Never lets a
 * notification failure surface as an error; the cancellation itself is
 * already committed by the time this runs. */
async function notifyGameCancelled(gameId: string, slug: string) {
  try {
    const game = await getGameBySlug(slug);
    if (!game) return;

    const admin = createAdminClient();
    const { data: rows } = await admin
      .from("game_cancellation_refunds")
      .select("id, user_id, amount_kobo")
      .eq("game_id", gameId)
      .is("notified_at", null);

    for (const row of rows ?? []) {
      try {
        const [{ data: authUser }, profile] = await Promise.all([
          admin.auth.admin.getUserById(row.user_id),
          getProfileById(row.user_id),
        ]);
        const email = authUser?.user?.email;
        if (!email || !profile) continue;

        const content = gameCancelledEmail({
          fullName: profile.fullName,
          title: game.title,
          venueName: gameVenueSummary(game).name,
          kickoffISO: game.startsAt,
          refundedKobo: Math.max(0, Number(row.amount_kobo ?? 0)),
        });
        await sendMail({ to: email, ...content });
        await admin
          .from("game_cancellation_refunds")
          .update({ notified_at: new Date().toISOString() })
          .eq("id", row.id);
      } catch (err) {
        console.error("[notifyGameCancelled] failed for user", row.user_id, err);
      }
    }
  } catch (err) {
    console.error("[notifyGameCancelled] failed:", err);
  }
}

/** Mirrors notifyGameCancelled above — emails every affected player (not
 * the host) with the new time and the opt-out deadline, resolved from the
 * game_reschedule_notices outbox so a second reschedule before the first
 * batch sends still reflects the latest old/new times. */
async function notifyGameRescheduled(gameId: string, slug: string) {
  try {
    const game = await getGameBySlug(slug);
    if (!game || !game.rescheduleOptOutDeadline) return;

    const admin = createAdminClient();
    const { data: rows } = await admin
      .from("game_reschedule_notices")
      .select("id, user_id, old_starts_at, new_starts_at")
      .eq("game_id", gameId)
      .is("notified_at", null);

    for (const row of rows ?? []) {
      try {
        const [{ data: authUser }, profile] = await Promise.all([
          admin.auth.admin.getUserById(row.user_id),
          getProfileById(row.user_id),
        ]);
        const email = authUser?.user?.email;
        if (!email || !profile) continue;

        const content = gameRescheduledEmail({
          fullName: profile.fullName,
          title: game.title,
          venueName: gameVenueSummary(game).name,
          slug,
          oldKickoffISO: row.old_starts_at,
          newKickoffISO: row.new_starts_at,
          optOutDeadlineISO: game.rescheduleOptOutDeadline,
        });
        await sendMail({ to: email, ...content });
        await admin
          .from("game_reschedule_notices")
          .update({ notified_at: new Date().toISOString() })
          .eq("id", row.id);
      } catch (err) {
        console.error("[notifyGameRescheduled] failed for user", row.user_id, err);
      }
    }
  } catch (err) {
    console.error("[notifyGameRescheduled] failed:", err);
  }
}

/* -------------------------------------------------------------- bookings -- */

/**
 * Live mode only — demo profiles aren't real Supabase auth users and have
 * no real email to send to. A mail failure is logged inside sendMail() and
 * never thrown, so this never risks the booking/cancellation it follows.
 */
async function currentUserEmail(): Promise<string | null> {
  if (!isSupabaseConfigured()) return null;
  const sb = await createClient();
  const {
    data: { user: authUser },
  } = await sb.auth.getUser();
  return authUser?.email ?? null;
}

/** Reviews run from an admin session, so recipient lookup must use the
 * service role. Delivery failures remain non-blocking after the decision. */
async function sendReviewEmail(input: {
  userId: string;
  subject: string;
  heading: string;
  message: string;
  note?: string | null;
  ctaLabel: string;
  ctaPath: string;
}) {
  try {
    const admin = createAdminClient();
    const [{ data: auth }, { data: profile }] = await Promise.all([
      admin.auth.admin.getUserById(input.userId),
      admin.from("profiles").select("full_name").eq("id", input.userId).maybeSingle(),
    ]);
    const email = auth.user?.email;
    if (!email || !profile?.full_name) return;

    const content = reviewStatusEmail({
      fullName: profile.full_name,
      subject: input.subject,
      heading: input.heading,
      message: input.message,
      note: input.note,
      ctaLabel: input.ctaLabel,
      ctaUrl: `${process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"}${input.ctaPath}`,
    });
    await sendMail({ to: email, ...content });
  } catch (error) {
    console.error("[mail] review status email failed:", error);
  }
}

export async function createBookingAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  const photoRequired = requireMarketplaceProfilePhoto(user);
  if (photoRequired) return photoRequired;

  const slotId = String(formData.get("slotId") ?? "");

  const parsedProvider = parsePaymentProvider(formData.get("provider"));
  if (!parsedProvider.ok) return { ok: false, error: parsedProvider.error };
  const provider = parsedProvider.provider;

  if (isSupabaseConfigured()) {
    const slot = await getSlot(slotId);
    if (!slot) return { ok: false, error: "That slot no longer exists." };
    const hasActiveHold =
      slot.status === "held" &&
      slot.heldForUserId === user.id &&
      Boolean(slot.heldUntil && new Date(slot.heldUntil).getTime() > Date.now());
    if (slot.status !== "open" && !hasActiveHold) return { ok: false, error: "Sorry — someone just took that slot." };
    if (new Date(slot.startsAt).getTime() <= Date.now()) return { ok: false, error: "That time has already passed." };
    if (formData.get("agree") !== "on") return { ok: false, error: "Accept the Terms before continuing." };
    const totalKobo = slot.priceKobo + Math.round(slot.priceKobo * 0.05);

    if (provider === "wallet") {
      const result = await createBooking(slotId, user.id);
      if (!result.ok) return { ok: false, error: result.error };
      const email = await currentUserEmail();
      if (email) {
        const full = await getBookingByReference(result.booking.reference);
        if (full) {
          const { subject, html, text } = bookingConfirmationEmail({
            fullName: user.fullName,
            reference: full.reference,
            venueName: full.slot.pitch.venue.name,
            address: full.slot.pitch.venue.address,
            pitchName: full.slot.pitch.name,
            kickoffISO: full.slot.startsAt,
            totalKobo: full.totalKobo,
          });
          await sendMail({ to: email, subject, html, text });
        }
      }
      revalidatePath("/", "layout");
      redirect(`/bookings/${result.booking.reference}`);
    }

    return startExactPayment({
      kind: "booking",
      provider,
      amountKobo: totalKobo,
      slotId,
      referencePrefix: "BKG",
      title: "Tempo pitch booking",
      description: `Book ${slot.pitch.venue.name} for ${formatDayShort(slot.startsAt)}, ${formatTime(slot.startsAt)}`,
      payload: {
        slot_id: slotId,
        pitch_name: slot.pitch.name,
        venue_name: slot.pitch.venue.name,
      },
    });
  }

  const result = await createBooking(slotId, user.id);
  if (!result.ok) return { ok: false, error: result.error };

  const email = await currentUserEmail();
  if (email) {
    const full = await getBookingByReference(result.booking.reference);
    if (full) {
      const { subject, html, text } = bookingConfirmationEmail({
        fullName: user.fullName,
        reference: full.reference,
        venueName: full.slot.pitch.venue.name,
        address: full.slot.pitch.venue.address,
        pitchName: full.slot.pitch.name,
        kickoffISO: full.slot.startsAt,
        totalKobo: full.totalKobo,
      });
      await sendMail({ to: email, subject, html, text });
    }
  }

  // '/', 'layout' — not just '/dashboard'/'/wallet' — so the nav's wallet
  // balance chip (rendered by the root layout) picks up the debit too.
  revalidatePath("/", "layout");
  redirect(`/bookings/${result.booking.reference}`);
}

export async function cancelBookingAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const bookingId = String(formData.get("bookingId") ?? "");
  const result = await cancelBooking(bookingId, user.id);
  if (!result.ok) return { ok: false, error: result.error };

  const email = await currentUserEmail();
  if (email) {
    const full = await getBookingByReference(result.booking.reference);
    if (full) {
      const { subject, html, text } = bookingCancelledEmail({
        fullName: user.fullName,
        reference: full.reference,
        venueName: full.slot.pitch.venue.name,
        kickoffISO: full.slot.startsAt,
        creditedKobo: result.creditedKobo,
      });
      await sendMail({ to: email, subject, html, text });
    }
  }

  revalidatePath("/", "layout");
  revalidatePath(`/bookings/${result.booking.reference}`);

  return {
    ok: true,
    message:
      result.creditedKobo > 0
        ? `Cancelled. ${formatNaira(result.creditedKobo)} credited to your wallet.`
        : "Cancelled. This was inside 6 hours of kickoff, so no credit was issued.",
  };
}

/* -------------------------------------------------- booking waitlist ---- */

export async function toggleBookingWaitlistAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const slotId = String(formData.get("slotId") ?? "");
  if (!slotId) return { ok: false, error: "Missing slot." };

  const alreadyOn = await isOnBookingWaitlist(slotId, user.id);
  const result = alreadyOn ? await leaveBookingWaitlist(slotId) : await joinBookingWaitlist(slotId);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/pitches`, "layout");
  return { ok: true, message: alreadyOn ? "Left the waitlist." : "You'll be notified if this slot opens up." };
}

/* -------------------------------------------------- booking transfer ---- */

export async function offerBookingTransferAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const bookingId = String(formData.get("bookingId") ?? "");
  const toUserId = String(formData.get("toUserId") ?? "");
  const reference = String(formData.get("reference") ?? "");
  if (!bookingId || !toUserId) return { ok: false, error: "Choose a player to transfer to." };

  const result = await offerBookingTransfer(bookingId, toUserId);
  if (!result.ok) return { ok: false, error: result.error };

  if (reference) revalidatePath(`/bookings/${reference}`);
  return { ok: true, message: "Transfer offer sent — they'll need to accept it." };
}

export async function acceptBookingTransferAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const offerId = String(formData.get("offerId") ?? "");
  if (!offerId) return { ok: false, error: "Missing offer." };

  const result = await acceptBookingTransfer(offerId);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath("/", "layout");
  redirect(`/bookings/${result.booking.reference}`);
}

export async function cancelBookingTransferOfferAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const offerId = String(formData.get("offerId") ?? "");
  if (!offerId) return { ok: false, error: "Missing offer." };

  const result = await cancelBookingTransferOffer(offerId);
  if (!result.ok) return { ok: false, error: result.error };

  return { ok: true, message: "Transfer offer cancelled." };
}

/* ---------------------------------------------------------------- wallet -- */

const topupSchema = z.object({
  amountNaira: z.coerce.number().int().min(500, "Minimum top-up is ₦500").max(500_000, "Maximum top-up is ₦500,000"),
  provider: z.enum(["korapay", "flutterwave"]).default("korapay"),
  next: z.string().optional(),
});

const paymentProviderSchema = z.enum(["korapay", "flutterwave", "wallet"]).default("korapay");
const paymentSetupMissingMessage =
  "Payment setup is not active on the database yet. Run the latest migrations, then try again.";

function friendlyPaymentSetupError(message: string) {
  return message.includes("action_payment_intents") ||
    message.includes("start_external_game_join") ||
    message.includes("complete_action_payment") ||
    message.includes("schema cache")
    ? paymentSetupMissingMessage
    : message;
}

function parsePaymentProvider(value: FormDataEntryValue | string | null | undefined):
  | { ok: true; provider: "korapay" | "flutterwave" | "wallet" }
  | { ok: false; error: string } {
  const parsed = paymentProviderSchema.safeParse(value ?? undefined);
  if (!parsed.success) return { ok: false, error: "Choose a valid payment channel." };
  return { ok: true, provider: parsed.data };
}

async function startExactPayment(input: {
  kind: "booking" | "host_game" | "join_game" | "game_balance";
  provider: "korapay" | "flutterwave";
  amountKobo: number;
  slotId?: string;
  gameId?: string;
  participantId?: string;
  payload?: Record<string, unknown>;
  referencePrefix: "BKG" | "HST" | "GPY" | "GBL";
  title: string;
  description: string;
}): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  if (!isSupabaseConfigured()) return { ok: false, error: "Payments need the live database." };

  if (input.provider === "korapay" && !isKorapayConfigured()) {
    return { ok: false, error: "Korapay is not configured yet." };
  }
  if (input.provider === "flutterwave" && !isFlutterwaveConfigured()) {
    return { ok: false, error: "Flutterwave is not configured yet." };
  }

  // KoraPay only ever settles NGN — Flutterwave is the only provider that
  // can actually charge a player in their selected display currency.
  const currency = await getDisplayCurrency();
  if (input.provider === "korapay" && currency !== "NGN") {
    return { ok: false, error: "KoraPay can't charge in USD/GBP — choose Flutterwave, or switch back to NGN." };
  }
  let chargeCurrency: "NGN" | "USD" | "GBP" = "NGN";
  let chargeAmountMinor = input.amountKobo;
  if (currency !== "NGN") {
    const rates = await getFxRates();
    chargeCurrency = currency;
    chargeAmountMinor = Math.round(input.amountKobo / rates[currency]);
  }

  const sb = await createClient();
  const {
    data: { user: authUser },
  } = await sb.auth.getUser();
  if (!authUser?.email) return { ok: false, error: "Your account has no email on file." };

  const reference = `${input.referencePrefix}-${generateReference().replace("TMP-", "")}`;
  let checkoutReference = reference;
  const admin = createAdminClient();

  if (input.slotId && (input.kind === "booking" || input.kind === "host_game")) {
    const { data, error } = await sb.rpc("start_external_slot_payment", {
      p_reference: reference,
      p_kind: input.kind,
      p_provider: input.provider,
      p_amount_kobo: input.amountKobo,
      p_slot_id: input.slotId,
      p_payload: input.payload ?? {},
    });
    if (error) return { ok: false, error: friendlyPaymentSetupError(error.message) };
    checkoutReference = (data as { reference: string }).reference;
    await admin
      .from("action_payment_intents")
      .update({ charge_currency: chargeCurrency, charge_amount_minor: chargeAmountMinor })
      .eq("reference", checkoutReference);
  } else {
    if (input.gameId) {
      // A player who retries checkout (closed the banking app, tried again)
      // leaves their earlier attempt's intent stuck "pending" forever once
      // this new one succeeds — the reconciliation cron has no way to tell
      // which of several pending references for the same spot is still
      // live. Retire every older attempt the moment a new one starts so
      // there's only ever one candidate reference to verify against Korapay.
      await admin
        .from("action_payment_intents")
        .update({ status: "failed", failure_reason: "superseded by a newer checkout attempt" })
        .eq("user_id", user.id)
        .eq("game_id", input.gameId)
        .eq("kind", input.kind)
        .eq("status", "pending");
    }
    const { error } = await admin.from("action_payment_intents").insert({
      reference,
      user_id: user.id,
      kind: input.kind,
      provider: input.provider,
      amount_kobo: input.amountKobo,
      charge_currency: chargeCurrency,
      charge_amount_minor: chargeAmountMinor,
      slot_id: input.slotId ?? null,
      game_id: input.gameId ?? null,
      participant_id: input.participantId ?? null,
      payload: input.payload ?? {},
    });
    if (error) return { ok: false, error: friendlyPaymentSetupError(error.message) };
  }

  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  const callback = `${site}/wallet/callback${input.provider === "korapay" ? `?provider=korapay&tempo_reference=${encodeURIComponent(checkoutReference)}` : ""}`;

  const payment =
    input.provider === "korapay"
      ? await initializeKorapayPayment({
          reference: checkoutReference,
          amountKobo: input.amountKobo,
          email: authUser.email,
          name: user.fullName,
          redirectUrl: callback,
          notificationUrl: `${site}/api/webhooks/korapay`,
          narration: input.description,
          metadata: { kind: input.kind },
        })
      : await initializeFlutterwavePayment({
          reference: checkoutReference,
          amountKobo: chargeAmountMinor,
          currency: chargeCurrency,
          email: authUser.email,
          name: user.fullName,
          redirectUrl: callback,
          title: input.title,
          description: input.description,
          metadata: { kind: input.kind },
        });

  if (!payment.ok) return { ok: false, error: payment.error };
  redirect(payment.link);
}

export async function initiateWalletTopupAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const parsed = topupSchema.safeParse({
    amountNaira: formData.get("amountNaira"),
    provider: formData.get("provider") ?? undefined,
    next: formData.get("next") ?? undefined,
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Enter a valid amount." };
  }
  const amountKobo = parsed.data.amountNaira * 100;
  const reference = `TOPUP-${generateReference().replace("TMP-", "")}`;
  const nextPath = parsed.data.next ? safeNext(parsed.data.next, "") : "";

  if (!isSupabaseConfigured()) {
    // Demo mode: no real gateway to redirect to — credit instantly, same
    // fast-path createBooking() already takes in demo mode.
    const s = store();
    const balance = (s.wallets[user.id] ?? 0) + amountKobo;
    s.wallets[user.id] = balance;
    s.walletTransactions.push({
      id: `wt-${Date.now()}`,
      userId: user.id,
      type: "topup",
      status: "completed",
      amountKobo,
      balanceAfterKobo: balance,
      reference,
      provider: "demo",
      providerRef: null,
      bookingId: null,
      gameId: null,
      createdAt: new Date().toISOString(),
    });
    revalidatePath("/", "layout");
    redirect(nextPath || "/wallet?topup=success");
  }

  const sb = await createClient();
  const { error: initError } = await sb.rpc("initiate_wallet_topup", {
    p_reference: reference,
    p_amount_kobo: amountKobo,
    p_provider: parsed.data.provider,
  });
  if (initError) return { ok: false, error: initError.message };

  const {
    data: { user: authUser },
  } = await sb.auth.getUser();
  if (!authUser?.email) return { ok: false, error: "Your account has no email on file." };

  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  if (parsed.data.provider === "korapay" && !isKorapayConfigured()) {
    return { ok: false, error: "Korapay is not configured yet." };
  }
  if (parsed.data.provider === "flutterwave" && !isFlutterwaveConfigured()) {
    return { ok: false, error: "Flutterwave is not configured yet." };
  }

  const nextParam = nextPath ? `&next=${encodeURIComponent(nextPath)}` : "";
  const result =
    parsed.data.provider === "korapay"
      ? await initializeKorapayPayment({
          reference,
          amountKobo,
          email: authUser.email,
          name: user.fullName,
          redirectUrl: `${site}/wallet/callback?provider=korapay&tempo_reference=${encodeURIComponent(reference)}${nextParam}`,
          notificationUrl: `${site}/api/webhooks/korapay`,
        })
      : await initializeFlutterwavePayment({
          reference,
          amountKobo,
          // Wallet top-up is NGN-only — the player enters a naira amount
          // directly, it's never display-converted.
          currency: "NGN",
          email: authUser.email,
          name: user.fullName,
          redirectUrl: `${site}/wallet/callback${nextPath ? `?next=${encodeURIComponent(nextPath)}` : ""}`,
        });
  if (!result.ok) return { ok: false, error: result.error };

  redirect(result.link);
}

/* ----------------------------------------------------------- membership -- */

const MEMBERSHIP_PRICE_KOBO: Record<"player" | "host", number> = {
  player: 2_500_000, // ₦25,000
  host: 3_500_000, // ₦35,000
};

const membershipPurchaseSchema = z.object({
  plan: z.enum(["player", "host"]),
  provider: z.enum(["korapay", "flutterwave"]).default("korapay"),
});

/**
 * Manual renewal only — no card tokenization exists anywhere in this
 * codebase (Korapay/Flutterwave here are hosted-checkout + webhook-verify
 * only), so "subscribe" and "renew" are the same one-time-checkout flow,
 * same shape as initiateWalletTopupAction above. The pending row is
 * inserted via the service-role admin client (same pattern
 * action_payment_intents uses in startExactPayment), not a user-scoped
 * client — membership_payments has no insert policy for `authenticated`.
 */
export async function purchaseMembershipAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const parsed = membershipPurchaseSchema.safeParse({
    plan: formData.get("plan"),
    provider: formData.get("provider") ?? undefined,
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Choose a membership plan." };
  }
  const { plan, provider } = parsed.data;
  const amountKobo = MEMBERSHIP_PRICE_KOBO[plan];
  const reference = `MBR-${generateReference().replace("TMP-", "")}`;

  if (!isSupabaseConfigured()) {
    // Demo mode: no real gateway to redirect to — activate instantly, same
    // fast-path initiateWalletTopupAction takes above.
    const s = store();
    const profile = s.profiles.find((p) => p.id === user.id);
    if (profile) {
      const column = plan === "player" ? "playerMembershipExpiresAt" : "hostMembershipExpiresAt";
      const current = profile[column] ? new Date(profile[column] as string) : null;
      const base = current && current > new Date() ? current : new Date();
      profile[column] = new Date(base.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
    }
    revalidatePath("/", "layout");
    redirect("/membership?purchase=success");
  }

  if (provider === "korapay" && !isKorapayConfigured()) {
    return { ok: false, error: "Korapay is not configured yet." };
  }
  if (provider === "flutterwave" && !isFlutterwaveConfigured()) {
    return { ok: false, error: "Flutterwave is not configured yet." };
  }

  const sb = await createClient();
  const {
    data: { user: authUser },
  } = await sb.auth.getUser();
  if (!authUser?.email) return { ok: false, error: "Your account has no email on file." };

  const admin = createAdminClient();
  const { error: insertError } = await admin.from("membership_payments").insert({
    reference,
    user_id: user.id,
    plan,
    amount_kobo: amountKobo,
    provider,
  });
  if (insertError) return { ok: false, error: friendlyPaymentSetupError(insertError.message) };

  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  const planLabel = plan === "player" ? "Player" : "Host";
  const result =
    provider === "korapay"
      ? await initializeKorapayPayment({
          reference,
          amountKobo,
          email: authUser.email,
          name: user.fullName,
          redirectUrl: `${site}/wallet/callback?provider=korapay&tempo_reference=${encodeURIComponent(reference)}`,
          notificationUrl: `${site}/api/webhooks/korapay`,
          narration: `Tempo ${planLabel} membership`,
          metadata: { kind: "membership" },
        })
      : await initializeFlutterwavePayment({
          reference,
          amountKobo,
          // Membership pricing is a fixed NGN constant — not display-converted.
          currency: "NGN",
          email: authUser.email,
          name: user.fullName,
          redirectUrl: `${site}/wallet/callback`,
          title: `Tempo ${planLabel} membership`,
          description: `30 days of Tempo ${planLabel} membership`,
          metadata: { kind: "membership" },
        });
  if (!result.ok) return { ok: false, error: result.error };

  redirect(result.link);
}

export async function claimMembershipCreditAction(_prev: ActionState, _formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  if (!isSupabaseConfigured()) {
    const s = store();
    const balance = (s.wallets[user.id] ?? 0) + 2_500_000;
    s.wallets[user.id] = balance;
    s.walletTransactions.push({
      id: `wt-${Date.now()}`,
      userId: user.id,
      type: "membership_credit",
      status: "completed",
      amountKobo: 2_500_000,
      balanceAfterKobo: balance,
      reference: `membership-credit:${user.id}:${new Date().toISOString().slice(0, 7)}`,
      provider: "demo",
      providerRef: null,
      bookingId: null,
      gameId: null,
      createdAt: new Date().toISOString(),
    });
    revalidatePath("/membership");
    revalidatePath("/wallet");
    return { ok: true, message: "₦25,000 credited to your wallet." };
  }

  const sb = await createClient();
  const { error } = await sb.rpc("claim_monthly_membership_credit");
  if (error) return { ok: false, error: error.message };

  revalidatePath("/membership");
  revalidatePath("/wallet");
  return { ok: true, message: "₦25,000 credited to your wallet." };
}

const verifyTopupSchema = z.object({
  reference: z.string().startsWith("TOPUP-"),
});

export async function verifyPendingKorapayTopupAction(formData: FormData) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/wallet");

  const parsed = verifyTopupSchema.safeParse({ reference: formData.get("reference") });
  if (!parsed.success) {
    redirect("/wallet?topup=error&reason=Invalid%20top-up%20reference.");
  }

  const sb = await createClient();
  const { data: pendingTopup, error } = await sb
    .from("wallet_transactions")
    .select("reference, status, type")
    .eq("reference", parsed.data.reference)
    .maybeSingle();

  if (error || !pendingTopup || pendingTopup.type !== "topup") {
    redirect("/wallet?topup=error&reason=We%20couldn't%20find%20that%20pending%20top-up.");
  }
  if (pendingTopup.status === "completed") {
    redirect("/wallet?topup=success");
  }

  const verified = await verifyKorapayTransaction(parsed.data.reference);
  if (!verified.ok) {
    redirect(`/wallet?topup=error&reason=${encodeURIComponent(`Couldn't verify that Korapay payment — ${verified.error}`)}`);
  }
  if (verified.status !== "success" || verified.currency !== "NGN") {
    redirect("/wallet?topup=error&reason=Korapay%20has%20not%20marked%20that%20payment%20as%20successful%20yet.");
  }

  const completed = await completeVerifiedWalletTopup({
    reference: parsed.data.reference,
    amountKobo: verified.amountKobo,
    providerRef: verified.providerRef,
    raw: verified.raw,
  });

  if (!completed.ok) {
    redirect(`/wallet?topup=error&reason=${encodeURIComponent(completed.error)}`);
  }

  redirect("/wallet?topup=success");
}

export async function adminVerifyPendingKorapayTopupAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "Not authorized." };

  const parsed = verifyTopupSchema.safeParse({ reference: formData.get("reference") });
  if (!parsed.success) return { ok: false, error: "Invalid top-up reference." };

  const verified = await verifyKorapayTransaction(parsed.data.reference);
  if (!verified.ok) return { ok: false, error: `Couldn't verify Korapay payment — ${verified.error}` };
  if (verified.status !== "success" || verified.currency !== "NGN") {
    return { ok: false, error: "Korapay has not marked that payment as successful yet." };
  }

  const completed = await completeVerifiedWalletTopup({
    reference: parsed.data.reference,
    amountKobo: verified.amountKobo,
    providerRef: verified.providerRef,
    raw: verified.raw,
  });

  if (!completed.ok) return { ok: false, error: completed.error };

  revalidatePath("/admin");
  revalidatePath("/admin/finance");
  revalidatePath("/", "layout");
  return { ok: true, message: "Payment verified and wallet credited." };
}

/* ------------------------------------------------------ host payouts -- */

const hostBankAccountSchema = z.object({
  bankName: z.string().trim().min(2, "Enter your bank name").max(100),
  accountName: z.string().trim().min(2, "Enter the account name").max(120),
  accountNumber: z.string().trim().regex(/^\d{10}$/, "Enter a 10-digit Nigerian account number"),
});

export async function saveHostBankAccountAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  if (!isSupabaseConfigured()) return { ok: false, error: "Bank payouts need the live database." };

  const parsed = hostBankAccountSchema.safeParse({
    bankName: formData.get("bankName"),
    accountName: formData.get("accountName"),
    accountNumber: String(formData.get("accountNumber") ?? "").replace(/\s+/g, ""),
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check your bank details." };

  const sb = await createClient();
  const { error } = await sb.rpc("set_host_bank_account", {
    p_bank_name: parsed.data.bankName,
    p_account_name: parsed.data.accountName,
    p_account_number: parsed.data.accountNumber,
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/wallet");
  return { ok: true, message: "Bank account saved." };
}

const hostPayoutSchema = z.object({
  amountNaira: z.coerce.number().int().min(1000, "Minimum payout is ₦1,000").max(5_000_000),
});

export async function requestHostPayoutAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  if (!isSupabaseConfigured()) return { ok: false, error: "Bank payouts need the live database." };
  const parsed = hostPayoutSchema.safeParse({ amountNaira: formData.get("amountNaira") });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Enter a valid amount." };

  const sb = await createClient();
  const { error } = await sb.rpc("request_host_payout", { p_amount_kobo: parsed.data.amountNaira * 100 });
  if (error) return { ok: false, error: error.message };
  const email = await currentUserEmail();
  if (email) {
    const content = reviewStatusEmail({
      fullName: user.fullName,
      subject: "Your Tempo payout request is queued",
      heading: "Your payout request is in the next eligible Friday batch.",
      message: `We have reserved ${formatNaira(parsed.data.amountNaira * 100)} from your eligible host earnings. We will email you when the transfer is marked paid.`,
      ctaLabel: "View your wallet",
      ctaUrl: `${process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"}/wallet`,
    });
    await sendMail({ to: email, ...content });
  }
  revalidatePath("/wallet");
  revalidatePath("/admin/finance");
  return { ok: true, message: "Payout requested. It will be included in the next eligible Friday batch." };
}

const adminPayoutSchema = z.object({
  payoutId: z.string().uuid(),
  decision: z.enum(["paid", "rejected"]),
  transferReference: z.string().trim().max(160).optional(),
  note: z.string().trim().max(500).optional(),
});

export async function reviewHostPayoutAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "Not authorized." };
  const parsed = adminPayoutSchema.safeParse({
    payoutId: formData.get("payoutId"),
    decision: formData.get("decision"),
    transferReference: formData.get("transferReference") || undefined,
    note: formData.get("note") || undefined,
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the payout details." };

  const sb = await createClient();
  const adminClient = createAdminClient();
  const { data: payout } = await adminClient
    .from("host_payout_requests")
    .select("user_id, amount_kobo, reference")
    .eq("id", parsed.data.payoutId)
    .maybeSingle();
  const { error } =
    parsed.data.decision === "paid"
      ? await sb.rpc("admin_complete_host_payout", {
          p_payout_id: parsed.data.payoutId,
          p_transfer_reference: parsed.data.transferReference ?? null,
          p_note: parsed.data.note ?? null,
        })
      : await sb.rpc("admin_reject_host_payout", {
          p_payout_id: parsed.data.payoutId,
          p_note: parsed.data.note ?? null,
        });
  if (error) return { ok: false, error: error.message };
  if (payout) {
    await sendReviewEmail({
      userId: payout.user_id,
      subject: parsed.data.decision === "paid" ? "Your Tempo host payout is complete" : "Your Tempo payout request was not approved",
      heading: parsed.data.decision === "paid" ? "Your bank payout has been marked paid." : "Your payout credit has been restored to your Tempo wallet.",
      message:
        parsed.data.decision === "paid"
          ? `${formatNaira(Number(payout.amount_kobo))} has been marked paid${parsed.data.transferReference ? ` with transfer reference ${parsed.data.transferReference}` : ""}.`
          : `${formatNaira(Number(payout.amount_kobo))} is available for you to reuse or request again when ready.`,
      note: parsed.data.note,
      ctaLabel: "View your wallet",
      ctaPath: "/wallet",
    });
  }
  revalidatePath("/admin/finance");
  revalidatePath("/wallet");
  return { ok: true, message: parsed.data.decision === "paid" ? "Payout marked as paid." : "Payout rejected and credit restored." };
}

/* ----------------------------------------------------- venue payouts -- *
 * Fully automated — a cron sweeps eligible settlements into a request, so
 * there's no venue-owner "request payout" action here, only the bank
 * account form and the admin review step. */

const venueBankAccountSchema = z.object({
  venueId: z.string().uuid(),
  bankName: z.string().trim().min(2, "Enter the bank name").max(100),
  accountName: z.string().trim().min(2, "Enter the account name").max(120),
  accountNumber: z.string().trim().regex(/^\d{10}$/, "Enter a 10-digit Nigerian account number"),
});

export async function saveVenueBankAccountAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  if (!isVenueOwner(user)) return { ok: false, error: "Venue owner access required." };
  if (!isSupabaseConfigured()) return { ok: false, error: "Bank payouts need the live database." };

  const parsed = venueBankAccountSchema.safeParse({
    venueId: formData.get("venueId"),
    bankName: formData.get("bankName"),
    accountName: formData.get("accountName"),
    accountNumber: String(formData.get("accountNumber") ?? "").replace(/\s+/g, ""),
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the bank details." };

  const venue = await getVenueById(parsed.data.venueId);
  if (!venue || venue.ownerId !== user.id) return { ok: false, error: "Not authorized." };

  const sb = await createClient();
  const { error } = await sb.rpc("set_venue_bank_account", {
    p_venue_id: parsed.data.venueId,
    p_bank_name: parsed.data.bankName,
    p_account_name: parsed.data.accountName,
    p_account_number: parsed.data.accountNumber,
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/venue/${parsed.data.venueId}`);
  return { ok: true, message: "Bank account saved." };
}

export async function setFxRateAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "Not authorized." };

  const currency = String(formData.get("currency") ?? "");
  const rate = Number(formData.get("rate"));
  if ((currency !== "USD" && currency !== "GBP") || !Number.isFinite(rate) || rate <= 0) {
    return { ok: false, error: "Enter a valid rate." };
  }

  const sb = await createClient();
  const { error } = await sb.rpc("set_fx_rate", { p_currency: currency, p_rate: rate });
  if (error) return { ok: false, error: error.message };

  revalidatePath("/admin/finance");
  revalidatePath("/", "layout");
  return { ok: true, message: `${currency} rate updated.` };
}

const adminVenuePayoutSchema = z.object({
  requestId: z.string().uuid(),
  decision: z.enum(["paid", "rejected"]),
  transferReference: z.string().trim().max(160).optional(),
  note: z.string().trim().max(500).optional(),
});

export async function reviewVenuePayoutAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "Not authorized." };
  const parsed = adminVenuePayoutSchema.safeParse({
    requestId: formData.get("requestId"),
    decision: formData.get("decision"),
    transferReference: formData.get("transferReference") || undefined,
    note: formData.get("note") || undefined,
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the payout details." };

  const sb = await createClient();
  const adminClient = createAdminClient();
  const { data: payout } = await adminClient
    .from("venue_payout_requests")
    .select("venue_id, owner_id, amount_kobo")
    .eq("id", parsed.data.requestId)
    .maybeSingle();
  const { error } =
    parsed.data.decision === "paid"
      ? await sb.rpc("admin_complete_venue_payout", {
          p_request_id: parsed.data.requestId,
          p_transfer_reference: parsed.data.transferReference ?? null,
          p_note: parsed.data.note ?? null,
        })
      : await sb.rpc("admin_reject_venue_payout", {
          p_request_id: parsed.data.requestId,
          p_note: parsed.data.note ?? null,
        });
  if (error) return { ok: false, error: error.message };
  if (payout?.owner_id) {
    await sendReviewEmail({
      userId: payout.owner_id,
      subject: parsed.data.decision === "paid" ? "Your Tempo venue payout is complete" : "Your Tempo venue payout was not approved",
      heading: parsed.data.decision === "paid" ? "Your bank payout has been marked paid." : "Your venue payout request was not approved.",
      message:
        parsed.data.decision === "paid"
          ? `${formatNaira(Number(payout.amount_kobo))} has been marked paid${parsed.data.transferReference ? ` with transfer reference ${parsed.data.transferReference}` : ""}.`
          : `${formatNaira(Number(payout.amount_kobo))} has been returned to your pending balance and will be included in a future payout.`,
      note: parsed.data.note,
      ctaLabel: "View your venue",
      ctaPath: payout.venue_id ? `/venue/${payout.venue_id}` : "/venue",
    });
  }
  revalidatePath("/admin/finance");
  if (payout?.venue_id) revalidatePath(`/venue/${payout.venue_id}`);
  return { ok: true, message: parsed.data.decision === "paid" ? "Payout marked as paid." : "Payout rejected." };
}

/* ------------------------------------------------------------------ host -- */

const hostSchema = z.object({
  slotId: z.string().optional(),
  existingBookingId: z.string().optional(),
  title: z.string().min(4, "Give your game a name"),
  description: z.string().max(600).optional(),
  level: z.enum(["casual", "intermediate", "competitive"]),
  capacity: z.coerce.number().int().min(4).max(30),
  minimumToGuarantee: z.coerce.number().int().min(2),
  pricePerPlayerNaira: z.coerce.number().int().min(0).max(200000),
  bibsProvided: z.coerce.boolean().optional(),
  preconfirmedPlayerCount: z.coerce.number().int().min(0).optional(),
  hostPlaying: z.coerce.boolean().optional(),
  fillBroadcastEnabled: z.coerce.boolean().optional(),
  venueName: z.string().min(2).max(120).optional(),
  venueArea: z.string().min(2).max(60).optional(),
  venueAddress: z.string().min(5).max(240).optional(),
  venueCostNaira: z.coerce.number().int().min(0).max(10000000).optional(),
  startsAt: z.string().optional(),
  endsAt: z.string().optional(),
  activityType: z.string().refine((value) => ACTIVITY_VALUES.includes(value), "Choose a valid sport").optional(),
});

export async function createGameAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  const photoRequired = requireMarketplaceProfilePhoto(user);
  if (photoRequired) return photoRequired;

  const parsed = hostSchema.safeParse({
    slotId: formData.get("slotId") || undefined,
    existingBookingId: formData.get("existingBookingId") || undefined,
    title: formData.get("title"),
    description: formData.get("description"),
    level: formData.get("level"),
    capacity: formData.get("capacity"),
    minimumToGuarantee: formData.get("minimumToGuarantee"),
    pricePerPlayerNaira: formData.get("pricePerPlayerNaira"),
    bibsProvided: formData.get("bibsProvided") === "on",
    preconfirmedPlayerCount: formData.get("preconfirmedPlayerCount") || undefined,
    hostPlaying: formData.get("hostPlaying") === "on",
    fillBroadcastEnabled: formData.get("fillBroadcastEnabled") === "on",
    venueName: formData.get("venueName") || undefined,
    venueArea: formData.get("venueArea") || undefined,
    venueAddress: formData.get("venueAddress") || undefined,
    venueCostNaira: formData.get("venueCostNaira") || undefined,
    startsAt: formData.get("startsAt") || undefined,
    endsAt: formData.get("endsAt") || undefined,
    activityType: formData.get("activityType") || undefined,
  });

  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };
  }
  const v = parsed.data;
  const isExistingSession = Boolean(v.existingBookingId);
  const isOffPlatform = Boolean(v.venueName);
  const preconfirmedPlayerCount = v.preconfirmedPlayerCount ?? 0;
  const hostPlaying = isExistingSession ? true : Boolean(v.hostPlaying);
  const hostSeat = hostPlaying ? 1 : 0;
  const fillBroadcastEnabled = Boolean(v.fillBroadcastEnabled);
  if (!isExistingSession && !isOffPlatform && !v.slotId) return { ok: false, error: "Pick a time slot." };
  if (isExistingSession && !v.preconfirmedPlayerCount) return { ok: false, error: "Enter the players already confirmed." };
  if (isExistingSession && preconfirmedPlayerCount >= v.capacity) {
    return { ok: false, error: "Leave at least one space for Tempo players." };
  }
  // "new" and off-platform modes may also seat the host as a confirmed
  // player, so the bound leaves room for them too when they're playing —
  // existing-session doesn't, that mode has its own explicit convention.
  if (!isExistingSession && preconfirmedPlayerCount > v.capacity - hostSeat) {
    return { ok: false, error: "Leave at least one space for Tempo players." };
  }
  if (v.minimumToGuarantee > v.capacity) {
    return { ok: false, error: "The guarantee number can't be higher than capacity." };
  }
  if (isOffPlatform) {
    if (!v.venueArea || !v.venueAddress) return { ok: false, error: "Enter the venue's area and address." };
    if (v.venueCostNaira === undefined) return { ok: false, error: "Enter the amount paid to the venue (0 if it's free)." };
    if (!v.startsAt || !v.endsAt) return { ok: false, error: "Pick a start and end time." };
    if (formData.get("offPlatformAgree") !== "on") {
      return { ok: false, error: "Confirm you understand this venue isn't verified by Tempo." };
    }
  }

  if (isOffPlatform && isSupabaseConfigured()) {
    const sb = await createClient();
    const { data, error } = await sb.rpc("host_off_platform_game", {
      p_title: v.title,
      p_description: v.description ?? "",
      p_level: v.level,
      p_capacity: v.capacity,
      p_minimum_to_guarantee: v.minimumToGuarantee,
      p_price_per_player_kobo: v.pricePerPlayerNaira * 100,
      p_bibs_provided: Boolean(v.bibsProvided),
      p_venue_name: v.venueName,
      p_venue_area: v.venueArea,
      p_venue_address: v.venueAddress,
      p_starts_at: v.startsAt,
      p_ends_at: v.endsAt,
      p_activity_type: v.activityType ?? "football",
      p_preconfirmed_player_count: preconfirmedPlayerCount,
      p_host_playing: hostPlaying,
      p_fill_broadcast_enabled: fillBroadcastEnabled,
    });
    if (error) return { ok: false, error: error.message };
    const created = data as { id: string; slug: string };
    if (v.venueCostNaira) {
      await setGameVenueCost(created.id, Math.round(v.venueCostNaira * 100), user.id, false);
    }
    revalidatePath("/games");
    revalidatePath("/dashboard");
    redirect(`/games/${created.slug}`);
  }

  if (isOffPlatform && !isSupabaseConfigured()) {
    const s = store();
    const gameId = `g-${Date.now()}`;
    const slug = `${v.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${Date.now().toString(36).slice(-4)}`;
    s.games.push({
      id: gameId, slug, pitchId: null, hostId: user.id,
      title: v.title, description: v.description ?? "", level: v.level,
      startsAt: v.startsAt!, endsAt: v.endsAt!, capacity: v.capacity,
      minimumToGuarantee: v.minimumToGuarantee, pricePerPlayerKobo: v.pricePerPlayerNaira * 100,
      status: "open", bibsProvided: Boolean(v.bibsProvided),
      offPlatformVenue: { name: v.venueName!, area: v.venueArea!, address: v.venueAddress! },
      hostPaidKobo: 0, hostReimbursedKobo: 0,
      hostPitchCostKobo: v.venueCostNaira ? Math.round(v.venueCostNaira * 100) : 0,
      preconfirmedPlayerCount, activityType: v.activityType ?? "football",
      minimumDecisionDeadline: new Date(Math.max(Date.now(), new Date(v.startsAt!).getTime() - 6 * 60 * 60 * 1000)).toISOString(),
      minimumDecisionStatus: hostSeat + preconfirmedPlayerCount >= v.minimumToGuarantee ? "not_needed" : "pending",
      createdAt: new Date().toISOString(),
    });
    if (hostPlaying) {
      s.participants.push({
        id: `gp-${slug}-${user.id}`,
        gameId,
        userId: user.id,
        joinedAt: new Date().toISOString(),
        paidKobo: 0,
        status: "confirmed",
        checkInCode: `GME-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
        attendanceStatus: "booked",
      });
    }
    revalidatePath("/", "layout");
    revalidatePath("/games");
    redirect(`/games/${slug}`);
  }

  if (isExistingSession && isSupabaseConfigured()) {
    const sb = await createClient();
    const { data, error } = await sb.rpc("publish_existing_session", {
      p_booking_id: v.existingBookingId,
      p_title: v.title,
      p_description: v.description ?? "",
      p_level: v.level,
      p_capacity: v.capacity,
      p_minimum_to_guarantee: v.minimumToGuarantee,
      p_price_per_player_kobo: v.pricePerPlayerNaira * 100,
      p_preconfirmed_player_count: preconfirmedPlayerCount,
      p_bibs_provided: Boolean(v.bibsProvided),
      p_fill_broadcast_enabled: fillBroadcastEnabled,
    });
    if (error) return { ok: false, error: error.message };
    revalidatePath("/games");
    revalidatePath("/dashboard");
    redirect(`/games/${(data as { slug: string }).slug}`);
  }

  if (!isSupabaseConfigured()) {
    if (isExistingSession) {
      const booking = (await getBookingsForUser(user.id)).find((item) => item.id === v.existingBookingId);
      if (!booking?.slot || booking.status !== "confirmed") return { ok: false, error: "That booking is not available to publish." };
      const s = store();
      if (s.games.some((game) => game.bookingId === booking.id)) return { ok: false, error: "You have already published this booking." };
      const gameId = `g-${Date.now()}`;
      const slug = `${v.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${Date.now().toString(36).slice(-4)}`;
      const bookingPitch = s.pitches.find((p) => p.id === booking.slot!.pitchId);
      s.games.push({
        id: gameId, slug, pitchId: booking.slot.pitchId, hostId: user.id, bookingId: booking.id,
        title: v.title, description: v.description ?? "", level: v.level,
        startsAt: booking.slot.startsAt, endsAt: booking.slot.endsAt, capacity: v.capacity,
        minimumToGuarantee: v.minimumToGuarantee, pricePerPlayerKobo: v.pricePerPlayerNaira * 100,
        status: "open", bibsProvided: Boolean(v.bibsProvided), preconfirmedPlayerCount,
        activityType: bookingPitch?.activityType ?? "football",
        isExistingSession: true, hostPaidKobo: booking.totalKobo, hostReimbursedKobo: 0,
        minimumDecisionDeadline: new Date(Math.max(Date.now(), new Date(booking.slot.startsAt).getTime() - 6 * 60 * 60 * 1000)).toISOString(),
        minimumDecisionStatus: preconfirmedPlayerCount >= v.minimumToGuarantee ? "not_needed" : "pending",
        createdAt: new Date().toISOString(),
      });
      revalidatePath("/games");
      redirect(`/games/${slug}`);
    }
    const s = store();
    const slot = s.slots.find((x) => x.id === v.slotId);
    if (!slot) return { ok: false, error: "That slot no longer exists." };
    if (slot.status !== "open") return { ok: false, error: "Someone just booked that slot." };

    const hostFeeKobo = Math.round(slot.priceKobo * 0.05);
    const hostTotalKobo = slot.priceKobo + hostFeeKobo;
    const hostBalance = s.wallets[user.id] ?? 0;
    if (hostBalance < hostTotalKobo) {
      return {
        ok: false,
        error: `Add at least ${formatNaira(hostTotalKobo - hostBalance)} in demo credit to reserve this pitch.`,
      };
    }

    slot.status = "booked";
    s.wallets[user.id] = hostBalance - hostTotalKobo;

    const gameId = `g-${Date.now()}`;
    const slug = `${v.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")}-${Date.now().toString(36).slice(-4)}`;

    s.games.push({
      id: gameId,
      slug,
      pitchId: slot.pitchId,
      hostId: user.id,
      title: v.title,
      description: v.description ?? "",
      level: v.level,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      capacity: v.capacity,
      minimumToGuarantee: v.minimumToGuarantee,
      pricePerPlayerKobo: v.pricePerPlayerNaira * 100,
      status: "open",
      bibsProvided: Boolean(v.bibsProvided),
      hostPaidKobo: hostTotalKobo,
      hostReimbursedKobo: 0,
      preconfirmedPlayerCount,
      activityType: s.pitches.find((p) => p.id === slot.pitchId)?.activityType ?? "football",
      minimumDecisionDeadline: new Date(
        Math.max(Date.now(), new Date(slot.startsAt).getTime() - 6 * 60 * 60 * 1000),
      ).toISOString(),
      minimumDecisionStatus: hostSeat + preconfirmedPlayerCount >= v.minimumToGuarantee ? "not_needed" : "pending",
      createdAt: new Date().toISOString(),
    });

    s.walletTransactions.push({
      id: `wt-${Date.now()}`,
      userId: user.id,
      type: "host_game_deposit",
      status: "completed",
      amountKobo: -hostTotalKobo,
      balanceAfterKobo: s.wallets[user.id],
      reference: `HST-${Date.now().toString(36).toUpperCase()}`,
      provider: "wallet",
      providerRef: null,
      bookingId: null,
      gameId,
      createdAt: new Date().toISOString(),
    });

    if (hostPlaying) {
      s.participants.push({
        id: `gp-${slug}-${user.id}`,
        gameId,
        userId: user.id,
        joinedAt: new Date().toISOString(),
        paidKobo: 0,
        status: "confirmed",
        checkInCode: `GME-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
        attendanceStatus: "booked",
      });
    }

    revalidatePath("/", "layout");
    revalidatePath("/games");
    redirect(`/games/${slug}`);
  }

  const parsedProvider = parsePaymentProvider(formData.get("provider"));
  if (!parsedProvider.ok) return { ok: false, error: parsedProvider.error };
  const provider = parsedProvider.provider;
  const slotId = v.slotId;
  if (!slotId) return { ok: false, error: "Pick a time slot." };
  const slot = await getSlot(slotId);
  if (!slot) return { ok: false, error: "That slot no longer exists." };
  if (slot.status !== "open") return { ok: false, error: "Someone just booked that slot." };
  if (new Date(slot.startsAt).getTime() <= Date.now()) return { ok: false, error: "That time has already passed." };

  const hostTotalKobo = slot.priceKobo + Math.round(slot.priceKobo * 0.05);
  if (provider === "wallet") {
    const sb = await createClient();
    const { data, error } = await sb.rpc("host_game", {
      p_slot_id: slotId,
      p_title: v.title,
      p_description: v.description ?? "",
      p_level: v.level,
      p_capacity: v.capacity,
      p_minimum_to_guarantee: v.minimumToGuarantee,
      p_price_per_player_kobo: v.pricePerPlayerNaira * 100,
      p_bibs_provided: Boolean(v.bibsProvided),
      p_preconfirmed_player_count: preconfirmedPlayerCount,
      p_host_playing: hostPlaying,
      p_fill_broadcast_enabled: fillBroadcastEnabled,
    });

    if (error) {
      return {
        ok: false,
        error: error.message.includes("no longer available")
          ? "Someone just booked that slot."
          : error.message.includes("insufficient wallet balance")
            ? "Not enough Tempo credit to reserve this pitch."
            : error.message,
      };
    }

    revalidatePath("/", "layout");
    revalidatePath("/games");
    redirect(`/games/${(data as { slug: string }).slug}`);
  }

  return startExactPayment({
    kind: "host_game",
    provider,
    amountKobo: hostTotalKobo,
    slotId,
    referencePrefix: "HST",
    title: "Tempo hosted game",
    description: `Reserve ${slot.pitch.venue.name} and publish ${v.title}`,
    payload: {
      slot_id: slotId,
      title: v.title,
      description: v.description ?? "",
      level: v.level,
      capacity: v.capacity,
      minimum_to_guarantee: v.minimumToGuarantee,
      price_per_player_kobo: v.pricePerPlayerNaira * 100,
      bibs_provided: Boolean(v.bibsProvided),
      pitch_name: slot.pitch.name,
      venue_name: slot.pitch.venue.name,
      host_playing: hostPlaying,
      fill_broadcast_enabled: fillBroadcastEnabled,
    },
  });
}

/* ------------------------------------------------------------------ auth -- */

const signUpSchema = z
  .object({
    fullName: z.string().min(2, "Enter your full name").max(80),
    email: z.string().email("Enter a valid email"),
    phone: z.string().optional(),
    password: z.string().min(8, "Password must be at least 8 characters"),
    password2: z.string(),
    dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter your date of birth"),
    guardianSupervision: z.string().optional(),
    terms: z.literal("on", { message: "You have to accept the terms to continue" }),
  })
  .refine((v) => v.password === v.password2, {
    message: "Passwords don't match",
    path: ["password2"],
  })
  .refine((v) => v.fullName.trim().split(/\s+/).filter(Boolean).length >= 2, {
    message: "Enter your first and last name",
    path: ["fullName"],
  });

/**
 * Real registration. Deliberately never sends a `role` — every new account
 * is a player; 0002_auth_hardening.sql hardcodes that server-side too, so
 * this isn't the only thing standing between a signup and an elevated role.
 *
 * Supabase still sends the email, but the intended UX is now a typed code:
 * configure the Supabase signup email template to include `{{ .Token }}` and
 * send users to /signup/verify instead of asking them to click a magic link.
 */
export async function signUpAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      error: "This deploy has no database connected yet — use demo sign-in from the login page instead.",
    };
  }

  const parsed = signUpSchema.safeParse({
    fullName: formData.get("fullName"),
    email: formData.get("email"),
    phone: formData.get("phone") || undefined,
    password: formData.get("password"),
    password2: formData.get("password2"),
    dateOfBirth: formData.get("dateOfBirth"),
    guardianSupervision: formData.get("guardianSupervision") || undefined,
    terms: formData.get("terms"),
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };
  }

  const { fullName, password } = parsed.data;
  const birthDate = new Date(`${parsed.data.dateOfBirth}T00:00:00.000Z`);
  if (Number.isNaN(birthDate.getTime())) return { ok: false, error: "Enter a valid date of birth." };
  const today = new Date();
  const age = today.getUTCFullYear() - birthDate.getUTCFullYear() -
    (Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) < Date.UTC(today.getUTCFullYear(), birthDate.getUTCMonth(), birthDate.getUTCDate()) ? 1 : 0);
  if (age < 16) return { ok: false, error: "Tempo is available from age 16." };
  if (age < 18 && parsed.data.guardianSupervision !== "on") {
    return { ok: false, error: "A parent or guardian must supervise users under 18." };
  }
  const email = parsed.data.email.toLowerCase();
  const phone = parsed.data.phone ? normalisePhone(parsed.data.phone) : null;
  if (parsed.data.phone && !phone) {
    return { ok: false, error: "That doesn't look like a Nigerian phone number." };
  }

  const sb = await createClient();
  const { data, error } = await sb.auth.signUp({
    email,
    password,
    options: { data: { full_name: fullName, phone, date_of_birth: parsed.data.dateOfBirth, guardian_supervision: age < 18 } },
  });

  if (error) {
    return {
      ok: false,
      error: error.message.includes("already registered")
        ? "An account already exists with that email — try signing in instead."
        : error.message,
    };
  }

  // Supabase only withholds a session when the project's "Confirm email"
  // setting is on. If it returns a session, no signup OTP was sent, so don't
  // route the user to an impossible code-entry step.
  if (data.session) {
    await sb.auth.signOut();
    redirect("/login?verified=1&next=%2Fdashboard");
  }

  redirect(`/signup/verify?email=${encodeURIComponent(email)}`);
}

const verifySignupOtpSchema = z.object({
  email: z.string().email("Enter a valid email").transform((value) => value.toLowerCase()),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Enter the 6-digit code from your email"),
  next: z.string().optional(),
});

export async function verifySignupOtpAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      error: "This deploy has no database connected yet — use demo sign-in from the login page instead.",
    };
  }

  const parsed = verifySignupOtpSchema.safeParse({
    email: formData.get("email"),
    code: formData.get("code"),
    next: formData.get("next") || undefined,
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the code" };
  }

  const sb = await createClient();
  const { data, error } = await sb.auth.verifyOtp({
    email: parsed.data.email,
    token: parsed.data.code,
    type: "signup",
  });
  if (error) {
    const message = error.message.toLowerCase();
    return {
      ok: false,
      error: message.includes("expired")
        ? "That code has expired. Send a new one and try again."
        : message.includes("rate limit") || message.includes("too many")
          ? "Too many attempts. Wait a bit before trying again."
          : "That code didn't work. Check the email and try again.",
    };
  }

  const profile = data.user ? await getProfileById(data.user.id) : null;
  if (profile) {
    const welcome = welcomeEmail({
      fullName: profile.fullName,
      email: parsed.data.email,
      phone: null,
      handle: profile.handle,
    });
    await sendMail({ to: parsed.data.email, ...welcome });
  }

  // verifyOtp() establishes a session, but the intended flow is still
  // signup -> log in manually -> dashboard, not straight in. The session
  // stays alive one step longer than before, through /signup/photo, so
  // that optional step can upload a profile photo as this same user;
  // completeSignupPhotoAction() is what actually signs them out.
  const next = safeNext(parsed.data.next || "/dashboard");
  redirect(`/signup/photo?next=${encodeURIComponent(next)}`);
}

const completeSignupPhotoSchema = z.object({
  next: z.string().optional(),
});

export async function completeSignupPhotoAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = completeSignupPhotoSchema.safeParse({ next: formData.get("next") || undefined });
  const next = safeNext(parsed.success ? parsed.data.next || "/dashboard" : "/dashboard");

  if (!isSupabaseConfigured()) {
    redirect(`/login?verified=1&next=${encodeURIComponent(next)}`);
  }

  const user = await getCurrentUser();
  if (!user) {
    redirect(`/login?verified=1&next=${encodeURIComponent(next)}`);
  }

  const file = formData.get("photo");
  if (file instanceof File && file.size > 0) {
    if (!file.type.startsWith("image/")) return { ok: false, error: "Profile photo must be an image." };
    if (file.size > 4 * 1024 * 1024) return { ok: false, error: "Photo is too large — keep it under 4MB." };

    const uploaded = await uploadProfilePhoto(user.id, file);
    if (!uploaded.ok) return { ok: false, error: uploaded.error };
    const updated = await updateAvatarUrl(user.id, uploaded.url);
    if (!updated.ok) return { ok: false, error: updated.error };
  }

  const sb = await createClient();
  await sb.auth.signOut();
  redirect(`/login?verified=1&next=${encodeURIComponent(next)}`);
}

const resendSignupOtpSchema = z.object({
  email: z.string().email("Enter a valid email").transform((value) => value.toLowerCase()),
});

export async function resendSignupOtpAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      error: "This deploy has no database connected yet — use demo sign-in from the login page instead.",
    };
  }

  const parsed = resendSignupOtpSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Enter a valid email" };
  }

  const sb = await createClient();
  const { error } = await sb.auth.resend({ type: "signup", email: parsed.data.email });
  if (error) return { ok: false, error: error.message };

  return { ok: true, message: "A fresh code is on its way." };
}

const signInSchema = z.object({
  email: z.string().email("Enter a valid email"),
  password: z.string().min(1, "Enter your password"),
  next: z.string().optional(),
});

export async function signInAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      error: "This deploy has no database connected yet — use demo sign-in below instead.",
    };
  }

  const parsed = signInSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
    next: formData.get("next") || undefined,
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };
  }

  const sb = await createClient();
  const { error } = await sb.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    return { ok: false, error: "Incorrect email or password." };
  }

  revalidatePath("/", "layout");
  redirect(safeNext(parsed.data.next));
}

/* ----------------------------------------------------------- password reset */

const resetRequestSchema = z.object({
  email: z.string().email("Enter a valid email"),
});

/**
 * Never reveals whether the email is actually registered — same success
 * message either way. Supabase's own resetPasswordForEmail behaves the same
 * way for the same reason: an error here would let someone enumerate emails.
 */
export async function requestPasswordResetAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      error: "This deploy has no database connected yet — use demo sign-in from the login page instead.",
    };
  }

  const parsed = resetRequestSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Enter a valid email" };
  }

  const sb = await createClient();
  const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "https://playtempo11.com";
  await sb.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${SITE}/auth/confirm?next=/reset/confirm`,
  });

  return {
    ok: true,
    message: "If an account exists for that email, we've sent a link to reset your password.",
  };
}

const newPasswordSchema = z
  .object({
    password: z.string().min(8, "Password must be at least 8 characters"),
    password2: z.string(),
  })
  .refine((v) => v.password === v.password2, {
    message: "Passwords don't match",
    path: ["password2"],
  });

/**
 * Only reachable with a real session — /reset/confirm's own page guard
 * redirects anyone without one, and the recovery link (verified by
 * /auth/confirm) is what establishes that session in the first place.
 */
export async function updatePasswordAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = newPasswordSchema.safeParse({
    password: formData.get("password"),
    password2: formData.get("password2"),
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };
  }

  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Your reset link has expired — request a new one." };

  const sb = await createClient();
  const { error } = await sb.auth.updateUser({ password: parsed.data.password });
  if (error) return { ok: false, error: error.message };

  revalidatePath("/", "layout");
  redirect("/dashboard");
}

/**
 * Demo sign-in. With Supabase configured this is replaced by real password
 * auth — see /login. Demo mode lets you inhabit any seeded player so you can
 * see the product as a host, a venue owner or a new player.
 */
export async function demoSignIn(profileId: string) {
  const profiles = await listProfiles();
  if (!profiles.some((p) => p.id === profileId)) return;
  const jar = await cookies();
  jar.set(DEMO_COOKIE, profileId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  revalidatePath("/", "layout");
}

/**
 * Display-only — prices still charge in NGN everywhere. Not httpOnly: the
 * client CurrencyProvider sets this from a click, and nothing server-side
 * ever needs to distrust it (worst case a tampered value just falls back
 * to NGN display, same as a missing cookie).
 */
export async function setDisplayCurrencyAction(currency: DisplayCurrency) {
  if (!isDisplayCurrency(currency)) return;
  const jar = await cookies();
  jar.set(CURRENCY_COOKIE, currency, {
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

/* ------------------------------------------------------------------ venue -- */

const createVenueSchema = z.object({
  name: z.string().min(2, "Give your venue a name"),
  area: z.string().min(1, "Enter an area"),
  side: z.enum(["island", "mainland"]),
  address: z.string().min(4, "Enter an address"),
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  activityType: z.string().refine((value) => ACTIVITY_VALUES.includes(value), "Choose a valid primary activity"),
  supportedActivities: z
    .array(z.string().refine((value) => ACTIVITY_VALUES.includes(value), "Choose valid supported activities"))
    .min(1),
  amenities: z.array(z.string().refine((value) => AMENITY_VALUES.includes(value), "Choose valid venue features")),
  phone: z.string().optional(),
  description: z.string().max(600).optional(),
});

function uniqueFormStrings(values: FormDataEntryValue[]) {
  return [...new Set(values.map(String).filter(Boolean))];
}

function venuePhotosFromForm(formData: FormData): File[] {
  return formData
    .getAll("photo")
    .filter((file): file is File => file instanceof File && file.size > 0)
    .slice(0, 8);
}

function validateVenuePhoto(file: File): string | null {
  if (!file.type.startsWith("image/")) return "Venue photo must be an image.";
  if (file.size > 6 * 1024 * 1024) return "Venue photo is too large — keep it under 6MB.";
  return null;
}

function validateLagosCoordinates(lat: number, lng: number): string | null {
  return isCoordinateInLagos(lat, lng) ? null : "Venue location must be inside Lagos.";
}

export async function createVenueAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  if (!isVenueOwner(user)) return { ok: false, error: "Venue owner access required." };

  const activityType = String(formData.get("activityType") || "football");
  const parsed = createVenueSchema.safeParse({
    name: formData.get("name"),
    area: formData.get("area"),
    side: formData.get("side"),
    address: formData.get("address"),
    lat: formData.get("lat"),
    lng: formData.get("lng"),
    activityType,
    supportedActivities: uniqueFormStrings([activityType, ...formData.getAll("supportedActivities")]),
    amenities: uniqueFormStrings(formData.getAll("amenities")),
    phone: formData.get("phone") || undefined,
    description: formData.get("description") || undefined,
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };
  }
  const invalidLocation = validateLagosCoordinates(parsed.data.lat, parsed.data.lng);
  if (invalidLocation) return { ok: false, error: invalidLocation };

  const photos = venuePhotosFromForm(formData);
  if (photos.length === 0) return { ok: false, error: "Add at least one photo before creating your venue." };
  for (const photo of photos) {
    const invalid = validateVenuePhoto(photo);
    if (invalid) return { ok: false, error: invalid };
  }

  const result = await createVenue(user.id, parsed.data);
  if (!result.ok) return { ok: false, error: result.error };

  if (photos.length > 0) {
    const uploadedUrls: string[] = [];
    for (const photo of photos) {
      const uploaded = await uploadVenuePhoto(user.id, result.venue.id, photo);
      if (!uploaded.ok) return { ok: false, error: uploaded.error };
      uploadedUrls.push(uploaded.url);
    }
    const photoSaved = await updateVenue(result.venue.id, { photos: uploadedUrls });
    if (!photoSaved.ok) return { ok: false, error: photoSaved.error ?? "Venue created, but the photo could not be saved." };
  }

  revalidatePath("/venue");
  redirect(`/venue/${result.venue.id}`);
}

const updateVenueSchema = z.object({
  name: z.string().min(2).optional(),
  area: z.string().min(1).optional(),
  side: z.enum(["island", "mainland"]).optional(),
  address: z.string().min(4).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  activityType: z.string().refine((value) => ACTIVITY_VALUES.includes(value), "Choose a valid primary activity").optional(),
  supportedActivities: z
    .array(z.string().refine((value) => ACTIVITY_VALUES.includes(value), "Choose valid supported activities"))
    .min(1)
    .optional(),
  amenities: z.array(z.string().refine((value) => AMENITY_VALUES.includes(value), "Choose valid venue features")).optional(),
  phone: z.string().optional(),
  description: z.string().max(600).optional(),
});

export async function updateVenueAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  if (!isVenueOwner(user)) return { ok: false, error: "Venue owner access required." };

  const venueId = String(formData.get("venueId") ?? "");
  const venue = await getVenueById(venueId);
  if (!venue || venue.ownerId !== user.id) return { ok: false, error: "Not authorized." };

  const nextActivityType = String(formData.get("activityType") || venue.activityType || "football");
  const parsed = updateVenueSchema.safeParse({
    name: formData.get("name") || undefined,
    area: formData.get("area") || undefined,
    side: formData.get("side") || undefined,
    address: formData.get("address") || undefined,
    lat: formData.get("lat") || undefined,
    lng: formData.get("lng") || undefined,
    activityType: nextActivityType,
    supportedActivities: uniqueFormStrings([nextActivityType, ...formData.getAll("supportedActivities")]),
    amenities: uniqueFormStrings(formData.getAll("amenities")),
    phone: formData.get("phone") || undefined,
    description: formData.get("description") || undefined,
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };
  }
  if (parsed.data.lat !== undefined && parsed.data.lng !== undefined) {
    const invalidLocation = validateLagosCoordinates(parsed.data.lat, parsed.data.lng);
    if (invalidLocation) return { ok: false, error: invalidLocation };
  }

  const patch: Parameters<typeof updateVenue>[1] = { ...parsed.data };
  const photos = venuePhotosFromForm(formData);
  for (const photo of photos) {
    const invalid = validateVenuePhoto(photo);
    if (invalid) return { ok: false, error: invalid };
  }
  if (photos.length > 0) {
    const uploadedUrls: string[] = [];
    for (const photo of photos) {
      const uploaded = await uploadVenuePhoto(user.id, venueId, photo);
      if (!uploaded.ok) return { ok: false, error: uploaded.error };
      uploadedUrls.push(uploaded.url);
    }
    patch.photos = [...uploadedUrls, ...venue.photos].slice(0, 8);
  }

  const result = await updateVenue(venueId, patch);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/venue/${venueId}`);
  return { ok: true, message: "Venue updated." };
}

/* ------------------------------------------------------------------ pitch -- */

const createPitchSchema = z.object({
  name: z.string().min(2, "Give this bookable space a name"),
  resourceType: z.string().refine((value) => RESOURCE_TYPE_VALUES.includes(value), "Choose a valid resource type"),
  activityType: z.string().refine((value) => ACTIVITY_VALUES.includes(value), "Choose a valid primary activity"),
  supportedActivities: z
    .array(z.string().refine((value) => ACTIVITY_VALUES.includes(value), "Choose valid supported activities"))
    .min(1),
  size: z.enum(["5-a-side", "7-a-side", "11-a-side"]),
  surface: z.enum(["astro", "grass", "indoor", "concrete"]),
  floodlights: z.coerce.boolean().optional(),
  covered: z.coerce.boolean().optional(),
  amenities: z.array(z.string().refine((value) => RESOURCE_FEATURE_VALUES.includes(value), "Choose valid resource features")),
  capacity: z.coerce.number().int().min(1).max(500).optional(),
  recommendedPlayers: z.coerce.number().int().min(1).max(100).optional(),
  description: z.string().max(600).optional(),
  pricePerHourNaira: z.coerce.number().int().min(500).max(500000),
  peakMultiplier: z.coerce.number().min(1).max(3),
});

function resourcePhotosFromForm(formData: FormData): File[] {
  return formData
    .getAll("resourcePhotos")
    .filter((file): file is File => file instanceof File && file.size > 0)
    .slice(0, 8);
}

export async function createPitchAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  if (!isVenueOwner(user)) return { ok: false, error: "Venue owner access required." };

  const venueId = String(formData.get("venueId") ?? "");
  const venue = await getVenueById(venueId);
  if (!venue || venue.ownerId !== user.id) return { ok: false, error: "Not authorized." };

  const activityType = String(formData.get("activityType") || "football");
  const parsed = createPitchSchema.safeParse({
    name: formData.get("name"),
    resourceType: formData.get("resourceType") || "pitch",
    activityType,
    supportedActivities: uniqueFormStrings([activityType, ...formData.getAll("supportedActivities")]),
    size: formData.get("size"),
    surface: formData.get("surface"),
    amenities: uniqueFormStrings(formData.getAll("amenities")),
    capacity: formData.get("capacity") || undefined,
    recommendedPlayers: formData.get("recommendedPlayers") || undefined,
    description: formData.get("description") || undefined,
    pricePerHourNaira: formData.get("pricePerHourNaira"),
    peakMultiplier: formData.get("peakMultiplier"),
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };
  }

  const v = parsed.data;
  const photos = resourcePhotosFromForm(formData);
  for (const photo of photos) {
    const invalid = validateVenuePhoto(photo);
    if (invalid) return { ok: false, error: invalid };
  }

  const result = await createPitch(venueId, {
    name: v.name,
    resourceType: v.resourceType,
    activityType: v.activityType,
    supportedActivities: v.supportedActivities,
    size: v.size as PitchSize,
    surface: v.surface as PitchSurface,
    floodlights: v.amenities.includes("floodlights"),
    covered: v.amenities.includes("covered"),
    amenities: v.amenities,
    capacity: v.capacity ?? null,
    recommendedPlayers: v.recommendedPlayers ?? null,
    description: v.description ?? "",
    pricePerHourKobo: v.pricePerHourNaira * 100,
    peakMultiplier: v.peakMultiplier,
  });
  if (!result.ok) return { ok: false, error: result.error };

  if (photos.length > 0) {
    const uploadedUrls: string[] = [];
    for (const photo of photos) {
      const uploaded = await uploadVenuePhoto(user.id, venueId, photo);
      if (!uploaded.ok) return { ok: false, error: uploaded.error };
      uploadedUrls.push(uploaded.url);
    }
    const saved = await updatePitch(result.pitch.id, { photos: uploadedUrls });
    if (!saved.ok) return { ok: false, error: saved.error ?? "Bookable space created, but the photos could not be saved." };
  }

  revalidatePath(`/venue/${venueId}`);
  return { ok: true, message: `${result.pitch.name} added.` };
}

const updatePitchSchema = z.object({
  name: z.string().min(2).optional(),
  resourceType: z.string().refine((value) => RESOURCE_TYPE_VALUES.includes(value), "Choose a valid resource type").optional(),
  activityType: z.string().refine((value) => ACTIVITY_VALUES.includes(value), "Choose a valid primary activity").optional(),
  supportedActivities: z
    .array(z.string().refine((value) => ACTIVITY_VALUES.includes(value), "Choose valid supported activities"))
    .min(1)
    .optional(),
  size: z.enum(["5-a-side", "7-a-side", "11-a-side"]).optional(),
  surface: z.enum(["astro", "grass", "indoor", "concrete"]).optional(),
  pricePerHourNaira: z.coerce.number().int().min(500).max(500000).optional(),
  peakMultiplier: z.coerce.number().min(1).max(3).optional(),
  floodlights: z.coerce.boolean().optional(),
  covered: z.coerce.boolean().optional(),
  amenities: z.array(z.string().refine((value) => RESOURCE_FEATURE_VALUES.includes(value), "Choose valid resource features")).optional(),
  capacity: z.coerce.number().int().min(1).max(500).optional(),
  recommendedPlayers: z.coerce.number().int().min(1).max(100).optional(),
  description: z.string().max(600).optional(),
  active: z.coerce.boolean().optional(),
});

export async function updatePitchAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  if (!isVenueOwner(user)) return { ok: false, error: "Venue owner access required." };

  const pitchId = String(formData.get("pitchId") ?? "");
  const pitch = await getPitchById(pitchId);
  if (!pitch || pitch.venue.ownerId !== user.id) return { ok: false, error: "Not authorized." };

  const nextActivityType = String(formData.get("activityType") || pitch.activityType || "football");
  const parsed = updatePitchSchema.safeParse({
    name: formData.get("name") || undefined,
    resourceType: formData.get("resourceType") || undefined,
    activityType: nextActivityType,
    supportedActivities: uniqueFormStrings([nextActivityType, ...formData.getAll("supportedActivities")]),
    size: formData.get("size") || undefined,
    surface: formData.get("surface") || undefined,
    pricePerHourNaira: formData.get("pricePerHourNaira") || undefined,
    peakMultiplier: formData.get("peakMultiplier") || undefined,
    amenities: formData.has("amenitiesMarker") ? uniqueFormStrings(formData.getAll("amenities")) : undefined,
    capacity: formData.get("capacity") || undefined,
    recommendedPlayers: formData.get("recommendedPlayers") || undefined,
    description: formData.get("description") || undefined,
    active: formData.has("active") ? formData.get("active") === "true" : undefined,
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };
  }

  const v = parsed.data;
  const patch: Parameters<typeof updatePitch>[1] = {
    name: v.name,
    resourceType: v.resourceType,
    activityType: v.activityType,
    supportedActivities: v.supportedActivities,
    size: v.size as PitchSize | undefined,
    surface: v.surface as PitchSurface | undefined,
    pricePerHourKobo: v.pricePerHourNaira !== undefined ? v.pricePerHourNaira * 100 : undefined,
    peakMultiplier: v.peakMultiplier,
    floodlights: v.amenities?.includes("floodlights"),
    covered: v.amenities?.includes("covered"),
    amenities: v.amenities,
    capacity: v.capacity ?? undefined,
    recommendedPlayers: v.recommendedPlayers ?? undefined,
    description: v.description,
    active: v.active,
  };

  const photos = resourcePhotosFromForm(formData);
  for (const photo of photos) {
    const invalid = validateVenuePhoto(photo);
    if (invalid) return { ok: false, error: invalid };
  }
  if (photos.length > 0) {
    const uploadedUrls: string[] = [];
    for (const photo of photos) {
      const uploaded = await uploadVenuePhoto(user.id, pitch.venueId, photo);
      if (!uploaded.ok) return { ok: false, error: uploaded.error };
      uploadedUrls.push(uploaded.url);
    }
    patch.photos = [...uploadedUrls, ...(pitch.photos ?? [])].slice(0, 8);
  }

  const result = await updatePitch(pitchId, patch);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/venue/${pitch.venueId}`);
  return { ok: true, message: "Pitch updated." };
}

/* ------------------------------------------------------------------ slots -- */

const generateSlotsSchema = z.object({
  daysAhead: z.coerce.number().int().min(1).max(60),
  slotDurationMinutes: z.coerce.number().int().min(30).max(240),
  bufferMinutes: z.coerce.number().int().min(0).max(120),
  rules: z
    .array(
      z.object({
        name: z.string().max(40).optional(),
        daysOfWeek: z.array(z.coerce.number().int().min(0).max(6)).min(1),
        openMinutes: z.coerce.number().int().min(0).max(1439),
        closeMinutes: z.coerce.number().int().min(1).max(1440),
        basePriceNaira: z.coerce.number().int().min(500).max(500000),
        peakStartMinutes: z.coerce.number().int().min(0).max(1439).nullable().optional(),
        peakEndMinutes: z.coerce.number().int().min(1).max(1440).nullable().optional(),
        peakPriceNaira: z.coerce.number().int().min(500).max(500000).nullable().optional(),
      }),
    )
    .min(1)
    .max(7),
});

export async function generateSlotsAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  if (!isVenueOwner(user)) return { ok: false, error: "Venue owner access required." };

  const pitchId = String(formData.get("pitchId") ?? "");
  const pitch = await getPitchById(pitchId);
  if (!pitch || pitch.venue.ownerId !== user.id) return { ok: false, error: "Not authorized." };

  const parsedRules = parseSlotRules(formData);
  if (!parsedRules.ok) return { ok: false, error: parsedRules.error };

  const parsed = generateSlotsSchema.safeParse({
    daysAhead: formData.get("daysAhead"),
    slotDurationMinutes: formData.get("slotDurationMinutes"),
    bufferMinutes: formData.get("bufferMinutes"),
    rules: parsedRules.rules,
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };
  }
  for (const rule of parsed.data.rules) {
    if (rule.openMinutes >= rule.closeMinutes) {
      return { ok: false, error: `${rule.name || "A rule"} closes before it opens.` };
    }
    if (
      rule.peakPriceNaira &&
      (rule.peakStartMinutes === null ||
        rule.peakStartMinutes === undefined ||
        rule.peakEndMinutes === null ||
        rule.peakEndMinutes === undefined ||
        rule.peakStartMinutes >= rule.peakEndMinutes)
    ) {
      return { ok: false, error: `${rule.name || "A rule"} needs a valid peak time window.` };
    }
  }

  const schedule = {
    daysAhead: parsed.data.daysAhead,
    slotDurationMinutes: parsed.data.slotDurationMinutes,
    bufferMinutes: parsed.data.bufferMinutes,
    rules: parsed.data.rules.map((rule) => ({
      name: rule.name,
      daysOfWeek: rule.daysOfWeek,
      openMinutes: rule.openMinutes,
      closeMinutes: rule.closeMinutes,
      basePriceKobo: rule.basePriceNaira * 100,
      peakStartMinutes: rule.peakStartMinutes,
      peakEndMinutes: rule.peakEndMinutes,
      peakPriceKobo: rule.peakPriceNaira ? rule.peakPriceNaira * 100 : null,
    })),
  };
  const result = await generateSlots(
    pitchId,
    pitch.pricePerHourKobo,
    pitch.peakMultiplier,
    schedule,
  );
  if (!result.ok) return { ok: false, error: result.error };
  const saved = await savePitchAvailabilitySchedule(pitchId, schedule);
  if (!saved.ok) return { ok: false, error: saved.error ?? "Slots were added, but the operating rules could not be saved." };

  revalidatePath(`/venue/${pitch.venueId}/pitches/${pitchId}`);
  const skipped = result.skipped ? ` ${result.skipped} conflict${result.skipped === 1 ? "" : "s"} skipped.` : "";
  return { ok: true, message: `${result.created} slot${result.created === 1 ? "" : "s"} added.${skipped} Operating rules saved.` };
}

export async function togglePitchAvailabilityScheduleAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };
  if (!isVenueOwner(user)) return { ok: false, error: "Venue owner access required." };

  const pitchId = String(formData.get("pitchId") ?? "");
  const pitch = await getPitchById(pitchId);
  if (!pitch || pitch.venue.ownerId !== user.id) return { ok: false, error: "Not authorized." };

  const result = await togglePitchAvailabilityScheduleEnabled(pitchId);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/venue/${pitch.venueId}/pitches/${pitchId}`);
  return {
    ok: true,
    message: result.enabled
      ? "Automatic availability resumed."
      : "Automatic availability paused. Existing slots stay untouched.",
  };
}

/* -------------------------------------------------------- rewards ---- */

export async function redeemPointsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const pointsCost = Number(formData.get("pointsCost") ?? 0);
  if (![100, 250, 500, 1000].includes(pointsCost)) {
    return { ok: false, error: "Not a valid reward." };
  }

  const result = await redeemPoints(user.id, pointsCost);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath("/rewards");
  revalidatePath("/wallet");
  return {
    ok: true,
    message: `Redeemed — ${formatNaira(result.creditedKobo)} added to your Tempo credit.`,
  };
}

export async function claimLifetimeRewardAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const milestone = Number(formData.get("milestone") ?? 0);
  if (![1000, 3000].includes(milestone)) return { ok: false, error: "Not a valid lifetime reward." };

  const result = await claimLifetimeReward(milestone);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath("/rewards");
  revalidatePath("/wallet");
  return {
    ok: true,
    message:
      result.creditedKobo > 0
        ? `${formatNaira(result.creditedKobo)} lifetime reward added to your Tempo credit.`
        : "You've already claimed this lifetime reward.",
  };
}

function parseSlotRules(formData: FormData):
  | { ok: true; rules: unknown[] }
  | { ok: false; error: string } {
  const ruleIndexes = uniqueFormStrings(formData.getAll("ruleIndex"));
  const rules = ruleIndexes
    .filter((index) => formData.get(`ruleEnabled-${index}`) === "true")
    .map((index) => {
      const peakPriceNaira = String(formData.get(`peakPriceNaira-${index}`) || "").trim();
      return {
        name: String(formData.get(`ruleName-${index}`) || ""),
        daysOfWeek: formData.getAll(`daysOfWeek-${index}`),
        openMinutes: parseTimeToMinutes(String(formData.get(`openTime-${index}`) || "")),
        closeMinutes: parseTimeToMinutes(String(formData.get(`closeTime-${index}`) || "")),
        basePriceNaira: formData.get(`basePriceNaira-${index}`),
        peakStartMinutes: parseOptionalTimeToMinutes(String(formData.get(`peakStartTime-${index}`) || "")),
        peakEndMinutes: parseOptionalTimeToMinutes(String(formData.get(`peakEndTime-${index}`) || "")),
        peakPriceNaira: peakPriceNaira ? peakPriceNaira : null,
      };
    });

  if (rules.length === 0) return { ok: false, error: "Choose at least one operating rule." };
  if (rules.some((rule) => rule.openMinutes === null || rule.closeMinutes === null)) {
    return { ok: false, error: "Enter valid opening and closing times." };
  }
  return { ok: true, rules };
}

function parseTimeToMinutes(value: string): number | null {
  const match = value.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function parseOptionalTimeToMinutes(value: string): number | null {
  return value ? parseTimeToMinutes(value) : null;
}

/**
 * No dedicated getSlotById — slots_write RLS already scopes this correctly
 * via the pitch->venue ownership chain server-side (same "0 rows affected,
 * no thrown error" behavior for an unauthorized id verified during the
 * live-readiness audit), so a stray slotId for a pitch this caller doesn't
 * own simply updates nothing rather than needing an extra fetch here.
 */
export async function setSlotStatusAction(
  slotId: string,
  status: "open" | "blocked",
): Promise<{ ok: boolean; error?: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Not authorized." };
  if (!isVenueOwner(user)) return { ok: false, error: "Venue owner access required." };

  return setSlotStatus(slotId, status);
}

/* ----------------------------------------------------------------- admin -- */

/**
 * The RLS policies and admin_set_*() functions already reject a non-admin
 * caller regardless — this is what actually keeps the /admin UI itself from
 * doing anything for one, since the page-level redirect in admin/layout.tsx
 * is the only other gate.
 */
async function requireAdmin() {
  const user = await getCurrentUser();
  return user?.role === "admin" ? user : null;
}

export async function verifyVenueAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "Not authorized." };

  const venueId = String(formData.get("venueId") ?? "");
  const verified = formData.get("verified") === "true";
  const note = String(formData.get("note") ?? "");

  const result = await verifyVenue(venueId, admin.id, verified, note);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath("/admin");
  revalidatePath("/admin/venues");
  return { ok: true, message: verified ? "Venue verified." : "Verification removed." };
}

export async function setUserSuspendedAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "Not authorized." };

  const userId = String(formData.get("userId") ?? "");
  const suspended = formData.get("suspended") === "true";

  const sb = await createClient();
  const { error } = await sb.rpc("admin_set_suspended", { target_id: userId, val: suspended });
  if (error) return { ok: false, error: error.message };

  revalidatePath("/admin");
  revalidatePath("/admin/users");
  return { ok: true, message: suspended ? "User suspended." : "User unsuspended." };
}

export async function setUserRoleAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "Not authorized." };

  const userId = String(formData.get("userId") ?? "");
  const role = formData.get("role") as UserRole;

  const sb = await createClient();
  const { error } = await sb.rpc("admin_set_role", { target_id: userId, new_role: role });
  if (error) return { ok: false, error: error.message };

  revalidatePath("/admin");
  revalidatePath("/admin/users");
  return { ok: true, message: "Role updated." };
}

export async function dismissWaitlistLeadAction(id: string): Promise<{ ok: boolean; error?: string }> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "Not authorized." };

  const sb = await createClient();
  const { error } = await sb.from("waitlist").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/admin");
  revalidatePath("/admin/leads");
  return { ok: true };
}

export async function reviewVenueOwnerApplicationAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "Not authorized." };

  const applicationId = String(formData.get("applicationId") ?? "");
  const approve = formData.get("approve") === "true";
  const note = String(formData.get("note") ?? "");

  const result = await reviewVenueOwnerApplication(applicationId, approve, note);
  if (!result.ok) return { ok: false, error: result.error };
  await sendReviewEmail({
    userId: result.application.userId,
    subject: approve ? "Your Tempo venue owner access is active" : "Update on your venue owner application",
    heading: approve ? "You are now approved to manage venues on Tempo." : "Your venue owner application was not approved this time.",
    message: approve
      ? "You can now create your venue, add bookable spaces and manage availability from your venue workspace."
      : "Review the note below, update the required details, and submit again when they are ready.",
    note,
    ctaLabel: approve ? "Open venue workspace" : "View application",
    ctaPath: approve ? "/venue" : "/partner",
  });

  revalidatePath("/admin");
  revalidatePath("/admin/leads");
  revalidatePath("/admin/users");
  return {
    ok: true,
    message: approve ? "Application approved. Venue owner access granted." : "Application rejected.",
  };
}

export async function reviewIdentityVerificationAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "Not authorized." };

  const verificationId = String(formData.get("verificationId") ?? "");
  const approve = formData.get("approve") === "true";
  const note = String(formData.get("note") ?? "");

  const adminClient = createAdminClient();
  const { data: verification } = await adminClient
    .from("identity_verifications")
    .select("user_id")
    .eq("id", verificationId)
    .maybeSingle();
  const result = await reviewIdentityVerification(verificationId, approve, note);
  if (!result.ok) return { ok: false, error: result.error };
  if (verification) {
    await sendReviewEmail({
      userId: verification.user_id,
      subject: approve ? "Your Tempo identity is verified" : "Update on your Tempo identity check",
      heading: approve ? "Your identity verification is complete." : "Your identity submission needs an update.",
      message: approve
        ? "Your verified status is now active on Tempo."
        : "Please review the note below, then submit a clear, valid document when you are ready.",
      note,
      ctaLabel: "View identity status",
      ctaPath: "/verify-identity",
    });
  }

  revalidatePath("/admin/identity");
  return { ok: true, message: approve ? "Identity verified." : "Submission rejected." };
}

/* -------------------------------------------------------------- identity -- */

export async function submitIdentityVerificationAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const file = formData.get("document");
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: "Choose a document to upload." };
  }
  if (file.size > 8 * 1024 * 1024) {
    return { ok: false, error: "File is too large — please keep it under 8MB." };
  }

  const uploaded = await uploadIdentityDocument(user.id, file);
  if (!uploaded.ok) return { ok: false, error: uploaded.error };

  const submitted = await submitIdentityVerification(user.id, uploaded.path);
  if (!submitted.ok) return { ok: false, error: submitted.error };

  const email = await currentUserEmail();
  if (email) {
    const content = reviewStatusEmail({
      fullName: user.fullName,
      subject: "Tempo identity check received",
      heading: "Your identity document is with our review team.",
      message: "We will email you as soon as the review is complete.",
      ctaLabel: "View identity status",
      ctaUrl: `${process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"}/verify-identity`,
    });
    await sendMail({ to: email, ...content });
  }

  revalidatePath("/verify-identity");
  revalidatePath("/dashboard");
  return { ok: true, message: "Submitted — an admin will review it shortly." };
}

export async function updateProfilePhotoAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const file = formData.get("photo");
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: "Choose a photo to upload." };
  }
  if (!file.type.startsWith("image/")) {
    return { ok: false, error: "Profile photo must be an image." };
  }
  if (file.size > 4 * 1024 * 1024) {
    return { ok: false, error: "Photo is too large — keep it under 4MB." };
  }

  const uploaded = await uploadProfilePhoto(user.id, file);
  if (!uploaded.ok) return { ok: false, error: uploaded.error };

  const updated = await updateAvatarUrl(user.id, uploaded.url);
  if (!updated.ok) return { ok: false, error: updated.error };

  revalidatePath("/account");
  revalidatePath(`/players/${user.handle}`);
  revalidatePath("/dashboard");
  revalidatePath("/", "layout");
  return { ok: true, message: "Profile photo updated." };
}

const POSITIONS = ["GK", "DEF", "MID", "FWD"] as const;
const FEET = ["left", "right", "both"] as const;

export async function updateProfileDetailsAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const fullName = String(formData.get("fullName") ?? "").trim();
  if (!fullName) return { ok: false, error: "Enter your name." };
  if (fullName.length > 80) return { ok: false, error: "Name is too long." };

  const areaRaw = String(formData.get("area") ?? "").trim();
  const positionRaw = String(formData.get("position") ?? "");
  const footRaw = String(formData.get("foot") ?? "");
  const bioRaw = String(formData.get("bio") ?? "").trim();

  if (positionRaw && !POSITIONS.includes(positionRaw as (typeof POSITIONS)[number])) {
    return { ok: false, error: "Invalid position." };
  }
  if (footRaw && !FEET.includes(footRaw as (typeof FEET)[number])) {
    return { ok: false, error: "Invalid preferred foot." };
  }
  if (bioRaw.length > 280) return { ok: false, error: "Bio is too long — keep it under 280 characters." };

  const result = await updateProfileDetails(user.id, {
    fullName,
    area: areaRaw || null,
    position: (positionRaw || null) as PlayerProfile["position"],
    foot: (footRaw || null) as PlayerProfile["foot"],
    bio: bioRaw || null,
  });
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath("/account");
  revalidatePath(`/players/${user.handle}`);
  revalidatePath("/dashboard");
  return { ok: true, message: "Profile updated." };
}

export async function updatePhoneAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const raw = String(formData.get("phone") ?? "").trim();
  if (!raw) {
    const cleared = await updatePhone(user.id, null);
    if (!cleared.ok) return { ok: false, error: cleared.error };
    revalidatePath("/account");
    return { ok: true, message: "Phone number removed." };
  }

  const normalised = normalisePhone(raw);
  if (!normalised) return { ok: false, error: "Enter a valid Nigerian phone number." };

  const result = await updatePhone(user.id, normalised);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath("/account");
  return { ok: true, message: "Phone number updated." };
}

export async function updateNotificationPreferencesAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const enabled = formData.get("emailNotifications") === "on";
  const updated = await updateEmailNotificationPreference(user.id, enabled);
  if (!updated.ok) return { ok: false, error: updated.error };

  revalidatePath("/dashboard");
  return { ok: true, message: "Notification preferences saved." };
}

export async function markNotificationsReadAction(ids?: string[]): Promise<{ ok: boolean }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false };
  const result = await markUserNotificationsRead(user.id, ids);
  revalidatePath("/", "layout");
  return { ok: result.ok };
}

/* -------------------------------------------------------- match chat ---- */

export async function sendGameChatMessageAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const gameId = String(formData.get("gameId") ?? "");
  const gameSlug = String(formData.get("gameSlug") ?? "");
  const body = String(formData.get("body") ?? "").trim();
  if (!gameId || !body) return { ok: false, error: "Write something first." };

  const result = await sendGameChatMessage(gameId, user.id, body);
  if (!result.ok) return { ok: false, error: result.error };

  if (gameSlug) revalidatePath(`/games/${gameSlug}`);
  return { ok: true };
}

/* -------------------------------------------------- direct messaging ---- */

export async function openDmThreadAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const otherUserId = String(formData.get("otherUserId") ?? "");
  if (!otherUserId) return { ok: false, error: "Missing player." };

  const result = await getOrCreateDmThread(otherUserId);
  if (!result.ok) return { ok: false, error: result.error };

  redirect(`/messages/${result.threadId}`);
}

export async function sendDmMessageAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const threadId = String(formData.get("threadId") ?? "");
  const body = String(formData.get("body") ?? "").trim();
  if (!threadId || !body) return { ok: false, error: "Write something first." };

  const result = await sendDmMessage(threadId, user.id, body);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/messages/${threadId}`);
  return { ok: true };
}

export async function markDmThreadReadAction(threadId: string): Promise<void> {
  const user = await getCurrentUser();
  if (!user) return;
  await markDmThreadRead(threadId);
}

/* -------------------------------------------------------- moderation ---- */

export async function toggleBlockUserAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const blockedId = String(formData.get("blockedId") ?? "");
  const threadId = String(formData.get("threadId") ?? "");
  if (!blockedId) return { ok: false, error: "Missing player." };

  const alreadyBlocked = await hasBlockedUser(user.id, blockedId);
  const result = alreadyBlocked ? await unblockUser(user.id, blockedId) : await blockUser(user.id, blockedId);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath("/messages");
  if (threadId) revalidatePath(`/messages/${threadId}`);
  return { ok: true, message: alreadyBlocked ? "Unblocked." : "Blocked." };
}

export async function reportMessageAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const source = String(formData.get("source") ?? "") as MessageReportSource;
  const messageId = String(formData.get("messageId") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  if (!messageId || !reason) return { ok: false, error: "Tell us what happened." };
  if (source !== "game_chat" && source !== "direct_message") return { ok: false, error: "Invalid report." };

  const result = await reportMessage({ source, messageId, reason });
  if (!result.ok) return { ok: false, error: result.error };

  return { ok: true, message: "Reported — an admin will review it." };
}

export async function reviewMessageReportAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "Not authorized." };

  const reportId = String(formData.get("reportId") ?? "");
  const action = String(formData.get("action") ?? "");
  const note = String(formData.get("note") ?? "");
  if (!reportId || (action !== "dismiss" && action !== "suspend_user")) {
    return { ok: false, error: "Invalid review." };
  }

  const result = await reviewMessageReport(reportId, action, note);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath("/admin/reports");
  return { ok: true, message: action === "suspend_user" ? "Report reviewed — user suspended." : "Report dismissed." };
}

/* -------------------------------------------------------------------- squads */

export async function createSquadAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const area = String(formData.get("area") ?? "").trim() || null;
  if (name.length < 2) return { ok: false, error: "Give your squad a name." };

  const result = await createSquad(name, description, area);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath("/squads");
  redirect(`/squads/${result.squad.slug}`);
}

export type SquadInviteActionState = ActionState & { code?: string };

export async function createSquadInviteAction(
  _prev: SquadInviteActionState,
  formData: FormData,
): Promise<SquadInviteActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const squadId = String(formData.get("squadId") ?? "");
  if (!squadId) return { ok: false, error: "Missing squad." };

  const result = await createSquadInvite(squadId);
  if (!result.ok) return { ok: false, error: result.error };

  return { ok: true, message: "Invite link created.", code: result.code };
}

export async function joinSquadByCodeAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const code = String(formData.get("code") ?? "").trim();
  if (!code) return { ok: false, error: "Missing invite code." };

  const result = await joinSquadByCode(code);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath("/squads");
  redirect(`/squads/${result.squad.slug}`);
}

export async function leaveSquadAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const squadId = String(formData.get("squadId") ?? "");
  const result = await leaveSquad(squadId);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath("/squads");
  redirect("/squads");
}

export async function removeSquadMemberAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const squadId = String(formData.get("squadId") ?? "");
  const memberId = String(formData.get("memberId") ?? "");
  const result = await removeSquadMember(squadId, memberId);
  if (!result.ok) return { ok: false, error: result.error };

  const squad = await getSquadBySlug(String(formData.get("squadSlug") ?? ""));
  if (squad) revalidatePath(`/squads/${squad.slug}`);
  return { ok: true, message: "Member removed." };
}

const squadTemplateSchema = z.object({
  squadId: z.string().min(1),
  templateId: z.string().optional(),
  dayOfWeek: z.coerce.number().int().min(0).max(6),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, "Pick a start time"),
  durationMinutes: z.coerce.number().int().min(30).max(240),
  capacity: z.coerce.number().int().min(4).max(30),
  minimumToGuarantee: z.coerce.number().int().min(2),
  pricePerPlayerNaira: z.coerce.number().int().min(0).max(200000),
  bibsProvided: z.coerce.boolean().optional(),
  venueMode: z.enum(["pitch", "off_platform"]),
  pitchId: z.string().optional(),
  venueName: z.string().min(2).max(120).optional(),
  venueArea: z.string().min(2).max(60).optional(),
  venueAddress: z.string().min(5).max(240).optional(),
});

export async function saveSquadRecurringTemplateAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const parsed = squadTemplateSchema.safeParse({
    squadId: formData.get("squadId"),
    templateId: formData.get("templateId") || undefined,
    dayOfWeek: formData.get("dayOfWeek"),
    startTime: formData.get("startTime"),
    durationMinutes: formData.get("durationMinutes"),
    capacity: formData.get("capacity"),
    minimumToGuarantee: formData.get("minimumToGuarantee"),
    pricePerPlayerNaira: formData.get("pricePerPlayerNaira"),
    bibsProvided: formData.get("bibsProvided") === "on",
    venueMode: formData.get("venueMode"),
    pitchId: formData.get("pitchId") || undefined,
    venueName: formData.get("venueName") || undefined,
    venueArea: formData.get("venueArea") || undefined,
    venueAddress: formData.get("venueAddress") || undefined,
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };
  const v = parsed.data;
  if (v.minimumToGuarantee > v.capacity) return { ok: false, error: "The guarantee number can't be higher than capacity." };
  if (v.venueMode === "pitch" && !v.pitchId) return { ok: false, error: "Choose a pitch." };
  if (v.venueMode === "off_platform" && (!v.venueName || !v.venueArea || !v.venueAddress)) {
    return { ok: false, error: "Enter the venue name, area and address." };
  }

  const [hh, mm] = v.startTime.split(":").map(Number);
  const result = await saveSquadRecurringTemplate({
    squadId: v.squadId,
    templateId: v.templateId ?? null,
    dayOfWeek: v.dayOfWeek,
    startMinute: hh * 60 + mm,
    durationMinutes: v.durationMinutes,
    capacity: v.capacity,
    minimumToGuarantee: v.minimumToGuarantee,
    pricePerPlayerKobo: v.pricePerPlayerNaira * 100,
    bibsProvided: Boolean(v.bibsProvided),
    venueMode: v.venueMode,
    pitchId: v.venueMode === "pitch" ? v.pitchId : null,
    venueName: v.venueMode === "off_platform" ? v.venueName : null,
    venueArea: v.venueMode === "off_platform" ? v.venueArea : null,
    venueAddress: v.venueMode === "off_platform" ? v.venueAddress : null,
  });
  if (!result.ok) return { ok: false, error: result.error };

  const squad = await getSquadBySlug(String(formData.get("squadSlug") ?? ""));
  if (squad) revalidatePath(`/squads/${squad.slug}`);
  return { ok: true, message: "Weekly schedule saved." };
}

export async function toggleSquadRecurringTemplateEnabledAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "AUTH_REQUIRED" };

  const templateId = String(formData.get("templateId") ?? "");
  const result = await toggleSquadRecurringTemplateEnabled(templateId);
  if (!result.ok) return { ok: false, error: result.error };

  const squad = await getSquadBySlug(String(formData.get("squadSlug") ?? ""));
  if (squad) revalidatePath(`/squads/${squad.slug}`);
  return { ok: true, message: result.enabled ? "Weekly schedule enabled." : "Weekly schedule paused." };
}

export async function signOut() {
  if (isSupabaseConfigured()) {
    const sb = await createClient();
    await sb.auth.signOut();
  }
  const jar = await cookies();
  jar.delete(DEMO_COOKIE);
  revalidatePath("/", "layout");
  redirect("/");
}
