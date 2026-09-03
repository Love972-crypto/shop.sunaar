"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import {
  BRAND_PRELUDE_EXIT_MS,
  BRAND_PRELUDE_MAX_HOLD_MS,
  BRAND_PRELUDE_SESSION_KEY,
  BRAND_PRELUDE_SHORT_HOLD_MS,
} from "@/lib/brand-prelude";
import { SunaarBrand } from "@/components/sunaar-brand";

type PreludeExitReason =
  | "ready"
  | "timeout"
  | "degraded"
  | "policy-skip"
  | "intent";
type PreludePhase = "playing" | "leaving" | "hidden";
type PreludePresentation = "pending" | "video" | "static";

const DESKTOP_LOGO_REVEAL_SRC =
  "/videos/sunaar-brand-prelude-v2/sunaar-jewellery-logo-reveal-v2.mp4";

export function BrandPrelude() {
  const pathname = usePathname();
  const [phase, setPhase] = useState<PreludePhase>("playing");
  const [exitReason, setExitReason] = useState<PreludeExitReason | null>(null);
  const [presentation, setPresentation] =
    useState<PreludePresentation>("pending");
  const [videoReady, setVideoReady] = useState(false);
  const finishRef = useRef<
    ((reason: PreludeExitReason, restoreFocus?: boolean) => void) | null
  >(null);

  useEffect(() => {
    if (pathname !== "/") {
      return;
    }

    const root = document.documentElement;
    const mode = root.dataset.brandPreludeMode ?? "skip";
    let wasShown = false;
    try {
      wasShown = window.sessionStorage.getItem(BRAND_PRELUDE_SESSION_KEY) === "1";
    } catch {
      // Storage-denied sessions still get the bounded, fail-open experience.
    }
    if ((mode !== "full" && mode !== "short") || wasShown) {
      root.dataset.brandPreludeState = "skip";
      const hideTimer = window.setTimeout(() => setPhase("hidden"), 0);
      return () => window.clearTimeout(hideTimer);
    }

    setPresentation(mode === "full" ? "video" : "static");

    let completed = false;
    let disposed = false;
    let exitTimer: number | null = null;
    let deadlineTimer: number | null = null;
    let readinessTimer: number | null = null;
    const initialInert = new Map<HTMLElement, boolean>();
    const inertTargets = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".site-header, #main-content, .site-footer",
      ),
    );

    inertTargets.forEach((target) => {
      initialInert.set(target, target.inert);
      target.inert = true;
    });
    root.dataset.brandPreludeState = "active";
    const preludeStartedAt =
      performance.getEntriesByName("sunaar-prelude-start").at(-1)?.startTime ??
      performance.now();

    const unlockPage = () => {
      inertTargets.forEach((target) => {
        target.inert = initialInert.get(target) ?? false;
      });
      if (root.dataset.brandPreludeState === "active") {
        root.dataset.brandPreludeState = "leaving";
      }
    };

    const finish = (
      reason: PreludeExitReason,
      restoreFocus = false,
    ) => {
      if (completed || disposed) return;
      completed = true;
      if (deadlineTimer !== null) window.clearTimeout(deadlineTimer);
      if (readinessTimer !== null) window.clearTimeout(readinessTimer);
      unlockPage();
      setExitReason(reason);
      setPhase("leaving");
      try {
        window.sessionStorage.setItem(BRAND_PRELUDE_SESSION_KEY, "1");
      } catch {
        // A private browsing policy may deny storage; the fail-open still wins.
      }
      const shouldRestoreFocus =
        restoreFocus ||
        document.activeElement?.classList.contains("brand-prelude__skip") === true;
      exitTimer = window.setTimeout(() => {
        if (disposed) return;
        root.dataset.brandPreludeState = "seen";
        root.dataset.brandPreludeMode = "skip";
        setPhase("hidden");
        performance.mark("sunaar-prelude-end");
        window.dispatchEvent(
          new CustomEvent("sunaar:brand-prelude-complete", {
            detail: { reason },
          }),
        );
        if (shouldRestoreFocus) {
          document.querySelector<HTMLElement>("#main-content")?.focus({
            preventScroll: true,
          });
        }
      }, BRAND_PRELUDE_EXIT_MS);
    };
    finishRef.current = finish;

    const elapsed = () => performance.now() - preludeStartedAt;

    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish("intent", true);
    };
    window.addEventListener("keydown", onEscape);

    if (mode === "short") {
      readinessTimer = window.setTimeout(
        () => finish("policy-skip"),
        Math.max(0, BRAND_PRELUDE_SHORT_HOLD_MS - elapsed()),
      );
    } else {
      deadlineTimer = window.setTimeout(
        () => finish("timeout"),
        Math.max(0, BRAND_PRELUDE_MAX_HOLD_MS - elapsed()),
      );
    }

    return () => {
      disposed = true;
      completed = true;
      finishRef.current = null;
      window.removeEventListener("keydown", onEscape);
      if (exitTimer !== null) window.clearTimeout(exitTimer);
      if (deadlineTimer !== null) window.clearTimeout(deadlineTimer);
      if (readinessTimer !== null) window.clearTimeout(readinessTimer);
      unlockPage();
      if (root.dataset.brandPreludeState === "leaving") {
        root.dataset.brandPreludeState = "skip";
      }
    };
  }, [pathname]);

  if (pathname !== "/" || phase === "hidden") return null;

  return (
    <section
      className={`brand-prelude brand-prelude--${phase}`}
      data-brand-prelude
      data-prelude-state={phase}
      data-prelude-exit={exitReason ?? undefined}
      aria-labelledby="brand-prelude-title"
    >
      <div
        className={`brand-prelude__curtain brand-prelude__curtain--${presentation}`}
      >
        <div className="brand-prelude__aura" aria-hidden="true" />
        <div className="brand-prelude__thread" aria-hidden="true">
          <i />
        </div>
        <div className="brand-prelude__lockup" aria-hidden="true">
          <span className="brand-prelude__edition">Sunaar The Jeweller · A STJ Venture</span>
          <SunaarBrand className="brand-prelude__logo" alt="" />
          <span className="brand-prelude__tagline">Jewellery, crafted to endure.</span>
          <span className="brand-prelude__progress"><i /></span>
        </div>
        <span className="brand-prelude__counter" aria-hidden="true">I / III</span>
        {presentation === "video" ? (
          <video
            className={`brand-prelude__video${videoReady ? " is-ready" : ""}`}
            data-brand-prelude-video
            src={DESKTOP_LOGO_REVEAL_SRC}
            autoPlay
            muted
            playsInline
            preload="auto"
            disablePictureInPicture
            aria-hidden="true"
            onCanPlay={(event) => {
              event.currentTarget.playbackRate = 1;
              setVideoReady(true);
            }}
            onPlaying={() => setVideoReady(true)}
            onEnded={() => finishRef.current?.("ready")}
            onError={() => {
              setPresentation("static");
              window.setTimeout(
                () => finishRef.current?.("degraded"),
                1_400,
              );
            }}
          />
        ) : null}
      </div>
      <span
        id="brand-prelude-title"
        className="sr-only"
        role="status"
        aria-live="polite"
      >
        Sunaar The Jeweller. Preparing the jewellery collection.
      </span>
      <button
        className="brand-prelude__skip"
        type="button"
        onClick={() => finishRef.current?.("intent", true)}
      >
        Skip intro
      </button>
    </section>
  );
}
