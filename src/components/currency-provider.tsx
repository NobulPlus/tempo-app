"use client";

import { createContext, useContext, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { formatMoney, type DisplayCurrency, type FxRates } from "@/lib/currency";
import { setDisplayCurrencyAction } from "@/app/actions";

interface CurrencyContextValue {
  currency: DisplayCurrency;
  rates: FxRates;
  formatMoney: (kobo: number, opts?: { compact?: boolean }) => string;
  setCurrency: (currency: DisplayCurrency) => void;
}

const CurrencyContext = createContext<CurrencyContextValue | null>(null);

export function CurrencyProvider({
  initialCurrency,
  rates,
  children,
}: {
  initialCurrency: DisplayCurrency;
  rates: FxRates;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [currency, setCurrencyState] = useState(initialCurrency);

  const value = useMemo<CurrencyContextValue>(
    () => ({
      currency,
      rates,
      formatMoney: (kobo, opts) => formatMoney(kobo, currency, rates, opts),
      setCurrency: (next) => {
        setCurrencyState(next);
        void setDisplayCurrencyAction(next).then(() => router.refresh());
      },
    }),
    [currency, rates, router],
  );

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

export function useCurrency(): CurrencyContextValue {
  const ctx = useContext(CurrencyContext);
  if (!ctx) throw new Error("useCurrency must be used within a CurrencyProvider");
  return ctx;
}
