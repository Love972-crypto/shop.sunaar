"use client";

import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import {
  HERO_FLOW_CRITICAL_ERROR_EVENT,
  HERO_FLOW_CRITICAL_READY_EVENT,
  HERO_FLOW_FRAME_COUNT,
  HERO_FLOW_FRAMES_PER_CHAPTER,
  heroFlowFramePath,
  heroFlowFrameSource,
} from "@/lib/hero-flow";
import {
  HERO_AUTOPLAY_DURATION_SECONDS,
  HERO_AUTOPLAY_SESSION_KEY,
  HERO_AUTOPLAY_TOP_THRESHOLD_PX,
  heroAutoplayCueAtProgress,
  heroAutoplayLogicalFrameAtProgress,
  heroAutoplayStaticReason,
  heroAutoplayTimeToProgress,
  type HeroAutoplayCue,
  type HeroAutoplayPlaybackState,
} from "@/lib/hero-autoplay";

if (typeof window !== "undefined") {
  gsap.registerPlugin(ScrollTrigger, useGSAP);
  ScrollTrigger.config({ ignoreMobileResize: true });
}

const frames = [
  {
    key: "thread",
    desktop: "/images/sunaar/flow-frames/hero-desktop-step-01-v4.webp",
    mobile: "/images/sunaar/flow-frames/hero-mobile-step-01-v4.webp",
  },
  {
    key: "needle",
    desktop: "/images/sunaar/flow-frames/hero-desktop-step-02-v4.webp",
    mobile: "/images/sunaar/flow-frames/hero-mobile-step-02-v4.webp",
  },
  {
    key: "stitch",
    desktop: "/images/sunaar/flow-frames/hero-desktop-step-03-v4.webp",
    mobile: "/images/sunaar/flow-frames/hero-mobile-step-03-v4.webp",
  },
  {
    key: "drape",
    desktop: "/images/sunaar/flow-frames/hero-desktop-step-04-v4.webp",
    mobile: "/images/sunaar/flow-frames/hero-mobile-step-04-v4.webp",
  },
  {
    key: "reveal",
    desktop: "/images/sunaar/flow-frames/hero-desktop-step-05-v4.webp",
    mobile: "/images/sunaar/flow-frames/hero-mobile-step-05-v4.webp",
  },
] as const;

const HERO_AUTOPLAY_MEDIA_ROOT = "/videos/sunaar-hero-v3";
const HERO_AUTOPLAY_DESKTOP_MEDIA =
  "/videos/sunaar-hero-v5/hero-cinema-studio-sharp-profile-v2.mp4";
const HERO_AUTOPLAY_DESKTOP_POSTER =
  "/images/sunaar/flow-hero-inputs-v1/sunaar-talwarsons-first-frame-sharp-profile-v2.png";
const HERO_AUTOPLAY_DESKTOP_DURATION_SECONDS = 193 / 24;
const HERO_AUTOPLAY_READY_TIMEOUT_MS = 3_000;
const HERO_HANDOFF_TIMEOUT_MS = 4_000;
const HERO_SCROLL_READY_EVENT = "sunaar:hero-scroll-frame-ready";

type HeroAutoplayActions = {
  pause: () => void;
  play: () => void;
  replay: () => void;
  skip: () => void;
};

type FrameCallbackVideo = HTMLVideoElement & {
  cancelVideoFrameCallback?: (handle: number) => void;
  requestVideoFrameCallback?: (
    callback: (now: DOMHighResTimeStamp) => void,
  ) => number;
};

const noopAutoplayActions: HeroAutoplayActions = {
  pause: () => undefined,
  play: () => undefined,
  replay: () => undefined,
  skip: () => undefined,
};

export function ThreadRevealHero() {
  const root = useRef<HTMLElement>(null);
  const sticky = useRef<HTMLDivElement>(null);
  const flowCanvas = useRef<HTMLCanvasElement>(null);
  const autoplayVideo = useRef<HTMLVideoElement>(null);
  const primaryHeroControl = useRef<HTMLButtonElement>(null);
  const flowFrameDrawer = useRef<(index: number) => void>(() => undefined);
  const flowCurrentFrame = useRef(0);
  const flowHandoffReady = useRef<() => void>(() => undefined);
  const flowHandoffError = useRef<() => void>(() => undefined);
  const masterTimeline = useRef<gsap.core.Timeline | null>(null);
  const masterScrollTrigger = useRef<ScrollTrigger | null>(null);
  const autoplayActions = useRef<HeroAutoplayActions>(noopAutoplayActions);
  const autoplayProgress = useRef(0);
  const playbackRef = useRef<HeroAutoplayPlaybackState>("preparing");
  const cueRef = useRef<HeroAutoplayCue>("opening");
  const [playback, setPlayback] =
    useState<HeroAutoplayPlaybackState>("preparing");
  const [cue, setCue] = useState<HeroAutoplayCue>("opening");
  const [legacySequenceEnabled, setLegacySequenceEnabled] = useState(false);

  useEffect(() => {
    let firstFrame: number | null = null;
    let secondFrame: number | null = null;
    let updateFrame: number | null = null;
    let orientationTimer: number | null = null;
    let cancelled = false;

    const refresh = () => {
      if (!cancelled) ScrollTrigger.refresh(true);
    };
    const scheduleRefresh = () => {
      if (firstFrame !== null) window.cancelAnimationFrame(firstFrame);
      if (secondFrame !== null) window.cancelAnimationFrame(secondFrame);

      firstFrame = window.requestAnimationFrame(() => {
        secondFrame = window.requestAnimationFrame(refresh);
      });
    };
    const handleOrientationChange = () => {
      if (orientationTimer !== null) window.clearTimeout(orientationTimer);
      orientationTimer = window.setTimeout(scheduleRefresh, 280);
    };
    const scheduleProgressUpdate = () => {
      if (updateFrame !== null) return;
      updateFrame = window.requestAnimationFrame(() => {
        updateFrame = null;
        ScrollTrigger.update();
      });
    };

    scheduleRefresh();
    document.fonts?.ready.then(scheduleRefresh).catch(() => undefined);
    window.addEventListener("load", scheduleRefresh);
    window.addEventListener("pageshow", scheduleRefresh);
    window.addEventListener("orientationchange", handleOrientationChange);
    // ScrollTrigger already owns the native scroll stream. A single touch-end
    // catch-up is enough for Safari momentum without duplicating every update.
    window.addEventListener("touchend", scheduleProgressUpdate, { passive: true });

    return () => {
      cancelled = true;
      if (firstFrame !== null) window.cancelAnimationFrame(firstFrame);
      if (secondFrame !== null) window.cancelAnimationFrame(secondFrame);
      if (updateFrame !== null) window.cancelAnimationFrame(updateFrame);
      if (orientationTimer !== null) window.clearTimeout(orientationTimer);
      window.removeEventListener("load", scheduleRefresh);
      window.removeEventListener("pageshow", scheduleRefresh);
      window.removeEventListener("orientationchange", handleOrientationChange);
      window.removeEventListener("touchend", scheduleProgressUpdate);
    };
  }, []);

  useEffect(() => {
    const canvas = flowCanvas.current;
    const section = root.current;
    const sequenceMotion = window.matchMedia(
      "(min-height: 540px) and (prefers-reduced-motion: no-preference)",
    );
    const reducedTransparency = window.matchMedia(
      "(prefers-reduced-transparency: reduce)",
    );
    const connection = (
      navigator as Navigator & {
        connection?: { effectiveType?: string; saveData?: boolean };
      }
    ).connection;
    const slowConnection = ["slow-2g", "2g"].includes(
      connection?.effectiveType ?? "",
    );

    if (
      !legacySequenceEnabled ||
      !canvas ||
      !section ||
      !sequenceMotion.matches ||
      reducedTransparency.matches ||
      connection?.saveData ||
      slowConnection
    ) {
      return;
    }

    const compact = window.matchMedia("(max-width: 820px)").matches;
    const portrait = window.matchMedia("(orientation: portrait)").matches;
    const decodedFrameLimit = compact ? 10 : 20;
    const preloadRadius = compact ? 3 : 5;
    const concurrentLoadLimit = compact ? 2 : 4;
    const loadedFrames: Array<HTMLImageElement | undefined> = new Array(
      HERO_FLOW_FRAME_COUNT,
    );
    const frameUse = new Array<number>(HERO_FLOW_FRAME_COUNT).fill(0);
    const loadingFrames = new Set<number>();
    const queuedFrames = new Set<number>();
    const failedFrames = new Set<number>();
    let frameQueue: number[] = [];
    let activeLoads = 0;
    let disposed = false;
    let drawFrameRequest: number | null = null;
    let resizeFrameRequest: number | null = null;
    let pendingFrame = 0;
    let useCounter = 0;
    let handoffReady = false;

    const isLoaded = (
      image: HTMLImageElement | undefined,
    ): image is HTMLImageElement =>
      Boolean(image?.complete && image.naturalWidth > 0);

    const signalHandoffReady = () => {
      if (handoffReady || disposed) return;
      const target = flowCurrentFrame.current;
      const floor = Math.floor(target);
      const ceil = Math.ceil(target);
      if (!isLoaded(loadedFrames[floor]) && !isLoaded(loadedFrames[ceil])) {
        return;
      }

      handoffReady = true;
      section.setAttribute("data-flow-sequence-ready", "true");
      flowFrameDrawer.current(target);
      window.requestAnimationFrame(() => {
        if (disposed) return;
        section.dispatchEvent(
          new CustomEvent(HERO_SCROLL_READY_EVENT, { bubbles: true }),
        );
        flowHandoffReady.current();
      });
    };

    const prepareContext = () => {
      // The 720p Flow source contains the real detail. A bounded backing store
      // keeps that detail crisp without manufacturing empty pixels or exhausting
      // iPhone memory at DPR 3.
      const pixelRatio = Math.min(
        window.devicePixelRatio || 1,
        compact ? 1.15 : 1.25,
      );
      const width = Math.max(1, Math.round(canvas.clientWidth * pixelRatio));
      const height = Math.max(1, Math.round(canvas.clientHeight * pixelRatio));

      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }

      const context = canvas.getContext("2d", { alpha: false });
      if (!context) return null;
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      canvas.dataset.flowPixelRatio = pixelRatio.toFixed(2);
      return { context, height, width };
    };

    const drawCover = (
      context: CanvasRenderingContext2D,
      image: HTMLImageElement,
      index: number,
      width: number,
      height: number,
      alpha = 1,
    ) => {
      const chapter = Math.floor(index / HERO_FLOW_FRAMES_PER_CHAPTER);
      // The wide Flow masters remain untouched. On a portrait viewport we
      // art-direct the crop toward the embroidery/model instead of chopping
      // the subject with a generic 50/50 cover crop.
      let focalX = 0.5;
      if (portrait && compact) {
        if (index >= 84 && index <= 108) {
          focalX = 0.5 + ((index - 84) / 24) * 0.19;
        } else if (index > 108 && index < 180) {
          focalX = 0.69;
        } else if (index >= 180 && index <= 204) {
          focalX = 0.69 - ((index - 180) / 24) * 0.05;
        } else {
          focalX = [0.5, 0.69, 0.64][chapter] ?? 0.5;
        }
      }

      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const drawWidth = image.naturalWidth * scale;
      const drawHeight = image.naturalHeight * scale;
      const x = (width - drawWidth) * focalX;
      const y = (height - drawHeight) / 2;

      context.globalAlpha = alpha;
      context.drawImage(image, x, y, drawWidth, drawHeight);
      context.globalAlpha = 1;
    };

    const evictDecodedFrames = (protectedFrames: Set<number>) => {
      const decoded = loadedFrames
        .map((image, index) => ({ image, index, used: frameUse[index] }))
        .filter(
          (entry): entry is { image: HTMLImageElement; index: number; used: number } =>
            isLoaded(entry.image),
        );

      if (decoded.length <= decodedFrameLimit) return;
      decoded
        .filter(({ index }) => !protectedFrames.has(index))
        .sort((left, right) => left.used - right.used)
        .slice(0, decoded.length - decodedFrameLimit)
        .forEach(({ image, index }) => {
          image.onload = null;
          image.onerror = null;
          image.removeAttribute("src");
          loadedFrames[index] = undefined;
          frameUse[index] = 0;
        });
    };

    const pumpFrameQueue = () => {
      if (disposed) return;
      while (activeLoads < concurrentLoadLimit && frameQueue.length > 0) {
        const index = frameQueue.shift();
        if (index === undefined) return;
        queuedFrames.delete(index);
        if (
          loadedFrames[index] ||
          loadingFrames.has(index) ||
          failedFrames.has(index)
        ) {
          continue;
        }

        const image = new window.Image();
        image.decoding = "async";
        image.fetchPriority = index < 3 ? "high" : "auto";
        loadingFrames.add(index);
        activeLoads += 1;
        image.onload = () => {
          if (disposed) return;
          const finalize = () => {
            activeLoads = Math.max(0, activeLoads - 1);
            if (disposed) return;
            loadingFrames.delete(index);
            loadedFrames[index] = image;
            frameUse[index] = ++useCounter;
            const currentFloor = Math.floor(flowCurrentFrame.current);
            const currentCeil = Math.ceil(flowCurrentFrame.current);
            evictDecodedFrames(new Set([currentFloor, currentCeil]));
            if (Math.abs(index - flowCurrentFrame.current) <= 1) {
              flowFrameDrawer.current(flowCurrentFrame.current);
              signalHandoffReady();
            }
            pumpFrameQueue();
          };

          // `load` already gives drawImage a usable source. Explicitly decoding
          // every neighbour created avoidable main-thread pressure in WebKit.
          finalize();
        };
        image.onerror = () => {
          activeLoads = Math.max(0, activeLoads - 1);
          loadingFrames.delete(index);
          failedFrames.add(index);
          if (!disposed) {
            section.setAttribute("data-flow-sequence-error", String(index));
            const target = flowCurrentFrame.current;
            if (index === Math.floor(target) || index === Math.ceil(target)) {
              flowHandoffError.current();
            }
          }
          pumpFrameQueue();
        };
        image.src = heroFlowFramePath(index);
      }
    };

    const loadFrame = (index: number, priority = false) => {
      if (
        index < 0 ||
        index >= HERO_FLOW_FRAME_COUNT ||
        loadedFrames[index] ||
        loadingFrames.has(index) ||
        queuedFrames.has(index) ||
        failedFrames.has(index)
      ) {
        return;
      }

      queuedFrames.add(index);
      if (priority) frameQueue.unshift(index);
      else frameQueue.push(index);
      pumpFrameQueue();
    };

    const primeFrameWindow = (requestedIndex: number) => {
      const center = Math.round(requestedIndex);
      // Drop stale queued work after a momentum jump. In-flight requests finish,
      // while the current target and its neighbours become the next decode work.
      frameQueue = frameQueue.filter(
        (index) => index === 0 || Math.abs(index - center) <= preloadRadius * 2,
      );
      queuedFrames.clear();
      frameQueue.forEach((index) => queuedFrames.add(index));
      loadFrame(center, true);
      for (let distance = 1; distance <= preloadRadius; distance += 1) {
        loadFrame(center + distance);
        loadFrame(center - distance);
      }
    };

    const renderFrame = (requestedIndex: number) => {
      const requested = Math.max(
        0,
        Math.min(HERO_FLOW_FRAME_COUNT - 1, requestedIndex),
      );
      const lowerIndex = Math.floor(requested);
      const upperIndex = Math.ceil(requested);
      const lower = loadedFrames[lowerIndex];
      const upper = loadedFrames[upperIndex];
      const prepared = prepareContext();
      if (!prepared) return;
      const { context, height, width } = prepared;

      let firstImage = lower;
      let firstIndex = lowerIndex;
      if (!isLoaded(firstImage)) {
        for (let distance = 1; distance <= preloadRadius * 2; distance += 1) {
          const before = loadedFrames[lowerIndex - distance];
          const after = loadedFrames[lowerIndex + distance];
          if (isLoaded(before)) {
            firstImage = before;
            firstIndex = lowerIndex - distance;
            break;
          }
          if (isLoaded(after)) {
            firstImage = after;
            firstIndex = lowerIndex + distance;
            break;
          }
        }
      }

      if (!isLoaded(firstImage)) return;
      frameUse[firstIndex] = ++useCounter;
      context.clearRect(0, 0, width, height);
      drawCover(context, firstImage, firstIndex, width, height);

      const blend = requested - lowerIndex;
      if (
        upperIndex !== lowerIndex &&
        blend > 0 &&
        isLoaded(upper)
      ) {
        frameUse[upperIndex] = ++useCounter;
        drawCover(context, upper, upperIndex, width, height, blend);
      }

      canvas.dataset.flowFrame = requested.toFixed(2);
      canvas.dataset.flowDrawnFrame = String(firstIndex);
      const source = heroFlowFrameSource(firstIndex);
      canvas.dataset.flowSourceChapter = String(source.chapterIndex + 1);
      canvas.dataset.flowSourceFrame = String(source.sourceFrame);
      canvas.dataset.flowSmoothing = context.imageSmoothingQuality;
    };

    const drawFrame = (requestedIndex: number) => {
      const requested = Math.max(
        0,
        Math.min(HERO_FLOW_FRAME_COUNT - 1, requestedIndex),
      );
      flowCurrentFrame.current = requested;
      pendingFrame = requested;
      // Expose the scroll playhead independently from the last decoded image.
      // This keeps QA/telemetry truthful even while a target frame is decoding.
      canvas.dataset.flowFrame = requested.toFixed(2);
      primeFrameWindow(requested);

      if (drawFrameRequest !== null) return;
      drawFrameRequest = window.requestAnimationFrame(() => {
        drawFrameRequest = null;
        renderFrame(pendingFrame);
      });
    };

    flowFrameDrawer.current = drawFrame;
    section.setAttribute("data-flow-device", compact ? "compact" : "wide");
    section.setAttribute("data-flow-cache-limit", String(decodedFrameLimit));
    canvas.dataset.flowComposition = portrait && compact ? "portrait" : "wide";
    primeFrameWindow(flowCurrentFrame.current);

    const resizeObserver = new ResizeObserver(() => {
      if (resizeFrameRequest !== null) {
        window.cancelAnimationFrame(resizeFrameRequest);
      }
      resizeFrameRequest = window.requestAnimationFrame(() => {
        resizeFrameRequest = null;
        drawFrame(flowCurrentFrame.current);
      });
    });
    resizeObserver.observe(canvas);

    return () => {
      disposed = true;
      flowFrameDrawer.current = () => undefined;
      section.removeAttribute("data-flow-sequence-ready");
      section.removeAttribute("data-flow-sequence-error");
      section.removeAttribute("data-flow-device");
      section.removeAttribute("data-flow-cache-limit");
      resizeObserver.disconnect();
      if (drawFrameRequest !== null) window.cancelAnimationFrame(drawFrameRequest);
      if (resizeFrameRequest !== null) {
        window.cancelAnimationFrame(resizeFrameRequest);
      }
      loadedFrames.forEach((image) => {
        image?.removeAttribute("src");
      });
    };
  }, [legacySequenceEnabled]);

  useGSAP(
    () => {
      const media = gsap.matchMedia();

      media.add("(prefers-reduced-motion: no-preference)", () => {
        const coarse = window.matchMedia("(pointer: coarse)").matches;
        const compact = window.matchMedia("(max-width: 820px)").matches;
        const incomingScale = compact ? 1.12 : 1.18;
        const incomingInset = "inset(100% 0% 0% 0%)";
        const scrollDistance = () =>
          `+=${Math.max(
            1,
            (root.current?.offsetHeight ?? 0) -
              (sticky.current?.offsetHeight ?? window.innerHeight),
          )}`;

        root.current?.setAttribute("data-motion-ready", "true");
        gsap.set("[data-film-frame]:not([data-film-frame='thread'])", {
          autoAlpha: 0,
          scale: incomingScale,
          clipPath: incomingInset,
        });
        gsap.set("[data-film-copy]:not([data-film-copy='opening'])", {
          autoAlpha: 0,
          clipPath: incomingInset,
          y: 30,
        });
        gsap.set("[data-film-copy='opening']", {
          autoAlpha: 1,
          clipPath: "inset(0% 0% 0% 0%)",
          y: 0,
        });
        gsap.set("[data-thread-segment]", { scaleX: 0 });
        gsap.set("[data-film-index]:not([data-film-index='01'])", {
          autoAlpha: 0,
        });
        gsap.set("[data-film-index='01']", { autoAlpha: 1 });
        gsap.set("[data-film-sweep]", {
          xPercent: -135,
          autoAlpha: compact ? 0.22 : 0.34,
        });
        gsap.set("[data-flow-scrub]", {
          autoAlpha: 1,
          scale: compact ? 1.004 : 1.012,
          transformOrigin: "50% 50%",
        });
        gsap.set("[data-hero-autoplay-media]", { autoAlpha: 1 });

        const timeline = gsap.timeline({
          defaults: { ease: "none" },
          paused: true,
        });
        const flowPlayhead = { frame: 0 };

        timeline
          .fromTo(
            ".thread-film-frames",
            { scale: 1.045, xPercent: -1.4 },
            { scale: 1, xPercent: 1.4, duration: 1 },
            0,
          )
          .fromTo(
            ".thread-film-shade",
            { autoAlpha: 0.84 },
            { autoAlpha: 1, duration: 1 },
            0,
          )
          .fromTo(
            ".thread-film-grain",
            { rotation: 4.5, scale: 1 },
            { rotation: 9, scale: 1.035, duration: 1 },
            0,
          )
          .to(
            "[data-film-sweep]",
            { xPercent: 135, autoAlpha: compact ? 0.14 : 0.24, duration: 1 },
            0,
          )
          .to(
            flowPlayhead,
            {
              frame: HERO_FLOW_FRAMES_PER_CHAPTER - 1,
              duration: 0.3,
              onUpdate: () => flowFrameDrawer.current(flowPlayhead.frame),
            },
            0,
          )
          .to(
            flowPlayhead,
            {
              frame: HERO_FLOW_FRAMES_PER_CHAPTER * 2 - 1,
              duration: 0.3,
              onUpdate: () => flowFrameDrawer.current(flowPlayhead.frame),
            },
            0.3,
          )
          .to(
            flowPlayhead,
            {
              frame: HERO_FLOW_FRAME_COUNT - 1,
              duration: 0.3,
              onUpdate: () => flowFrameDrawer.current(flowPlayhead.frame),
            },
            0.6,
          )
          .to("[data-flow-scrub]", { scale: 1, duration: 0.9 }, 0)
          .to("[data-flow-scrub]", { autoAlpha: 0, duration: 0.04 }, 0.89);

        if (root.current?.dataset.heroLoop !== "true") {
          timeline.to(
            "[data-hero-autoplay-media]",
            { autoAlpha: 0, duration: 0.03 },
            0.89,
          );
        }

        const frameMoves = [
          { key: "thread", start: 0, duration: 0.3, scale: compact ? 1.13 : 1.2, x: -3, y: 1 },
          { key: "needle", start: 0.08, duration: 0.22, scale: compact ? 1.11 : 1.17, x: 3, y: -2 },
          { key: "stitch", start: 0.3, duration: 0.3, scale: compact ? 1.1 : 1.15, x: -3, y: 2 },
          { key: "drape", start: 0.6, duration: 0.3, scale: compact ? 1.07 : 1.11, x: 2, y: -1 },
          { key: "reveal", start: 0.9, duration: 0.1, scale: compact ? 1.04 : 1.07, x: -1, y: 1 },
        ] as const;

        frameMoves.forEach((move) => {
          gsap.set(
            `[data-film-frame='${move.key}'] .thread-film-picture--primary`,
            { scale: move.scale, xPercent: move.x, yPercent: move.y },
          );
          timeline.to(
            `[data-film-frame='${move.key}'] .thread-film-picture--primary`,
            {
              scale: 1.01,
              xPercent: move.x * -0.24,
              yPercent: move.y * -0.18,
              duration: move.duration,
            },
            move.start,
          );
        });

        const moments = [
          { at: 0.08, from: "thread", to: "needle", copy: "draw", index: "02" },
          { at: 0.3, from: "needle", to: "stitch", copy: "bind", index: "03" },
          { at: 0.6, from: "stitch", to: "drape", copy: "drape", index: "04" },
          { at: 0.9, from: "drape", to: "reveal", copy: "become", index: "05" },
        ] as const;

        timeline.to("[data-film-frame='thread']", { scale: 0.985, duration: 0.18 }, 0);
        moments.forEach((moment, index) => {
          const previousCopy = index === 0 ? "opening" : moments[index - 1].copy;
          const previousIndex = index === 0 ? "01" : moments[index - 1].index;

          timeline
            .to(
              `[data-film-frame='${moment.from}']`,
              { autoAlpha: 0, scale: 0.94, duration: 0.035 },
              moment.at,
            )
            .fromTo(
              `[data-film-frame='${moment.to}']`,
              {
                autoAlpha: 0,
                scale: incomingScale,
                clipPath: incomingInset,
              },
              {
                autoAlpha: 1,
                scale: 1,
                clipPath: "inset(0% 0% 0% 0%)",
                duration: 0.05,
              },
              moment.at,
            )
            .to(
              `[data-film-copy='${previousCopy}']`,
              {
                autoAlpha: 0,
                clipPath: "inset(0% 0% 100% 0%)",
                y: -24,
                duration: 0.02,
              },
              moment.at,
            )
            .fromTo(
              `[data-film-copy='${moment.copy}']`,
              {
                autoAlpha: 0,
                clipPath: "inset(100% 0% 0% 0%)",
                y: 30,
              },
              {
                autoAlpha: 1,
                clipPath: "inset(0% 0% 0% 0%)",
                y: 0,
                duration: 0.032,
              },
              moment.at + 0.008,
            )
            .to(
              `[data-film-index='${previousIndex}']`,
              { autoAlpha: 0, duration: 0.02 },
              moment.at,
            )
            .to(
              `[data-film-index='${moment.index}']`,
              { autoAlpha: 1, duration: 0.024 },
              moment.at + 0.008,
            )
            .to(
              `[data-thread-segment='${index + 1}']`,
              { scaleX: 1, duration: 0.055 },
              Math.max(0, moment.at - 0.028),
            );
        });
        timeline.to("[data-film-frame='reveal']", { scale: 1.01, duration: 0.1 }, 0.9);

        const trigger = ScrollTrigger.create({
          animation: timeline,
          trigger: root.current,
          start: "top top",
          end: scrollDistance,
          scrub: coarse ? 0.34 : 0.68,
          fastScrollEnd: false,
          invalidateOnRefresh: true,
          onUpdate: (self) => {
            if (playbackRef.current !== "scroll") return;
            const progress = self.progress;
            autoplayProgress.current = progress;
            root.current?.setAttribute(
              "data-autoplay-progress",
              progress.toFixed(4),
            );
            const nextCue = heroAutoplayCueAtProgress(progress);
            if (nextCue !== cueRef.current) {
              cueRef.current = nextCue;
              setCue(nextCue);
            }
            if (progress >= 0.985) {
              root.current?.setAttribute("data-flow-complete", "true");
            } else {
              root.current?.removeAttribute("data-flow-complete");
            }
          },
        });
        trigger.disable(false, false);
        masterTimeline.current = timeline;
        masterScrollTrigger.current = trigger;
        timeline.progress(autoplayProgress.current, false);

        return () => {
          trigger.kill(false);
          timeline.kill();
          masterTimeline.current = null;
          masterScrollTrigger.current = null;
          root.current?.removeAttribute("data-motion-ready");
          root.current?.removeAttribute("data-flow-complete");
        };
      });

      return () => media.revert();
    },
    { scope: root },
  );

  useEffect(() => {
    const section = root.current;
    const video = autoplayVideo.current as FrameCallbackVideo | null;
    if (!section || !video) return;

    const sources = Array.from(video.querySelectorAll<HTMLSourceElement>("source[data-src]"));
    const activeSources = sources.filter(
      (source) => !source.media || window.matchMedia(source.media).matches,
    );
    const declaredMediaDuration = Number.parseFloat(
      activeSources[0]?.dataset.durationSeconds ?? "",
    );
    const expectedMediaDurationSeconds =
      Number.isFinite(declaredMediaDuration) && declaredMediaDuration > 0
        ? declaredMediaDuration
        : HERO_AUTOPLAY_DURATION_SECONDS;
    const connection = (
      navigator as Navigator & {
        connection?: { effectiveType?: string; saveData?: boolean };
      }
    ).connection;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const reducedTransparency = window.matchMedia(
      "(prefers-reduced-transparency: reduce)",
    );
    const forcedColors = window.matchMedia("(forced-colors: active)");
    const shortLandscape = window.matchMedia(
      "(max-height: 600px) and (orientation: landscape)",
    );
    const staticReason = heroAutoplayStaticReason({
      effectiveType: connection?.effectiveType,
      forcedColors: forcedColors.matches,
      prefersReducedMotion: reducedMotion.matches,
      prefersReducedTransparency: reducedTransparency.matches,
      saveData: Boolean(connection?.saveData),
      shortLandscape: shortLandscape.matches,
    });
    const navigation = performance.getEntriesByType(
      "navigation",
    )[0] as PerformanceNavigationTiming | undefined;
    let sessionPlayed = false;
    try {
      sessionPlayed =
        window.sessionStorage.getItem(HERO_AUTOPLAY_SESSION_KEY) === "1";
    } catch {
      // Storage can be denied in a private context; the bounded runtime still works.
    }

    let disposed = false;
    let mediaRequested = false;
    let mediaReady = false;
    let readinessExpired = false;
    let manualPlayRequested = false;
    let userPaused = false;
    let autoPaused = false;
    let handoffPending = false;
    let handoffTimeout: number | null = null;
    let readinessTimeout: number | null = null;
    let sourceFailures = 0;
    let frameCallback: number | null = null;
    let animationFrame: number | null = null;
    let mediaClockWatchdog: number | null = null;
    let lastMediaClockSample = performance.now();
    let touchStartY: number | null = null;
    let pendingHandoff:
      | { delta: number; progress: number }
      | null = null;
    const preludeStates = ["active", "full", "short", "leaving"];
    let preludeReady = !preludeStates.includes(
      document.documentElement.dataset.brandPreludeState ?? "",
    );

    const setPlaybackState = (next: HeroAutoplayPlaybackState) => {
      if (disposed) return;
      playbackRef.current = next;
      section.dataset.heroPlayback = next;
      setPlayback(next);
    };

    const setProgress = (progress: number) => {
      const nextProgress = Math.max(0, Math.min(1, progress));
      autoplayProgress.current = nextProgress;
      section.dataset.autoplayProgress = nextProgress.toFixed(4);
      masterTimeline.current?.progress(nextProgress, false);
      const nextCue = heroAutoplayCueAtProgress(nextProgress);
      section.dataset.heroCue = nextCue;
      if (nextCue !== cueRef.current) {
        cueRef.current = nextCue;
        setCue(nextCue);
        section.dispatchEvent(
          new CustomEvent("sunaar:hero-cue-change", {
            bubbles: true,
            detail: {
              cue: nextCue,
              mediaTime: video.currentTime,
              progress: nextProgress,
            },
          }),
        );
      }
    };

    const rememberPlayback = () => {
      try {
        window.sessionStorage.setItem(HERO_AUTOPLAY_SESSION_KEY, "1");
      } catch {
        // Session-only replay policy degrades safely when storage is denied.
      }
    };

    const cancelFrameSync = () => {
      if (frameCallback !== null && video.cancelVideoFrameCallback) {
        video.cancelVideoFrameCallback(frameCallback);
      }
      if (animationFrame !== null) {
        window.cancelAnimationFrame(animationFrame);
      }
      if (mediaClockWatchdog !== null) {
        window.clearInterval(mediaClockWatchdog);
      }
      frameCallback = null;
      animationFrame = null;
      mediaClockWatchdog = null;
    };

    const syncToMedia = () => {
      if (disposed) return;
      lastMediaClockSample = performance.now();
      const mediaDuration =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : expectedMediaDurationSeconds;
      setProgress(
        video.loop
          ? Math.max(0, Math.min(1, video.currentTime / mediaDuration))
          : heroAutoplayTimeToProgress(video.currentTime),
      );
    };

    const scheduleFrameSync = () => {
      cancelFrameSync();
      // WebKit can expose requestVideoFrameCallback yet deliver it too slowly
      // while the tab is under capture/trace pressure. A tiny rAF watchdog
      // samples the same media clock, keeping copy/index drift well below the
      // 150ms contract without inventing a second timeline.
      const animationTick = () => {
        animationFrame = null;
        syncToMedia();
        if (!video.paused && !video.ended) {
          animationFrame = window.requestAnimationFrame(animationTick);
        }
      };
      animationFrame = window.requestAnimationFrame(animationTick);

      if (video.requestVideoFrameCallback) {
        const videoFrameTick = () => {
          frameCallback = null;
          syncToMedia();
          if (!video.paused && !video.ended) {
            frameCallback = video.requestVideoFrameCallback?.(videoFrameTick) ?? null;
          }
        };
        frameCallback = video.requestVideoFrameCallback(videoFrameTick);
      }

      // Safari can temporarily defer both frame callbacks when a visually
      // identical held frame is being recorded or composited. This watchdog
      // never advances its own clock; it only samples video.currentTime when
      // the presentation callbacks have been quiet, preserving pause/buffer
      // synchronization while keeping chapter copy within its cue budget.
      mediaClockWatchdog = window.setInterval(() => {
        if (
          !video.paused &&
          !video.ended &&
          performance.now() - lastMediaClockSample >= 50
        ) {
          syncToMedia();
        }
      }, 50);
    };

    const disableScrollScrub = () => {
      masterScrollTrigger.current?.disable(false, false);
    };

    const settleFinal = (
      state: Extract<HeroAutoplayPlaybackState, "complete" | "static" | "error">,
    ) => {
      cancelFrameSync();
      if (readinessTimeout !== null) window.clearTimeout(readinessTimeout);
      readinessTimeout = null;
      video.pause();
      disableScrollScrub();
      setLegacySequenceEnabled(false);
      section.removeAttribute("data-handoff-pending");
      section.removeAttribute("data-handoff-ready");
      section.setAttribute("data-flow-complete", "true");
      setProgress(1);
      setPlaybackState(state);
    };

    const completeAutoplay = () => {
      rememberPlayback();
      settleFinal("complete");
    };

    const signalMediaReady = () => {
      if (section.dataset.flowCriticalReady === "true") return;
      section.dataset.flowCriticalReady = "true";
      section.dispatchEvent(
        new CustomEvent(HERO_FLOW_CRITICAL_READY_EVENT, {
          bubbles: true,
          detail: { count: 1, media: "autoplay" },
        }),
      );
    };

    const signalMediaError = (reason: string) => {
      section.dataset.heroMediaError = reason;
      section.dispatchEvent(
        new CustomEvent(HERO_FLOW_CRITICAL_ERROR_EVENT, {
          bubbles: true,
          detail: { reason },
        }),
      );
    };

    const startPlayback = async () => {
      const explicitPlay = manualPlayRequested;
      if (
        disposed ||
        (!mediaReady && !explicitPlay) ||
        !preludeReady ||
        document.visibilityState !== "visible" ||
        (!explicitPlay && readinessExpired)
      ) {
        return;
      }

      manualPlayRequested = false;
      userPaused = false;
      autoPaused = false;
      section.removeAttribute("data-hero-buffering");
      rememberPlayback();
      try {
        video.muted = true;
        await video.play();
        if (disposed) return;
        setPlaybackState("autoplay");
        scheduleFrameSync();
      } catch {
        if (disposed) return;
        cancelFrameSync();
        setPlaybackState("blocked");
        section.dataset.heroMediaError = "autoplay-rejected";
      }
    };

    const maybeStartPlayback = () => {
      if (
        playbackRef.current === "preparing" ||
        (playbackRef.current === "blocked" && manualPlayRequested)
      ) {
        void startPlayback();
      }
    };

    const requestMedia = () => {
      if (mediaRequested || disposed || staticReason) return;
      mediaRequested = true;
      readinessExpired = false;
      section.dataset.heroMediaRequested = "true";
      const compactPortrait = window.matchMedia(
        "(max-width: 820px) and (orientation: portrait)",
      ).matches;
      video.poster = compactPortrait
        ? frames[0].mobile
        : HERO_AUTOPLAY_DESKTOP_POSTER;
      sources.forEach((source) => {
        const value = source.dataset.src;
        if (value) source.src = value;
      });
      video.load();
      readinessTimeout = window.setTimeout(() => {
        if (disposed || mediaReady) return;
        readinessExpired = true;
        setPlaybackState("blocked");
        signalMediaError("readiness-timeout");
      }, HERO_AUTOPLAY_READY_TIMEOUT_MS);
    };

    const enableScrollAtHandoff = () => {
      if (disposed || !pendingHandoff) return;
      const { delta, progress } = pendingHandoff;
      pendingHandoff = null;
      if (handoffTimeout !== null) window.clearTimeout(handoffTimeout);
      handoffTimeout = null;
      section.removeAttribute("data-handoff-pending");
      const trigger = masterScrollTrigger.current;
      if (!trigger) {
        settleFinal("error");
        return;
      }

      // Map against the actual sticky geometry, not a disabled trigger's
      // cached range. This is stable across mobile address-bar and font shifts.
      const sectionTop = section.getBoundingClientRect().top + window.scrollY;
      const travel = Math.max(
        1,
        section.offsetHeight - (sticky.current?.offsetHeight ?? window.innerHeight),
      );
      const target = sectionTop + progress * travel;
      const previousRootScrollBehavior =
        document.documentElement.style.scrollBehavior;
      const previousBodyScrollBehavior = document.body.style.scrollBehavior;
      document.documentElement.style.scrollBehavior = "auto";
      document.body.style.scrollBehavior = "auto";
      trigger.enable(false, true);
      window.scrollTo({ behavior: "auto", top: target });
      trigger.update();
      trigger.getTween()?.progress(1);
      // Refreshing a formerly disabled trigger may briefly sample scroll zero.
      // Restore the decoded handoff point before the video is allowed to fade.
      setProgress(progress);
      flowCurrentFrame.current = heroAutoplayLogicalFrameAtProgress(progress);
      flowFrameDrawer.current(flowCurrentFrame.current);
      section.setAttribute("data-handoff-ready", "true");
      setPlaybackState("scroll");
      window.requestAnimationFrame(() => {
        if (disposed || playbackRef.current !== "scroll") {
          document.documentElement.style.scrollBehavior =
            previousRootScrollBehavior;
          document.body.style.scrollBehavior = previousBodyScrollBehavior;
          return;
        }
        const boundedDelta = Math.max(
          -window.innerHeight * 0.08,
          Math.min(window.innerHeight * 0.08, delta),
        );
        window.scrollTo({
          behavior: "auto",
          top: Math.max(0, target + boundedDelta),
        });
        ScrollTrigger.update();
        trigger.getTween()?.progress(1);
        const physicalProgress = Math.max(
          0,
          Math.min(1, (window.scrollY - sectionTop) / travel),
        );
        setProgress(physicalProgress);
        flowCurrentFrame.current =
          heroAutoplayLogicalFrameAtProgress(physicalProgress);
        flowFrameDrawer.current(flowCurrentFrame.current);
        window.requestAnimationFrame(() => {
          document.documentElement.style.scrollBehavior =
            previousRootScrollBehavior;
          document.body.style.scrollBehavior = previousBodyScrollBehavior;
        });
      });
    };

    const beginScrollHandoff = (delta: number) => {
      if (
        disposed ||
        handoffPending ||
        !preludeReady ||
        ["scroll", "complete", "static", "error"].includes(
          playbackRef.current,
        )
      ) {
        return;
      }

      handoffPending = true;
      rememberPlayback();
      cancelFrameSync();
      video.pause();
      const progress = video.readyState > 0
        ? heroAutoplayTimeToProgress(video.currentTime)
        : autoplayProgress.current;
      setProgress(progress);
      flowCurrentFrame.current = heroAutoplayLogicalFrameAtProgress(progress);
      pendingHandoff = { delta, progress };
      section.dataset.handoffPending = "true";
      setPlaybackState("paused");
      flowHandoffReady.current = enableScrollAtHandoff;
      flowHandoffError.current = () => settleFinal("error");
      setLegacySequenceEnabled(true);
      handoffTimeout = window.setTimeout(() => {
        if (disposed || !handoffPending) return;
        signalMediaError("handoff-timeout");
        settleFinal("error");
      }, HERO_HANDOFF_TIMEOUT_MS);
    };

    const pausePlayback = () => {
      if (playbackRef.current !== "autoplay") return;
      userPaused = true;
      autoPaused = false;
      cancelFrameSync();
      video.pause();
      syncToMedia();
      setPlaybackState("paused");
    };

    const resumePlayback = async (automatic = false) => {
      if (!mediaReady || disposed) return;
      if (!automatic) userPaused = false;
      if (automatic && userPaused) return;
      try {
        await video.play();
        if (disposed) return;
        autoPaused = false;
        setPlaybackState("autoplay");
        scheduleFrameSync();
      } catch {
        if (!disposed) setPlaybackState("blocked");
      }
    };

    const playOrResume = () => {
      if (playbackRef.current === "paused" && mediaReady) {
        void resumePlayback(false);
        return;
      }
      manualPlayRequested = true;
      readinessExpired = false;
      setPlaybackState("preparing");
      if (!mediaRequested) requestMedia();
      maybeStartPlayback();
    };

    const replay = () => {
      if (staticReason || disposed) return;
      disableScrollScrub();
      setLegacySequenceEnabled(false);
      section.removeAttribute("data-flow-complete");
      section.removeAttribute("data-handoff-ready");
      section.removeAttribute("data-handoff-pending");
      video.currentTime = 0;
      setProgress(0);
      manualPlayRequested = true;
      readinessExpired = false;
      preludeReady = true;
      setPlaybackState("preparing");
      if (!mediaRequested) requestMedia();
      if (mediaReady) maybeStartPlayback();
    };

    const skip = () => {
      rememberPlayback();
      completeAutoplay();
    };

    autoplayActions.current = {
      pause: pausePlayback,
      play: playOrResume,
      replay,
      skip,
    };

    const onCanPlay = () => {
      mediaReady = true;
      const revealImages = Array.from(
        section.querySelectorAll<HTMLImageElement>(
          "[data-film-frame='reveal'] img",
        ),
      );
      void Promise.allSettled(
        revealImages.map((image) =>
          typeof image.decode === "function" ? image.decode() : Promise.resolve(),
        ),
      );
      if (readinessTimeout !== null) window.clearTimeout(readinessTimeout);
      readinessTimeout = null;
      signalMediaReady();
      maybeStartPlayback();
    };
    const onMediaError = () => {
      // Empty, deliberately dormant <source data-src> elements can emit an
      // asynchronous media error in WebKit. Static accessibility/data-saving
      // policy is already a successful terminal state, never a media failure.
      if (
        disposed ||
        staticReason ||
        playbackRef.current === "static" ||
        playbackRef.current === "complete"
      ) {
        return;
      }
      signalMediaError("media-error");
      settleFinal("error");
    };
    const onSourceError = () => {
      if (
        disposed ||
        staticReason ||
        playbackRef.current === "static" ||
        playbackRef.current === "complete"
      ) {
        return;
      }
      sourceFailures += 1;
      if (sourceFailures >= Math.max(1, activeSources.length)) {
        onMediaError();
      }
    };
    const onLoadedMetadata = () => {
      if (
        Number.isFinite(video.duration) &&
        Math.abs(video.duration - expectedMediaDurationSeconds) > 0.2
      ) {
        signalMediaError("invalid-duration");
        settleFinal("error");
      }
    };
    const onWaiting = () => section.setAttribute("data-hero-buffering", "true");
    const onPlaying = () => section.removeAttribute("data-hero-buffering");
    const onEnded = () => {
      if (!video.loop) {
        completeAutoplay();
        return;
      }
      video.currentTime = 0;
      setProgress(0);
      void resumePlayback(true);
    };
    const onTimeUpdate = () => syncToMedia();
    video.addEventListener("canplay", onCanPlay);
    video.addEventListener("error", onMediaError);
    video.addEventListener("loadedmetadata", onLoadedMetadata);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("ended", onEnded);
    video.addEventListener("timeupdate", onTimeUpdate);
    activeSources.forEach((source) => {
      source.addEventListener("error", onSourceError);
    });

    const onPreludeComplete = () => {
      preludeReady = true;
      maybeStartPlayback();
    };
    window.addEventListener(
      "sunaar:brand-prelude-complete",
      onPreludeComplete,
    );

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        if (playbackRef.current === "autoplay" && !userPaused) {
          autoPaused = true;
          cancelFrameSync();
          video.pause();
          setPlaybackState("paused");
        }
        return;
      }
      if (autoPaused && !userPaused) void resumePlayback(true);
      else maybeStartPlayback();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    const visibilityObserver = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        if (!entry.isIntersecting && playbackRef.current === "autoplay") {
          autoPaused = true;
          cancelFrameSync();
          video.pause();
          setPlaybackState("paused");
        } else if (entry.isIntersecting && autoPaused && !userPaused) {
          void resumePlayback(true);
        }
      },
      { threshold: 0.12 },
    );
    visibilityObserver.observe(section);

    const targetsHeroControl = (target: EventTarget | null) =>
      target instanceof Element && Boolean(target.closest("[data-hero-controls]"));
    const onWheel = (event: WheelEvent) => {
      if (video.loop) return;
      if (Math.abs(event.deltaY) < 1 || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        return;
      }
      if (targetsHeroControl(event.target)) return;
      if (["preparing", "autoplay", "paused", "blocked"].includes(playbackRef.current)) {
        event.preventDefault();
        beginScrollHandoff(event.deltaY);
      }
    };
    const onTouchStart = (event: TouchEvent) => {
      if (video.loop) {
        touchStartY = null;
        return;
      }
      if (targetsHeroControl(event.target)) {
        touchStartY = null;
        return;
      }
      touchStartY = event.touches[0]?.clientY ?? null;
    };
    const onTouchMove = (event: TouchEvent) => {
      if (video.loop) return;
      const currentY = event.touches[0]?.clientY;
      if (touchStartY === null || currentY === undefined) return;
      const delta = touchStartY - currentY;
      if (Math.abs(delta) < 8) return;
      if (["preparing", "autoplay", "paused", "blocked"].includes(playbackRef.current)) {
        event.preventDefault();
        touchStartY = null;
        beginScrollHandoff(delta * 2.4);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (video.loop) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.matches("input, textarea, select, button, a, [contenteditable='true']")
      ) {
        return;
      }
      const deltas: Record<string, number> = {
        ArrowDown: window.innerHeight * 0.34,
        ArrowUp: window.innerHeight * -0.34,
        PageDown: window.innerHeight * 0.82,
        PageUp: window.innerHeight * -0.82,
        " ": window.innerHeight * (event.shiftKey ? -0.82 : 0.82),
      };
      const delta = deltas[event.key];
      if (delta === undefined) return;
      if (["preparing", "autoplay", "paused", "blocked"].includes(playbackRef.current)) {
        event.preventDefault();
        beginScrollHandoff(delta);
      }
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("keydown", onKeyDown);

    const coarsePointer = window.matchMedia("(pointer: coarse)");
    const touchScrollFallback =
      coarsePointer.matches || navigator.maxTouchPoints > 0;
    const onNativeScroll = () => {
      if (
        playbackRef.current !== "scroll" ||
        !touchScrollFallback
      ) {
        return;
      }
      if (disposed) return;
      const sectionTop = section.getBoundingClientRect().top + window.scrollY;
      const travel = Math.max(
        1,
        section.offsetHeight - (sticky.current?.offsetHeight ?? window.innerHeight),
      );
      const physicalProgress = Math.max(
        0,
        Math.min(1, (window.scrollY - sectionTop) / travel),
      );
      // Mobile Safari can defer ScrollTrigger's scrub tween behind native
      // momentum. On coarse pointers, the physical scroll position is the
      // authoritative clock so copy and canvas never remain on an older frame.
      masterScrollTrigger.current?.getTween()?.pause();
      setProgress(physicalProgress);
      flowCurrentFrame.current =
        heroAutoplayLogicalFrameAtProgress(physicalProgress);
      flowFrameDrawer.current(flowCurrentFrame.current);
      if (physicalProgress >= 0.985) {
        section.setAttribute("data-flow-complete", "true");
      } else {
        section.removeAttribute("data-flow-complete");
      }
    };
    window.addEventListener("scroll", onNativeScroll, { passive: true });

    const directFreshHome =
      window.location.pathname === "/" &&
      !window.location.hash &&
      navigation?.type !== "back_forward" &&
      navigation?.type !== "reload" &&
      window.scrollY < HERO_AUTOPLAY_TOP_THRESHOLD_PX;

    if (staticReason) {
      section.dataset.heroStaticReason = staticReason;
      settleFinal("static");
    } else if (!video.loop && (sessionPlayed || !directFreshHome)) {
      settleFinal("complete");
    } else {
      setProgress(0);
      setPlaybackState("preparing");
      requestMedia();
    }

    return () => {
      disposed = true;
      autoplayActions.current = noopAutoplayActions;
      flowHandoffReady.current = () => undefined;
      flowHandoffError.current = () => undefined;
      cancelFrameSync();
      if (handoffTimeout !== null) window.clearTimeout(handoffTimeout);
      if (readinessTimeout !== null) window.clearTimeout(readinessTimeout);
      visibilityObserver.disconnect();
      window.removeEventListener(
        "sunaar:brand-prelude-complete",
        onPreludeComplete,
      );
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onNativeScroll);
      video.removeEventListener("canplay", onCanPlay);
      video.removeEventListener("error", onMediaError);
      video.removeEventListener("loadedmetadata", onLoadedMetadata);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("timeupdate", onTimeUpdate);
      activeSources.forEach((source) => {
        source.removeEventListener("error", onSourceError);
      });
      video.pause();
    };
  }, []);

  return (
    <section
      ref={root}
      className="thread-film thread-film--flow"
      data-header-theme="dark"
      data-hero-playback={playback}
      data-hero-cue={cue}
      data-hero-loop="true"
      aria-labelledby="film-title"
    >
      <div ref={sticky} className="thread-film-sticky">
        <div className="thread-film-frames">
          {frames.map((frame, index) => {
            const preservesModel = frame.key === "drape" || frame.key === "reveal";

            return (
              <div
                className={`thread-film-frame ${
                  preservesModel ? "thread-film-frame--full-look" : ""
                }`}
                data-film-frame={frame.key}
                key={frame.key}
              >
                {preservesModel && (
                  <picture className="thread-film-picture thread-film-picture--backdrop">
                    <source media="(max-width: 820px)" srcSet={frame.mobile} />
                    <img
                      className="thread-film-frame-backdrop"
                      src={frame.desktop}
                      alt=""
                      aria-hidden="true"
                      loading="lazy"
                      fetchPriority="low"
                      decoding="async"
                    />
                  </picture>
                )}
                <picture className="thread-film-picture thread-film-picture--primary">
                  <source media="(max-width: 820px)" srcSet={frame.mobile} />
                  <img
                    className={preservesModel ? "thread-film-frame-model" : undefined}
                    src={frame.desktop}
                    alt={
                      index === frames.length - 1
                        ? "A Sunaar bridal necklace presented in warm showroom light"
                        : ""
                    }
                    aria-hidden={index === frames.length - 1 ? undefined : true}
                    loading={
                      index === 0 || index === frames.length - 1
                        ? "eager"
                        : "lazy"
                    }
                    fetchPriority={
                      index === 0 || index === frames.length - 1
                        ? "high"
                        : undefined
                    }
                    decoding="async"
                  />
                </picture>
              </div>
            );
          })}
        </div>

        <div className="thread-hero-autoplay" aria-hidden="true">
          <video
            ref={autoplayVideo}
            data-hero-autoplay-media
            muted
            loop
            playsInline
            preload="none"
            poster={HERO_AUTOPLAY_DESKTOP_POSTER}
          >
            <source
              data-src={`${HERO_AUTOPLAY_MEDIA_ROOT}/hero-autoplay-mobile-preview-v3.mp4`}
              data-duration-seconds={HERO_AUTOPLAY_DURATION_SECONDS}
              media="(max-width: 820px) and (orientation: portrait)"
              type="video/mp4"
            />
            <source
              data-src={HERO_AUTOPLAY_DESKTOP_MEDIA}
              data-duration-seconds={HERO_AUTOPLAY_DESKTOP_DURATION_SECONDS}
              media="(min-width: 821px), (orientation: landscape)"
              type="video/mp4"
            />
          </video>
        </div>

        <div className="thread-flow-scrub" data-flow-scrub aria-hidden="true">
          <canvas ref={flowCanvas} width={1280} height={720} />
        </div>

        <div className="thread-film-shade" aria-hidden="true" />
        <div className="thread-film-light-sweep" data-film-sweep aria-hidden="true" />
        <div className="thread-film-ambient" aria-hidden="true">
          {Array.from({ length: 7 }, (_, index) => (
            <i key={index} />
          ))}
        </div>
        <div className="thread-film-grain" aria-hidden="true" />

        <div className="living-thread" aria-hidden="true">
          <i data-thread-segment="1" />
          <i data-thread-segment="2" />
          <i data-thread-segment="3" />
          <i data-thread-segment="4" />
          <b />
        </div>

        <div className="thread-film-index" aria-hidden="true">
          {["01", "02", "03", "04", "05"].map((number) => (
            <span data-film-index={number} key={number}>
              {number}
            </span>
          ))}
          <small>/ 05</small>
        </div>

        <div
          className="thread-hero-controls"
          data-hero-controls
          role="group"
          aria-label="Opening film controls"
        >
          {["preparing", "autoplay", "paused", "blocked", "complete"].includes(
            playback,
          ) && (
            <button
              ref={primaryHeroControl}
              type="button"
              data-hero-control={
                playback === "autoplay"
                  ? "pause"
                  : playback === "complete"
                    ? "replay"
                    : "play"
              }
              onClick={() => {
                if (playback === "autoplay") autoplayActions.current.pause();
                else if (playback === "complete") autoplayActions.current.replay();
                else autoplayActions.current.play();
              }}
            >
              {playback === "autoplay" ? (
                <>
                  <Pause aria-hidden="true" size={15} />
                  Pause
                </>
              ) : playback === "complete" ? (
                <>
                  <RotateCcw aria-hidden="true" size={15} />
                  Replay
                </>
              ) : (
                <>
                  <Play aria-hidden="true" size={15} />
                  {playback === "blocked" ? "Play film" : "Resume"}
                </>
              )}
            </button>
          )}
          {["preparing", "autoplay", "paused", "blocked"].includes(
            playback,
          ) && (
            <button
              type="button"
              data-hero-control="skip"
              onClick={() => {
                autoplayActions.current.skip();
                window.requestAnimationFrame(() => primaryHeroControl.current?.focus());
              }}
            >
              <SkipForward aria-hidden="true" size={15} />
              Skip
            </button>
          )}
        </div>

        <p className="sr-only" role="status" aria-live="polite">
          {playback === "autoplay"
            ? "Opening film playing."
            : playback === "paused"
              ? "Opening film paused."
              : playback === "complete"
                ? "Opening film complete."
                : ""}
        </p>

        <div className="thread-film-copy thread-film-copy-opening">
          <div className="thread-film-copy-motion" data-film-copy="opening">
            <p className="eyebrow">Sunaar Antique Artistry</p>
            <h1 id="film-title">A finish that feels inherited.</h1>
            <span className="thread-scroll-cue">
              <ArrowDown aria-hidden="true" size={15} />
              {playback === "scroll"
                ? "Scroll into the story"
                : "Watch the story unfold · Scroll to take control"}
            </span>
          </div>
        </div>

        <div className="thread-film-copy">
          <div className="thread-film-copy-motion" data-film-copy="draw">
            <p className="eyebrow">01 / Sculpted detail</p>
            <h2>Depth in every motif.</h2>
          </div>
        </div>

        <div className="thread-film-copy">
          <div className="thread-film-copy-motion" data-film-copy="bind">
            <p className="eyebrow">02 / Hand-finished character</p>
            <h2>Antique gold, perfected by craft.</h2>
          </div>
        </div>

        <div className="thread-film-copy">
          <div className="thread-film-copy-motion" data-film-copy="drape">
            <p className="eyebrow">03 / Selected antique designs</p>
            <h2>0% Making Charges*</h2>
            <p className="thread-film-tagline">Showroom confirmation required.</p>
          </div>
        </div>

        <div className="thread-film-copy thread-film-copy-final">
          <div className="thread-film-copy-motion" data-film-copy="become">
            <p className="eyebrow">04 / The Sunaar finish</p>
            <h2>SUNAAR</h2>
            <p className="thread-film-tagline">Rich in detail. Remarkable in value.</p>
            <Link className="light-button" href="/shop?sort=newest">
              Explore the collections <ArrowRight aria-hidden="true" size={15} />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
