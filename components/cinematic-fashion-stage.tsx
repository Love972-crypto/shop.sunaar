"use client";

import Link from "next/link";
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";

if (typeof window !== "undefined") {
  gsap.registerPlugin(ScrollTrigger, useGSAP);
  ScrollTrigger.config({ ignoreMobileResize: true });
}

type FashionLook = {
  slug: string;
  name: string;
  category: string;
  chapter: string;
  price: number;
  image: string;
  width: number;
  height: number;
  description: string;
  palette: {
    accent: string;
    glow: string;
    surface: string;
    text: string;
  };
};

type FashionStageStyle = CSSProperties & {
  "--fashion-stage-accent": string;
  "--fashion-stage-glow": string;
  "--fashion-stage-surface": string;
  "--fashion-stage-text": string;
  "--fashion-stage-progress": string;
};

type OrbitItemStyle = CSSProperties & {
  "--fashion-stage-orbit-index": string;
  "--fashion-stage-orbit-offset": string;
  "--fashion-stage-orbit-distance": string;
};

type QuickMotionSetter = ((value: number) => unknown) & {
  tween?: { kill: () => void };
};

type StagePointerSetters = {
  parallaxX: QuickMotionSetter;
  parallaxY: QuickMotionSetter;
  parallaxRotateX: QuickMotionSetter;
  parallaxRotateY: QuickMotionSetter;
  backdropX: QuickMotionSetter;
  backdropY: QuickMotionSetter;
  orbitX: QuickMotionSetter;
  orbitY: QuickMotionSetter;
};

const looks: FashionLook[] = [
  {
    slug: "turkish-treasure-01-enamel-drop-earrings",
    name: "Enamel Drop Earrings",
    category: "Turkish Treasure · Demo",
    chapter: "Colour held in gold",
    price: 169990,
    image: "/images/sunaar/products/sun-001-full.webp",
    width: 1200,
    height: 1500,
    description: "A graphic enamel composition from the published Sunaar collection, presented with synthetic demo specifications.",
    palette: {
      accent: "#D4A955",
      glow: "#8C5C23",
      surface: "#181108",
      text: "#F7F2E9",
    },
  },
  {
    slug: "swarna-mohini-02-sculpted-gold-necklace-set",
    name: "Sculpted Gold Necklace Set",
    category: "Swarna Mohini · Demo",
    chapter: "Gold in full form",
    price: 474990,
    image: "/images/sunaar/products/sun-009-full.webp",
    width: 1200,
    height: 1500,
    description: "A sculpted necklace composition shaped around warm gold and ceremonial proportion.",
    palette: {
      accent: "#E3C37E",
      glow: "#9B6E2D",
      surface: "#171007",
      text: "#F7F2E9",
    },
  },
  {
    slug: "luxe-gents-01-signature-ring-and-bracelet",
    name: "Signature Ring and Bracelet",
    category: "Luxe Gents · Demo",
    chapter: "Modern authority",
    price: 159990,
    image: "/images/sunaar/products/sun-014-full.webp",
    width: 1200,
    height: 1500,
    description: "A measured men's pairing with polished weight and a quiet signature.",
    palette: {
      accent: "#C8B07E",
      glow: "#766039",
      surface: "#11100C",
      text: "#F7F4E8",
    },
  },
  {
    slug: "diamond-love-03-diamond-bangle-pair",
    name: "Diamond Bangle Pair",
    category: "Diamond Love · Demo",
    chapter: "Light, precisely set",
    price: 679990,
    image: "/images/sunaar/products/sun-040-full.webp",
    width: 1200,
    height: 1500,
    description: "A paired diamond study balancing clean lines with evening brilliance.",
    palette: {
      accent: "#E8E1D4",
      glow: "#A2927B",
      surface: "#14120F",
      text: "#FCFAF6",
    },
  },
  {
    slug: "kundan-glory-01-green-kundan-necklace-set",
    name: "Green Kundan Necklace Set",
    category: "Kundan Glory · Demo",
    chapter: "Heritage colour",
    price: 599990,
    image: "/images/sunaar/products/sun-046-full.webp",
    width: 1200,
    height: 1500,
    description: "Emerald colour and kundan scale meet in a ceremonial composition.",
    palette: {
      accent: "#83A78B",
      glow: "#315E48",
      surface: "#0B1711",
      text: "#F7F2E9",
    },
  },
  {
    slug: "daily-bling-02-diamond-ring-styling",
    name: "Diamond Ring Styling",
    category: "Daily Bling · Demo",
    chapter: "Everyday radiance",
    price: 109990,
    image: "/images/sunaar/products/sun-055-full.webp",
    width: 1200,
    height: 1500,
    description: "A fine diamond ring moment selected for daily wear and quiet light.",
    palette: {
      accent: "#D0A0A8",
      glow: "#6B2F45",
      surface: "#190E13",
      text: "#FFF4EE",
    },
  },
];

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

const motionQuery = "(prefers-reduced-motion: no-preference)";

const compactLayoutQuery = "(max-width: 960px), (max-height: 640px)";

const pointerMotionQuery =
  "(min-width: 961px) and (min-height: 641px) and (pointer: fine) and (prefers-reduced-motion: no-preference)";

function wrapIndex(index: number) {
  return (index + looks.length) % looks.length;
}

function getOrbitOffset(index: number, activeIndex: number) {
  const forward = (index - activeIndex + looks.length) % looks.length;
  return forward > looks.length / 2 ? forward - looks.length : forward;
}

function usePrefersReducedMotion() {
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updatePreference = () => setReducedMotion(query.matches);

    updatePreference();
    query.addEventListener("change", updatePreference);

    return () => query.removeEventListener("change", updatePreference);
  }, []);

  return reducedMotion;
}

export function CinematicFashionStage() {
  const root = useRef<HTMLElement>(null);
  const stickyStage = useRef<HTMLDivElement>(null);
  const modelShell = useRef<HTMLDivElement>(null);
  const parallaxLayer = useRef<HTMLDivElement>(null);
  const modelImage = useRef<HTMLImageElement>(null);
  const backdropLayer = useRef<HTMLDivElement>(null);
  const backdropImage = useRef<HTMLImageElement>(null);
  const orbit = useRef<HTMLOListElement>(null);
  const details = useRef<HTMLDivElement>(null);
  const pointerFrame = useRef<number | null>(null);
  const pointerPosition = useRef({ x: 0, y: 0 });
  const pointerSetters = useRef<StagePointerSetters | null>(null);
  const transitionDirection = useRef(1);
  const [activeIndex, setActiveIndex] = useState(0);
  const reducedMotion = usePrefersReducedMotion();

  const activeLook = looks[activeIndex];

  useEffect(() => {
    return () => {
      if (pointerFrame.current !== null) {
        window.cancelAnimationFrame(pointerFrame.current);
      }
    };
  }, []);

  useGSAP(
    () => {
      const media = gsap.matchMedia();
      media.add(pointerMotionQuery, () => {
        const parallax = parallaxLayer.current;
        const backdrop = backdropLayer.current;
        const orbitElement = orbit.current;
        if (!parallax || !backdrop || !orbitElement) return;

        const setters: StagePointerSetters = {
          parallaxX: gsap.quickTo(parallax, "x", { duration: 0.75, ease: "power3.out" }),
          parallaxY: gsap.quickTo(parallax, "y", { duration: 0.75, ease: "power3.out" }),
          parallaxRotateX: gsap.quickTo(parallax, "rotationX", {
            duration: 0.75,
            ease: "power3.out",
          }),
          parallaxRotateY: gsap.quickTo(parallax, "rotationY", {
            duration: 0.75,
            ease: "power3.out",
          }),
          backdropX: gsap.quickTo(backdrop, "x", { duration: 1, ease: "power3.out" }),
          backdropY: gsap.quickTo(backdrop, "y", { duration: 1, ease: "power3.out" }),
          orbitX: gsap.quickTo(orbitElement, "x", { duration: 0.9, ease: "power3.out" }),
          orbitY: gsap.quickTo(orbitElement, "y", { duration: 0.9, ease: "power3.out" }),
        };
        pointerSetters.current = setters;

        return () => {
          Object.values(setters).forEach((setter) => setter.tween?.kill());
          if (pointerSetters.current === setters) pointerSetters.current = null;
        };
      });

      return () => media.revert();
    },
    { scope: root },
  );

  const selectLook = useCallback(
    (nextIndex: number) => {
      const normalizedIndex = wrapIndex(nextIndex);
      if (normalizedIndex === activeIndex) return;

      const offset = getOrbitOffset(normalizedIndex, activeIndex);
      transitionDirection.current = offset < 0 ? -1 : 1;
      setActiveIndex(normalizedIndex);
    },
    [activeIndex],
  );

  const showPrevious = useCallback(() => {
    transitionDirection.current = -1;
    setActiveIndex((current) => wrapIndex(current - 1));
  }, []);

  const showNext = useCallback(() => {
    transitionDirection.current = 1;
    setActiveIndex((current) => wrapIndex(current + 1));
  }, []);

  useGSAP(
    () => {
      const media = gsap.matchMedia();

      media.add(
        {
          motion: motionQuery,
          compact: compactLayoutQuery,
          coarsePointer: "(pointer: coarse)",
        },
        (context) => {
        const conditions = context.conditions as {
          motion?: boolean;
          compact?: boolean;
          coarsePointer?: boolean;
        };
        if (!conditions.motion) return;

        const compact = Boolean(conditions.compact);
        const coarsePointer = Boolean(conditions.coarsePointer);
        const scrollDistance = () =>
          `+=${Math.max(
            1,
            (root.current?.offsetHeight ?? 0) -
              (stickyStage.current?.offsetHeight ?? window.innerHeight),
          )}`;
        let scrollIndex = activeIndex;
        root.current?.setAttribute("data-motion-ready", "true");
        root.current?.setAttribute(
          "data-motion-layout",
          compact ? "compact" : "spatial",
        );

        const stageTrigger = ScrollTrigger.create({
          trigger: root.current,
          start: "top top",
          end: scrollDistance,
          invalidateOnRefresh: true,
          onUpdate: (self) => {
            const nextIndex = Math.min(
              looks.length - 1,
              Math.floor(self.progress * looks.length),
            );
            root.current?.style.setProperty(
              "--fashion-stage-scroll",
              self.progress.toFixed(4),
            );

            if (nextIndex === scrollIndex) return;
            transitionDirection.current = nextIndex < scrollIndex ? -1 : 1;
            scrollIndex = nextIndex;
            setActiveIndex(nextIndex);
          },
        });

        const modelTween = gsap.fromTo(
          modelShell.current,
          {
            rotation: compact ? -0.55 : -1.5,
            scale: compact ? 0.975 : 0.94,
            yPercent: compact ? 2.5 : 4,
          },
          {
            rotation: compact ? 0.55 : 1.5,
            scale: compact ? 1.02 : 1.045,
            yPercent: compact ? -2.5 : -3,
            ease: "none",
            scrollTrigger: {
              trigger: root.current,
              start: "top top",
              end: scrollDistance,
              scrub: coarsePointer ? 0.24 : compact ? 0.35 : 0.65,
              invalidateOnRefresh: true,
            },
          },
        );

        const orbitTween = compact
          ? null
          : gsap.fromTo(
              orbit.current,
              { rotation: -3, scale: 0.96 },
              {
                rotation: 3,
                scale: 1.025,
                ease: "none",
                scrollTrigger: {
                  trigger: root.current,
                  start: "top top",
                  end: scrollDistance,
                  scrub: 0.8,
                  invalidateOnRefresh: true,
                },
              },
            );

        const compactTimeline = compact
          ? gsap.timeline({
              scrollTrigger: {
                trigger: root.current,
                start: "top top",
                end: scrollDistance,
                scrub: coarsePointer ? 0.24 : 0.45,
                invalidateOnRefresh: true,
              },
              defaults: { ease: "none" },
            })
          : null;

        if (compactTimeline) {
          const backdropShell = root.current?.querySelector<HTMLElement>(
            ".fashion-stage-backdrop",
          );
          const auroraShapes = root.current
            ? Array.from(
                root.current.querySelectorAll<HTMLElement>(
                  ".fashion-stage-aurora i",
                ),
              )
            : [];

          if (backdropShell) {
            compactTimeline.fromTo(
              backdropShell,
              { xPercent: -1.6, scale: 1.025 },
              { xPercent: 1.6, scale: 1, duration: 1 },
              0,
            );
          }

          compactTimeline
            .fromTo(
              details.current,
              { y: 12 },
              { y: -10, duration: 1 },
              0,
            )
            .fromTo(
              auroraShapes,
              {
                xPercent: (index) => (index % 2 === 0 ? -5 : 4),
                yPercent: (index) => (index % 2 === 0 ? 3 : -4),
              },
              {
                xPercent: (index) => (index % 2 === 0 ? 5 : -4),
                yPercent: (index) => (index % 2 === 0 ? -3 : 4),
                duration: 1,
                stagger: 0.02,
              },
              0,
            );
        }

        return () => {
          stageTrigger.kill();
          modelTween.kill();
          orbitTween?.kill();
          compactTimeline?.kill();
          root.current?.removeAttribute("data-motion-ready");
          root.current?.removeAttribute("data-motion-layout");
          root.current?.style.removeProperty("--fashion-stage-scroll");
        };
        },
      );

      media.add("(prefers-reduced-motion: reduce)", () => {
        gsap.set([modelShell.current, parallaxLayer.current, orbit.current], {
          clearProps: "transform",
        });
      });

      return () => media.revert();
    },
    { scope: root },
  );

  useGSAP(
    () => {
      const media = gsap.matchMedia();

      media.add("(prefers-reduced-motion: no-preference)", () => {
        const direction = transitionDirection.current;
        const copyElements = details.current
          ? Array.from(
              details.current.querySelectorAll("[data-fashion-stage-copy]"),
            )
          : [];
        const timeline = gsap.timeline();

        timeline
          .fromTo(
            backdropImage.current,
            { autoAlpha: 0.25, scale: 1.2 },
            {
              autoAlpha: 0.8,
              scale: 1.12,
              duration: 1.05,
              ease: "power2.out",
            },
            0,
          )
          .fromTo(
            modelImage.current,
            {
              autoAlpha: 0,
              xPercent: direction * 7,
              rotation: direction * 1.2,
              scale: 0.94,
            },
            {
              autoAlpha: 1,
              xPercent: 0,
              rotation: 0,
              scale: 1,
              duration: 0.85,
              ease: "power3.out",
            },
            0.06,
          )
          .fromTo(
            copyElements,
            { autoAlpha: 0, y: 22 },
            {
              autoAlpha: 1,
              y: 0,
              duration: 0.62,
              stagger: 0.055,
              ease: "power3.out",
            },
            0.17,
          );

        return () => timeline.kill();
      });

      media.add("(prefers-reduced-motion: reduce)", () => {
        const copyElements = details.current
          ? Array.from(
              details.current.querySelectorAll("[data-fashion-stage-copy]"),
            )
          : [];

        gsap.set(
          [
            backdropImage.current,
            modelImage.current,
            ...copyElements,
          ],
          { clearProps: "all" },
        );
      });

      return () => media.revert();
    },
    {
      scope: root,
      dependencies: [activeIndex],
      revertOnUpdate: true,
    },
  );

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      showPrevious();
    }

    if (event.key === "ArrowRight") {
      event.preventDefault();
      showNext();
    }
  };

  const handleSkip = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    const target = document.getElementById("fashion-stage-end");
    if (!target) return;

    event.preventDefault();
    window.history.pushState(null, "", "#fashion-stage-end");
    const previousScrollBehavior = document.documentElement.style.scrollBehavior;
    document.documentElement.style.scrollBehavior = "auto";
    target.scrollIntoView({ block: "start" });
    document.documentElement.style.scrollBehavior = previousScrollBehavior;
    target.focus({ preventScroll: true });
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (
      reducedMotion ||
      event.pointerType === "touch" ||
      !root.current ||
      !window.matchMedia(pointerMotionQuery).matches
    ) {
      return;
    }

    pointerPosition.current = { x: event.clientX, y: event.clientY };
    if (pointerFrame.current !== null) return;

    pointerFrame.current = window.requestAnimationFrame(() => {
      pointerFrame.current = null;
      const element = stickyStage.current ?? root.current;
      if (!element) return;
      const bounds = element.getBoundingClientRect();
      const x = ((pointerPosition.current.x - bounds.left) / bounds.width - 0.5) * 2;
      const y = ((pointerPosition.current.y - bounds.top) / bounds.height - 0.5) * 2;

      root.current?.style.setProperty("--fashion-stage-pointer-x", x.toFixed(3));
      root.current?.style.setProperty("--fashion-stage-pointer-y", y.toFixed(3));
      const setters = pointerSetters.current;
      setters?.parallaxX(x * 18);
      setters?.parallaxY(y * 12);
      setters?.parallaxRotateY(x * 1.4);
      setters?.parallaxRotateX(y * -0.8);
      setters?.backdropX(x * -10);
      setters?.backdropY(y * -7);
      setters?.orbitX(x * -7);
      setters?.orbitY(y * -4);
    });
  };

  const handlePointerLeave = () => {
    if (pointerFrame.current !== null) {
      window.cancelAnimationFrame(pointerFrame.current);
      pointerFrame.current = null;
    }
    root.current?.style.setProperty("--fashion-stage-pointer-x", "0");
    root.current?.style.setProperty("--fashion-stage-pointer-y", "0");

    const setters = pointerSetters.current;
    setters?.parallaxX(0);
    setters?.parallaxY(0);
    setters?.parallaxRotateX(0);
    setters?.parallaxRotateY(0);
    setters?.backdropX(0);
    setters?.backdropY(0);
    setters?.orbitX(0);
    setters?.orbitY(0);
  };

  const stageStyle: FashionStageStyle = {
    "--fashion-stage-accent": activeLook.palette.accent,
    "--fashion-stage-glow": activeLook.palette.glow,
    "--fashion-stage-surface": activeLook.palette.surface,
    "--fashion-stage-text": activeLook.palette.text,
    "--fashion-stage-progress": `${(activeIndex + 1) / looks.length}`,
  };

  return (
    <section
      ref={root}
      className="fashion-stage"
      data-fashion-stage=""
      data-header-theme="dark"
      data-active-index={activeIndex}
      data-active-look={activeLook.slug}
      data-reduced-motion={reducedMotion ? "true" : "false"}
      style={stageStyle}
      aria-labelledby="fashion-stage-title"
      aria-describedby="fashion-stage-intro"
      aria-roledescription="jewellery carousel"
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      <div ref={stickyStage} className="fashion-stage-sticky">
        <a
          className="fashion-stage-skip"
          href="#fashion-stage-end"
          onClick={handleSkip}
        >
          Skip cinematic showcase
        </a>

        <div
          ref={backdropLayer}
          className="fashion-stage-backdrop"
          aria-hidden="true"
        >
          <img
            ref={backdropImage}
            key={`backdrop-${activeLook.slug}`}
            className="fashion-stage-backdrop-image"
            data-fashion-stage-backdrop=""
            src={activeLook.image}
            alt=""
            width={activeLook.width}
            height={activeLook.height}
            loading="lazy"
            decoding="async"
          />
        </div>

        <div className="fashion-stage-aurora" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>

        <header className="fashion-stage-header">
          <p className="fashion-stage-kicker">SUNAAR / Jewellery edit 01</p>
          <p className="fashion-stage-counter" aria-hidden="true">
            <span>{String(activeIndex + 1).padStart(2, "0")}</span>
            <i />
            <span>{String(looks.length).padStart(2, "0")}</span>
          </p>
        </header>

        <div className="fashion-stage-scene">
        <ol
          ref={orbit}
          className="fashion-stage-orbit"
          data-fashion-stage-orbit=""
          aria-label="Choose a featured piece"
        >
          {looks.map((look, index) => {
            const offset = getOrbitOffset(index, activeIndex);
            const itemStyle: OrbitItemStyle = {
              "--fashion-stage-orbit-index": String(index),
              "--fashion-stage-orbit-offset": String(offset),
              "--fashion-stage-orbit-distance": String(Math.abs(offset)),
            };

            return (
              <li
                className="fashion-stage-orbit-item"
                data-fashion-stage-orbit-item=""
                data-state={index === activeIndex ? "active" : "inactive"}
                data-orbit-position={offset}
                style={itemStyle}
                key={look.slug}
              >
                <button
                  className="fashion-stage-thumbnail-button"
                  type="button"
                  aria-label={`Show piece ${index + 1}: ${look.name}`}
                  aria-pressed={index === activeIndex}
                  onClick={() => selectLook(index)}
                >
                  <span className="fashion-stage-thumbnail-image">
                    <img
                      src={look.image}
                      alt=""
                      width={look.width}
                      height={look.height}
                      loading="lazy"
                      decoding="async"
                      style={{ objectFit: "contain" }}
                    />
                  </span>
                  <span className="fashion-stage-thumbnail-number" aria-hidden="true">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>

        <div
          ref={modelShell}
          className="fashion-stage-model-shell"
          data-fashion-stage-model=""
        >
          <div
            ref={parallaxLayer}
            className="fashion-stage-model-parallax"
            data-fashion-stage-parallax=""
          >
            <span className="fashion-stage-model-halo" aria-hidden="true" />
            <img
              ref={modelImage}
              key={activeLook.slug}
              className="fashion-stage-model-image"
              data-fashion-stage-model-image=""
              src={activeLook.image}
              alt={`${activeLook.name} from the Sunaar ${activeLook.category.replace(" · Demo", "")} collection`}
              width={activeLook.width}
              height={activeLook.height}
              loading="lazy"
              decoding="async"
              style={{ objectFit: "contain" }}
            />
          </div>
        </div>

        <div
          ref={details}
          className="fashion-stage-details"
          data-fashion-stage-details=""
        >
          <p
            className="fashion-stage-chapter"
            data-fashion-stage-copy=""
          >
            {activeLook.chapter}
          </p>
          <h2
            id="fashion-stage-title"
            className="fashion-stage-title"
            data-fashion-stage-copy=""
          >
            {activeLook.name}
          </h2>
          <p
            id="fashion-stage-intro"
            className="fashion-stage-description"
            data-fashion-stage-copy=""
          >
            {activeLook.description}
          </p>
          <div className="fashion-stage-meta" data-fashion-stage-copy="">
            <span>{activeLook.category}</span>
            <strong>{inr.format(activeLook.price)}</strong>
          </div>
          <Link
            className="fashion-stage-product-link"
            data-fashion-stage-copy=""
            href={`/product/${activeLook.slug}`}
          >
            <span>View demo piece</span>
            <span aria-hidden="true">↗</span>
          </Link>
        </div>
        </div>

        <footer className="fashion-stage-controls">
        <div className="fashion-stage-arrow-controls">
          <button
            className="fashion-stage-arrow fashion-stage-arrow-previous"
            type="button"
            aria-label={`Previous piece: ${
              looks[wrapIndex(activeIndex - 1)].name
            }`}
            onClick={showPrevious}
          >
            <span aria-hidden="true">←</span>
            <span>Prev</span>
          </button>
          <button
            className="fashion-stage-arrow fashion-stage-arrow-next"
            type="button"
            aria-label={`Next piece: ${looks[wrapIndex(activeIndex + 1)].name}`}
            onClick={showNext}
          >
            <span>Next</span>
            <span aria-hidden="true">→</span>
          </button>
        </div>

        <ol className="fashion-stage-dock" aria-label="Featured jewellery navigation">
          {looks.map((look, index) => (
            <li key={`dock-${look.slug}`}>
              <button
                className="fashion-stage-dock-button"
                data-state={index === activeIndex ? "active" : "inactive"}
                type="button"
                aria-label={`Go to piece ${index + 1}: ${look.name}`}
                aria-current={index === activeIndex ? "true" : undefined}
                onClick={() => selectLook(index)}
              >
                <span>{String(index + 1).padStart(2, "0")}</span>
                <i aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>

        <p className="fashion-stage-gesture" aria-hidden="true">
          Move through the edit / use arrow keys
        </p>
        </footer>
      </div>

      <p className="fashion-stage-live sr-only" aria-live="polite" aria-atomic="true">
        Piece {activeIndex + 1} of {looks.length}: {activeLook.name},{" "}
        {inr.format(activeLook.price)}
      </p>
      <span
        id="fashion-stage-end"
        className="fashion-stage-end-marker"
        tabIndex={-1}
      >
        <span className="sr-only">End of cinematic showcase</span>
      </span>
    </section>
  );
}
