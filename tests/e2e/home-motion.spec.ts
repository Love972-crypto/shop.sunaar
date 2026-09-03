import { expect, test } from "@playwright/test";
import {
  assertNoHorizontalOverflow,
  observeBrowserIssues,
  waitForBrandPrelude,
  waitForStoreHydration,
} from "./qa-helpers";

async function scrollWithin(page: import("@playwright/test").Page, selector: string, progress: number) {
  const target = await page.locator(selector).evaluate((node, ratio) => {
    const element = node as HTMLElement;
    const sticky = element.querySelector<HTMLElement>(
      ".thread-film-sticky, .fashion-stage-sticky",
    );
    const sectionTop = element.getBoundingClientRect().top + window.scrollY;
    const distance = Math.max(
      1,
      element.offsetHeight - (sticky?.offsetHeight ?? window.innerHeight),
    );
    const requestedScroll = sectionTop + distance * Number(ratio);
    const maxScroll = Math.max(
      0,
      document.documentElement.scrollHeight - window.innerHeight,
    );
    const nextScroll = Math.min(maxScroll, Math.max(0, requestedScroll));

    // WebKit applies the document's smooth-scroll rule even to some
    // programmatic "instant" calls. Disable it for the test step so each GSAP
    // checkpoint receives the same deterministic native scroll position.
    document.documentElement.style.scrollBehavior = "auto";
    document.body.style.scrollBehavior = "auto";
    window.scrollTo(0, nextScroll);
    return nextScroll;
  }, progress);
  await expect
    .poll(
      () => page.evaluate((expected) => Math.abs(window.scrollY - expected), target),
      { timeout: 5_000 },
    )
    .toBeLessThanOrEqual(1);
  await page.waitForTimeout(600);
}

test.describe("homepage cinematic choreography", () => {
  test("the opening film loops continuously and releases native page scroll", async ({
    page,
    browser: playwrightBrowser,
  }, testInfo) => {
    const browser = observeBrowserIssues(page);
    const autoplayRequests: string[] = [];
    const flowRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/videos/sunaar-hero-v")) {
        autoplayRequests.push(request.url());
      }
      if (request.url().includes("/images/hero-flow-v2/")) {
        flowRequests.push(request.url());
      }
    });
    await page.goto("/");
    await waitForStoreHydration(page);
    await waitForBrandPrelude(page);
    const film = page.locator(".thread-film");
    const flowCanvas = film.locator("[data-flow-scrub] canvas");
    await expect(film).toBeVisible();
    await expect(film.locator("[data-film-frame]")).toHaveCount(5);
    await expect(film.locator("[data-film-index]")).toHaveCount(5);

    const supportsFlowSequence = await page.evaluate(() => {
      const connection = (
        navigator as Navigator & {
          connection?: { effectiveType?: string; saveData?: boolean };
        }
      ).connection;
      return (
        matchMedia(
          "(min-height: 540px) and (prefers-reduced-motion: no-preference)",
        ).matches &&
        !matchMedia("(prefers-reduced-transparency: reduce)").matches &&
        !connection?.saveData &&
        !["slow-2g", "2g"].includes(connection?.effectiveType ?? "")
      );
    });

    if (!supportsFlowSequence) {
      await expect(film).toHaveAttribute("data-hero-playback", "static");
      await expect(film).toHaveAttribute("data-hero-cue", "become");
      await expect(film).not.toHaveAttribute("data-flow-sequence-ready", "true");
      await expect(flowCanvas).toBeHidden();
      await expect(film.locator("[data-film-frame='reveal']")).toBeVisible();
      await expect(film.locator("[data-film-copy='become']")).toBeVisible();
      expect(autoplayRequests).toEqual([]);
      expect(flowRequests).toEqual([]);
    } else {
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
      const autoplayMedia = film.locator("[data-hero-autoplay-media]");
      await expect(autoplayMedia).toBeVisible();
      const mediaState = await autoplayMedia.evaluate((node) => {
        const media = node as HTMLVideoElement;
        return {
          currentSrc: media.currentSrc,
          loop: media.loop,
          readyState: media.readyState,
        };
      });
      expect(mediaState.currentSrc).toContain("/videos/sunaar-hero-v");
      expect(mediaState.loop).toBe(true);
      expect(mediaState.readyState).toBeGreaterThanOrEqual(3);
      // Chromium legitimately opens more than one byte range for the same
      // selected MP4. Guard source duplication, not transport chunk count.
      expect(
        new Set(autoplayRequests.map((url) => new URL(url).pathname)).size,
      ).toBeLessThanOrEqual(1);
      expect(
        flowRequests,
        "Uninterrupted autoplay must not preload legacy scrub frames",
      ).toEqual([]);

      const geometry = await film.evaluate((node) => ({
        height: (node as HTMLElement).offsetHeight,
        viewport: innerHeight,
      }));
      expect(Math.abs(geometry.height - geometry.viewport)).toBeLessThanOrEqual(1);
      const timeBeforeScroll = await autoplayMedia.evaluate(
        (node) => (node as HTMLVideoElement).currentTime,
      );
      await page.keyboard.press("ArrowDown");
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThanOrEqual(40);
      await expect(film).toHaveAttribute("data-hero-playback", "autoplay");
      await expect(flowCanvas).toBeHidden();
      await expect(film).not.toHaveAttribute("data-flow-sequence-ready", "true");
      await page.waitForTimeout(450);
      expect(
        await autoplayMedia.evaluate((node) => (node as HTMLVideoElement).currentTime),
      ).toBeGreaterThan(timeBeforeScroll);
      expect(flowRequests).toEqual([]);
    }

    await assertNoHorizontalOverflow(page);

    if (testInfo.project.name === "chrome-1440x900") {
      const reducedContext = await playwrightBrowser.newContext({
        baseURL: new URL(page.url()).origin,
        viewport: { width: 1440, height: 900 },
        reducedMotion: "reduce",
        colorScheme: "light",
        locale: "en-IN",
        timezoneId: "Asia/Kolkata",
      });
      try {
        const reducedPage = await reducedContext.newPage();
        const reducedBrowser = observeBrowserIssues(reducedPage);
        const reducedAutoplayRequests: string[] = [];
        const reducedFlowRequests: string[] = [];
        reducedPage.on("request", (request) => {
          if (request.url().includes("/videos/sunaar-hero-v")) {
            reducedAutoplayRequests.push(request.url());
          }
          if (request.url().includes("/images/hero-flow-v2/")) {
            reducedFlowRequests.push(request.url());
          }
        });
        await reducedPage.goto("/");
        await waitForStoreHydration(reducedPage);
        await waitForBrandPrelude(reducedPage);
        await reducedPage.waitForTimeout(900);
        const reducedFilm = reducedPage.locator(".thread-film");
        await expect(reducedFilm).not.toHaveAttribute(
          "data-flow-sequence-ready",
          "true",
        );
        await expect(reducedFilm.locator("[data-flow-scrub] canvas")).toBeHidden();
        await expect(
          reducedFilm.locator("[data-film-frame='reveal']"),
        ).toBeVisible();
        await expect(reducedFilm).toHaveAttribute("data-hero-playback", "static");
        expect(reducedAutoplayRequests).toHaveLength(0);
        expect(reducedFlowRequests).toHaveLength(0);
        reducedBrowser.assertClean();
      } finally {
        await reducedContext.close();
      }
    }

    await page.goto("/story");
    await waitForStoreHydration(page);
    const story = page.locator(".story-hero--maison[data-site-parallax]");
    const header = page.locator(".site-header");
    await expect(story).toBeVisible();
    await expect(header).toHaveClass(/is-over-home-hero/u);
    await expect(header).toHaveCSS("color", "rgb(247, 242, 233)");
    if (testInfo.project.use.contextOptions?.reducedMotion === "reduce") {
      await expect(story).not.toHaveAttribute("data-site-parallax-active", "");
      await expect(story.locator("[data-site-hero-copy]")).toHaveCSS(
        "transform",
        "none",
      );
    } else {
      await expect(story).toHaveAttribute("data-site-parallax-active", "");
      await story.evaluate((node) => {
        document.documentElement.style.scrollBehavior = "auto";
        window.scrollTo(0, (node as HTMLElement).offsetHeight * 0.45);
      });
      await expect
        .poll(() => story.evaluate((node) =>
          Number(
            getComputedStyle(node).getPropertyValue("--site-parallax-progress") || "0",
          ),
        ))
        .toBeGreaterThan(0.1);
    }
    await assertNoHorizontalOverflow(page);
    browser.assertClean();
  });

  test("Fashion Stage 01→06 responds to scroll and keyboard controls", async ({ page }, testInfo) => {
    const browser = observeBrowserIssues(page);
    await page.goto("/");
    await waitForStoreHydration(page);
    await waitForBrandPrelude(page);
    const stage = page.locator("[data-fashion-stage]");
    await stage.evaluate((node) => {
      document.documentElement.style.scrollBehavior = "auto";
      (node as HTMLElement).scrollIntoView({ block: "start", behavior: "auto" });
    });
    await expect.poll(() => stage.evaluate((node) => node.getBoundingClientRect().top), {
      timeout: 5_000,
    }).toBeLessThanOrEqual(1);
    await expect(stage).toBeVisible();
    await expect(stage.locator("[data-fashion-stage-orbit-item]")).toHaveCount(6);

    if (testInfo.project.use.contextOptions?.reducedMotion !== "reduce") {
      await expect(stage).toHaveAttribute("data-motion-ready", "true");
      await scrollWithin(page, "[data-fashion-stage]", 0);
      await expect(stage).toHaveAttribute("data-active-index", "0");
      await scrollWithin(page, "[data-fashion-stage]", 1);
      await expect(stage).toHaveAttribute("data-active-index", "5");
    } else {
      await expect(stage).toHaveAttribute("data-reduced-motion", "true");
      await expect(stage.locator("[data-fashion-stage-model-image]")).toBeVisible();
    }

    const supportsPointerMotion = await page.evaluate(() =>
      matchMedia(
        "(min-width: 961px) and (min-height: 641px) and (pointer: fine) and (prefers-reduced-motion: no-preference)",
      ).matches,
    );
    const projectViewport = testInfo.project.use.viewport;
    const expectsPointerMotion = Boolean(
      projectViewport &&
        projectViewport.width >= 961 &&
        projectViewport.height >= 641 &&
        !testInfo.project.use.isMobile &&
        testInfo.project.use.contextOptions?.reducedMotion !== "reduce",
    );
    expect(supportsPointerMotion).toBe(expectsPointerMotion);
    if (expectsPointerMotion) {
      const sticky = stage.locator(".fashion-stage-sticky");
      const parallax = stage.locator("[data-fashion-stage-parallax]");
      const bounds = await sticky.boundingBox();
      expect(bounds).not.toBeNull();
      const beforeTransform = await parallax.evaluate(
        (node) => getComputedStyle(node).transform,
      );
      await page.mouse.move(
        (bounds?.x ?? 0) + (bounds?.width ?? 0) * 0.78,
        (bounds?.y ?? 0) + (bounds?.height ?? 0) * 0.25,
      );
      await expect
        .poll(() => stage.evaluate((node) =>
          Math.abs(
            Number.parseFloat(
              getComputedStyle(node).getPropertyValue("--fashion-stage-pointer-x") || "0",
            ),
          ),
        ))
        .toBeGreaterThan(0.2);
      await expect
        .poll(() => parallax.evaluate((node) => getComputedStyle(node).transform))
        .not.toBe(beforeTransform);
      await assertNoHorizontalOverflow(page);
    }

    await stage.focus();
    const before = Number(await stage.getAttribute("data-active-index"));
    await page.keyboard.press("ArrowRight");
    await expect(stage).toHaveAttribute("data-active-index", String((before + 1) % 6));
    if (expectsPointerMotion) {
      await expect
        .poll(() => stage.evaluate((node) =>
          Math.abs(
            Number.parseFloat(
              getComputedStyle(node).getPropertyValue("--fashion-stage-pointer-x") || "0",
            ),
          ),
        ))
        .toBeGreaterThan(0.2);
      await expect
        .poll(() => stage.locator("[data-fashion-stage-parallax]").evaluate(
          (node) => getComputedStyle(node).transform,
        ))
        .not.toBe("none");

      await page.setViewportSize({ width: 800, height: 900 });
      await expect(stage).toHaveAttribute("data-motion-layout", "compact");
      await page.setViewportSize({ width: 1440, height: 900 });
      await expect(stage).toHaveAttribute("data-motion-layout", "spatial");
    }

    const styleCode = page.locator('[data-home-section="style-code"]');
    const styleLight = styleCode.locator(".style-quiz-teaser__light");
    await styleCode.evaluate((node) => {
      document.documentElement.style.scrollBehavior = "auto";
      const sectionTop =
        node.getBoundingClientRect().top + window.scrollY;
      window.scrollTo(
        0,
        Math.max(0, sectionTop - window.innerHeight * 0.7),
      );
    });
    await page.waitForTimeout(500);
    const lightBefore = await styleLight.evaluate(
      (node) => getComputedStyle(node).transform,
    );
    await styleCode.evaluate((node) => {
      const sectionTop =
        node.getBoundingClientRect().top + window.scrollY;
      window.scrollTo(
        0,
        sectionTop +
          (node as HTMLElement).offsetHeight * 0.55,
      );
    });
    await page.waitForTimeout(600);
    const lightAfter = await styleLight.evaluate(
      (node) => getComputedStyle(node).transform,
    );
    if (testInfo.project.use.contextOptions?.reducedMotion === "reduce") {
      expect(lightAfter).toBe(lightBefore);
    } else {
      expect(lightAfter).not.toBe(lightBefore);
    }
    await assertNoHorizontalOverflow(page);
    browser.assertClean();
  });

  test("cinematic skip link lands beyond the pinned stage", async ({ page }) => {
    const browser = observeBrowserIssues(page);
    await page.goto("/");
    await waitForStoreHydration(page);
    await waitForBrandPrelude(page);
    const skip = page.getByRole("link", { name: "Skip cinematic showcase" });
    await skip.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#fashion-stage-end$/u);
    const target = page.locator("#fashion-stage-end");
    await expect(target).toBeFocused();
    expect(
      await target.evaluate((node) => {
        const top = node.getBoundingClientRect().top;
        return top >= -2 && top <= window.innerHeight + 2;
      }),
    ).toBe(true);
    browser.assertClean();
  });
});
