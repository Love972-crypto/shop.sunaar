import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const baseUrl = process.env.PLAYWRIGHT_STOREFRONT_URL ?? "http://127.0.0.1:3000";
const outputPath = path.join(
  process.cwd(),
  "docs",
  "evidence",
  "day10",
  "generated",
  "mobile-performance.json",
);
const profile = "390x844, touch, 4x CPU, emulated slow 4G";
const thresholds = Object.freeze({ lcp: 2_500, cls: 0.1, inp: 200 });
const runsPerRoute = 3;

const median = (values) => {
  const ordered = [...values].sort((left, right) => left - right);
  return ordered[Math.floor(ordered.length / 2)];
};

const targetFor = (pathname) => new URL(pathname, `${baseUrl.replace(/\/$/u, "")}/`).toString();

async function waitForMeasuredPaint(page) {
  await page.locator("html[data-store-hydrated='true']").waitFor({ state: "attached" });
  await page.evaluate(() => document.fonts?.ready);
  // Give buffered paint and layout-shift observers time to receive the settled
  // candidate before the first user interaction closes the LCP window.
  await page.waitForTimeout(2_500);
}

const routes = Object.freeze([
  {
    id: "home",
    path: "/",
    interaction: "open/close mobile navigation, then enter the fashion-stage chapter",
    exercise: async (page) => {
      const menu = page.getByRole("button", { name: "Open menu" });
      await menu.click();
      const navigation = page.getByRole("dialog", { name: "Navigation menu" });
      await navigation.waitFor({ state: "visible" });
      await navigation.getByRole("button", { name: "Close menu" }).click();
      await navigation.waitFor({ state: "hidden" });
      await page.locator("[data-fashion-stage]").scrollIntoViewIfNeeded();
    },
  },
  {
    id: "shop-newest",
    path: "/shop?sort=newest",
    interaction: "reveal the next 16 catalogue pieces",
    exercise: async (page) => {
      const gridItems = page.locator(".catalogue-product-grid [role='listitem']");
      const initialCount = await gridItems.count();
      if (initialCount !== 16) {
        throw new Error(`Shop performance interaction expected 16 initial cards, received ${initialCount}`);
      }
      const reveal = page.getByRole("button", { name: /Reveal the next 16 pieces/iu });
      await reveal.scrollIntoViewIfNeeded();
      await reveal.click();
      await gridItems.nth(31).waitFor({ state: "attached" });
      const revealedCount = await gridItems.count();
      if (revealedCount !== 32) {
        throw new Error(`Shop performance interaction expected 32 revealed cards, received ${revealedCount}`);
      }
    },
  },
  {
    id: "search",
    path: "/search",
    interaction: "type a predictive search, keyboard-select a suggestion, then dismiss it",
    exercise: async (page) => {
      const input = page.getByRole("combobox", { name: "Search the Sunaar wardrobe" });
      await input.pressSequentially("saree", { delay: 35 });
      const suggestions = page.getByRole("listbox", { name: "Search suggestions" });
      await suggestions.waitFor({ state: "visible" });
      const suggestionCount = await suggestions.getByRole("option").count();
      if (suggestionCount <= 0) throw new Error("Search performance interaction produced no suggestions");
      await input.press("ArrowDown");
      const activeDescendant = await input.getAttribute("aria-activedescendant");
      if (!activeDescendant) throw new Error("Search performance interaction did not activate a suggestion");
      await input.press("Escape");
      await suggestions.waitFor({ state: "detached" });
      if (await input.inputValue() !== "saree") {
        throw new Error("Search performance interaction lost the shopper query while dismissing suggestions");
      }
    },
  },
  {
    id: "product-noor",
    path: "/product/noor-zari-straight-suit",
    interaction: "advance Full look to Garment detail and select a size",
    exercise: async (page) => {
      await page.getByRole("button", { name: "Next image" }).click();
      await page.waitForFunction(
        () => document.querySelector(".product-image-caption span")?.textContent?.trim() === "Garment detail",
      );
      const activeView = await page.locator(".product-image-caption span").first().textContent();
      if (activeView?.trim() !== "Garment detail") {
        throw new Error(`Product performance interaction expected Garment detail, received ${activeView}`);
      }
      const firstSize = page.locator(".variant-group--size .detail-sizes button").first();
      await firstSize.scrollIntoViewIfNeeded();
      await firstSize.click();
      if (await firstSize.getAttribute("aria-pressed") !== "true") {
        throw new Error("Product performance interaction did not retain the selected size");
      }
    },
  },
]);

async function runRoute(browser, route, index) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
    reducedMotion: "no-preference",
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 150,
    downloadThroughput: 200_000,
    uploadThroughput: 93_750,
    connectionType: "cellular4g",
  });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

  await page.addInitScript(() => {
    window.__sunaarVitals = { lcp: 0, cls: 0, interactions: [] };
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) window.__sunaarVitals.lcp = entry.startTime;
      }).observe({ type: "largest-contentful-paint", buffered: true });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) window.__sunaarVitals.cls += entry.value;
        }
      }).observe({ type: "layout-shift", buffered: true });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.interactionId > 0) window.__sunaarVitals.interactions.push(entry.duration);
        }
      }).observe({ type: "event", buffered: true, durationThreshold: 16 });
    } catch (error) {
      window.__sunaarVitals.observerError = String(error);
    }
  });

  const startedAt = Date.now();
  const target = targetFor(route.path);
  try {
    const response = await page.goto(target, { waitUntil: "networkidle", timeout: 60_000 });
    if (!response?.ok()) {
      throw new Error(`Performance route ${route.id} run ${index} failed: HTTP ${response?.status()}`);
    }
    await waitForMeasuredPaint(page);
    await route.exercise(page);
    // Event Timing entries are dispatched asynchronously after presentation.
    await page.waitForTimeout(1_000);

    const vitals = await page.evaluate(() => ({
      lcp: window.__sunaarVitals.lcp,
      cls: window.__sunaarVitals.cls,
      inp: Math.max(0, ...window.__sunaarVitals.interactions),
      interactions: window.__sunaarVitals.interactions.length,
      observerError: window.__sunaarVitals.observerError ?? null,
    }));
    if (vitals.observerError) throw new Error(`Performance observer failed: ${vitals.observerError}`);
    if (vitals.lcp <= 0 || vitals.interactions <= 0) {
      throw new Error(
        `Performance route ${route.id} run ${index} did not capture complete LCP/INP data`,
      );
    }
    return { run: index, elapsedMs: Date.now() - startedAt, ...vitals };
  } finally {
    await context.close();
  }
}

function summarizeRoute(route, runs) {
  const medians = {
    lcp: median(runs.map((run) => run.lcp)),
    cls: median(runs.map((run) => run.cls)),
    inp: median(runs.map((run) => run.inp)),
  };
  const gates = {
    lcp: medians.lcp <= thresholds.lcp,
    cls: medians.cls <= thresholds.cls,
    inp: medians.inp <= thresholds.inp,
  };
  return {
    id: route.id,
    path: route.path,
    target: targetFor(route.path),
    interaction: route.interaction,
    runs,
    medians,
    gates,
    passed: Object.values(gates).every(Boolean),
  };
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const runsByRoute = new Map(routes.map((route) => [route.id, []]));
  try {
    // Interleave routes by pass so a warm server or transient host pressure is
    // distributed across the matrix rather than concentrated in one route.
    for (let index = 1; index <= runsPerRoute; index += 1) {
      for (const route of routes) {
        runsByRoute.get(route.id).push(await runRoute(browser, route, index));
      }
    }
  } finally {
    await browser.close();
  }

  const routeReports = routes.map((route) => summarizeRoute(route, runsByRoute.get(route.id)));
  const report = {
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    profile,
    thresholds,
    runsPerRoute,
    methodology: {
      context: "fresh isolated browser context for every route/run",
      lcp: "LargestContentfulPaint buffered observer before first interaction",
      cls: "cumulative layout shifts excluding recent-input shifts",
      inp: "maximum PerformanceEventTiming duration from declared route interaction (lab proxy)",
    },
    routes: routeReports,
    summary: {
      routes: routeReports.length,
      totalRuns: routeReports.reduce((total, route) => total + route.runs.length, 0),
      passedRoutes: routeReports.filter((route) => route.passed).length,
    },
    passed: routeReports.every((route) => route.passed),
  };
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.passed) process.exitCode = 1;
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    process.exitCode = 1;
  });
}

export {
  median,
  runRoute as measurePerformanceRoute,
  profile,
  routes as performanceRoutes,
  runsPerRoute,
  summarizeRoute,
  thresholds,
};
