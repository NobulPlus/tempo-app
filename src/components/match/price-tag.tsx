"use client";

import { useCurrency } from "@/components/currency-provider";

/**
 * Drops a display-currency-formatted price into an otherwise server-rendered
 * card. Keeps GameCard (etc.) free of getDisplayCurrency()/cookies() so pages
 * that embed it (e.g. the homepage) can stay static/ISR — the currency comes
 * from the client-side CurrencyProvider instead.
 */
export function PriceTag({ kobo, compact }: { kobo: number; compact?: boolean }) {
  const { formatMoney } = useCurrency();
  return <>{formatMoney(kobo, { compact })}</>;
}
