export const HERO_FLOW_CHAPTERS = [
  "flow-01-thread-to-stitch",
  "flow-02-stitch-to-drape",
  "flow-03-drape-to-reveal",
] as const;

export const HERO_FLOW_FRAMES_PER_CHAPTER = 96;
export const HERO_FLOW_FRAME_COUNT =
  HERO_FLOW_CHAPTERS.length * HERO_FLOW_FRAMES_PER_CHAPTER;
export const HERO_FLOW_CRITICAL_READY_EVENT =
  "sunaar:hero-critical-ready";
export const HERO_FLOW_CRITICAL_ERROR_EVENT =
  "sunaar:hero-critical-error";

const HERO_FLOW_SOURCE_RANGES = [
  { first: 1, last: 96 },
  { first: 1, last: 96 },
  // Flow 03 originally restarted the model pose in frames 001–011. Frame 012
  // is the near-identical veil continuation of Flow 02's final frame.
  { first: 12, last: 96 },
] as const;

export function heroFlowFrameSource(index: number) {
  const logicalIndex = Math.max(
    0,
    Math.min(HERO_FLOW_FRAME_COUNT - 1, Math.round(index)),
  );
  const chapterIndex = Math.floor(
    logicalIndex / HERO_FLOW_FRAMES_PER_CHAPTER,
  );
  const chapterFrame = logicalIndex % HERO_FLOW_FRAMES_PER_CHAPTER;
  const sourceRange = HERO_FLOW_SOURCE_RANGES[chapterIndex];
  const sourceFrame = Math.round(
    sourceRange.first +
      (chapterFrame / (HERO_FLOW_FRAMES_PER_CHAPTER - 1)) *
        (sourceRange.last - sourceRange.first),
  );

  return {
    chapter: HERO_FLOW_CHAPTERS[chapterIndex],
    chapterIndex,
    sourceFrame,
  };
}

export function heroFlowFramePath(index: number) {
  const logicalIndex = Math.max(
    0,
    Math.min(HERO_FLOW_FRAME_COUNT - 1, Math.round(index)),
  );
  const stillIndex = Math.min(
    4,
    Math.floor((logicalIndex / HERO_FLOW_FRAME_COUNT) * 5),
  );
  const stills = [
    "hero-desktop-step-01-v4.webp",
    "hero-desktop-step-02-v4.webp",
    "hero-desktop-step-03-v4.webp",
    "hero-desktop-step-04-v4.webp",
    "hero-desktop-step-05-v4.webp",
  ] as const;

  return `/images/sunaar/flow-frames/${stills[stillIndex]}`;
}
