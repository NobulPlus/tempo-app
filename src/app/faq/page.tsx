import type { Metadata } from "next";
import Link from "next/link";
import {
  HelpIcon,
  PinIcon,
  UsersIcon,
  BallIcon,
  WalletIcon,
  StarIcon,
  BuildingIcon,
  ShieldIcon,
  LockIcon,
} from "@/components/icons";
import { FaqItem } from "@/components/faq/faq-item";

export const metadata: Metadata = {
  title: "FAQ",
  description: "Answers to the most common questions about booking, hosting, joining, payments and listing a venue on Tempo.",
};

type Question = { q: string; a: React.ReactNode };
type Category = { id: string; title: string; Icon: typeof HelpIcon; questions: Question[] };

const EMAIL = "info@playtempo11.com";

const CATEGORIES: Category[] = [
  {
    id: "getting-started",
    title: "Getting started",
    Icon: HelpIcon,
    questions: [
      {
        q: "What is Tempo?",
        a: (
          <>
            Tempo is the layer between recreational players and sports facilities in
            Lagos. Find a verified pitch and book it privately, host a public game and
            let other players fill the spaces and split the cost, or join a game
            someone else is already hosting. Tempo does not own or operate any venue —
            each one is independently run and listed on the platform.
          </>
        ),
      },
      {
        q: "Who can use Tempo?",
        a: (
          <>
            Anyone looking to book a pitch, host a game or join one. Tempo is intended
            for players aged 16 and above. If you&apos;re under 18, a parent or legal
            guardian has to manage the account, payment and attendance.
          </>
        ),
      },
      {
        q: "Which areas does Tempo cover?",
        a: (
          <>
            Tempo is live across Lagos, with new verified venues added as we expand.
            Browse <Link href="/pitches" className="font-semibold text-green">pitches by area</Link> to see what&apos;s currently bookable near you.
          </>
        ),
      },
      {
        q: "How do I get started?",
        a: (
          <>
            <Link href="/signup" className="font-semibold text-green">Create an account</Link>,
            browse pitches or open games, and book or join directly. If you&apos;ve
            never used the app before, a short first-time tour walks you through the
            nav bar and the main flows — you can replay it any time from the help icon
            next to your profile, or &ldquo;How Tempo works&rdquo; in the mobile menu.
          </>
        ),
      },
    ],
  },
  {
    id: "booking",
    title: "Booking a pitch",
    Icon: PinIcon,
    questions: [
      {
        q: "How does booking a pitch work?",
        a: (
          <>
            Pick an available slot on a pitch page and pay. Checkout shows the venue
            price and any Tempo service or payment-channel fee before you confirm, so
            check the date, time, venue and amount carefully. Once payment clears, the
            slot is yours and the venue is expected to honour it.
          </>
        ),
      },
      {
        q: "What does \"Verified by Tempo\" mean?",
        a: (
          <>
            It means someone from our team has physically visited the venue — checked
            the surface, floodlights, changing rooms and that the space matches what&apos;s
            listed — and confirmed the operator is reachable. Verified venues get
            re-inspected every six months, sooner if players report something&apos;s
            off. See{" "}
            <Link href="/verification" className="font-semibold text-green">how verification works</Link>.
          </>
        ),
      },
      {
        q: "Can I cancel a booking?",
        a: (
          <>
            Yes. Cancel 6 hours or more before start time for full Tempo credit.
            Cancel inside that 6-hour window and there&apos;s no automatic credit
            unless the venue agrees or Tempo decides otherwise — venues usually
            can&apos;t resell a slot that close to kickoff. Full detail in{" "}
            <Link href="/legal/refunds" className="font-semibold text-green">Cancellations &amp; Refunds</Link>.
          </>
        ),
      },
      {
        q: "What if the venue cancels, or the pitch is unplayable?",
        a: (
          <>
            You get full Tempo credit or reschedule support, and a provider refund
            where that&apos;s legally required or appropriate. If a venue declares a
            pitch unplayable (rain, maintenance), the same applies — but if the venue
            says it&apos;s playable and you simply choose not to attend, normal
            cancellation timing applies.
          </>
        ),
      },
    ],
  },
  {
    id: "hosting",
    title: "Hosting a game",
    Icon: UsersIcon,
    questions: [
      {
        q: "How does hosting a public game work?",
        a: (
          <>
            You reserve the pitch first by paying the booking amount, then publish the
            game for others to join. Player payments reimburse you up to the pitch
            cost you paid; anything beyond that is your hosting earnings, tracked
            separately as Tempo credit. If you already have some players of your own,
            you can publish only the remaining spaces — just state the number
            accurately.
          </>
        ),
      },
      {
        q: "Can I cancel a game I'm hosting?",
        a: (
          <>
            Only while the session is below 80% of its advertised capacity. At 80%
            full or above, it proceeds, since players have already committed — unless
            Tempo steps in for safety, venue failure or fraud. If the game doesn&apos;t
            reach its minimum, you can choose to continue with fewer players or
            cancel; cancelling credits eligible players back automatically.
          </>
        ),
      },
      {
        q: "How do host tiers work?",
        a: (
          <>
            Every host starts at Bronze. Hosting more games in a rolling 30-day window
            moves you up — Silver (5–9 games), Gold (10–19) and Elite (20+) — each
            step adding priority placement at the same kickoff time, plus a monthly
            perk credit at Gold and Elite. It&apos;s a rolling window, not a lifetime
            count, so staying active is what keeps your tier. See{" "}
            <Link href="/rewards" className="font-semibold text-green">Rewards</Link>.
          </>
        ),
      },
      {
        q: "How do I get paid for hosting?",
        a: (
          <>
            Hosting earnings land as Tempo credit, usable on the platform straight
            away. To move verified earnings to your bank account, save a bank account
            on your wallet page and request a payout — ₦1,000 minimum. Requests in by
            Thursday night go out in Friday&apos;s payout batch; anything later rolls
            to the following Friday.
          </>
        ),
      },
    ],
  },
  {
    id: "joining",
    title: "Joining a game",
    Icon: BallIcon,
    questions: [
      {
        q: "How do I join a public game?",
        a: (
          <>
            Open the game and pay the stated price — your spot is confirmed as soon as
            payment completes or Tempo credit fully covers it. If the game is already
            full, you&apos;re added to the waitlist for free, and only charged if a
            spot opens and you complete payment.
          </>
        ),
      },
      {
        q: "What if I need to drop out after joining?",
        a: (
          <>
            If a waitlisted player takes your spot, or you leave 6 hours or more
            before start time with no replacement, you get full Tempo credit. Leave
            inside that 6-hour window with no replacement and there&apos;s no
            automatic credit, since the host has already committed to the pitch on
            the strength of your spot. If the host, venue or Tempo cancels the game
            instead, eligible players are credited in full either way.
          </>
        ),
      },
      {
        q: "What happens if I don't show up, or show up late?",
        a: (
          <>
            A no-show costs 12 punctuality points, visible on your public player
            card — after three, a host can choose not to accept you into future
            sessions. Arriving late costs 1 point per 5 minutes. All sessions run 60
            minutes, so people trickling in eats into everyone&apos;s game. See{" "}
            <Link href="/legal/community" className="font-semibold text-green">Community Rules</Link>.
          </>
        ),
      },
    ],
  },
  {
    id: "payments",
    title: "Payments & Tempo credit",
    Icon: WalletIcon,
    questions: [
      {
        q: "How do payments on Tempo work?",
        a: (
          <>
            Every payment is tied to a specific action — booking a pitch, hosting a
            game, joining a game or clearing a game balance. Card and bank transfers
            are processed by KoraPay and Flutterwave; Tempo never sees or stores your
            full card number, CVV or bank login.
          </>
        ),
      },
      {
        q: "What is Tempo credit?",
        a: (
          <>
            Your reusable platform balance, built up from cancellation credits, game
            refunds and hosting earnings. It doesn&apos;t expire while your account is
            active, and at checkout it&apos;s applied first, with any remaining amount
            charged to your card or bank transfer. It isn&apos;t a deposit account —
            it&apos;s not designed for casual top-ups or long-term cash storage.
          </>
        ),
      },
      {
        q: "Can I withdraw Tempo credit to my bank account?",
        a: (
          <>
            Only as a host, and only for verified hosting earnings from your own
            completed sessions — see the hosting payout question above. Cancellation
            credits, game refunds and other reusable credit stay as Tempo credit
            unless Tempo agrees otherwise.
          </>
        ),
      },
      {
        q: "I paid and my bank or provider says it went through, but Tempo hasn't applied it — what do I do?",
        a: (
          <>
            Don&apos;t retry with a new payment unless the app clearly asks you to.
            Email <a href={`mailto:${EMAIL}`} className="font-semibold text-green">{EMAIL}</a>{" "}
            with your account email, the booking or game you were paying for, the
            payment reference, and a screenshot or receipt from KoraPay, Flutterwave
            or your bank. We verify it against the provider and apply it once the
            amount matches what was expected.
          </>
        ),
      },
    ],
  },
  {
    id: "rewards-membership",
    title: "Rewards & membership",
    Icon: StarIcon,
    questions: [
      {
        q: "How do points work?",
        a: (
          <>
            You earn points once a session is actually played, not just booked —
            hosting a game earns 30, joining an open game earns 15, booking a pitch
            solo earns 10. Redeem monthly points for Tempo credit: 100 points is worth
            roughly 35% off a session, climbing to a free session at 500, or a free
            session plus a month of Silver-level value at 1,000. See{" "}
            <Link href="/rewards" className="font-semibold text-green">Rewards</Link>.
          </>
        ),
      },
      {
        q: "What's Tempo Membership, and do I need it?",
        a: (
          <>
            No — membership is optional, not permission to play or host. It&apos;s two
            independent monthly plans you can stack on top of regular rewards: Player
            (₦25,000/month) waives your service fee on every booking, gives one free
            off-peak session a month, 2x points and priority waitlist; Host
            (₦35,000/month) gets featured placement above non-member hosts in search.
            Each plan renews manually, 30 days per payment, with a reminder before it
            lapses. See <Link href="/membership" className="font-semibold text-green">Membership</Link>.
          </>
        ),
      },
    ],
  },
  {
    id: "venue-owners",
    title: "Venue owners",
    Icon: BuildingIcon,
    questions: [
      {
        q: "How do I list my venue on Tempo?",
        a: (
          <>
            Apply through{" "}
            <Link href="/partner" className="font-semibold text-green">Partner with Us</Link>.
            We visit and verify every venue in person before it goes live — approval
            unlocks your venue dashboard, where you manage spaces, pricing and
            availability.
          </>
        ),
      },
      {
        q: "How do I get paid for bookings at my venue?",
        a: (
          <>
            Tempo tracks what&apos;s owed to you per booking automatically, with a
            platform fee deducted, and arranges payment directly with you. A self-serve
            payout dashboard with your own bank details on file is on the way — until
            then, our team handles settlement with you directly, so keep your contact
            details current.
          </>
        ),
      },
      {
        q: "What am I responsible for as a venue owner?",
        a: (
          <>
            Keeping your listing — pricing, availability, photos, amenities — accurate,
            honouring confirmed bookings, and telling Tempo early if a pitch becomes
            unavailable. Customer data from a booking is only for fulfilling that
            booking, never for marketing or outside contact. Full terms in{" "}
            <Link href="/legal/venue-owners" className="font-semibold text-green">Venue Owner Terms</Link>.
          </>
        ),
      },
    ],
  },
  {
    id: "trust-safety",
    title: "Trust & safety",
    Icon: ShieldIcon,
    questions: [
      {
        q: "What are the community rules?",
        a: (
          <>
            Turn up if you join. Be on time. Play the level you signed up for. Rate
            honestly. Pay through Tempo rather than arranging cash on the side, which
            leaves you with no record if something goes wrong. Racism, discrimination,
            threats and violence get you removed permanently, first time, no warning.
            Full list in <Link href="/legal/community" className="font-semibold text-green">Community Rules</Link>.
          </>
        ),
      },
      {
        q: "What happens if someone breaks the rules?",
        a: (
          <>
            First issue: a reputation adjustment and a note from us. Repeat: temporary
            suspension from joining or hosting. Serious or persistent: permanent
            removal. Abuse, violence and fraud skip straight to permanent removal.
          </>
        ),
      },
      {
        q: "How do I report something?",
        a: (
          <>
            Email <a href={`mailto:${EMAIL}`} className="font-semibold text-green">{EMAIL}</a>{" "}
            with the game and what happened — we read every report. If you&apos;re in
            immediate danger, call the Lagos State emergency line on 767 or 112 first,
            then tell us.
          </>
        ),
      },
    ],
  },
  {
    id: "account-privacy",
    title: "Account & privacy",
    Icon: LockIcon,
    questions: [
      {
        q: "Does Tempo sell my data?",
        a: (
          <>
            No. We don&apos;t sell personal data or share it with advertisers. Data is
            shared only with payment processors, the venues or players a booking
            involves, service providers that keep the platform running, and
            regulators or law enforcement where legally required. Full detail in{" "}
            <Link href="/legal/privacy" className="font-semibold text-green">Privacy Policy</Link>.
          </>
        ),
      },
      {
        q: "How do I delete my account or exercise my data rights?",
        a: (
          <>
            Email <a href={`mailto:${EMAIL}`} className="font-semibold text-green">{EMAIL}</a>.
            You can ask us to confirm what we hold, give you a copy, correct it,
            delete it, restrict or object to processing, or hand it over in a
            portable format — we aim to respond within 30 days.
          </>
        ),
      },
      {
        q: "Who do I contact if something goes wrong?",
        a: (
          <>
            Email <a href={`mailto:${EMAIL}`} className="font-semibold text-green">{EMAIL}</a>{" "}
            with your account email, the booking or game reference, and a payment
            reference if it&apos;s payment-related — that&apos;s enough for us to
            start investigating.
          </>
        ),
      },
    ],
  },
];

export default function FaqPage() {
  return (
    <div className="py-12">
      <div className="container-t max-w-2xl">
        <span className="chip-t !border-green/30 !bg-green/10 !text-green">
          <HelpIcon size={13} />
          FAQ
        </span>
        <h1 className="mt-4 font-display text-[clamp(28px,5vw,42px)] font-extrabold leading-[1.1] tracking-[-.025em]">
          Questions, answered.
        </h1>
        <p className="mt-3 text-[16px] leading-relaxed text-ink-soft">
          Everything about booking, hosting, joining, payments, rewards and listing a
          venue on Tempo. Can&apos;t find it here?{" "}
          <a href={`mailto:${EMAIL}`} className="font-semibold text-green">Email us</a>.
        </p>
      </div>

      <div className="container-t mt-10 grid gap-10 lg:grid-cols-[220px_1fr]">
        <nav aria-label="FAQ categories" className="lg:sticky lg:top-24 lg:self-start">
          <h2 className="mb-3 text-[12px] font-bold tracking-[1.2px] text-ink-muted">
            CATEGORIES
          </h2>
          <ul className="space-y-1">
            {CATEGORIES.map(({ id, title, Icon }) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-[14px] text-ink-soft transition hover:bg-white/5 hover:text-green"
                >
                  <Icon size={15} className="shrink-0 text-ink-muted" />
                  {title}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="max-w-3xl space-y-12">
          {CATEGORIES.map(({ id, title, Icon, questions }) => (
            <section key={id} id={id} className="scroll-mt-24">
              <h2 className="flex items-center gap-2.5 text-[20px] font-bold">
                <Icon size={18} className="text-green" />
                {title}
              </h2>
              <div className="mt-4 space-y-2.5">
                {questions.map(({ q, a }) => (
                  <FaqItem key={q} q={q} a={a} />
                ))}
              </div>
            </section>
          ))}

          <div className="rounded-2xl border border-green/25 bg-green/6 p-6">
            <h2 className="text-[16px] font-bold">Still stuck?</h2>
            <p className="mt-1.5 text-[14px] leading-relaxed text-ink-soft">
              Email{" "}
              <a href={`mailto:${EMAIL}`} className="font-semibold text-green">{EMAIL}</a>{" "}
              with your account email and whatever booking, game or payment reference
              applies — a real person reads every message.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
