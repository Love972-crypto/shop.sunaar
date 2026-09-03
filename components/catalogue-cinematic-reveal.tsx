"use client";

import type { PointerEvent as ReactPointerEvent } from "react";
import { useEffect, useRef } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUpRight } from "lucide-react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import type { Product } from "@/lib/catalog-model";
import { formatINR } from "@/lib/catalog-model";

if (typeof window !== "undefined") {
  gsap.registerPlugin(ScrollTrigger, useGSAP);
}

type CatalogueCinematicRevealProps = {
  product: Product;
  collectionName: string;
  collectionNumber: number;
  related: Product[];
};

// Scroll-mask and progressive product-story architecture adapted from
// 21st.dev component 17441, rebuilt for Sunaar without extra dependencies.
export function CatalogueCinematicReveal({
  product,
  collectionName,
  collectionNumber,
  related,
}: CatalogueCinematicRevealProps) {
  const root = useRef<HTMLElement>(null);
  const mediaFrame = useRef<HTMLDivElement>(null);
  const colourLayer = useRef<HTMLDivElement>(null);
  const progress = useRef<HTMLSpanElement>(null);
  const lightGlow = useRef<HTMLElement>(null);
  const lightFrame = useRef<number | null>(null);
  const lightPosition = useRef({ x: 0, y: 0 });

  useEffect(() => {
    return () => {
      if (lightFrame.current !== null) {
        window.cancelAnimationFrame(lightFrame.current);
      }
    };
  }, []);

  useGSAP(
    () => {
      const scope = root.current;
      if (!scope) return;

      const media = gsap.matchMedia();

      media.add(
        {
          motion: "(prefers-reduced-motion: no-preference)",
          desktop: "(min-width: 821px) and (min-height: 641px)",
        },
        (context) => {
          const conditions = context.conditions as {
            motion?: boolean;
            desktop?: boolean;
          };

          if (!conditions.motion) return;

          const desktop = Boolean(conditions.desktop);
          const steps = gsap.utils.toArray<HTMLElement>(
            "[data-catalogue-cinematic-step]",
            scope,
          );
          const baseModel = scope.querySelector<HTMLElement>(
            ".catalogue-cinematic-reveal__base-model",
          );
          const colourModel = scope.querySelector<HTMLElement>(
            ".catalogue-cinematic-reveal__colour-model",
          );
          const orbit = scope.querySelector<HTMLElement>(
            ".catalogue-cinematic-reveal__orbit",
          );
          const ghostWord = scope.querySelector<HTMLElement>(
            ".catalogue-cinematic-reveal__ghost",
          );

          scope.dataset.motionReady = "true";

          const timeline = gsap.timeline({
            scrollTrigger: {
              trigger: scope,
              start: desktop ? "top top" : "top 88%",
              end: desktop ? "bottom bottom" : "bottom 24%",
              scrub: desktop ? 0.72 : 0.48,
              invalidateOnRefresh: true,
            },
            defaults: { ease: "none" },
          });

          if (colourLayer.current) {
            if (desktop) {
              timeline.fromTo(
                colourLayer.current,
                { clipPath: "inset(0 0 100% 0)" },
                { clipPath: "inset(0 0% 0% 0)" },
                0,
              );
            } else {
              gsap.set(colourLayer.current, { clipPath: "inset(0)" });
            }
          }

          if (mediaFrame.current) {
            timeline.fromTo(
              mediaFrame.current,
              {
                scale: desktop ? 0.955 : 0.985,
                rotation: desktop ? -0.65 : -0.2,
                yPercent: desktop ? 2 : 0,
              },
              {
                scale: 1,
                rotation: desktop ? 0.35 : 0.15,
                yPercent: desktop ? -1.5 : -1,
              },
              0,
            );
          }

          if (baseModel && colourModel) {
            timeline
              .fromTo(
                baseModel,
                { xPercent: -1.6, scale: 1.025 },
                { xPercent: 1.3, scale: 1 },
                0,
              )
              .fromTo(
                colourModel,
                { xPercent: 1.2, scale: 1.025 },
                { xPercent: -0.8, scale: 1 },
                0,
              );
          }

          steps.forEach((step, index) => {
            timeline.fromTo(
              step,
              {
                autoAlpha: index === 0 ? 0.5 : 0,
                y: (desktop ? 42 : 24) + index * 3,
              },
              {
                autoAlpha: 1,
                y: 0,
                duration: desktop ? 0.22 : 0.28,
                ease: "power3.out",
              },
              0.08 + index * 0.13,
            );
          });

          if (progress.current) {
            timeline.fromTo(
              progress.current,
              { scaleX: 0, transformOrigin: "0% 50%" },
              { scaleX: 1 },
              0,
            );
          }

          if (orbit) {
            timeline.fromTo(
              orbit,
              { rotation: -28, scale: 0.9 },
              { rotation: 36, scale: 1.08 },
              0,
            );
          }

          if (ghostWord) {
            timeline.fromTo(
              ghostWord,
              { xPercent: 9 },
              { xPercent: -11 },
              0,
            );
          }

          return () => {
            delete scope.dataset.motionReady;
          };
        },
      );

      return () => media.revert();
    },
    { scope: root },
  );

  const moveLight = (event: ReactPointerEvent<HTMLElement>) => {
    if (
      event.pointerType === "touch" ||
      !window.matchMedia(
        "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)",
      ).matches
    ) {
      return;
    }

    lightPosition.current = { x: event.clientX, y: event.clientY };
    if (lightFrame.current !== null) return;

    lightFrame.current = window.requestAnimationFrame(() => {
      lightFrame.current = null;
      const element = root.current;
      const glow = lightGlow.current;
      if (!element || !glow) return;

      const { x, y } = lightPosition.current;
      const bounds = glow.offsetParent instanceof HTMLElement
        ? glow.offsetParent.getBoundingClientRect()
        : { left: 0, top: 0 };
      glow.style.transform = `translate3d(${(x - bounds.left).toFixed(1)}px, ${(y - bounds.top).toFixed(1)}px, 0) translate3d(-50%, -50%, 0)`;
    });
  };

  const releaseLight = () => {
    if (lightFrame.current !== null) {
      window.cancelAnimationFrame(lightFrame.current);
      lightFrame.current = null;
    }
    lightGlow.current?.style.removeProperty("transform");
  };

  const visibleRelated = related
    .filter((item) => item.id !== product.id)
    .slice(0, 3);

  return (
    <section
      ref={root}
      className="catalogue-cinematic-reveal"
      data-header-theme="dark"
      aria-labelledby={`catalogue-cinematic-${product.id}`}
      onPointerLeave={releaseLight}
      onPointerMove={moveLight}
    >
      <div className="catalogue-cinematic-reveal__sticky">
        <i
          ref={lightGlow}
          className="catalogue-cinematic-reveal__light"
          aria-hidden="true"
        />
        <p className="catalogue-cinematic-reveal__ghost" aria-hidden="true">
          {collectionName}
        </p>
        <i className="catalogue-cinematic-reveal__orbit" aria-hidden="true" />
        <i className="catalogue-cinematic-reveal__thread" aria-hidden="true" />

        <div className="catalogue-cinematic-reveal__header">
          <span>SUNAAR / Collection study</span>
          <span>{String(collectionNumber).padStart(2, "0")} / In detail</span>
        </div>

        <div className="catalogue-cinematic-reveal__layout">
          <div ref={mediaFrame} className="catalogue-cinematic-reveal__media">
            <img
              className="catalogue-cinematic-reveal__base-model"
              src={product.image}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
            />
            <div
              ref={colourLayer}
              className="catalogue-cinematic-reveal__colour-layer"
            >
              <img
                className="catalogue-cinematic-reveal__colour-model"
                src={product.image}
                alt={`Full piece view of ${product.name}`}
                loading="lazy"
                decoding="async"
              />
            </div>
            <span className="catalogue-cinematic-reveal__media-index" aria-hidden="true">
              <b>{product.id.replace("sun-", "")}</b>
              <i />
              <em>FULL PIECE</em>
            </span>
          </div>

          <div className="catalogue-cinematic-reveal__copy">
            <p
              className="catalogue-cinematic-reveal__eyebrow"
              data-catalogue-cinematic-step
            >
              {product.categoryLabel} / Featured piece
            </p>
            <h2
              id={`catalogue-cinematic-${product.id}`}
              data-catalogue-cinematic-step
            >
              {product.name}
            </h2>
            <div
              className="catalogue-cinematic-reveal__price"
              data-catalogue-cinematic-step
            >
              <span>{formatINR(product.price)}</span>
              <span>Demo price</span>
            </div>
            <p
              className="catalogue-cinematic-reveal__description"
              data-catalogue-cinematic-step
            >
              {product.description}
            </p>
            <dl
              className="catalogue-cinematic-reveal__facts"
              data-catalogue-cinematic-step
            >
              <div>
                <dt>Metal / purity</dt>
                <dd>{product.metal} / {product.purity}</dd>
              </div>
              <div>
                <dt>Stone / certification</dt>
                <dd>{product.stoneType} / Showroom confirmation</dd>
              </div>
            </dl>
            <Link
              className="catalogue-cinematic-reveal__action"
              href={`/product/${product.slug}`}
              data-catalogue-cinematic-step
            >
              View demo piece
              <ArrowUpRight aria-hidden="true" size={15} strokeWidth={1.5} />
            </Link>
          </div>
        </div>

        <div className="catalogue-cinematic-reveal__footer">
          <span className="catalogue-cinematic-reveal__scroll-cue">
            <ArrowDown aria-hidden="true" size={13} strokeWidth={1.5} />
            Scroll to reveal detail
          </span>
          <nav aria-label={`More from ${collectionName}`}>
            {visibleRelated.map((item, index) => (
              <Link href={`/product/${item.slug}`} key={item.id}>
                <span>{String(index + 2).padStart(2, "0")}</span>
                {item.name}
              </Link>
            ))}
          </nav>
          <i className="catalogue-cinematic-reveal__progress" aria-hidden="true">
            <span ref={progress} />
          </i>
        </div>
      </div>
    </section>
  );
}
