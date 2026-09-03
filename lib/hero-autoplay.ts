import {
  HERO_FLOW_FRAME_COUNT,
  HERO_FLOW_FRAMES_PER_CHAPTER,
} from "@/lib/hero-flow";

export const HERO_AUTOPLAY_DURATION_SECONDS = 15;
export const HERO_AUTOPLAY_SESSION_KEY = "sunaar:hero-autoplay:v2";
export const HERO_AUTOPLAY_TOP_THRESHOLD_PX = 12;

export const HERO_AUTOPLAY_PLAYBACK_STATES = [
  "preparing",
  "autoplay",
  "paused",
  "scroll",
  "complete",
  "static",
  "blocked",
  "error",
] as const;

export type HeroAutoplayPlaybackState =
  (typeof HERO_AUTOPLAY_PLAYBACK_STATES)[number];

export const HERO_AUTOPLAY_CUES = [
  { cue: "opening", startSeconds: 0, endSeconds: 1.2, index: "01" },
  { cue: "draw", startSeconds: 1.2, endSeconds: 4.5, index: "02" },
  { cue: "bind", startSeconds: 4.5, endSeconds: 9, index: "03" },
  { cue: "drape", startSeconds: 9, endSeconds: 13.5, index: "04" },
  {
    cue: "become",
    startSeconds: 13.5,
    endSeconds: HERO_AUTOPLAY_DURATION_SECONDS,
    index: "05",
  },
] as const;

export type HeroAutoplayCue = (typeof HERO_AUTOPLAY_CUES)[number]["cue"];

const HERO_AUTOPLAY_FLOW_SEGMENTS = [
  {
    startSeconds: 0,
    endSeconds: 4.5,
    firstFrame: 0,
    lastFrame: HERO_FLOW_FRAMES_PER_CHAPTER - 1,
  },
  {
    startSeconds: 4.5,
    endSeconds: 9,
    firstFrame: HERO_FLOW_FRAMES_PER_CHAPTER,
    lastFrame: HERO_FLOW_FRAMES_PER_CHAPTER * 2 - 1,
  },
  {
    startSeconds: 9,
    endSeconds: 13.5,
    firstFrame: HERO_FLOW_FRAMES_PER_CHAPTER * 2,
    lastFrame: HERO_FLOW_FRAME_COUNT - 1,
  },
] as const;

export type HeroAutoplayStaticReason =
  | "reduced-motion"
  | "reduced-transparency"
  | "forced-colors"
  | "save-data"
  | "slow-connection"
  | "short-landscape";

export interface HeroAutoplayEligibilityInput {
  isHomeRoute: boolean;
  scrollY: number;
  sessionPlayed: boolean;
  pageVisible: boolean;
  prefersReducedMotion: boolean;
  prefersReducedTransparency: boolean;
  forcedColors: boolean;
  saveData: boolean;
  effectiveType?: string;
  shortLandscape: boolean;
}

function clamp(value: number, minimum: number, maximum: number) {
  if (Number.isNaN(value)) return minimum;
  return Math.min(maximum, Math.max(minimum, value));
}

export function clampHeroAutoplayTime(seconds: number) {
  return clamp(seconds, 0, HERO_AUTOPLAY_DURATION_SECONDS);
}

export function clampHeroAutoplayProgress(progress: number) {
  return clamp(progress, 0, 1);
}

export function heroAutoplayTimeToProgress(seconds: number) {
  return clampHeroAutoplayTime(seconds) / HERO_AUTOPLAY_DURATION_SECONDS;
}

export function heroAutoplayProgressToTime(progress: number) {
  return (
    clampHeroAutoplayProgress(progress) * HERO_AUTOPLAY_DURATION_SECONDS
  );
}

export function heroAutoplayCueAtTime(seconds: number): HeroAutoplayCue {
  const time = clampHeroAutoplayTime(seconds);
  return (
    HERO_AUTOPLAY_CUES.find(
      ({ startSeconds, endSeconds }) =>
        time >= startSeconds && time < endSeconds,
    ) ?? HERO_AUTOPLAY_CUES[HERO_AUTOPLAY_CUES.length - 1]
  ).cue;
}

export function heroAutoplayCueAtProgress(
  progress: number,
): HeroAutoplayCue {
  return heroAutoplayCueAtTime(heroAutoplayProgressToTime(progress));
}

/**
 * Maps the 15-second autoplay media playhead to the existing 288-frame canvas
 * sequence. Each 4.5-second Flow chapter maps to its corresponding 96 logical
 * frames. The final 1.5 seconds deliberately hold logical frame 287.
 *
 * A fractional logical frame is returned so the canvas handoff can preserve
 * sub-frame progress and blend adjacent decoded WebPs without a visible jump.
 */
export function heroAutoplayLogicalFrameAtTime(seconds: number) {
  const time = clampHeroAutoplayTime(seconds);
  const segment = HERO_AUTOPLAY_FLOW_SEGMENTS.find(
    ({ startSeconds, endSeconds }) =>
      time >= startSeconds && time < endSeconds,
  );

  if (!segment) return HERO_FLOW_FRAME_COUNT - 1;

  const segmentProgress =
    (time - segment.startSeconds) /
    (segment.endSeconds - segment.startSeconds);

  return (
    segment.firstFrame +
    segmentProgress * (segment.lastFrame - segment.firstFrame)
  );
}

export function heroAutoplayLogicalFrameAtProgress(progress: number) {
  return heroAutoplayLogicalFrameAtTime(
    heroAutoplayProgressToTime(progress),
  );
}

export function heroAutoplayStaticReason(
  input: Pick<
    HeroAutoplayEligibilityInput,
    | "prefersReducedMotion"
    | "prefersReducedTransparency"
    | "forcedColors"
    | "saveData"
    | "effectiveType"
    | "shortLandscape"
  >,
): HeroAutoplayStaticReason | null {
  if (input.prefersReducedMotion) return "reduced-motion";
  if (input.prefersReducedTransparency) return "reduced-transparency";
  if (input.forcedColors) return "forced-colors";
  if (input.saveData) return "save-data";
  if (["slow-2g", "2g"].includes(input.effectiveType ?? "")) {
    return "slow-connection";
  }
  if (input.shortLandscape) return "short-landscape";
  return null;
}

export function isHeroAutoplayEligible(
  input: HeroAutoplayEligibilityInput,
) {
  return (
    input.isHomeRoute &&
    input.scrollY < HERO_AUTOPLAY_TOP_THRESHOLD_PX &&
    !input.sessionPlayed &&
    input.pageVisible &&
    heroAutoplayStaticReason(input) === null
  );
}
