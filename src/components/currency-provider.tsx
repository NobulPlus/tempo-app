"use client";

import { createContext, useContext, useMemo, useState } from "react";
import { formatMoney, type DisplayCurrency, type FxRates } from "@/lib/currency";
import { setDisplayCurrencyAction } from "@/app/actions";
import { useSession } from "@/components/session-provider";

interface CurrencyContextValue {
  currency: DisplayCurrency;
  rates: FxRates;
  formatMoney: (kobo: number, opts?: { compact?: boolean }) => string;
  setCurrency: (currency: DisplayCurrency) => void;
}

const CurrencyContext = createContext<CurrencyContextValue | null>(null);

export function CurrencyProvider({ children }: { children: React.ReactNode }) {
  const session = useSession();
  // Session loads async (see SessionProvider) with an NGN default until it
  // resolves. Once the user picks a currency in this tab, that overrides
  // whatever the session reports, even across its background refreshes.
  const [override, setOverride] = useState<DisplayCurrency | null>(null);
  const currency = override ?? session.displayCurrency;

  const value = useMemo<CurrencyContextValue>(
    () => ({
      currency,
      rates: session.fxRates,
      formatMoney: (kobo, opts) => formatMoney(kobo, currency, session.fxRates, opts),
      setCurrency: (next) => {
        setOverride(next);
        void setDisplayCurrencyAction(next);
      },
    }),
    [currency, session.fxRates],
  );

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

export function useCurrency(): CurrencyContextValue {
  const ctx = useContext(CurrencyContext);
  if (!ctx) throw new Error("useCurrency must be used within a CurrencyProvider");
  return ctx;
}
