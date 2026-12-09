"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type TourStep = {
  id: string;
  title: string;
  body: string;
  selector?: string;
  needsMenuOpen?: boolean;
};

const STEPS: TourStep[] = [
  {
    id: "welcome",
    title: "Quick tour of Tempo",
    body: "Here's where everything lives — takes about 30 seconds. Tap Next to start, or Skip to explore on your own.",
  },
  {
    id: "menu",
    title: "Find your way around",
    body: "On a phone, tap this menu icon any time to see every section. On a bigger screen, they're all already laid out along the top bar.",
    selector: '[data-tour="menu-button"]',
  },
  {
    id: "games",
    title: "Find a game",
    body: "Browse open games near you here. Pick one, then pay to confirm your spot — no payment, no seat, so you always know who's actually showing up.",
    selector: '[data-tour="games-link"]',
    needsMenuOpen: true,
  },
  {
    id: "host",
    title: "Or host your own",
    body: 'Want to run your own kickabout instead? Look for the green "Host a game" button — in this menu on a phone, and at the top of the Games page on desktop.',
    selector: '[data-tour="host-link"]',
    needsMenuOpen: true,
  },
  {
    id: "tournaments",
    title: "Tournaments",
    body: "Tournaments work the same way — browse, pick one, and pay to lock your spot.",
    selector: '[data-tour="tournaments-link"]',
    needsMenuOpen: true,
  },
  {
    id: "wallet",
    title: "Your wallet",
    body: "Top up here first — you'll need funds in your Tempo wallet to join a game or tournament.",
    selector: '[data-tour="wallet-link"]',
    needsMenuOpen: true,
  },
  {
    id: "account",
    title: "Your profile",
    body: "Your profile, photo and bank details live here — tap your initials or photo any time.",
    selector: '[data-tour="account-link"]',
    needsMenuOpen: true,
  },
  {
    id: "done",
    title: "You're all set",
    body: 'That\'s everything. Replay this tour any time from the help icon up top, or "How Tempo works" in the menu on a phone.',
  },
];

const STORAGE_KEY = "tempo:tour-seen-v1";
const REPLAY_EVENT = "tempo:replay-tour";

type Rect = { top: number; left: number; width: number; height: number };

export function replayOnboardingTour() {
  window.dispatchEvent(new Event(REPLAY_EVENT));
}

export function OnboardingTour({
  loggedIn,
  menuOpen,
  setMenuOpen,
  pathname,
}: {
  loggedIn: boolean;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
  pathname: string;
}) {
  const [active, setActive] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const openedMenuForTour = useRef(false);
  const pathnameRef = useRef(pathname);

  const finish = useCallback(() => {
    setActive(false);
    if (openedMenuForTour.current) {
      setMenuOpen(false);
      openedMenuForTour.current = false;
    }
    try {
      localStorage.setItem(STORAGE_KEY, "1");
    } catch {
      // storage unavailable — tour will just show again next visit
    }
  }, [setMenuOpen]);

  const startTour = useCallback(() => {
    setStepIndex(0);
    setActive(true);
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      let seen = false;
      try {
        seen = localStorage.getItem(STORAGE_KEY) === "1";
      } catch {
        // ignore
      }
      if (!seen && loggedIn) {
        startTour();
      }
    }, 0);
    window.addEventListener(REPLAY_EVENT, startTour);
    return () => {
      clearTimeout(id);
      window.removeEventListener(REPLAY_EVENT, startTour);
    };
  }, [loggedIn, startTour]);

  // Bail out of the tour if the user navigates away mid-tour.
  useEffect(() => {
    if (active && pathnameRef.current !== pathname) {
      finish();
    }
    pathnameRef.current = pathname;
  }, [pathname, active, finish]);

  const step = STEPS[stepIndex];

  const clearHighlight = useCallback(() => {
    setRect(null);
    if (openedMenuForTour.current) {
      setMenuOpen(false);
      openedMenuForTour.current = false;
    }
  }, [setMenuOpen]);

  useEffect(() => {
    if (!active) return;
    if (!step.selector) {
      const id = setTimeout(clearHighlight, 0);
      return () => clearTimeout(id);
    }

    let attempts = 0;
    let raf = 0;
    const tryLocate = () => {
      const candidates = Array.from(document.querySelectorAll<HTMLElement>(step.selector!));
      const visible = candidates.find((el) => el.offsetParent !== null);
      if (visible) {
        const r = visible.getBoundingClientRect();
        setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
        return;
      }
      if (step.needsMenuOpen && !menuOpen && attempts === 0) {
        openedMenuForTour.current = true;
        setMenuOpen(true);
      }
      if (attempts < 6) {
        attempts += 1;
        raf = requestAnimationFrame(tryLocate);
        return;
      }
      setRect(null); // nothing to anchor to — fall back to a centered card
    };
    tryLocate();
    return () => cancelAnimationFrame(raf);
  }, [active, step, menuOpen, setMenuOpen, clearHighlight]);

  useEffect(() => {
    if (!active || !step.selector) return;
    const onReflow = () => {
      const candidates = Array.from(document.querySelectorAll<HTMLElement>(step.selector!));
      const visible = candidates.find((el) => el.offsetParent !== null);
      if (visible) {
        const r = visible.getBoundingClientRect();
        setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
      }
    };
    window.addEventListener("resize", onReflow);
    return () => window.removeEventListener("resize", onReflow);
  }, [active, step]);

  if (!active) return null;

  const isLast = stepIndex === STEPS.length - 1;

  const next = () => {
    if (isLast) {
      finish();
      return;
    }
    if (openedMenuForTour.current && !STEPS[stepIndex + 1].needsMenuOpen) {
      setMenuOpen(false);
      openedMenuForTour.current = false;
    }
    setStepIndex((i) => i + 1);
  };

  const pad = 8;
  const highlight = rect
    ? {
        top: rect.top - pad,
        left: rect.left - pad,
        width: rect.width + pad * 2,
        height: rect.height + pad * 2,
      }
    : null;

  const cardWidth = 288;
  const arrowSize = 12;
  let cardStyle: React.CSSProperties;
  let arrowStyle: React.CSSProperties | null = null;
  if (highlight) {
    const belowSpace = window.innerHeight - (highlight.top + highlight.height);
    const placeBelow = belowSpace > 190;
    const cardLeft = Math.min(Math.max(highlight.left, 12), window.innerWidth - cardWidth - 12);
    // Both branches land the card's facing edge at this same `top` number —
    // directly for the below case, and via translateY(-100%) flipping it to
    // mean the bottom edge for the above case — so the arrow (which sits
    // astride that edge) can use one shared formula for both.
    const cardEdgeY = placeBelow ? highlight.top + highlight.height + 12 : highlight.top - 12;
    cardStyle = placeBelow
      ? { top: cardEdgeY, left: cardLeft }
      : { top: cardEdgeY, left: cardLeft, transform: "translateY(-100%)" };

    const targetCenterX = highlight.left + highlight.width / 2;
    const arrowLeft = Math.min(
      Math.max(targetCenterX - arrowSize / 2, cardLeft + 14),
      cardLeft + cardWidth - 14 - arrowSize,
    );
    arrowStyle = { top: cardEdgeY - arrowSize / 2, left: arrowLeft };
  } else {
    cardStyle = { top: "50%", left: "50%", transform: "translate(-50%, -50%)" };
  }

  return (
    <div className="fixed inset-0 z-[2100]" role="dialog" aria-modal="true" aria-label="App tour">
      <div className="absolute inset-0" onClick={finish} />
      {highlight && (
        <div
          className="pointer-events-none absolute rounded-2xl border-2 border-green transition-all duration-200"
          style={{ ...highlight, boxShadow: "0 0 0 9999px rgba(5,10,20,0.6)" }}
        />
      )}
      {!highlight && <div className="absolute inset-0 bg-[rgba(5,10,20,0.6)]" />}
      {arrowStyle && (
        <div
          className="pointer-events-none absolute h-3 w-3 rotate-45 rounded-[2px] border border-glass-border bg-bg-card"
          style={arrowStyle}
        />
      )}
      <div
        className="absolute w-[288px] rounded-2xl border border-glass-border bg-bg-card p-4 shadow-xl"
        style={cardStyle}
        onClick={(e) => e.stopPropagation()}
      >
        <p className="text-[11.5px] font-semibold uppercase tracking-wide text-green">
          Step {stepIndex + 1} of {STEPS.length}
        </p>
        <h3 className="mt-1 text-[16px] font-bold text-ink">{step.title}</h3>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-soft">{step.body}</p>
        <div className="mt-3 flex items-center justify-between">
          <button onClick={finish} className="text-[13px] font-medium text-ink-muted hover:text-ink">
            Skip
          </button>
          <button onClick={next} className="btn-t btn-green-t !px-4 !py-2 !text-[13px]">
            {isLast ? "Got it" : "Next"}
          </button>
        </div>
      </div>
    </div>
  );
}
