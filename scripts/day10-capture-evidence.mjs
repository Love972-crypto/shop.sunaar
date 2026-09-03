import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright";

const root = process.cwd();
const outputRoot = path.join(root, "docs", "evidence", "day10", "screenshots");
const storefront = process.env.PLAYWRIGHT_STOREFRONT_URL ?? "http://127.0.0.1:3000";
const admin = process.env.PLAYWRIGHT_ADMIN_URL ?? "http://127.0.0.1:3001";

const captures = [
  { id: "storefront-desktop", url: `${storefront}/`, viewport: { width: 1440, height: 900 } },
  { id: "thread-03-desktop", url: `${storefront}/`, viewport: { width: 1440, height: 900 }, scrollSelector: ".thread-film", scrollProgress: 0.5 },
  { id: "thread-05-desktop", url: `${storefront}/`, viewport: { width: 1440, height: 900 }, scrollSelector: ".thread-film", scrollProgress: 1 },
  { id: "fashion-stage-06-desktop", url: `${storefront}/`, viewport: { width: 1440, height: 900 }, scrollSelector: "[data-fashion-stage]", scrollProgress: 1 },
  { id: "storefront-mobile", url: `${storefront}/`, viewport: { width: 390, height: 844 }, isMobile: true },
  { id: "thread-05-mobile", url: `${storefront}/`, viewport: { width: 390, height: 844 }, isMobile: true, scrollSelector: ".thread-film", scrollProgress: 1 },
  { id: "fashion-stage-06-mobile", url: `${storefront}/`, viewport: { width: 390, height: 844 }, isMobile: true, scrollSelector: "[data-fashion-stage]", scrollProgress: 1 },
  { id: "storefront-tablet", url: `${storefront}/`, viewport: { width: 820, height: 1180 }, isMobile: true },
  { id: "storefront-short-landscape", url: `${storefront}/`, viewport: { width: 844, height: 390 }, isMobile: true },
  { id: "shop-desktop", url: `${storefront}/shop?sort=newest`, viewport: { width: 1440, height: 900 } },
  { id: "shop-mobile", url: `${storefront}/shop?sort=newest`, viewport: { width: 390, height: 844 }, isMobile: true },
  { id: "wishlist-mobile", url: `${storefront}/wishlist`, viewport: { width: 390, height: 844 }, isMobile: true },
  { id: "bag-mobile", url: `${storefront}/cart`, viewport: { width: 390, height: 844 }, isMobile: true },
  { id: "checkout-desktop", url: `${storefront}/checkout`, viewport: { width: 1366, height: 768 } },
  { id: "admin-overview", url: `${admin}/`, viewport: { width: 1120, height: 800 } },
  { id: "admin-status", url: `${admin}/status`, viewport: { width: 1120, height: 800 } },
];

const demoCart = JSON.stringify([
  { productId: "lum-001", colorId: "plum", size: "S", quantity: 1 },
]);

async function main() {
  await mkdir(outputRoot, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const evidence = [];

  try {
    for (const capture of captures) {
      const context = await browser.newContext({
        viewport: capture.viewport,
        isMobile: capture.isMobile ?? false,
        hasTouch: capture.isMobile ?? false,
        reducedMotion: "no-preference",
        locale: "en-IN",
        timezoneId: "Asia/Kolkata",
      });
      if (capture.id.includes("wishlist")) {
        await context.addInitScript(() => {
          localStorage.setItem("sunaar:wishlist:v1", JSON.stringify(["lum-001", "lum-017"]));
        });
      }
      if (capture.id.includes("bag") || capture.id.includes("checkout")) {
        await context.addInitScript((cart) => {
          localStorage.setItem("sunaar:cart:v1", cart);
        }, demoCart);
      }

      const page = await context.newPage();
      const issues = [];
      page.on("console", (message) => {
        if (message.type() === "error") issues.push({ type: "console", message: message.text() });
      });
      page.on("pageerror", (error) => issues.push({ type: "pageerror", message: error.message }));
      page.on("response", (response) => {
        if (response.status() >= 400) {
          issues.push({ type: "http", status: response.status(), url: response.url() });
        }
      });

      const response = await page.goto(capture.url, { waitUntil: "networkidle", timeout: 30_000 });
      if (!response || response.status() >= 400) {
        throw new Error(`${capture.id} failed with HTTP ${response?.status() ?? "no response"}`);
      }
      await page.evaluate(() => document.fonts?.ready);
      await page.waitForTimeout(250);
      if (capture.scrollSelector) {
        await page.locator(capture.scrollSelector).evaluate((node, ratio) => {
          const element = node;
          const distance = Math.max(1, element.offsetHeight - window.innerHeight);
          window.scrollTo({
            top: element.offsetTop + distance * Number(ratio),
            behavior: "instant",
          });
        }, capture.scrollProgress);
        await page.waitForTimeout(700);
      }
      const destination = path.join(outputRoot, `${capture.id}.jpg`);
      await page.screenshot({ path: destination, type: "jpeg", quality: 90, fullPage: false });
      evidence.push({
        id: capture.id,
        url: capture.url,
        viewport: capture.viewport,
        file: path.relative(root, destination).replaceAll(path.sep, "/"),
        issues,
      });
      await context.close();
    }
  } finally {
    await browser.close();
  }

  const failures = evidence.flatMap((entry) =>
    entry.issues.map((issue) => ({ id: entry.id, ...issue })),
  );
  const manifest = {
    generatedAt: new Date().toISOString(),
    browser: "Playwright Chromium",
    captures: evidence,
    issueCount: failures.length,
    issues: failures,
  };
  await writeFile(
    path.join(outputRoot, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  if (failures.length > 0) throw new Error(`Evidence capture found ${failures.length} browser issue(s)`);
  process.stdout.write(`${JSON.stringify({ ok: true, captures: evidence.length }, null, 2)}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});
