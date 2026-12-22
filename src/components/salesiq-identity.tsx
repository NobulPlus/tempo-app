"use client";

import { useEffect } from "react";
import { useSession } from "@/components/session-provider";

declare global {
  interface Window {
    $zoho?: { salesiq?: { visitor?: { name: (v: unknown) => void; email: (v: string) => void; info: (v: Record<string, string>) => void } } };
  }
}

const REFRESH_MS = 8 * 60 * 1000; // token is valid 10 minutes server-side

/** Pushes the signed-in player's name/email and a short-lived signed token
 * into the SalesIQ widget, so the Zobot can look up their wallet balance or
 * next booking without trusting a plain, spoofable id — see
 * src/lib/salesiq-token.ts for why a raw user id can't be used here. */
export function SalesIqIdentity() {
  const { user, loaded } = useSession();
  const userId = user?.id;

  useEffect(() => {
    if (!loaded || !userId) return;
    let cancelled = false;

    const push = () => {
      fetch("/api/salesiq/visitor-token", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { token: string; fullName: string; email: string | null } | null) => {
          if (!data || cancelled) return;
          let attempts = 0;
          const apply = () => {
            const visitor = window.$zoho?.salesiq?.visitor;
            if (!visitor) {
              if (cancelled || ++attempts > 20) return; // give up after ~10s — widget likely blocked/ad-blocked
              setTimeout(apply, 500);
              return;
            }
            const [firstname, ...rest] = data.fullName.split(" ");
            visitor.name({ firstname, lastname: rest.join(" ") || undefined });
            if (data.email) visitor.email(data.email);
            visitor.info({ AuthToken: data.token });
          };
          apply();
        })
        .catch(() => {});
    };

    push();
    const id = setInterval(push, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [loaded, userId]);

  return null;
}
