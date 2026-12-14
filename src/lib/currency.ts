import { formatNaira, koboToNaira } from "@/lib/format";

/**
 * Display-only currency conversion. Every amount is still stored and
 * charged in NGN kobo everywhere else in the app (DB, server actions,
 * Korapay/Flutterwave) — this only changes what a player sees on screen.
 */
export type DisplayCurrency = "NGN" | "USD" | "GBP";

export const DISPLAY_CURRENCIES: DisplayCurrency[] = ["NGN", "USD", "GBP"];

export const CURRENCY_SYMBOLS: Record<DisplayCurrency, string> = {
  NGN: "₦",
  USD: "$",
  GBP: "£",
};

export type FxRates = { USD: number; GBP: number };

const LOCALE_BY_CURRENCY: Record<Exclude<DisplayCurrency, "NGN">, string> = {
  USD: "en-US",
  GBP: "en-GB",
};

export function formatMoney(
  kobo: number,
  currency: DisplayCurrency,
  rates: FxRates,
  opts: { compact?: boolean } = {},
): string {
  if (currency === "NGN") return formatNaira(kobo, opts);

  const naira = koboToNaira(kobo);
  const rateToNgn = rates[currency];
  const converted = rateToNgn > 0 ? naira / rateToNgn : 0;
  const symbol = CURRENCY_SYMBOLS[currency];

  if (opts.compact && Math.abs(converted) >= 1000) {
    const k = converted / 1000;
    return `${symbol}${k % 1 === 0 ? k : k.toFixed(1)}k`;
  }

  return `${symbol}${converted.toLocaleString(LOCALE_BY_CURRENCY[currency], {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function isDisplayCurrency(value: string | undefined | null): value is DisplayCurrency {
  return value === "NGN" || value === "USD" || value === "GBP";
}
