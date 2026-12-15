import "server-only";
import { formatNaira, formatDayShort, formatTime } from "@/lib/format";
import { emailLayout, textFooter, emailColors } from "./layout";

interface EmailContent {
  subject: string;
  html: string;
  text: string;
}

const site = () => process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "'": "&#39;",
    '"': "&quot;",
  })[character] ?? character);
}

function highlightBox(rows: [string, string][]): string {
  const { border } = emailColors;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:16px;border:1px solid ${border};border-radius:12px;">
    ${rows
      .map(
        ([label, value], i) => `<tr>
          <td style="padding:12px 16px;${i > 0 ? `border-top:1px solid ${border};` : ""}font-size:13px;color:${emailColors.inkSoft};">${label}</td>
          <td style="padding:12px 16px;${i > 0 ? `border-top:1px solid ${border};` : ""}font-size:14px;font-weight:700;color:${emailColors.ink};text-align:right;">${value}</td>
        </tr>`,
      )
      .join("")}
  </table>`;
}

export function bookingConfirmationEmail(input: {
  fullName: string;
  reference: string;
  venueName: string;
  address: string;
  pitchName: string;
  kickoffISO: string;
  totalKobo: number;
}): EmailContent {
  const when = `${formatDayShort(input.kickoffISO)}, ${formatTime(input.kickoffISO)}`;
  const firstName = input.fullName.split(" ")[0];
  const url = `${site()}/bookings/${input.reference}`;

  const html = emailLayout({
    previewText: `You've got the pitch — ${input.venueName}, ${when}`,
    ctaLabel: "View your booking",
    ctaUrl: url,
    bodyHtml: `
      <p style="margin:0;">Hey ${firstName},</p>
      <p style="margin:12px 0 0;">You&rsquo;ve got the pitch. Show your reference at the gate.</p>
      ${highlightBox([
        ["Reference", input.reference],
        ["Venue", `${input.venueName} · ${input.pitchName}`],
        ["Address", input.address],
        ["Kickoff", when],
        ["Paid", formatNaira(input.totalKobo)],
      ])}
    `,
  });

  const text = `Hey ${firstName},

You've got the pitch. Show your reference at the gate.

Reference: ${input.reference}
Venue: ${input.venueName} · ${input.pitchName}
Address: ${input.address}
Kickoff: ${when}
Paid: ${formatNaira(input.totalKobo)}

View your booking: ${url}${textFooter()}`;

  return { subject: `You've got the pitch — ${input.venueName}, ${when}`, html, text };
}

export function bookingCancelledEmail(input: {
  fullName: string;
  reference: string;
  venueName: string;
  kickoffISO: string;
  creditedKobo: number;
}): EmailContent {
  const when = `${formatDayShort(input.kickoffISO)}, ${formatTime(input.kickoffISO)}`;
  const firstName = input.fullName.split(" ")[0];
  const url = `${site()}/wallet`;
  const credited = input.creditedKobo > 0;

  const html = emailLayout({
    previewText: credited
      ? `Cancelled — ${formatNaira(input.creditedKobo)} credited to your wallet`
      : "Your booking was cancelled",
    ctaLabel: credited ? "View your wallet" : undefined,
    ctaUrl: credited ? url : undefined,
    bodyHtml: `
      <p style="margin:0;">Hey ${firstName},</p>
      <p style="margin:12px 0 0;">
        Your booking at ${input.venueName} for ${when} has been cancelled.
        ${
          credited
            ? `<strong>${formatNaira(input.creditedKobo)}</strong> has been credited straight back to your Tempo wallet — spend it on any pitch or game whenever you like.`
            : `This was inside the 6-hour cut-off, so no credit was issued this time.`
        }
      </p>
      ${highlightBox([
        ["Reference", input.reference],
        ["Venue", input.venueName],
        ["Was", when],
        [credited ? "Credited" : "Credited", credited ? formatNaira(input.creditedKobo) : "₦0"],
      ])}
    `,
  });

  const text = `Hey ${firstName},

Your booking at ${input.venueName} for ${when} has been cancelled.
${
  credited
    ? `${formatNaira(input.creditedKobo)} has been credited straight back to your Tempo wallet.`
    : "This was inside the 6-hour cut-off, so no credit was issued this time."
}

Reference: ${input.reference}
Venue: ${input.venueName}
Was: ${when}
Credited: ${credited ? formatNaira(input.creditedKobo) : "₦0"}
${credited ? `\nView your wallet: ${url}` : ""}${textFooter()}`;

  return {
    subject: credited ? `Cancelled — ${formatNaira(input.creditedKobo)} credited to your wallet` : "Your booking was cancelled",
    html,
    text,
  };
}

export function walletTopupEmail(input: {
  fullName: string;
  amountKobo: number;
  balanceKobo: number;
  reference: string;
}): EmailContent {
  const firstName = input.fullName.split(" ")[0];
  const url = `${site()}/wallet`;

  const html = emailLayout({
    previewText: `${formatNaira(input.amountKobo)} added to your Tempo wallet`,
    ctaLabel: "View your wallet",
    ctaUrl: url,
    bodyHtml: `
      <p style="margin:0;">Hey ${firstName},</p>
      <p style="margin:12px 0 0;">Your top-up landed. Ready to spend on your next booking.</p>
      ${highlightBox([
        ["Reference", input.reference],
        ["Top-up", formatNaira(input.amountKobo)],
        ["New balance", formatNaira(input.balanceKobo)],
      ])}
    `,
  });

  const text = `Hey ${firstName},

Your top-up landed. Ready to spend on your next booking.

Reference: ${input.reference}
Top-up: ${formatNaira(input.amountKobo)}
New balance: ${formatNaira(input.balanceKobo)}

View your wallet: ${url}${textFooter()}`;

  return { subject: `${formatNaira(input.amountKobo)} added to your Tempo wallet`, html, text };
}

/** A receipt for a payment made for a specific Tempo action. Wallet top-ups
 * retain their own template because their balance is the important detail. */
export function actionPaymentConfirmationEmail(input: {
  fullName: string;
  amountKobo: number;
  reference: string;
  action: string;
  viewUrl: string;
}): EmailContent {
  const firstName = input.fullName.split(" ")[0];

  const html = emailLayout({
    previewText: `${formatNaira(input.amountKobo)} payment confirmed`,
    ctaLabel: "View details",
    ctaUrl: input.viewUrl,
    bodyHtml: `
      <p style="margin:0;">Hey ${firstName},</p>
      <p style="margin:12px 0 0;">Your payment for <strong>${input.action}</strong> is confirmed.</p>
      ${highlightBox([
        ["Reference", input.reference],
        ["Amount paid", formatNaira(input.amountKobo)],
      ])}
    `,
  });

  const text = `Hey ${firstName},

Your payment for ${input.action} is confirmed.

Reference: ${input.reference}
Amount paid: ${formatNaira(input.amountKobo)}

View details: ${input.viewUrl}${textFooter()}`;

  return { subject: `Payment confirmed — ${formatNaira(input.amountKobo)}`, html, text };
}

export function reviewStatusEmail(input: {
  fullName: string;
  subject: string;
  heading: string;
  message: string;
  note?: string | null;
  ctaLabel: string;
  ctaUrl: string;
}): EmailContent {
  const firstName = input.fullName.split(" ")[0];
  const note = input.note?.trim();
  const html = emailLayout({
    previewText: input.subject,
    ctaLabel: input.ctaLabel,
    ctaUrl: input.ctaUrl,
    bodyHtml: `
      <p style="margin:0;">Hey ${firstName},</p>
      <p style="margin:12px 0 0;"><strong>${escapeHtml(input.heading)}</strong></p>
      <p style="margin:10px 0 0;">${escapeHtml(input.message)}</p>
      ${note ? highlightBox([["Tempo note", escapeHtml(note)]]) : ""}
    `,
  });
  const text = `Hey ${firstName},

${input.heading}

${input.message}${note ? `\n\nTempo note: ${note}` : ""}

${input.ctaLabel}: ${input.ctaUrl}${textFooter()}`;
  return { subject: input.subject, html, text };
}

export function accountUpdateEmail(input: {
  fullName: string;
  title: string;
  body: string;
  ctaLabel: string;
  ctaUrl: string;
}): EmailContent {
  const firstName = input.fullName.split(" ")[0];
  const html = emailLayout({
    previewText: input.title,
    ctaLabel: input.ctaLabel,
    ctaUrl: input.ctaUrl,
    bodyHtml: `
      <p style="margin:0;">Hey ${firstName},</p>
      <p style="margin:12px 0 0;"><strong>${escapeHtml(input.title)}</strong></p>
      <p style="margin:10px 0 0;">${escapeHtml(input.body)}</p>
    `,
  });
  const text = `Hey ${firstName},

${input.title}

${input.body}

${input.ctaLabel}: ${input.ctaUrl}${textFooter()}`;
  return { subject: input.title, html, text };
}

export function welcomeEmail(input: {
  fullName: string;
  email: string;
  phone: string | null;
  handle: string;
}): EmailContent {
  const firstName = input.fullName.split(" ")[0];
  const findUrl = `${site()}/pitches`;
  const profileUrl = `${site()}/players/${input.handle}`;

  const accountRows: [string, string][] = [
    ["Name", input.fullName],
    ["Email", input.email],
    ...(input.phone ? ([["Phone", input.phone]] as [string, string][]) : []),
    ["Player ID", `@${input.handle}`],
  ];

  const html = emailLayout({
    previewText: "Find a facility, book a slot, join a game — welcome to Tempo",
    ctaLabel: "Find a pitch",
    ctaUrl: findUrl,
    bodyHtml: `
      <p style="margin:0;">Hey ${firstName},</p>
      <p style="margin:12px 0 0;">
        Welcome to Tempo. Here&rsquo;s the account you just created:
      </p>
      ${highlightBox(accountRows)}
      <p style="margin:20px 0 0;">
        Your <a href="${profileUrl}">player card</a> tracks the things that matter on Tempo —
        games played, punctuality, streaks, peer ratings — all earned, never self-declared.
        It fills in the more you play.
      </p>
      <p style="margin:16px 0 0;">
        From here you can find a verified sports facility near you, book a slot in
        under a minute, or join an open game with real players across Lagos.
      </p>
    `,
  });

  const text = `Hey ${firstName},

Welcome to Tempo. Here's the account you just created:

${accountRows.map(([label, value]) => `${label}: ${value}`).join("\n")}

Your player card (${profileUrl}) tracks games played, punctuality, streaks and peer ratings — all earned, never self-declared. It fills in the more you play.

From here you can find a verified sports facility near you, book a slot in under a minute, or join an open game with real players across Lagos.

Find a pitch: ${findUrl}${textFooter()}`;

  return { subject: "Welcome to Tempo", html, text };
}

/** Shared by both reminder sources — a direct pitch booking and a joined
 * game are the same "you're booked in" moment from the player's side, just
 * with a different title/link. See src/app/api/cron/reminders/route.ts. */
export function eventReminderEmail(input: {
  fullName: string;
  title: string;
  venueName: string;
  address: string;
  kickoffISO: string;
  minutesUntil: 60 | 30;
  viewUrl: string;
}): EmailContent {
  const when = `${formatDayShort(input.kickoffISO)}, ${formatTime(input.kickoffISO)}`;
  const firstName = input.fullName.split(" ")[0];
  const label = input.minutesUntil === 60 ? "1 hour" : "30 minutes";

  const html = emailLayout({
    previewText: `Kicking off in ${label} — ${input.title}`,
    ctaLabel: "View details",
    ctaUrl: input.viewUrl,
    bodyHtml: `
      <p style="margin:0;">Hey ${firstName},</p>
      <p style="margin:12px 0 0;"><strong>${input.title}</strong> kicks off in ${label}.</p>
      ${highlightBox([
        ["Venue", input.venueName],
        ["Address", input.address],
        ["Kickoff", when],
      ])}
    `,
  });

  const text = `Hey ${firstName},

${input.title} kicks off in ${label}.

Venue: ${input.venueName}
Address: ${input.address}
Kickoff: ${when}

View details: ${input.viewUrl}${textFooter()}`;

  return { subject: `Kicking off in ${label} — ${input.title}`, html, text };
}

const FILL_DISCOUNT_COPY: Record<1 | 2 | 3, { badge: string; headline: (title: string) => string }> = {
  1: { badge: "30% off", headline: (title) => `${title} is 30% off right now` },
  2: { badge: "45% off", headline: (title) => `${title} is 45% off — kicking off soon` },
  3: { badge: "Free", headline: (title) => `Last spots in ${title} are free` },
};

/** One of three escalating fill-rate nudges (0081_game_fill_discount.sql) —
 * broadcast to every user when a hosted game is under-filled close to
 * kickoff. Same shape as eventReminderEmail above. */
export function gameFillDiscountEmail(input: {
  fullName: string;
  tier: 1 | 2 | 3;
  title: string;
  venueName: string;
  address: string;
  kickoffISO: string;
  priceKobo: number;
  viewUrl: string;
}): EmailContent {
  const firstName = input.fullName.split(" ")[0];
  const when = `${formatDayShort(input.kickoffISO)}, ${formatTime(input.kickoffISO)}`;
  const copy = FILL_DISCOUNT_COPY[input.tier];
  const priceLabel = input.priceKobo === 0 ? "Free" : formatNaira(input.priceKobo);
  const subject = copy.headline(input.title);

  const html = emailLayout({
    previewText: subject,
    ctaLabel: input.priceKobo === 0 ? "Grab a free spot" : "Join at this price",
    ctaUrl: input.viewUrl,
    bodyHtml: `
      <p style="margin:0;">Hey ${firstName},</p>
      <p style="margin:12px 0 0;"><strong>${input.title}</strong> still has room, and the price just dropped to help fill it.</p>
      ${highlightBox([
        ["Price now", `${priceLabel} (${copy.badge})`],
        ["Venue", input.venueName],
        ["Address", input.address],
        ["Kickoff", when],
      ])}
      <p style="margin:16px 0 0;">This price holds until kickoff, but spots are limited — first come, first served.</p>
    `,
  });

  const text = `Hey ${firstName},

${input.title} still has room, and the price just dropped to help fill it.

Price now: ${priceLabel} (${copy.badge})
Venue: ${input.venueName}
Address: ${input.address}
Kickoff: ${when}

This price holds until kickoff, but spots are limited.

${input.priceKobo === 0 ? "Grab a free spot" : "Join at this price"}: ${input.viewUrl}${textFooter()}`;

  return { subject, html, text };
}

export function membershipExpiryReminderEmail(input: {
  fullName: string;
  plan: "player" | "host";
  expiresAtISO: string;
}): EmailContent {
  const firstName = input.fullName.split(" ")[0];
  const planLabel = input.plan === "player" ? "Player" : "Host";
  const url = `${site()}/membership`;
  const when = formatDayShort(input.expiresAtISO);

  const html = emailLayout({
    previewText: `Your Tempo ${planLabel} membership expires ${when}`,
    ctaLabel: "Renew membership",
    ctaUrl: url,
    bodyHtml: `
      <p style="margin:0;">Hey ${firstName},</p>
      <p style="margin:12px 0 0;">Your Tempo ${planLabel} membership expires soon. Renew before then to keep your perks without a gap.</p>
      ${highlightBox([
        ["Plan", `Tempo ${planLabel}`],
        ["Expires", when],
      ])}
    `,
  });

  const text = `Hey ${firstName},

Your Tempo ${planLabel} membership expires soon. Renew before then to keep your perks without a gap.

Plan: Tempo ${planLabel}
Expires: ${when}

Renew membership: ${url}${textFooter()}`;

  return { subject: `Your Tempo ${planLabel} membership expires ${when}`, html, text };
}

export function gameCancelledEmail(input: {
  fullName: string;
  title: string;
  venueName: string;
  kickoffISO: string;
  refundedKobo: number;
}): EmailContent {
  const when = `${formatDayShort(input.kickoffISO)}, ${formatTime(input.kickoffISO)}`;
  const firstName = input.fullName.split(" ")[0];
  const url = `${site()}/wallet`;
  const refunded = input.refundedKobo > 0;

  const html = emailLayout({
    previewText: refunded
      ? `Cancelled — ${formatNaira(input.refundedKobo)} credited to your wallet`
      : `${input.title} was cancelled`,
    ctaLabel: refunded ? "View your wallet" : undefined,
    ctaUrl: refunded ? url : undefined,
    bodyHtml: `
      <p style="margin:0;">Hey ${firstName},</p>
      <p style="margin:12px 0 0;">
        <strong>${input.title}</strong> at ${input.venueName} for ${when} has been cancelled by the host.
        ${
          refunded
            ? `<strong>${formatNaira(input.refundedKobo)}</strong> has been credited straight back to your Tempo wallet.`
            : ""
        }
      </p>
      ${highlightBox([
        ["Game", input.title],
        ["Venue", input.venueName],
        ["Was", when],
        ["Refunded", refunded ? formatNaira(input.refundedKobo) : "₦0"],
      ])}
    `,
  });

  const text = `Hey ${firstName},

${input.title} at ${input.venueName} for ${when} has been cancelled by the host.
${refunded ? `${formatNaira(input.refundedKobo)} has been credited straight back to your Tempo wallet.` : ""}

Game: ${input.title}
Venue: ${input.venueName}
Was: ${when}
Refunded: ${refunded ? formatNaira(input.refundedKobo) : "₦0"}
${refunded ? `\nView your wallet: ${url}` : ""}${textFooter()}`;

  return {
    subject: refunded
      ? `Cancelled — ${formatNaira(input.refundedKobo)} credited to your wallet`
      : `${input.title} was cancelled`,
    html,
    text,
  };
}

export function gameRescheduledEmail(input: {
  fullName: string;
  title: string;
  venueName: string;
  slug: string;
  oldKickoffISO: string;
  newKickoffISO: string;
  optOutDeadlineISO: string;
}): EmailContent {
  const was = `${formatDayShort(input.oldKickoffISO)}, ${formatTime(input.oldKickoffISO)}`;
  const now = `${formatDayShort(input.newKickoffISO)}, ${formatTime(input.newKickoffISO)}`;
  const optOutBy = `${formatDayShort(input.optOutDeadlineISO)}, ${formatTime(input.optOutDeadlineISO)}`;
  const firstName = input.fullName.split(" ")[0];
  const url = `${site()}/games/${input.slug}`;

  const html = emailLayout({
    previewText: `${input.title} moved to ${now}`,
    ctaLabel: "View game",
    ctaUrl: url,
    bodyHtml: `
      <p style="margin:0;">Hey ${firstName},</p>
      <p style="margin:12px 0 0;">
        The host moved <strong>${input.title}</strong> at ${input.venueName} from ${was} to
        <strong>${now}</strong>. You're still on the roster — nothing else changes and you don't
        need to pay again.
      </p>
      <p style="margin:12px 0 0;">
        Can't make the new time? You can opt out for a full refund to your Tempo wallet, but only
        until <strong>${optOutBy}</strong>.
      </p>
      ${highlightBox([
        ["Game", input.title],
        ["Venue", input.venueName],
        ["Was", was],
        ["Now", now],
        ["Opt out by", optOutBy],
      ])}
    `,
  });

  const text = `Hey ${firstName},

The host moved ${input.title} at ${input.venueName} from ${was} to ${now}. You're still on the
roster — nothing else changes and you don't need to pay again.

Can't make the new time? You can opt out for a full refund to your Tempo wallet, but only until
${optOutBy}.

Game: ${input.title}
Venue: ${input.venueName}
Was: ${was}
Now: ${now}
Opt out by: ${optOutBy}

View game: ${url}${textFooter()}`;

  return {
    subject: `${input.title} moved to ${now}`,
    html,
    text,
  };
}

export function gameHoldExpiredEmail(input: {
  fullName: string;
  title: string;
  venueName: string;
  kickoffISO: string;
  refundedKobo: number;
}): EmailContent {
  const when = `${formatDayShort(input.kickoffISO)}, ${formatTime(input.kickoffISO)}`;
  const firstName = input.fullName.split(" ")[0];
  const url = `${site()}/wallet`;
  const refunded = input.refundedKobo > 0;

  const html = emailLayout({
    previewText: `Your spot in ${input.title} was released`,
    ctaLabel: refunded ? "View your wallet" : undefined,
    ctaUrl: refunded ? url : undefined,
    bodyHtml: `
      <p style="margin:0;">Hey ${firstName},</p>
      <p style="margin:12px 0 0;">
        Your payment deadline for <strong>${input.title}</strong> at ${input.venueName} (${when})
        passed before you completed it, so your spot has gone to the next person waiting.
        ${
          refunded
            ? `<strong>${formatNaira(input.refundedKobo)}</strong> you'd already paid in has been credited back to your Tempo wallet.`
            : ""
        }
      </p>
      ${highlightBox([
        ["Game", input.title],
        ["Venue", input.venueName],
        ["Was", when],
        ["Refunded", refunded ? formatNaira(input.refundedKobo) : "₦0"],
      ])}
      <p style="margin:16px 0 0;font-size:13px;color:${emailColors.inkSoft};">
        Still want in? Head back to the game — if there's still a spot, you can join again.
      </p>
    `,
  });

  const text = `Hey ${firstName},

Your payment deadline for ${input.title} at ${input.venueName} (${when}) passed before you completed it, so your spot has gone to the next person waiting.
${refunded ? `${formatNaira(input.refundedKobo)} you'd already paid in has been credited back to your Tempo wallet.` : ""}

Game: ${input.title}
Venue: ${input.venueName}
Was: ${when}
Refunded: ${refunded ? formatNaira(input.refundedKobo) : "₦0"}
${refunded ? `\nView your wallet: ${url}` : ""}${textFooter()}`;

  return { subject: `Your spot in ${input.title} was released`, html, text };
}
