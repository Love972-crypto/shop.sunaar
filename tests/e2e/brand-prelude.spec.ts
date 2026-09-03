import { expect, test, type Page } from "@playwright/test";
import {
  observeBrowserIssues,
  waitForStoreHydration,
} from "./qa-helpers";

const PRELUDE_SESSION_KEY = "sunaar:intro:v3:single-logo-reveal";
const HERO_AUTOPLAY_SESSION_KEY = "sunaar:hero-autoplay:v2";
const HERO_AUTOPLAY_URL_PART = "/videos/sunaar-hero-v";
const HERO_FLOW_URL_PART = "/images/hero-flow-v2/";

type PreludeTelemetry = {
  complete?: number;
  critical?: number;
  reason?: string;
};

async function installPreludeTelemetry(page: Page) {
  await page.addInitScript(() => {
    const telemetry: PreludeTelemetry = {};
    (
      window as Window & { __sunaarPreludeTelemetry?: PreludeTelemetry }
    ).__sunaarPreludeTelemetry = telemetry;

    window.addEventListener("sunaar:hero-critical-ready", () => {
      telemetry.critical = performance.now();
    });
    window.addEventListener("sunaar:brand-prelude-complete", (event) => {
      telemetry.complete = performance.now();
      telemetry.reason = (event as CustomEvent<{ reason?: string }>).detail?.reason;
    });
  });
}

async function preludeTelemetry(page: Page) {
  return page.evaluate(
    () =>
      (
        window as Window & { __sunaarPreludeTelemetry?: PreludeTelemetry }
      ).__sunaarPreludeTelemetry ?? {},
  );
}

async function skipPreludeForSession(page: Page) {
  await page.addInitScript((key) => {
    window.sessionStorage.setItem(key, "1");
  }, PRELUDE_SESSION_KEY);
}

test.describe("Sunaar opening prelude", () => {
  test("cold home readies the critical hero before it exits, unlocks, and skips a same-session reload", async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name.includes("reduced-motion"),
      "The reduced-motion project correctly uses the dedicated static-policy contract",
    );
    const browser = observeBrowserIssues(page);
    const autoplayRequests: string[] = [];
    const flowRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes(HERO_AUTOPLAY_URL_PART)) {
        autoplayRequests.push(request.url());
      }
      if (request.url().includes(HERO_FLOW_URL_PART)) {
        flowRequests.push(request.url());
      }
    });
    await installPreludeTelemetry(page);

    await page.goto("/", { waitUntil: "domcontentloaded" });
    const root = page.locator("html");
    const prelude = page.locator("[data-brand-prelude]");
    const film = page.locator(".thread-film--flow");

    await expect(prelude).toBeVisible({ timeout: 1_000 });
    await expect(root).toHaveAttribute(
      "data-brand-prelude-state",
      /^(?:full|active)$/u,
    );
    await expect
      .poll(
        () =>
          prelude.locator("[data-brand-prelude-video]").evaluate((node) => {
            const video = node as HTMLVideoElement;
            return video.readyState >= 3 && video.currentTime > 0;
          }),
        { timeout: 4_000 },
      )
      .toBe(true);
    await expect(film).toHaveAttribute("data-flow-critical-ready", "true", {
      timeout: 10_000,
    });
    const autoplayMedia = film.locator("[data-hero-autoplay-media]");
    await expect(autoplayMedia).toHaveCount(1);
    const mediaState = await autoplayMedia.evaluate((node) => {
      const media = node as HTMLVideoElement;
      return { currentSrc: media.currentSrc, readyState: media.readyState };
    });
    expect(mediaState.currentSrc).toContain(HERO_AUTOPLAY_URL_PART);
    expect(mediaState.readyState).toBeGreaterThanOrEqual(3);
    // A warm WebKit cache may satisfy the selected source without emitting a
    // new page request. Readiness/currentSrc are the delivery contract; this
    // cap still proves we never fetch both formats.
    expect(
      new Set(autoplayRequests.map((url) => new URL(url).pathname)).size,
    ).toBeLessThanOrEqual(1);
    expect(flowRequests, "Prelude must not preload the 288-frame scrub sequence").toEqual([]);

    await expect(prelude).toHaveCount(0, { timeout: 13_000 });
    await expect(root).toHaveAttribute("data-brand-prelude-state", "seen");
    const unlocked = await page.evaluate((autoplayKey) => ({
      inert: [...document.querySelectorAll<HTMLElement>(
        ".site-header, #main-content, .site-footer",
      )].some((element) => element.inert),
      overflow: getComputedStyle(document.documentElement).overflow,
      session: window.sessionStorage.getItem(
        "sunaar:intro:v3:single-logo-reveal",
      ),
      autoplaySession: window.sessionStorage.getItem(
        autoplayKey,
      ),
    }), HERO_AUTOPLAY_SESSION_KEY);
    expect(unlocked.inert).toBe(false);
    expect(unlocked.overflow).not.toBe("hidden");
    expect(unlocked.session).toBe("1");
    expect(unlocked.autoplaySession).not.toBeNull();

    const telemetry = await preludeTelemetry(page);
    expect(telemetry.critical).toBeDefined();
    expect(telemetry.complete).toBeDefined();
    expect(
      telemetry.complete ?? Number.POSITIVE_INFINITY,
      "The desktop logo reveal must complete within its bounded 13s budget",
    ).toBeLessThanOrEqual(13_000);
    expect(telemetry.critical ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
      telemetry.complete ?? Number.NEGATIVE_INFINITY,
    );
    expect(["ready", "degraded"]).toContain(telemetry.reason);

    autoplayRequests.length = 0;
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForStoreHydration(page);
    await expect(root).toHaveAttribute("data-brand-prelude-state", "skip");
    await expect(page.locator("[data-brand-prelude]")).toBeHidden();
    await expect(film).toHaveAttribute(
      "data-hero-playback",
      /^(?:autoplay|blocked)$/u,
    );
    if ((await film.getAttribute("data-hero-playback")) === "blocked") {
      await film.locator("[data-hero-control='play']").click();
      await expect(film).toHaveAttribute("data-hero-playback", "autoplay");
    }
    await expect
      .poll(() =>
        film.locator("[data-hero-autoplay-media]").evaluate(
          (node) => (node as HTMLVideoElement).currentTime,
        ),
      )
      .toBeGreaterThan(0.25);
    expect(
      new Set(autoplayRequests.map((url) => new URL(url).pathname)).size,
      "Same-tab return must request at most the selected loop source",
    ).toBeLessThanOrEqual(1);
    expect(flowRequests, "Same-tab loop must not load scrub frames").toEqual([]);
    browser.assertClean();
  });

  test("a direct shop visit never blocks behind the home prelude", async ({
    page,
  }) => {
    const browser = observeBrowserIssues(page);
    await page.goto("/shop", { waitUntil: "domcontentloaded" });
    await waitForStoreHydration(page);

    await expect(page.locator("html")).toHaveAttribute(
      "data-brand-prelude-state",
      "skip",
    );
    await expect(page.locator("[data-brand-prelude]")).toHaveCount(0);
    expect(
      await page.evaluate(() => getComputedStyle(document.documentElement).overflow),
    ).not.toBe("hidden");
    browser.assertClean();
  });

  test("reduced motion uses a quick static exit and makes no Flow sequence request", async ({
    page,
  }) => {
    const browser = observeBrowserIssues(page);
    const autoplayRequests: string[] = [];
    const flowRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes(HERO_AUTOPLAY_URL_PART)) {
        autoplayRequests.push(request.url());
      }
      if (request.url().includes(HERO_FLOW_URL_PART)) {
        flowRequests.push(request.url());
      }
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installPreludeTelemetry(page);

    await page.goto("/", { waitUntil: "domcontentloaded" });
    const root = page.locator("html");
    const prelude = page.locator("[data-brand-prelude]");
    const film = page.locator(".thread-film--flow");
    await expect(root).toHaveAttribute(
      "data-brand-prelude-state",
      /^(?:short|active|leaving|seen)$/u,
    );
    await expect(prelude).toHaveCount(0, { timeout: 1_800 });
    await expect(root).toHaveAttribute("data-brand-prelude-state", "seen");
    await expect(film).not.toHaveAttribute("data-flow-sequence-ready", "true");
    await expect(film.locator("[data-flow-scrub] canvas")).toBeHidden();
    await expect(film).toHaveAttribute("data-hero-playback", "static");
    await expect(film).toHaveAttribute("data-hero-cue", "become");
    expect(await page.evaluate(() => performance.now())).toBeLessThan(2_500);
    expect(autoplayRequests).toEqual([]);
    expect(flowRequests).toEqual([]);

    const telemetry = await preludeTelemetry(page);
    expect(telemetry.critical).toBeUndefined();
    expect(telemetry.reason).toBe("policy-skip");
    browser.assertClean();
  });

  test("short landscape stays static and fail-fast", async ({ page }) => {
    const browser = observeBrowserIssues(page);
    const autoplayRequests: string[] = [];
    const flowRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes(HERO_AUTOPLAY_URL_PART)) {
        autoplayRequests.push(request.url());
      }
      if (request.url().includes(HERO_FLOW_URL_PART)) {
        flowRequests.push(request.url());
      }
    });
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto("/", { waitUntil: "domcontentloaded" });

    const root = page.locator("html");
    await expect(root).toHaveAttribute(
      "data-brand-prelude-state",
      /^(?:short|active|leaving|seen)$/u,
    );
    await expect(page.locator("[data-brand-prelude]")).toBeHidden({
      timeout: 1_800,
    });
    await expect(root).toHaveAttribute("data-brand-prelude-state", "seen");
    const film = page.locator(".thread-film--flow");
    await expect(film).not.toHaveAttribute(
      "data-flow-sequence-ready",
      "true",
    );
    await expect(film).toHaveAttribute("data-hero-playback", "static");
    await expect(film).toHaveAttribute("data-hero-cue", "become");
    expect(autoplayRequests).toEqual([]);
    expect(flowRequests).toEqual([]);
    expect(
      await page.evaluate(() => getComputedStyle(document.documentElement).overflow),
    ).not.toBe("hidden");
    browser.assertClean();
  });

  test("Sunaar loop keeps native scroll free without retired frame requests", async ({
    page,
  }) => {
    const browser = observeBrowserIssues(page);
    const flow03Frames: number[] = [];
    page.on("request", (request) => {
      const match =
        /\/images\/hero-flow-v2\/flow-03-drape-to-reveal\/frame-(\d{3})\.webp/u.exec(
          request.url(),
        );
      if (match) flow03Frames.push(Number(match[1]));
    });
    await skipPreludeForSession(page);
    await page.goto("/");
    await waitForStoreHydration(page);

    const supportsSequence = await page.evaluate(() =>
      matchMedia(
        "(min-height: 540px) and (prefers-reduced-motion: no-preference)",
      ).matches,
    );
    test.skip(!supportsSequence, "The compact static policy intentionally skips Flow");

    const film = page.locator(".thread-film--flow");
    await expect(film).toHaveAttribute("data-motion-ready", "true");
    await expect(film).toHaveAttribute(
      "data-hero-playback",
      /^(?:autoplay|blocked)$/u,
      { timeout: 10_000 },
    );
    if ((await film.getAttribute("data-hero-playback")) === "blocked") {
      await film.locator("[data-hero-control='play']").click();
      await expect(film).toHaveAttribute("data-hero-playback", "autoplay");
    }

    const video = film.locator("[data-hero-autoplay-media]");
    await expect
      .poll(
        () => video.evaluate((node) => (node as HTMLVideoElement).currentTime),
        { timeout: 15_000 },
      )
      .toBeGreaterThanOrEqual(0.5);
    expect(flow03Frames).toEqual([]);

    const timeBeforeScroll = await video.evaluate(
      (node) => (node as HTMLVideoElement).currentTime,
    );
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThanOrEqual(40);
    await expect(film).toHaveAttribute("data-hero-playback", "autoplay");
    await expect(film.locator("[data-flow-scrub] canvas")).toBeHidden();
    await expect(film).not.toHaveAttribute("data-flow-sequence-ready", "true");
    await expect
      .poll(() => video.evaluate((node) => (node as HTMLVideoElement).currentTime))
      .toBeGreaterThan(timeBeforeScroll);

    expect(flow03Frames).toEqual([]);
    browser.assertClean();
  });
});
