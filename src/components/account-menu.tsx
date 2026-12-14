"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  UserIcon,
  StarIcon,
  BuildingIcon,
  ShieldIcon,
  HelpIcon,
  LogOutIcon,
  ChevronDownIcon,
  SunIcon,
  MoonIcon,
} from "./icons";
import { replayOnboardingTour } from "./onboarding-tour";
import { signOut } from "@/app/actions";
import { useCurrency } from "./currency-provider";
import { DISPLAY_CURRENCIES, CURRENCY_SYMBOLS } from "@/lib/currency";
import type { PlayerProfile } from "@/lib/types";

function isMembershipActive(user: PlayerProfile): boolean {
  const now = new Date();
  return Boolean(
    (user.playerMembershipExpiresAt && new Date(user.playerMembershipExpiresAt) > now) ||
      (user.hostMembershipExpiresAt && new Date(user.hostMembershipExpiresAt) > now),
  );
}

const THEME_STORAGE_KEY = "tempo-theme";

function ThemeRow() {
  const [theme, setTheme] = useState<"dark" | "light" | null>(null);

  useEffect(() => {
    const id = setTimeout(() => {
      setTheme((document.documentElement.dataset.theme as "dark" | "light") || "dark");
    }, 0);
    return () => clearTimeout(id);
  }, []);

  const toggle = () => {
    const next = theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    localStorage.setItem(THEME_STORAGE_KEY, next);
    setTheme(next);
  };

  return (
    <button
      onClick={toggle}
      className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-[13.5px] text-ink transition hover:bg-white/6"
    >
      Theme
      <span className="flex items-center gap-1.5 text-ink-soft">
        {theme === "light" ? <SunIcon size={15} /> : <MoonIcon size={15} />}
        {theme === "light" ? "Light" : "Dark"}
      </span>
    </button>
  );
}

function CurrencyRow() {
  const { currency, setCurrency } = useCurrency();
  return (
    <div className="flex items-center justify-between px-3 py-2.5">
      <span className="text-[13.5px] text-ink">Currency</span>
      <div className="flex items-center gap-1 rounded-full border border-glass-border bg-glass p-0.5">
        {DISPLAY_CURRENCIES.map((c) => (
          <button
            key={c}
            onClick={() => setCurrency(c)}
            aria-pressed={c === currency}
            className={`rounded-full px-2 py-1 text-[11.5px] font-bold transition ${
              c === currency ? "bg-green/18 text-green" : "text-ink-muted hover:text-ink"
            }`}
          >
            {CURRENCY_SYMBOLS[c]}
          </button>
        ))}
      </div>
    </div>
  );
}

export function AccountMenu({ user, onNavigate }: { user: PlayerProfile; onNavigate?: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    onNavigate?.();
  };

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label={`Account menu, ${user.fullName}`}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex h-9 items-center gap-1 rounded-full pl-0.5 pr-1.5 transition hover:bg-glass"
      >
        <span
          data-tour="account-link"
          className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-full border-[1.5px] border-green bg-green/8 text-[12px] font-bold"
        >
          {user.avatarUrl ? (
            <img src={user.avatarUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            user.initials
          )}
        </span>
        <ChevronDownIcon
          size={14}
          className={`text-ink-muted transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-[calc(100%+10px)] z-[1200] w-[250px] overflow-hidden rounded-2xl border border-glass-border bg-bg-card p-1.5 shadow-[0_20px_50px_-12px_rgba(0,0,0,.5)]"
        >
          <div className="px-3 py-2.5">
            <div className="truncate text-[13.5px] font-semibold text-ink">{user.fullName}</div>
            <div className="truncate text-[12px] text-ink-muted">@{user.handle}</div>
          </div>
          <div className="my-1 h-px bg-glass-border" />

          <Link
            href="/account"
            onClick={close}
            className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-[13.5px] text-ink transition hover:bg-white/6"
          >
            <UserIcon size={16} className="text-ink-soft" />
            Manage profile
          </Link>
          <Link
            href="/membership"
            onClick={close}
            className="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-[13.5px] text-ink transition hover:bg-white/6"
          >
            <span className="flex items-center gap-3">
              <StarIcon size={16} className={isMembershipActive(user) ? "text-gold" : "text-ink-soft"} />
              Membership
            </span>
            {isMembershipActive(user) && <span className="text-[11.5px] font-semibold text-gold">Active</span>}
          </Link>
          {user.role === "venue_owner" && (
            <Link
              href="/venue"
              onClick={close}
              className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-[13.5px] text-ink transition hover:bg-white/6"
            >
              <BuildingIcon size={16} className="text-ink-soft" />
              Venue dashboard
            </Link>
          )}
          {user.role === "admin" && (
            <Link
              href="/admin"
              onClick={close}
              className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-[13.5px] text-ink transition hover:bg-white/6"
            >
              <ShieldIcon size={16} className="text-ink-soft" />
              Admin
            </Link>
          )}

          <div className="my-1 h-px bg-glass-border" />
          <CurrencyRow />
          <ThemeRow />

          <div className="my-1 h-px bg-glass-border" />
          <button
            onClick={() => {
              close();
              replayOnboardingTour();
            }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13.5px] text-ink transition hover:bg-white/6"
          >
            <HelpIcon size={16} className="text-ink-soft" />
            How Tempo works
          </button>
          <form action={signOut}>
            <button
              type="submit"
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13.5px] text-ink transition hover:bg-white/6"
            >
              <LogOutIcon size={16} className="text-ink-soft" />
              Log out
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
