"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const revealSelector = [
  "[data-site-reveal]",
  "[data-route-reveal]",
  "[data-route-image]",
  ".catalogue-route__introduction",
  ".filter-bar.catalogue-refine",
  ".catalogue-result-meta",
  ".commerce-assurance > p",
  ".cart-line--editorial",
  ".checkout-step-card",
  ".order-summary",
  ".commerce-aftercare > *",
  ".product-service-story > div:first-child",
  ".product-service-grid > article",
  ".related-products .section-heading",
  ".story-intro--manifesto > *",
  ".story-principles > article",
  ".story-quote > *",
  ".story-craft > img",
  ".story-craft__copy",
  ".story-process > ol > li",
  ".story-closing > div > .eyebrow",
  ".story-closing > div > h2",
  ".story-closing > div > p:not(.eyebrow)",
  ".help-section__heading",
  ".help-service-card",
  ".care-grid > article",
  ".faq-list__items > details",
  ".help-closing > *",
  ".success-next-chapter > *",
  ".site-footer .footer-brand",
  ".site-footer .footer-campaign",
  ".site-footer .footer-links > div",
  ".site-footer .footer-wordmark",
  ".site-footer .footer-bottom",
].join(",");

const imageRevealSelector = [
  "[data-route-image]",
  ".catalogue-editorial-hero__media",
  ".story-craft > img",
].join(",");

const parallaxSelector = "[data-site-parallax]";

type ConnectionNavigator = Navigator & {
  connection?: {
    saveData?: boolean;
  };
};

export function SiteMotion() {
  const router = useRouter();
  const [offlineMessage, setOfflineMessage] = useState("");
  const [transitionPhase, setTransitionPhase] = useState<
    "idle" | "covering" | "revealing"
  >("idle");
  const [transitionLabel, setTransitionLabel] = useState("Opening the next chapter");
  const transitionPhaseRef = useRef(transitionPhase);

  useEffect(() => {
    transitionPhaseRef.current = transitionPhase;
  }, [transitionPhase]);

  useEffect(() => {
    const preventUncachedNavigation = (event: MouseEvent) => {
      if (navigator.onLine || event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!(event.target instanceof Element)) return;

      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.download || (link.target && link.target !== "_self")) return;

      const destination = new URL(link.href, window.location.href);
      if (destination.origin !== window.location.origin) return;

      const sameDocument =
        destination.pathname === window.location.pathname &&
        destination.search === window.location.search;
      if (sameDocument && destination.hash) return;

      event.preventDefault();
      setOfflineMessage(
        "You are offline. This page is still available; reconnect before opening another page.",
      );
    };
    const clearOfflineMessage = () => setOfflineMessage("");

    document.addEventListener("click", preventUncachedNavigation, true);
    window.addEventListener("online", clearOfflineMessage);
    return () => {
      document.removeEventListener("click", preventUncachedNavigation, true);
      window.removeEventListener("online", clearOfflineMessage);
    };
  }, []);

  useEffect(() => {
    let navigationTimer: number | null = null;
    let revealTimer: number | null = null;
    let resetTimer: number | null = null;

    const navigateWithThread = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || !navigator.onLine) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!(event.target instanceof Element)) return;

      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (
        !link
        || link.download
        || link.hasAttribute("data-no-site-transition")
        || (link.target && link.target !== "_self")
      ) {
        return;
      }

      const destination = new URL(link.href, window.location.href);
      if (destination.origin !== window.location.origin) return;

      const sameDocument =
        destination.pathname === window.location.pathname
        && destination.search === window.location.search;
      if (sameDocument) return;

      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const saveData = (navigator as ConnectionNavigator).connection?.saveData;
      if (reducedMotion || saveData || transitionPhaseRef.current !== "idle") return;

      event.preventDefault();
      const label = link.dataset.transitionLabel || link.textContent?.trim();
      setTransitionLabel(label || "Opening the next chapter");
      setTransitionPhase("covering");

      navigationTimer = window.setTimeout(() => {
        router.push(`${destination.pathname}${destination.search}${destination.hash}`);
        revealTimer = window.setTimeout(() => {
          setTransitionPhase("revealing");
          resetTimer = window.setTimeout(() => setTransitionPhase("idle"), 560);
        }, 180);
      }, 300);
    };

    document.addEventListener("click", navigateWithThread, true);
    return () => {
      document.removeEventListener("click", navigateWithThread, true);
      if (navigationTimer !== null) window.clearTimeout(navigationTimer);
      if (revealTimer !== null) window.clearTimeout(revealTimer);
      if (resetTimer !== null) window.clearTimeout(resetTimer);
    };
  }, [router]);

  useEffect(() => {
    const motionPreference = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    );
    const saveData = (navigator as ConnectionNavigator).connection?.saveData;

    if (
      motionPreference.matches ||
      saveData ||
      !("IntersectionObserver" in window)
    ) {
      document.documentElement.classList.remove("site-motion-ready");
      return;
    }

    const prepared = new WeakSet<Element>();
    const observers = new Set<Element>();
    const pendingMeasurements = new Set<HTMLElement>();
    const parallaxTargets = new Set<HTMLElement>();
    let measurementFrame: number | null = null;
    let parallaxFrame: number | null = null;

    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-site-visible");
          intersectionObserver.unobserve(entry.target);
          observers.delete(entry.target);
        });
      },
      {
        rootMargin: "0px 0px -8% 0px",
        threshold: 0.08,
      },
    );

    const measurePreparedElements = () => {
      measurementFrame = null;
      const elements = Array.from(pendingMeasurements).filter(
        (element) => element.isConnected,
      );
      pendingMeasurements.clear();
      const measurements = elements.map((element) => ({
        element,
        bounds: element.getBoundingClientRect(),
      }));

      measurements.forEach(({ element, bounds }) => {
        if (!element.isConnected) return;
        const alreadyVisible =
          bounds.bottom > 0 && bounds.top < window.innerHeight * 0.94;

        if (alreadyVisible) {
          element.classList.add("is-site-visible");
          return;
        }

        observers.add(element);
        intersectionObserver.observe(element);
      });
    };

    const scheduleMeasurements = () => {
      if (measurementFrame === null) {
        measurementFrame = window.requestAnimationFrame(measurePreparedElements);
      }
    };

    const prepare = (element: Element) => {
      if (!(element instanceof HTMLElement) || prepared.has(element)) return;
      if (element.closest(".home-v2, .thread-film, .fashion-stage")) return;

      prepared.add(element);
      element.dataset.siteReveal = "";

      if (element.matches(imageRevealSelector)) {
        element.dataset.siteRevealKind = "image";
      }

      const parent = element.parentElement;
      if (parent) {
        const peers = Array.from(parent.children).filter(
          (child) =>
            child instanceof HTMLElement &&
            (child.matches(revealSelector) || child.hasAttribute("data-site-reveal")),
        );
        const order = peers.indexOf(element);
        element.style.setProperty(
          "--site-reveal-order",
          String(Math.max(0, Math.min(order, 5))),
        );
      }

      pendingMeasurements.add(element);
    };

    const registerParallaxTargets = (root: ParentNode) => {
      if (root instanceof HTMLElement && root.matches(parallaxSelector)) {
        parallaxTargets.add(root);
      }
      root.querySelectorAll<HTMLElement>(parallaxSelector).forEach((element) => {
        parallaxTargets.add(element);
      });
    };

    const updateParallax = () => {
      parallaxFrame = null;
      const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
      const measurements = Array.from(parallaxTargets).flatMap((element) => {
        if (!element.isConnected) {
          parallaxTargets.delete(element);
          return [];
        }
        return [{ element, bounds: element.getBoundingClientRect() }];
      });

      measurements.forEach(({ element, bounds }) => {
        const isVisible = bounds.bottom > 0 && bounds.top < viewportHeight;
        element.toggleAttribute("data-site-parallax-active", isVisible);

        if (!isVisible) return;

        const travel = Math.max(1, Math.min(1000, bounds.height));
        const progress = Math.max(0, Math.min(1, -bounds.top / travel));
        element.style.setProperty("--site-parallax-progress", progress.toFixed(4));
      });
    };

    const scheduleParallax = () => {
      if (parallaxTargets.size === 0) return;
      if (parallaxFrame === null) {
        parallaxFrame = window.requestAnimationFrame(updateParallax);
      }
    };

    const scan = (root: ParentNode) => {
      if (root instanceof Element && root.matches(revealSelector)) {
        prepare(root);
      }
      root.querySelectorAll(revealSelector).forEach(prepare);
      registerParallaxTargets(root);
      scheduleMeasurements();
      scheduleParallax();
    };

    const unregister = (element: Element) => {
      if (!(element instanceof HTMLElement)) return;
      prepared.delete(element);
      pendingMeasurements.delete(element);
      if (observers.delete(element)) intersectionObserver.unobserve(element);
      if (parallaxTargets.delete(element)) {
        element.removeAttribute("data-site-parallax-active");
        element.style.removeProperty("--site-parallax-progress");
      }
    };

    const unregisterTree = (root: Element) => {
      unregister(root);
      root
        .querySelectorAll<HTMLElement>(`${revealSelector},${parallaxSelector}`)
        .forEach(unregister);
    };

    scan(document);
    document.documentElement.classList.add("site-motion-ready");

    const main = document.querySelector("#main-content");
    const mutationObserver = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        mutation.removedNodes.forEach((node) => {
          if (node instanceof Element) unregisterTree(node);
        });
      });
      mutations.forEach((mutation) => {
        mutation.addedNodes.forEach((node) => {
          if (node instanceof Element) scan(node);
        });
      });
    });

    if (main) {
      mutationObserver.observe(main, { childList: true, subtree: true });
    }

    window.addEventListener("scroll", scheduleParallax, { passive: true });
    window.addEventListener("touchmove", scheduleParallax, { passive: true });
    window.addEventListener("resize", scheduleParallax, { passive: true });
    window.visualViewport?.addEventListener("resize", scheduleParallax, {
      passive: true,
    });

    return () => {
      if (measurementFrame !== null) window.cancelAnimationFrame(measurementFrame);
      if (parallaxFrame !== null) window.cancelAnimationFrame(parallaxFrame);
      mutationObserver.disconnect();
      observers.forEach((element) => intersectionObserver.unobserve(element));
      intersectionObserver.disconnect();
      window.removeEventListener("scroll", scheduleParallax);
      window.removeEventListener("touchmove", scheduleParallax);
      window.removeEventListener("resize", scheduleParallax);
      window.visualViewport?.removeEventListener("resize", scheduleParallax);
      parallaxTargets.forEach((element) => {
        element.removeAttribute("data-site-parallax-active");
        element.style.removeProperty("--site-parallax-progress");
      });
      document.documentElement.classList.remove("site-motion-ready");
    };
  }, []);

  return (
    <>
      <p
        className="offline-navigation-notice"
        role="status"
        aria-live="polite"
        hidden={!offlineMessage}
      >
        {offlineMessage}
      </p>
      <div
        className={`golden-thread-transition is-${transitionPhase}`}
        aria-hidden="true"
        data-transition-phase={transitionPhase}
      >
        <div className="golden-thread-transition__veil" />
        <i className="golden-thread-transition__thread" />
        <p>
          <span>Sunaar</span>
          {transitionLabel}
        </p>
      </div>
    </>
  );
}
