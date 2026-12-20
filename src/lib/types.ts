/**
 * Tempo domain types.
 * These mirror the Postgres schema in supabase/migrations/0001_init.sql
 */

export type PitchSurface = "astro" | "grass" | "indoor" | "concrete";
export type PitchSize = "5-a-side" | "7-a-side" | "11-a-side";
export type SkillLevel = "casual" | "intermediate" | "competitive";
export type Position = "GK" | "DEF" | "MID" | "FWD";
export type Foot = "left" | "right" | "both";
export type UserRole = "player" | "host" | "venue_owner" | "admin";
export type BookingStatus =
  | "pending"
  | "confirmed"
  | "cancelled"
  | "completed"
  | "refunded";
export type GameStatus = "open" | "locked" | "cancelled" | "played";
export type PaymentMethod = "card" | "transfer" | "ussd" | "wallet";

export type WalletTxnType =
  | "tournament_payment"
  | "tournament_refund"
  | "tournament_earnings"
  | "topup"
  | "booking_payment"
  | "cancellation_credit"
  | "game_payment"
  | "game_refund"
  | "host_game_deposit"
  | "host_reimbursement"
  | "host_game_earnings"
  | "host_withdrawal"
  | "host_withdrawal_reversal"
  | "reward_credit"
  | "host_perk_credit"
  | "membership_credit";
export type WalletTxnStatus = "pending" | "completed" | "failed";

export interface WalletTransaction {
  id: string;
  userId: string;
  type: WalletTxnType;
  status: WalletTxnStatus;
  /** Signed — positive is a credit, negative is a debit. */
  amountKobo: number;
  balanceAfterKobo: number | null;
  reference: string;
  provider: string | null;
  providerRef: string | null;
  bookingId: string | null;
  gameId: string | null;
  createdAt: string;
}

export interface HostBankAccount {
  id: string;
  userId: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
  updatedAt: string;
}

export interface HostPayoutRequest {
  id: string;
  userId: string;
  bankAccountId: string;
  amountKobo: number;
  status: "requested" | "paid" | "rejected";
  scheduledFor: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
  reference: string;
  transferReference: string | null;
  adminNote: string | null;
  requestedAt: string;
  reviewedAt: string | null;
}

export interface VenueBankAccount {
  id: string;
  venueId: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
  updatedAt: string;
}

export interface VenuePayoutRequest {
  id: string;
  venueId: string;
  ownerId: string | null;
  bankAccountId: string;
  amountKobo: number;
  status: "requested" | "paid" | "rejected";
  bankName: string;
  accountName: string;
  accountNumber: string;
  reference: string;
  transferReference: string | null;
  adminNote: string | null;
  requestedAt: string;
  reviewedAt: string | null;
}

export interface Venue {
  id: string;
  slug: string;
  name: string;
  area: string;
  /** "island" | "mainland" — Lagos' real geographic fault line */
  side: "island" | "mainland";
  address: string;
  lat: number;
  lng: number;
  activityType?: string;
  supportedActivities?: string[];
  verified: boolean;
  verifiedAt: string | null;
  verifiedBy?: string | null;
  /** Resolved from verifiedBy when the admin's profile is joined/fetched. */
  verifiedByName?: string | null;
  verificationNote?: string | null;
  phone: string | null;
  amenities: string[];
  photos: string[];
  description: string;
  ownerId: string | null;
  createdAt: string;
}

/** One row per verify/unverify action — never overwritten, unlike
 * venues.verified_at/verified_by/verification_note which hold only the
 * current state. */
export interface VenueVerificationEvent {
  id: string;
  venueId: string;
  adminId: string;
  adminName?: string;
  verified: boolean;
  note: string | null;
  createdAt: string;
}

export interface Pitch {
  id: string;
  venueId: string;
  slug: string;
  name: string;
  resourceType?: string;
  activityType?: string;
  supportedActivities?: string[];
  size: PitchSize;
  surface: PitchSurface;
  floodlights: boolean;
  covered: boolean;
  photos?: string[];
  amenities?: string[];
  capacity?: number | null;
  recommendedPlayers?: number | null;
  description?: string;
  /** Base price per hour in kobo (smallest unit) — never store money as float */
  pricePerHourKobo: number;
  /** Peak-hour multiplier, e.g. 1.3 for evenings */
  peakMultiplier: number;
  rating: number;
  reviewCount: number;
  active: boolean;
  venue?: Venue;
}

export interface Slot {
  id: string;
  pitchId: string;
  startsAt: string;
  endsAt: string;
  priceKobo: number;
  status: "open" | "held" | "booked" | "blocked";
  heldForUserId?: string | null;
  heldUntil?: string | null;
  pitch?: Pitch;
}

export interface WeeklyAvailabilityRule {
  name?: string;
  daysOfWeek: number[];
  openMinutes: number;
  closeMinutes: number;
  basePriceKobo: number;
  peakStartMinutes?: number | null;
  peakEndMinutes?: number | null;
  peakPriceKobo?: number | null;
}

export interface PitchAvailabilitySchedule {
  pitchId: string;
  rules: WeeklyAvailabilityRule[];
  slotDurationMinutes: number;
  bufferMinutes: number;
  daysAhead: number;
  enabled: boolean;
  lastGeneratedAt: string | null;
  updatedAt: string;
}

export interface Booking {
  id: string;
  reference: string;
  slotId: string;
  userId: string;
  status: BookingStatus;
  totalKobo: number;
  paidKobo: number;
  paymentMethod: PaymentMethod | null;
  checkInCode?: string;
  checkedInAt?: string | null;
  checkedInBy?: string | null;
  attendanceStatus?: "booked" | "checked_in" | "late" | "no_show" | "flagged";
  attendanceNote?: string | null;
  createdAt: string;
  slot?: Slot;
}

export interface OffPlatformVenue {
  name: string;
  area: string;
  address: string;
}

export interface Game {
  id: string;
  slug: string;
  /** Null for a game hosted at a venue that isn't on Tempo — see offPlatformVenue. */
  pitchId: string | null;
  hostId: string;
  bookingId?: string | null;
  title: string;
  description: string;
  level: SkillLevel;
  /** Defaults to "football". One of ACTIVITY_OPTIONS (src/lib/venue-options.ts). */
  activityType: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  /** How many spots must fill for the game to be guaranteed to go ahead */
  minimumToGuarantee: number;
  pricePerPlayerKobo: number;
  /** pricePerPlayerKobo after any active fill-rate discount — what joining actually costs right now. Falls back to pricePerPlayerKobo when absent. */
  effectivePricePerPlayerKobo?: number;
  discountPercent?: number;
  discountExpiresAt?: string | null;
  /** Host-set opt-out from the fill-rate discount broadcast, default on. */
  fillBroadcastEnabled?: boolean;
  status: GameStatus;
  bibsProvided: boolean;
  /** Players the host has already confirmed outside Tempo before publishing. */
  preconfirmedPlayerCount?: number;
  /** A game published from an already-confirmed Tempo pitch booking. */
  isExistingSession?: boolean;
  /** Host-entered venue for a game not tied to a Tempo pitch — not verified by Tempo. */
  offPlatformVenue?: OffPlatformVenue | null;
  /** Set when this game belongs to a squad — private to its members. */
  squadId?: string | null;
  recurringTemplateId?: string | null;
  squad?: { slug: string; name: string } | null;
  hostPaidKobo?: number;
  hostReimbursedKobo?: number;
  hostPitchCostKobo?: number;
  hostBookingFeeKobo?: number;
  hostEarningsKobo?: number;
  /** ₦300-per-joiner markup collected on top of the host's price — Tempo revenue, never part of host settlement. */
  joinerMarkupKobo?: number;
  /** Off-platform games only — Tempo's 75%-of-profit cut, set by settleGameHostReimbursement. */
  platformCommissionKobo?: number;
  minimumDecisionDeadline?: string | null;
  minimumDecisionStatus?: "pending" | "go_ahead" | "cancelled" | "not_needed";
  /** Set once a host moves this game to a different slot — the time it was moved from. */
  rescheduledFromStartsAt?: string | null;
  /** While now() is before this, an affected participant can opt out for a full refund. */
  rescheduleOptOutDeadline?: string | null;
  createdAt: string;
  pitch?: Pitch | null;
  host?: PlayerProfile;
  participants?: GameParticipant[];
  /** Derived */
  filled?: number;
}

export interface GameParticipant {
  id: string;
  gameId: string;
  userId: string;
  joinedAt: string;
  paidKobo: number;
  status: "confirmed" | "waitlist" | "withdrawn" | "no_show" | "played" | "pending_payment";
  checkInCode?: string;
  checkedInAt?: string | null;
  checkedInBy?: string | null;
  minutesLate?: number | null;
  attendanceStatus?: "booked" | "checked_in" | "late" | "no_show" | "flagged" | "replaced";
  attendanceNote?: string | null;
  paymentDeadline?: string | null;
  player?: PlayerProfile;
}

export interface PlayerProfile {
  id: string;
  handle: string;
  fullName: string;
  avatarUrl: string | null;
  /** Initials fallback */
  initials: string;
  area: string | null;
  position: Position | null;
  foot: Foot | null;
  bio: string | null;
  role: UserRole;
  /** Set only by admin_set_suspended() — never client-writable. */
  suspended: boolean;
  /** Set only by admin_review_identity_verification() — never client-writable. */
  identityVerified: boolean;
  /** Self-service, defaults true. Gates reminder-style emails only — receipts
   * and security mail (OTP, refunds, cancellations) always send. */
  emailNotificationsEnabled: boolean;
  joinedAt: string;

  /* --- Identity & reputation --- */
  gamesPlayed: number;
  /** 0–100. Starts at 100, drops on no-shows and late arrivals. */
  punctualityScore: number;
  /** Consecutive weeks with at least one game played */
  streakWeeks: number;
  longestStreakWeeks: number;
  motmCount: number;
  /** Average peer rating out of 5 */
  peerRating: number | null;
  peerRatingCount: number;
  traits: PlayerTraits;
  /** Set only by recompute_host_tier() — never client-writable. Derived from
   * games hosted in the trailing 30 days. */
  hostTier: HostTier;
  /** Set only by complete_membership_payment() — never client-writable.
   * "Active" = not null and in the future; always check live, never cache. */
  playerMembershipExpiresAt: string | null;
  hostMembershipExpiresAt: string | null;
}

/** Bronze/silver/gold/elite, based on games hosted in a rolling 30-day
 * window — see recompute_host_tier() in 0061_rewards_and_host_tiers.sql. */
export type HostTier = "bronze" | "silver" | "gold" | "elite";

export interface PlayerPointsSummary {
  monthlyPoints: number;
  lifetimePoints: number;
  claimedLifetimeMilestones: number[];
}

/** Peer-voted attributes, 0–100. Earned, never self-declared. */
export interface PlayerTraits {
  pace: number;
  passing: number;
  finishing: number;
  defending: number;
  stamina: number;
  teamwork: number;
}

export interface Rating {
  id: string;
  gameId: string;
  raterId: string;
  rateeId: string;
  score: number;
  motm: boolean;
  traitVote: keyof PlayerTraits | null;
  createdAt: string;
}

/* ------------------------------------------------------------------
   Match-day state — the heart of the "is this game happening?" question
   ------------------------------------------------------------------ */

export type MatchHeat = "cold" | "warm" | "hot" | "full";

export interface MatchState {
  filled: number;
  capacity: number;
  percent: number;
  spotsLeft: number;
  heat: MatchHeat;
  /** Has it hit the guarantee threshold? */
  guaranteed: boolean;
  label: string;
  /** ms until kickoff, negative if started */
  msToKickoff: number;
  isLive: boolean;
  hasEnded: boolean;
}

/* ------------------------------------------------------------------
   Waitlist — player area-interest signups and /partner venue-owner leads,
   distinguished only by `role`. No status column; admin dismisses a lead
   by deleting the row once it's been followed up on.
   ------------------------------------------------------------------ */

/* ------------------------------------------------------------------
   Identity verification (KYC) — document upload + admin manual review.
   No phone/SMS OTP yet; see supabase/migrations/0018_identity_verification.sql.
   ------------------------------------------------------------------ */

export type KycStatus = "pending" | "approved" | "rejected";
export type ApplicationStatus = "pending" | "approved" | "rejected";

export interface IdentityVerification {
  id: string;
  userId: string;
  documentPath: string;
  status: KycStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
  submitter?: PlayerProfile;
}

export interface WaitlistLead {
  id: string;
  email: string | null;
  phone: string | null;
  area: string | null;
  role: UserRole;
  createdAt: string;
}

export interface VenueOwnerApplication {
  id: string;
  userId: string;
  venueName: string;
  area: string;
  address: string;
  phone: string | null;
  notes: string | null;
  status: ApplicationStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
  applicant?: PlayerProfile;
}

export interface GameChatMessage {
  id: string;
  gameId: string;
  userId: string;
  body: string;
  createdAt: string;
  player?: Pick<PlayerProfile, "id" | "fullName" | "handle" | "avatarUrl" | "initials">;
}

export interface DmThread {
  id: string;
  userA: string;
  userB: string;
  createdAt: string;
  lastMessageAt: string;
  userALastReadAt: string | null;
  userBLastReadAt: string | null;
  /** The OTHER participant's profile — resolved relative to the viewer, not userA/userB. */
  otherPlayer: Pick<PlayerProfile, "id" | "fullName" | "handle" | "avatarUrl" | "initials">;
  unread: boolean;
}

export interface DmMessage {
  id: string;
  threadId: string;
  senderId: string;
  body: string;
  createdAt: string;
}

export type MessageReportStatus = "pending" | "reviewed" | "dismissed";
export type MessageReportSource = "game_chat" | "direct_message";

export interface MessageReport {
  id: string;
  reporterId: string;
  reportedUserId: string;
  source: MessageReportSource;
  contextId: string;
  messageSnapshot: string;
  reason: string;
  status: MessageReportStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
  reporter?: Pick<PlayerProfile, "fullName" | "handle">;
  reportedUser?: Pick<PlayerProfile, "fullName" | "handle">;
}

export type UserNotificationKind = "payment" | "waitlist_promoted" | "host_earnings" | "payout" | "game" | "system" | "booking" | "reward_earned" | "tier_promoted" | "squad_game_scheduled" | "squad_invite_accepted" | "membership";

export interface Squad {
  id: string;
  slug: string;
  name: string;
  description: string;
  area: string | null;
  ownerId: string;
  createdAt: string;
}

export interface SquadMember {
  squadId: string;
  userId: string;
  role: "owner" | "member";
  joinedAt: string;
  player?: PlayerProfile;
}

export interface SquadRecurringTemplate {
  id: string;
  squadId: string;
  dayOfWeek: number;
  startMinute: number;
  durationMinutes: number;
  capacity: number;
  minimumToGuarantee: number;
  pricePerPlayerKobo: number;
  bibsProvided: boolean;
  venueMode: "pitch" | "off_platform";
  pitchId: string | null;
  venueName: string | null;
  venueArea: string | null;
  venueAddress: string | null;
  enabled: boolean;
  lastGeneratedOccurrence: string | null;
}

export interface UserNotification {
  id: string;
  userId: string;
  kind: UserNotificationKind;
  title: string;
  body: string;
  href: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface VenueStaffMember {
  venueId: string;
  userId: string;
  createdAt: string;
  player?: Pick<PlayerProfile, "fullName" | "handle" | "avatarUrl">;
}

export type BookingTransferStatus = "open" | "accepted" | "cancelled" | "expired";

export interface BookingTransferOffer {
  id: string;
  bookingId: string;
  fromUserId: string;
  toUserId: string;
  status: BookingTransferStatus;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
  fromPlayer?: Pick<PlayerProfile, "fullName" | "handle" | "avatarUrl">;
  booking?: Booking;
}
