"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  TempoMark,
  HomeIcon,
  PitchIcon,
  BallIcon,
  UserIcon,
  MenuIcon,
  CloseIcon,
  LogOutIcon,
  ShieldIcon,
  WalletIcon,
  BuildingIcon,
  ChatIcon,
  StarIcon,
  GroupIcon,
  HelpIcon,
} from "./icons";
import { ThemeToggle } from "./theme-toggle";
import { CurrencySwitcher } from "./currency-switcher";
import { NotificationBell } from "./notification-bell";
import { OnboardingTour, replayOnboardingTour } from "./onboarding-tour";
import { signOut } from "@/app/actions";
import { useCurrency } from "./currency-provider";
import type { PlayerProfile } from "@/lib/types";
import type { UserNotification } from "@/lib/types";

const TOUR_ANCHOR: Record<string, string> = {
  "/games": "games-link",
  "/tournaments": "tournaments-link",
};

const LINKS = [
  { href: "/", label: "Home", Icon: HomeIcon },
  { href: "/pitches", label: "Pitches", Icon: PitchIcon },
  { href: "/games", label: "Games", Icon: BallIcon },
  { href: "/tournaments", label: "Tournaments", Icon: GroupIcon },
  { href: "/rewards", label: "Rewards", Icon: StarIcon },
  { href: "/squads", label: "Squads", Icon: GroupIcon },
];

function isMembershipActive(user: PlayerProfile | null): boolean {
  if (!user) return false;
  const now = new Date();
  return Boolean(
    (user.playerMembershipExpiresAt && new Date(user.playerMembershipExpiresAt) > now) ||
      (user.hostMembershipExpiresAt && new Date(user.hostMembershipExpiresAt) > now),
  );
}

export function Nav({
  user,
  isDemo,
  walletBalanceKobo,
  unreadDmCount,
  notifications,
}: {
  user: PlayerProfile | null;
  isDemo: boolean;
  walletBalanceKobo: number;
  unreadDmCount: number;
  notifications: UserNotification[];
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const { formatMoney } = useCurrency();

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  // The coming-soon page is the only reachable route while production is
  // gated (see middleware.ts) — every nav link would just bounce back to it.
  if (pathname === "/coming-soon") return null;

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  return (
    <>
      <header className="fixed inset-x-0 top-0 z-[1100] h-[71px] border-b border-glass-border bg-bg-primary/90 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-[1400px] items-center gap-6 px-6">
          <Link href="/" className="flex items-center gap-3" aria-label="Tempo home">
            <span className="grid h-[38px] w-[38px] place-items-center rounded-[11px] bg-green shadow-[0_4px_14px_rgba(76,141,255,.35)]">
              <TempoMark size={20} className="text-[#051530]" />
            </span>
            <span className="font-display text-[22px] font-extrabold tracking-[0.3px] text-green">
              TEMPO
            </span>
          </Link>

          {/* Desktop nav */}
          <nav className="mx-auto hidden items-center gap-1 rounded-full border border-glass-border bg-glass p-1 md:flex">
            {LINKS.map(({ href, label, Icon }) => (
              <Link
                key={href}
                href={href}
                data-tour={TOUR_ANCHOR[href]}
                aria-current={isActive(href) ? "page" : undefined}
                className={`flex items-center gap-2 rounded-full px-[18px] py-[9px] text-[14.5px] transition ${
                  isActive(href)
                    ? "bg-green/14 font-semibold text-green"
                    : "font-medium text-ink-soft hover:bg-glass hover:text-ink"
                }`}
              >
                <Icon size={17} />
                {label}
              </Link>
            ))}
            <Link
              href={user ? "/dashboard" : "/login"}
              aria-current={isActive("/dashboard") ? "page" : undefined}
              className={`flex items-center gap-2 rounded-full px-[18px] py-[9px] text-[14.5px] transition ${
                isActive("/dashboard")
                  ? "bg-green/14 font-semibold text-green"
                  : "font-medium text-ink-soft hover:bg-glass hover:text-ink"
              }`}
            >
              <UserIcon size={17} />
              {user ? "My Games" : "Sign in"}
            </Link>
          </nav>

          <div className="ml-auto flex items-center gap-3">
            <CurrencySwitcher />
            <ThemeToggle />

            {user && (
              <button
                onClick={replayOnboardingTour}
                className="hidden h-9 w-9 place-items-center rounded-full text-ink-soft transition hover:bg-glass hover:text-ink md:grid"
                aria-label="How Tempo works"
                title="How Tempo works"
              >
                <HelpIcon size={17} />
              </button>
            )}

            {user ? (
              <>
                <Link
                  href="/wallet"
                  data-tour="wallet-link"
                  className="hidden items-center gap-1.5 rounded-full border border-glass-border bg-glass px-3 py-[7px] text-[13px] font-semibold text-ink-soft transition hover:border-green/35 hover:text-ink sm:flex"
                >
                  <WalletIcon size={14} className="text-green" />
                  {formatMoney(walletBalanceKobo, { compact: true })}
                </Link>
                <Link
                  href="/membership"
                  className={`relative grid h-9 w-9 place-items-center rounded-full transition ${
                    isMembershipActive(user)
                      ? "text-gold hover:bg-gold/10"
                      : "text-ink-soft hover:bg-glass hover:text-ink"
                  }`}
                  aria-label={isMembershipActive(user) ? "Membership — active" : "Membership — go Pro"}
                  title={isMembershipActive(user) ? "Membership — active" : "Membership"}
                >
                  <StarIcon size={18} />
                </Link>
                <span className="hidden sm:block">
                  <NotificationBell isDemo={isDemo} notifications={notifications} />
                </span>
                <Link
                  href="/messages"
                  className="relative grid h-9 w-9 place-items-center rounded-full text-ink-soft transition hover:bg-glass hover:text-ink"
                  aria-label={`Messages${unreadDmCount > 0 ? `, ${unreadDmCount} unread` : ""}`}
                  title="Messages"
                >
                  <ChatIcon size={17} />
                  {unreadDmCount > 0 && (
                    <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-orange" />
                  )}
                </Link>
                {user.role === "venue_owner" && (
                  <Link
                    href="/venue"
                    className="grid h-9 w-9 place-items-center rounded-full text-ink-soft transition hover:bg-glass hover:text-ink"
                    aria-label="Venue dashboard"
                    title="Venue dashboard"
                  >
                    <BuildingIcon size={17} />
                  </Link>
                )}
                {user.role === "admin" && (
                  <Link
                    href="/admin"
                    className="grid h-9 w-9 place-items-center rounded-full text-ink-soft transition hover:bg-glass hover:text-ink"
                    aria-label="Admin"
                    title="Admin"
                  >
                    <ShieldIcon size={17} />
                  </Link>
                )}
                <Link
                  href="/account"
                  data-tour="account-link"
                  className="grid h-9 w-9 place-items-center overflow-hidden rounded-full border-[1.5px] border-green bg-green/8 text-[13px] font-bold"
                  aria-label={`Manage your profile, ${user.fullName}`}
                  title="Manage profile"
                >
                  {user.avatarUrl ? (
                    <img src={user.avatarUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    user.initials
                  )}
                </Link>
                <form action={signOut}>
                  <button
                    type="submit"
                    className="grid h-9 w-9 place-items-center rounded-full text-ink-soft transition hover:bg-glass hover:text-ink"
                    aria-label="Log out"
                    title="Log out"
                  >
                    <LogOutIcon size={17} />
                  </button>
                </form>
              </>
            ) : (
              <Link href="/signup" className="btn-t btn-green-t hidden !px-6 !py-2.5 !text-sm sm:inline-flex">
                Get started
              </Link>
            )}

            <button
              data-tour="menu-button"
              className="grid h-[34px] w-[34px] place-items-center rounded-full text-ink-soft transition hover:bg-glass hover:text-ink md:hidden"
              aria-label={open ? "Close menu" : "Open menu"}
              aria-expanded={open}
              onClick={() => setOpen((v) => !v)}
            >
              {open ? <CloseIcon size={20} /> : <MenuIcon size={20} />}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-[1090] md:hidden">
          <button
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            aria-label="Close menu"
            onClick={() => setOpen(false)}
          />
          <nav className="absolute inset-x-0 top-[71px] border-b border-glass-border bg-bg-card/98 p-4 backdrop-blur-xl">
            <ul className="flex flex-col gap-1">
              {[...LINKS, { href: user ? "/dashboard" : "/login", label: user ? "My Games" : "Sign in", Icon: UserIcon }].map(
                ({ href, label, Icon }) => (
                  <li key={href}>
                    <Link
                      href={href}
                      data-tour={TOUR_ANCHOR[href]}
                      onClick={() => setOpen(false)}
                      className={`flex items-center gap-3 rounded-xl px-4 py-3.5 text-[15px] transition ${
                        isActive(href)
                          ? "bg-green/14 font-semibold text-green"
                          : "text-ink-soft hover:bg-glass"
                      }`}
                    >
                      <Icon size={19} />
                      {label}
                    </Link>
                  </li>
                ),
              )}
            </ul>
            {user && (
              <div className="mt-1 grid gap-1">
                <Link
                  href="/wallet"
                  data-tour="wallet-link"
                  onClick={() => setOpen(false)}
                  className="flex items-center justify-between rounded-xl bg-green/8 px-4 py-3.5 text-[15px] font-semibold text-ink"
                >
                  <span className="flex items-center gap-2">
                    <WalletIcon size={18} className="text-green" />
                    Wallet
                  </span>
                  <span className="text-green">{formatMoney(walletBalanceKobo, { compact: true })}</span>
                </Link>
                <Link
                  href="/membership"
                  onClick={() => setOpen(false)}
                  className="flex items-center justify-between rounded-xl px-4 py-3.5 text-[15px] text-ink-soft transition hover:bg-glass"
                >
                  <span className="flex items-center gap-2">
                    <StarIcon size={18} className="text-green" />
                    Membership
                  </span>
                  {isMembershipActive(user) && <span className="text-green">Active</span>}
                </Link>
                <Link
                  href="/account"
                  data-tour="account-link"
                  onClick={() => setOpen(false)}
                  className="flex items-center justify-between rounded-xl px-4 py-3.5 text-[15px] text-ink-soft transition hover:bg-glass"
                >
                  <span className="flex items-center gap-3">
                    <UserIcon size={19} />
                    Manage profile
                  </span>
                  <span className="text-[12px] text-ink-muted">@{user.handle}</span>
                </Link>
                <Link
                  href="/messages"
                  onClick={() => setOpen(false)}
                  className="flex items-center justify-between rounded-xl px-4 py-3.5 text-[15px] text-ink-soft transition hover:bg-glass"
                >
                  <span className="flex items-center gap-3">
                    <ChatIcon size={19} />
                    Messages
                  </span>
                  {unreadDmCount > 0 && <span className="h-2 w-2 rounded-full bg-orange" />}
                </Link>
                {user.role === "venue_owner" && (
                  <Link
                    href="/venue"
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-3 rounded-xl px-4 py-3.5 text-[15px] text-ink-soft transition hover:bg-glass"
                  >
                    <BuildingIcon size={19} />
                    Venue dashboard
                  </Link>
                )}
                {user.role === "admin" && (
                  <Link
                    href="/admin"
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-3 rounded-xl px-4 py-3.5 text-[15px] text-ink-soft transition hover:bg-glass"
                  >
                    <ShieldIcon size={19} />
                    Admin
                  </Link>
                )}
              </div>
            )}
            {user && (
              <button
                onClick={() => {
                  setOpen(false);
                  replayOnboardingTour();
                }}
                className="mt-1 flex w-full items-center gap-3 rounded-xl px-4 py-3.5 text-[15px] text-ink-soft transition hover:bg-glass"
              >
                <HelpIcon size={19} />
                How Tempo works
              </button>
            )}

            <div className="mt-3 grid gap-2">
              <Link
                href="/host"
                data-tour="host-link"
                onClick={() => setOpen(false)}
                className="btn-t btn-ghost-t w-full !py-3.5 !text-sm"
              >
                Host a game
              </Link>
              {user ? (
                <form action={signOut}>
                  <button type="submit" className="btn-t btn-ghost-t w-full !py-3.5 !text-sm">
                    <LogOutIcon size={16} />
                    Log out
                  </button>
                </form>
              ) : (
                <Link href="/signup" onClick={() => setOpen(false)} className="btn-t btn-green-t w-full !py-3.5 !text-sm">
                  Create account
                </Link>
              )}
            </div>
          </nav>
        </div>
      )}

      <OnboardingTour
        loggedIn={Boolean(user)}
        menuOpen={open}
        setMenuOpen={setOpen}
        pathname={pathname}
      />
    </>
  );
}
