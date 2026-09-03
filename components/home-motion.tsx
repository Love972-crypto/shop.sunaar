"use client";

import type { ReactNode } from "react";
import { useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";

if (typeof window !== "undefined") {
  gsap.registerPlugin(ScrollTrigger, useGSAP);
}

export function HomeMotion({ children }: { children: ReactNode }) {
  const root = useRef<HTMLElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const progress = useRef<HTMLSpanElement>(null);
  const motionUi = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const scope = root.current;

      if (!scope) {
        return;
      }

      const media = gsap.matchMedia();

      media.add(
        {
          motion: "(prefers-reduced-motion: no-preference)",
          desktop: "(min-width: 821px)",
          finePointer: "(pointer: fine)",
          shortViewport: "(max-height: 640px)",
        },
        (context) => {
          const conditions = context.conditions as {
            motion?: boolean;
            desktop?: boolean;
            finePointer?: boolean;
            shortViewport?: boolean;
          };

          if (!conditions.motion) {
            return;
          }

          const desktop = Boolean(conditions.desktop && !conditions.shortViewport);
          const travel = desktop ? 1 : 0.52;
          const query = <ElementType extends HTMLElement>(selector: string) =>
            scope.querySelector<ElementType>(selector);
          const queryAll = <ElementType extends HTMLElement>(selector: string) =>
            gsap.utils.toArray<ElementType>(selector, scope);

          scope.dataset.homeMotion = "ready";

          const revealElements = queryAll<HTMLElement>("[data-home-reveal]");

          revealElements.forEach((element) => {
            gsap.fromTo(
              element,
              { autoAlpha: 0, y: 54 * travel },
              {
                autoAlpha: 1,
                y: 0,
                duration: desktop ? 1.08 : 0.82,
                ease: "power3.out",
                scrollTrigger: {
                  trigger: element,
                  start: "top 88%",
                  once: true,
                },
              },
            );
          });

          if (progress.current && motionUi.current) {
            gsap.set(progress.current, {
              scaleY: 0,
              transformOrigin: "50% 0%",
            });
            gsap.set(motionUi.current, { autoAlpha: 0 });

            gsap.to(progress.current, {
              scaleY: 1,
              ease: "none",
              scrollTrigger: {
                trigger: scope,
                start: "top top",
                end: "bottom bottom",
                scrub: 0.25,
              },
            });

            ScrollTrigger.create({
              trigger: scope,
              start: "top 82%",
              end: "bottom bottom",
              onToggle: ({ isActive }) => {
                gsap.to(motionUi.current, {
                  autoAlpha: isActive ? 1 : 0,
                  duration: 0.35,
                  overwrite: true,
                });
              },
            });
          }

          const statement = query<HTMLElement>('[data-home-section="statement"]');

          if (statement) {
            const lines = queryAll<HTMLElement>("[data-statement-line]");
            const noteItems = queryAll<HTMLElement>(
              "[data-statement-note] > span, [data-statement-note] > p",
            );
            const orbits = queryAll<HTMLElement>(".statement-orbit");
            const timeline = gsap.timeline({
              scrollTrigger: {
                trigger: statement,
                start: "top bottom",
                end: "bottom top",
                scrub: 0.75,
                invalidateOnRefresh: true,
              },
            });

            timeline
              .fromTo(
                lines,
                {
                  xPercent: (index) => (index % 2 === 0 ? -4.5 : 5.5) * travel,
                  yPercent: 12 * travel,
                  rotation: (index) => (index % 2 === 0 ? -0.45 : 0.45) * travel,
                },
                {
                  xPercent: (index) => (index % 2 === 0 ? 2 : -1.5) * travel,
                  yPercent: -4 * travel,
                  rotation: (index) => (index % 2 === 0 ? 0.18 : -0.18) * travel,
                  ease: "none",
                  stagger: 0.04,
                },
                0,
              )
              .fromTo(
                noteItems,
                {
                  x: (index) => (index % 2 === 0 ? 30 : -18) * travel,
                  y: 12 * travel,
                },
                {
                  x: (index) => (index % 2 === 0 ? -18 : 12) * travel,
                  y: -10 * travel,
                  ease: "none",
                  stagger: 0.025,
                },
                0,
              )
              .fromTo(
                orbits,
                { rotation: (index) => (index === 0 ? -18 : 22), scale: 0.92 },
                {
                  rotation: (index) => (index === 0 ? 26 : -32),
                  scale: 1.08,
                  ease: "none",
                  stagger: 0.03,
                },
                0,
              );
          }

          const styleCode = query<HTMLElement>(
            '[data-home-section="style-code"]',
          );

          if (styleCode) {
            const light = query<HTMLElement>(".style-quiz-teaser__light");
            const indexLine = query<HTMLElement>(".style-quiz-teaser__index i");
            const copy = queryAll<HTMLElement>(".style-quiz-teaser__copy > *");
            const codes = queryAll<HTMLElement>(".style-quiz-teaser__codes span");
            const timeline = gsap.timeline({
              scrollTrigger: {
                trigger: styleCode,
                start: "top bottom",
                end: "bottom top",
                scrub: 0.7,
                invalidateOnRefresh: true,
              },
            });

            if (light) {
              timeline.fromTo(
                light,
                {
                  xPercent: -42 * travel,
                  rotation: 24,
                  autoAlpha: 0.35,
                },
                {
                  xPercent: 48 * travel,
                  rotation: 39,
                  autoAlpha: 0.9,
                  ease: "none",
                },
                0,
              );
            }

            if (indexLine) {
              timeline.fromTo(
                indexLine,
                { scaleY: 0.12, transformOrigin: "50% 0%" },
                { scaleY: 1, ease: "none" },
                0,
              );
            }

            if (copy.length) {
              timeline.fromTo(
                copy,
                { y: 28 * travel },
                {
                  y: -18 * travel,
                  stagger: 0.025,
                  ease: "none",
                },
                0,
              );
            }

            if (desktop && codes.length) {
              timeline.fromTo(
                codes,
                { x: 30, autoAlpha: 0.35 },
                {
                  x: -14,
                  autoAlpha: 1,
                  stagger: 0.04,
                  ease: "none",
                },
                0,
              );
            }
          }

          const making = query<HTMLElement>('[data-home-section="making"]');

          if (making) {
            const mediaElement = query<HTMLElement>("[data-making-media]");
            const ghost = query<HTMLElement>("[data-making-ghost]");
            const copyChildren = queryAll<HTMLElement>(
              "[data-making-copy] > .eyebrow, [data-making-copy] > h2, [data-making-copy] > p, [data-making-copy] > a",
            );
            const thread = query<HTMLElement>(".making-thread");
            const timeline = gsap.timeline({
              scrollTrigger: {
                trigger: making,
                start: "top bottom",
                end: "bottom top",
                scrub: 0.78,
                invalidateOnRefresh: true,
              },
            });

            if (mediaElement) {
              timeline.fromTo(
                mediaElement,
                { scale: 1.09, yPercent: -2.6 * travel },
                { scale: 1.02, yPercent: 2.8 * travel, ease: "none" },
                0,
              );
            }

            if (ghost) {
              timeline.fromTo(
                ghost,
                { xPercent: 12 * travel },
                { xPercent: -8 * travel, ease: "none" },
                0,
              );
            }

            if (copyChildren.length) {
              timeline.fromTo(
                copyChildren,
                { y: (index) => (index % 2 === 0 ? 20 : -9) * travel },
                {
                  y: (index) => (index % 2 === 0 ? -14 : 12) * travel,
                  ease: "none",
                  stagger: 0.025,
                },
                0,
              );
            }

            if (thread) {
              timeline.fromTo(
                thread,
                { xPercent: -42, yPercent: 18, rotation: -7 },
                { xPercent: 42, yPercent: -18, rotation: 9, ease: "none" },
                0,
              );
            }
          }

          const wardrobe = query<HTMLElement>(".wardrobe-section");

          if (wardrobe) {
            const cards = queryAll<HTMLElement>("[data-wardrobe-card]");
            const cardCopies = queryAll<HTMLElement>("[data-wardrobe-card] > div");
            const timeline = gsap.timeline({
              scrollTrigger: {
                trigger: wardrobe,
                start: "top 92%",
                end: "bottom 8%",
                scrub: 0.72,
                invalidateOnRefresh: true,
              },
            });

            timeline
              .fromTo(
                cards,
                {
                  autoAlpha: 0.72,
                  scale: desktop ? 1 : 0.985,
                  yPercent: (index) => (index % 2 === 0 ? 6 : -4) * travel,
                  rotation: (index) => (index % 2 === 0 ? 0.42 : -0.34) * travel,
                },
                {
                  autoAlpha: 1,
                  scale: desktop ? 1 : 1.01,
                  yPercent: (index) => (index % 2 === 0 ? -5 : 5) * travel,
                  rotation: (index) => (index % 2 === 0 ? -0.24 : 0.24) * travel,
                  stagger: 0.035,
                  ease: "none",
                },
                0,
              )
              .fromTo(
                cardCopies,
                { yPercent: (index) => (index % 2 === 0 ? 10 : -7) * travel },
                {
                  yPercent: (index) => (index % 2 === 0 ? -6 : 8) * travel,
                  stagger: 0.035,
                  ease: "none",
                },
                0,
              );
          }

          const kinetic = query<HTMLElement>(".kinetic-quote");

          if (kinetic) {
            const marquee = query<HTMLElement>("[data-kinetic-marquee]");
            const copy = query<HTMLElement>("[data-kinetic-copy]");
            const copyHeading = query<HTMLElement>("[data-kinetic-copy] h2");
            const copyLabel = query<HTMLElement>("[data-kinetic-copy] span");
            const orbits = queryAll<HTMLElement>(".kinetic-orbit");
            const timeline = gsap.timeline({
              scrollTrigger: {
                trigger: kinetic,
                start: "top bottom",
                end: "bottom top",
                scrub: 0.68,
                invalidateOnRefresh: true,
              },
            });

            if (marquee) {
              timeline.fromTo(
                marquee,
                { xPercent: 5 * travel },
                { xPercent: -22 * travel, ease: "none" },
                0,
              );
            }

            if (copy) {
              timeline.fromTo(
                copy,
                { scale: 0.94, rotation: -0.8 * travel },
                { scale: 1.035, rotation: 0.3 * travel, ease: "none" },
                0,
              );
            }

            if (copyHeading && copyLabel) {
              timeline
                .fromTo(
                  copyLabel,
                  { x: -26 * travel },
                  { x: 18 * travel, ease: "none" },
                  0,
                )
                .fromTo(
                  copyHeading,
                  { y: 26 * travel },
                  { y: -18 * travel, ease: "none" },
                  0,
                );
            }

            timeline.fromTo(
              orbits,
              { rotation: (index) => (index === 0 ? -24 : 30), scale: 0.82 },
              {
                rotation: (index) => (index === 0 ? 34 : -42),
                scale: 1.12,
                ease: "none",
                stagger: 0.04,
              },
              0,
            );
          }

          const runway = query<HTMLElement>(".runway-edit");

          if (runway) {
            const cards = queryAll<HTMLElement>("[data-runway-card]");
            const captions = queryAll<HTMLElement>("[data-runway-card] figcaption");
            const headingChildren = queryAll<HTMLElement>(".runway-heading > *");
            const timeline = gsap.timeline({
              scrollTrigger: {
                trigger: runway,
                start: "top bottom",
                end: "bottom top",
                scrub: 0.78,
                invalidateOnRefresh: true,
              },
            });

            timeline
              .fromTo(
                cards,
                {
                  autoAlpha: 0.78,
                  scale: desktop ? 1 : 0.985,
                  yPercent: (index) => (index % 2 === 0 ? 7 : -5) * travel,
                  rotation: (index) => (index % 2 === 0 ? 0.46 : -0.42) * travel,
                },
                {
                  autoAlpha: 1,
                  scale: desktop ? 1 : 1.01,
                  yPercent: (index) => (index % 2 === 0 ? -6 : 6) * travel,
                  rotation: (index) => (index % 2 === 0 ? -0.28 : 0.28) * travel,
                  stagger: 0.025,
                  ease: "none",
                },
                0,
              )
              .fromTo(
                captions,
                { y: (index) => (index % 2 === 0 ? 16 : -10) * travel },
                {
                  y: (index) => (index % 2 === 0 ? -10 : 14) * travel,
                  stagger: 0.025,
                  ease: "none",
                },
                0,
              )
              .fromTo(
                headingChildren,
                { x: (index) => (index % 2 === 0 ? -18 : 12) * travel },
                {
                  x: (index) => (index % 2 === 0 ? 12 : -10) * travel,
                  stagger: 0.025,
                  ease: "none",
                },
                0,
              );
          }

          const finalCampaign = query<HTMLElement>('[data-home-section="final"]');

          if (finalCampaign) {
            const backdrop = query<HTMLElement>("[data-final-backdrop]");
            const model = query<HTMLElement>("[data-final-model]");
            const copyChildren = queryAll<HTMLElement>("[data-final-copy] > *");
            const beam = query<HTMLElement>(".final-campaign-beam");
            const orbit = query<HTMLElement>(".final-campaign-orbit");
            const timeline = gsap.timeline({
              scrollTrigger: {
                trigger: finalCampaign,
                start: "top bottom",
                end: "bottom top",
                scrub: 0.75,
                invalidateOnRefresh: true,
              },
            });

            if (backdrop) {
              timeline.fromTo(
                backdrop,
                { scale: 1.14, xPercent: -1.5 * travel },
                { scale: 1.1, xPercent: 1.5 * travel, ease: "none" },
                0,
              );
            }

            if (model) {
              timeline.fromTo(
                model,
                { scale: 0.975, yPercent: 2.4 * travel, xPercent: 0.8 * travel },
                {
                  scale: 1.015,
                  yPercent: -2 * travel,
                  xPercent: -0.8 * travel,
                  ease: "none",
                },
                0,
              );
            }

            if (copyChildren.length) {
              timeline.fromTo(
                copyChildren,
                { x: (index) => (index % 2 === 0 ? -20 : 16) * travel },
                {
                  x: (index) => (index % 2 === 0 ? 15 : -12) * travel,
                  stagger: 0.035,
                  ease: "none",
                },
                0,
              );
            }

            if (beam) {
              timeline.fromTo(
                beam,
                { xPercent: -74, rotation: -14 },
                { xPercent: 74, rotation: 12, ease: "none" },
                0,
              );
            }

            if (orbit) {
              timeline.fromTo(
                orbit,
                { rotation: -32, scale: 0.88 },
                { rotation: 42, scale: 1.08, ease: "none" },
                0,
              );
            }
          }

          const pointerCleanups: Array<() => void> = [];

          if (
            desktop &&
            conditions.finePointer &&
            cursor.current
          ) {
            const cursorElement = cursor.current;
            const moveX = gsap.quickTo(cursorElement, "x", {
              duration: 0.42,
              ease: "power3.out",
            });
            const moveY = gsap.quickTo(cursorElement, "y", {
              duration: 0.42,
              ease: "power3.out",
            });
            let cardFrame: number | null = null;
            let cardTarget: HTMLElement | null = null;
            let pointerTarget: Element | null = null;
            let pointerX = 0;
            let pointerY = 0;

            gsap.set(cursorElement, {
              autoAlpha: 0,
              xPercent: -50,
              yPercent: -50,
            });

            const onPointerEnter = () => {
              gsap.to(cursorElement, {
                autoAlpha: 1,
                scale: 1,
                duration: 0.28,
                overwrite: true,
              });
            };
            const onPointerMove = (event: PointerEvent) => {
              moveX(event.clientX);
              moveY(event.clientY);
              pointerTarget = event.target instanceof Element ? event.target : null;
              pointerX = event.clientX;
              pointerY = event.clientY;

              if (cardFrame !== null) return;
              cardFrame = window.requestAnimationFrame(() => {
                cardFrame = null;
                const nextTarget = pointerTarget?.closest<HTMLElement>(
                  "[data-motion-card]",
                ) ?? null;

                cardTarget = nextTarget;

                if (!cardTarget) return;
                const bounds = cardTarget.getBoundingClientRect();
                cardTarget.style.setProperty(
                  "--motion-pointer-x",
                  `${((pointerX - bounds.left) / bounds.width) * 100}%`,
                );
                cardTarget.style.setProperty(
                  "--motion-pointer-y",
                  `${((pointerY - bounds.top) / bounds.height) * 100}%`,
                );
              });
            };
            const onPointerLeave = () => {
              if (cardFrame !== null) {
                window.cancelAnimationFrame(cardFrame);
                cardFrame = null;
              }
              cardTarget = null;
              gsap.to(cursorElement, {
                autoAlpha: 0,
                scale: 0.72,
                duration: 0.24,
                overwrite: true,
              });
            };
            scope.addEventListener("pointerenter", onPointerEnter);
            scope.addEventListener("pointermove", onPointerMove);
            scope.addEventListener("pointerleave", onPointerLeave);

            pointerCleanups.push(() => {
              if (cardFrame !== null) window.cancelAnimationFrame(cardFrame);
              scope.removeEventListener("pointerenter", onPointerEnter);
              scope.removeEventListener("pointermove", onPointerMove);
              scope.removeEventListener("pointerleave", onPointerLeave);
              gsap.killTweensOf(cursorElement);
            });
          }

          return () => {
            pointerCleanups.forEach((cleanup) => cleanup());
            delete scope.dataset.homeMotion;
          };
        },
      );

      return () => media.revert();
    },
    { scope: root },
  );

  return (
    <section ref={root} className="home-v2">
      <div ref={motionUi} className="home-motion-ui" aria-hidden="true">
        <div className="home-scroll-progress">
          <span>SCROLL</span>
          <i>
            <b ref={progress} />
          </i>
          <em>LIGHT</em>
        </div>
        <div ref={cursor} className="home-light-cursor">
          <i />
          <span />
        </div>
      </div>
      {children}
    </section>
  );
}
