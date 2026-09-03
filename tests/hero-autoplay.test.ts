import assert from "node:assert/strict";
import test from "node:test";
import {
  HERO_AUTOPLAY_CUES,
  HERO_AUTOPLAY_DURATION_SECONDS,
  HERO_AUTOPLAY_PLAYBACK_STATES,
  HERO_AUTOPLAY_SESSION_KEY,
  clampHeroAutoplayProgress,
  clampHeroAutoplayTime,
  heroAutoplayCueAtProgress,
  heroAutoplayCueAtTime,
  heroAutoplayLogicalFrameAtProgress,
  heroAutoplayLogicalFrameAtTime,
  heroAutoplayProgressToTime,
  heroAutoplayStaticReason,
  heroAutoplayTimeToProgress,
  isHeroAutoplayEligible,
  type HeroAutoplayEligibilityInput,
} from "../lib/hero-autoplay";

test("exports the frozen 15-second autoplay contract", () => {
  assert.equal(HERO_AUTOPLAY_DURATION_SECONDS, 15);
  assert.equal(HERO_AUTOPLAY_SESSION_KEY, "sunaar:hero-autoplay:v2");
  assert.deepEqual(
    HERO_AUTOPLAY_CUES.map(({ cue, startSeconds, endSeconds, index }) => ({
      cue,
      startSeconds,
      endSeconds,
      index,
    })),
    [
      { cue: "opening", startSeconds: 0, endSeconds: 1.2, index: "01" },
      { cue: "draw", startSeconds: 1.2, endSeconds: 4.5, index: "02" },
      { cue: "bind", startSeconds: 4.5, endSeconds: 9, index: "03" },
      { cue: "drape", startSeconds: 9, endSeconds: 13.5, index: "04" },
      { cue: "become", startSeconds: 13.5, endSeconds: 15, index: "05" },
    ],
  );
  assert.deepEqual(HERO_AUTOPLAY_PLAYBACK_STATES, [
    "preparing",
    "autoplay",
    "paused",
    "scroll",
    "complete",
    "static",
    "blocked",
    "error",
  ]);
});

test("cue lookup changes exactly at each media-time boundary", () => {
  assert.equal(heroAutoplayCueAtTime(-1), "opening");
  assert.equal(heroAutoplayCueAtTime(0), "opening");
  assert.equal(heroAutoplayCueAtTime(1.199_999), "opening");
  assert.equal(heroAutoplayCueAtTime(1.2), "draw");
  assert.equal(heroAutoplayCueAtTime(4.499_999), "draw");
  assert.equal(heroAutoplayCueAtTime(4.5), "bind");
  assert.equal(heroAutoplayCueAtTime(8.999_999), "bind");
  assert.equal(heroAutoplayCueAtTime(9), "drape");
  assert.equal(heroAutoplayCueAtTime(13.499_999), "drape");
  assert.equal(heroAutoplayCueAtTime(13.5), "become");
  assert.equal(heroAutoplayCueAtTime(15), "become");
  assert.equal(heroAutoplayCueAtTime(Number.POSITIVE_INFINITY), "become");
  assert.equal(heroAutoplayCueAtTime(Number.NaN), "opening");
});

test("progress and time conversions clamp to the 15-second range", () => {
  assert.equal(clampHeroAutoplayTime(-2), 0);
  assert.equal(clampHeroAutoplayTime(18), 15);
  assert.equal(clampHeroAutoplayProgress(-0.2), 0);
  assert.equal(clampHeroAutoplayProgress(1.2), 1);
  assert.equal(heroAutoplayTimeToProgress(4.5), 0.3);
  assert.equal(heroAutoplayProgressToTime(0.6), 9);
  assert.equal(heroAutoplayCueAtProgress(0.08), "draw");
  assert.equal(heroAutoplayCueAtProgress(0.3), "bind");
  assert.equal(heroAutoplayCueAtProgress(0.6), "drape");
  assert.equal(heroAutoplayCueAtProgress(0.9), "become");
});

test("maps autoplay chapters to all 288 legacy frames and holds the finale", () => {
  assert.equal(heroAutoplayLogicalFrameAtTime(0), 0);
  assert.equal(heroAutoplayLogicalFrameAtTime(2.25), 47.5);
  assert.equal(heroAutoplayLogicalFrameAtTime(4.5), 96);
  assert.equal(heroAutoplayLogicalFrameAtTime(6.75), 143.5);
  assert.equal(heroAutoplayLogicalFrameAtTime(9), 192);
  assert.equal(heroAutoplayLogicalFrameAtTime(11.25), 239.5);
  assert.equal(heroAutoplayLogicalFrameAtTime(13.5), 287);
  assert.equal(heroAutoplayLogicalFrameAtTime(14.25), 287);
  assert.equal(heroAutoplayLogicalFrameAtTime(15), 287);
  assert.equal(heroAutoplayLogicalFrameAtTime(99), 287);
  assert.equal(heroAutoplayLogicalFrameAtTime(Number.NaN), 0);

  assert.equal(heroAutoplayLogicalFrameAtProgress(0), 0);
  assert.equal(heroAutoplayLogicalFrameAtProgress(0.3), 96);
  assert.equal(heroAutoplayLogicalFrameAtProgress(0.6), 192);
  assert.equal(heroAutoplayLogicalFrameAtProgress(0.9), 287);
  assert.equal(heroAutoplayLogicalFrameAtProgress(1), 287);
});

const eligibleInput: HeroAutoplayEligibilityInput = {
  isHomeRoute: true,
  scrollY: 0,
  sessionPlayed: false,
  pageVisible: true,
  prefersReducedMotion: false,
  prefersReducedTransparency: false,
  forcedColors: false,
  saveData: false,
  effectiveType: "4g",
  shortLandscape: false,
};

test("eligibility allows only a fresh, visible home visit at the top", () => {
  assert.equal(isHeroAutoplayEligible(eligibleInput), true);
  assert.equal(
    isHeroAutoplayEligible({ ...eligibleInput, isHomeRoute: false }),
    false,
  );
  assert.equal(
    isHeroAutoplayEligible({ ...eligibleInput, scrollY: 12 }),
    false,
  );
  assert.equal(
    isHeroAutoplayEligible({ ...eligibleInput, sessionPlayed: true }),
    false,
  );
  assert.equal(
    isHeroAutoplayEligible({ ...eligibleInput, pageVisible: false }),
    false,
  );
});

test("eligibility explains every static fallback mode", () => {
  const cases = [
    ["prefersReducedMotion", "reduced-motion"],
    ["prefersReducedTransparency", "reduced-transparency"],
    ["forcedColors", "forced-colors"],
    ["saveData", "save-data"],
    ["shortLandscape", "short-landscape"],
  ] as const;

  cases.forEach(([key, reason]) => {
    const input = { ...eligibleInput, [key]: true };
    assert.equal(heroAutoplayStaticReason(input), reason);
    assert.equal(isHeroAutoplayEligible(input), false);
  });

  for (const effectiveType of ["slow-2g", "2g"]) {
    const input = { ...eligibleInput, effectiveType };
    assert.equal(heroAutoplayStaticReason(input), "slow-connection");
    assert.equal(isHeroAutoplayEligible(input), false);
  }

  assert.equal(heroAutoplayStaticReason(eligibleInput), null);
});
