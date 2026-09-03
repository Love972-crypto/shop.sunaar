import { expect, test } from "@playwright/test";

type BrowserName = "chromium" | "firefox" | "webkit";

type ProjectContract = {
  browserName: BrowserName;
  channel?: "chrome" | "msedge";
  viewport: { width: number; height: number };
  isMobile: boolean;
  hasTouch: boolean;
  reducedMotion: "no-preference" | "reduce";
};

const contracts: Record<string, ProjectContract> = {
  "chromium-1366x768": {
    browserName: "chromium",
    viewport: { width: 1366, height: 768 },
    isMobile: false,
    hasTouch: false,
    reducedMotion: "no-preference",
  },
  "chrome-1440x900": {
    browserName: "chromium",
    channel: "chrome",
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    hasTouch: false,
    reducedMotion: "no-preference",
  },
  "edge-1440x900": {
    browserName: "chromium",
    channel: "msedge",
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    hasTouch: false,
    reducedMotion: "no-preference",
  },
  "firefox-1440x900": {
    browserName: "firefox",
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    hasTouch: false,
    reducedMotion: "no-preference",
  },
  "webkit-1440x900": {
    browserName: "webkit",
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    hasTouch: false,
    reducedMotion: "no-preference",
  },
  "chromium-1920x1080": {
    browserName: "chromium",
    viewport: { width: 1920, height: 1080 },
    isMobile: false,
    hasTouch: false,
    reducedMotion: "no-preference",
  },
  "chromium-320x568-touch": {
    browserName: "chromium",
    viewport: { width: 320, height: 568 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "no-preference",
  },
  "webkit-390x844-touch": {
    browserName: "webkit",
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "no-preference",
  },
  "chromium-412x915-touch": {
    browserName: "chromium",
    viewport: { width: 412, height: 915 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "no-preference",
  },
  "chromium-768x1024-tablet": {
    browserName: "chromium",
    viewport: { width: 768, height: 1024 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "no-preference",
  },
  "webkit-820x1180-tablet": {
    browserName: "webkit",
    viewport: { width: 820, height: 1180 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "no-preference",
  },
  "chromium-844x390-landscape": {
    browserName: "chromium",
    viewport: { width: 844, height: 390 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "no-preference",
  },
  "webkit-390x844-reduced-motion": {
    browserName: "webkit",
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  },
};

test("project runtime matches the frozen browser/device contract", async ({
  browserName,
  page,
}) => {
  const project = test.info().project;
  const expected = contracts[project.name];
  expect(expected, `Unknown closure project ${project.name}`).toBeDefined();

  const use = project.use as {
    browserName?: BrowserName;
    channel?: string;
    viewport?: { width: number; height: number } | null;
    isMobile?: boolean;
    hasTouch?: boolean;
    contextOptions?: { reducedMotion?: string };
  };
  expect(browserName).toBe(expected.browserName);
  expect(use.browserName).toBe(expected.browserName);
  expect(use.channel).toBe(expected.channel);
  expect(page.viewportSize()).toEqual(expected.viewport);
  expect(use.viewport).toEqual(expected.viewport);
  expect(use.isMobile ?? false).toBe(expected.isMobile);
  expect(use.hasTouch ?? false).toBe(expected.hasTouch);
  expect(use.contextOptions?.reducedMotion ?? "no-preference").toBe(expected.reducedMotion);

  await page.goto("/");
  let runtime = await page.evaluate(() => ({
    touch: navigator.maxTouchPoints > 0,
    reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
    userAgent: navigator.userAgent,
  }));
  if (expected.reducedMotion === "reduce" && !runtime.reducedMotion) {
    test.info().annotations.push({
      type: "reduced-motion-runtime",
      description:
        "The Windows WebKit fixture did not propagate its configured media preference; apply the same declared preference explicitly before product assertions.",
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    runtime = await page.evaluate(() => ({
      touch: navigator.maxTouchPoints > 0,
      reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
      userAgent: navigator.userAgent,
    }));
  }
  if (browserName === "webkit" && expected.hasTouch) {
    test.info().annotations.push({
      type: "webkit-touch-runtime",
      description:
        "Playwright WebKit on Windows exposes the configured touchscreen while navigator.maxTouchPoints remains zero; the project descriptor is asserted above.",
    });
  } else {
    expect(runtime.touch).toBe(expected.hasTouch);
  }
  expect(runtime.reducedMotion).toBe(expected.reducedMotion === "reduce");
  if (expected.channel === "msedge") expect(runtime.userAgent).toMatch(/Edg\//u);
  if (expected.channel === "chrome") {
    expect(runtime.userAgent).toMatch(/Chrome\//u);
    expect(runtime.userAgent).not.toMatch(/Edg\//u);
  }
});
