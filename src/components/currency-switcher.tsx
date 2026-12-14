"use client";

import { useEffect, useRef, useState } from "react";
import { useCurrency } from "@/components/currency-provider";
import { DISPLAY_CURRENCIES, CURRENCY_SYMBOLS, type DisplayCurrency } from "@/lib/currency";
import { CheckIcon } from "./icons";

const LABEL: Record<DisplayCurrency, string> = {
  NGN: "Naira",
  USD: "US Dollar",
  GBP: "British Pound",
};

export function CurrencySwitcher() {
  const { currency, setCurrency } = useCurrency();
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

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="grid h-[34px] min-w-[34px] place-items-center rounded-full px-2 text-[12.5px] font-bold text-ink-soft transition hover:bg-glass hover:text-ink"
        aria-label={`Display currency: ${currency}`}
        aria-expanded={open}
        aria-haspopup="listbox"
      >
        {CURRENCY_SYMBOLS[currency]} {currency}
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute right-0 top-[calc(100%+10px)] z-[1200] w-[220px] overflow-hidden rounded-2xl border border-glass-border bg-bg-card p-1.5 shadow-[0_20px_50px_-12px_rgba(0,0,0,.5)]"
        >
          {DISPLAY_CURRENCIES.map((c) => (
            <button
              key={c}
              role="option"
              aria-selected={c === currency}
              onClick={() => {
                setCurrency(c);
                setOpen(false);
              }}
              className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left text-[13.5px] transition ${
                c === currency ? "bg-green/12 text-green" : "text-ink hover:bg-white/6"
              }`}
            >
              <span>
                <span className="font-semibold">{CURRENCY_SYMBOLS[c]} {c}</span>
                <span className="ml-1.5 text-[12px] text-ink-muted">{LABEL[c]}</span>
              </span>
              {c === currency && <CheckIcon size={14} className="shrink-0" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
