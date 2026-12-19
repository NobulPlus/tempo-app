"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import type { PlayerProfile, UserNotification } from "@/lib/types";
import type { DisplayCurrency, FxRates } from "@/lib/currency";

interface SessionData {
  user: PlayerProfile | null;
  walletBalanceKobo: number;
  unreadDmCount: number;
  notifications: UserNotification[];
  displayCurrency: DisplayCurrency;
  fxRates: FxRates;
}

const DEFAULT_SESSION: SessionData = {
  user: null,
  walletBalanceKobo: 0,
  unreadDmCount: 0,
  notifications: [],
  displayCurrency: "NGN",
  fxRates: { USD: 0, GBP: 0 },
};

/** How often to re-pull /api/session in the background so wallet balance and
 * badges stay reasonably fresh without the server computing them on every
 * single request — see the fetch-on-navigation + interval pair below. */
const POLL_MS = 45_000;

interface SessionContextValue extends SessionData {
  isDemo: boolean;
  loaded: boolean;
  refresh: () => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ isDemo, children }: { isDemo: boolean; children: React.ReactNode }) {
  const pathname = usePathname();
  const [data, setData] = useState<SessionData>(DEFAULT_SESSION);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(() => {
    fetch("/api/session", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<SessionData>) : null))
      .then((json) => {
        if (json) {
          setData(json);
          setLoaded(true);
        }
      })
      .catch(() => {});
  }, []);

  // Refetch on every client-side navigation — the closest equivalent to the
  // old server-rendered-on-every-request behaviour, without paying for it
  // on requests that never run this effect (bots, static/ISR cache hits).
  useEffect(() => {
    load();
  }, [load, pathname]);

  useEffect(() => {
    const id = setInterval(load, POLL_MS);
    return () => clearInterval(id);
  }, [load]);

  return (
    <SessionContext.Provider value={{ ...data, isDemo, loaded, refresh: load }}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used within a SessionProvider");
  return ctx;
}
