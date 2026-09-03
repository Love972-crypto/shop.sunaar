import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { assertMinimumTouchTargets, assertNoHorizontalOverflow, observeBrowserIssues } from "./qa-helpers";

const adminUrl = process.env.PLAYWRIGHT_ADMIN_URL ?? "http://127.0.0.1:3201";

const session = {
  ok: true,
  data: {
    id: "admin_session_day19",
    user: {
      id: "admin_owner_day19",
      email: "owner@sunaar.local",
      displayName: "Sunaar Owner",
      roles: ["owner"],
      permissions: [
        "catalogue.read", "catalogue.write", "catalogue.publish", "inventory.read", "inventory.adjust",
        "orders.read", "shipments.read", "shipments.manage", "payments.read", "payments.refund",
        "returns.read", "returns.manage", "audit.read",
      ],
      twoFactorEnabled: true,
      active: true,
      lastLoginAt: "2026-08-06T09:00:00.000Z",
      createdAt: "2026-08-01T08:00:00.000Z",
      updatedAt: "2026-08-01T08:00:00.000Z",
    },
    expiresAt: "2026-08-06T17:00:00.000Z",
    idleExpiresAt: "2026-08-06T09:30:00.000Z",
  },
};

async function mockEmptyOperations(page: Page) {
  await page.route("**/v1/admin/auth/session", (route) => route.fulfill({ json: session }));
  for (const endpoint of ["products", "inventory", "orders", "returns", "audit", "outbox"]) {
    await page.route(`**/v1/admin/${endpoint}`, (route) => route.fulfill({ json: { ok: true, data: [] } }));
  }
}

async function blockingAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  return results.violations.filter((violation) => violation.impact === "critical" || violation.impact === "serious");
}

test.describe("Day 19 integrated responsive, accessibility and failure hardening", () => {
  test("keyboard-opens every admin module without overflow or console failures on every device", async ({ page }) => {
    await mockEmptyOperations(page);
    const browser = observeBrowserIssues(page);
    await page.goto(adminUrl);
    await expect(page.getByRole("heading", { name: "Every promise, in view." })).toBeVisible();
    await assertNoHorizontalOverflow(page);

    const modules = [
      ["Catalogue", "Every look, in focus."],
      ["Inventory", "Stock, without the guesswork."],
      ["Orders", "From promise to doorstep."],
      ["Returns", "Inspect with care. Resolve with proof."],
    ] as const;
    for (const [module, heading] of modules) {
      const launch = page.getByRole("button", { name: `Open ${module}` }).last();
      await launch.focus();
      await expect(launch).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("heading", { name: heading })).toBeVisible();
      await assertNoHorizontalOverflow(page);
      const back = page.getByRole("button", { name: "← Overview" });
      await back.focus();
      await expect(back).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("heading", { name: "Every promise, in view." })).toBeVisible();
    }
    await assertMinimumTouchTargets(page);
    browser.assertClean();
  });

  test("admin sign-in, overview and returns have zero critical or serious axe violations", async ({ page }, testInfo) => {
    test.skip(
      !["chrome-1440x900", "firefox-1440x900", "webkit-1440x900"].includes(testInfo.project.name),
      "Run accessibility proof once per browser engine",
    );
    let authenticated = false;
    await page.route("**/v1/admin/auth/session", (route) => authenticated
      ? route.fulfill({ json: session })
      : route.fulfill({ status: 401, json: { ok: false, error: { code: "ADMIN_UNAUTHENTICATED", message: "Sign in" } } }));
    await page.goto(adminUrl);
    await expect(page.getByRole("heading", { name: "Atelier access." })).toBeVisible();
    expect(await blockingAxeViolations(page)).toEqual([]);

    authenticated = true;
    await mockEmptyOperations(page);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Every promise, in view." })).toBeVisible();
    expect(await blockingAxeViolations(page)).toEqual([]);
    await page.getByRole("button", { name: "Open Returns" }).last().click();
    await expect(page.getByRole("heading", { name: "Inspect with care. Resolve with proof." })).toBeVisible();
    expect(await blockingAxeViolations(page)).toEqual([]);
  });

  test("system status distinguishes connected, unavailable and timeout without a blank screen", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run deterministic failure injection once");
    let mode: "connected" | "unavailable" | "timeout" = "connected";
    await page.route("**/v1/health", async (route) => {
      if (mode === "timeout") {
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        return route.fulfill({ json: { ok: true, data: { status: "ok", service: "sunaar-api", storeDriver: "memory" } } });
      }
      if (mode === "unavailable") return route.fulfill({ status: 503, json: { ok: false } });
      return route.fulfill({ json: { ok: true, data: { status: "ok", service: "sunaar-api", storeDriver: "memory" } } });
    });
    await page.route("**/v1/products?page=1", async (route) => {
      if (mode === "timeout") {
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        return route.fulfill({ json: { ok: true, data: { pageInfo: { totalItems: 48 } } } });
      }
      if (mode === "unavailable") return route.fulfill({ status: 503, json: { ok: false } });
      return route.fulfill({ json: { ok: true, data: { pageInfo: { totalItems: 48 } } } });
    });
    await page.goto(`${adminUrl}/status`);
    await expect(page.getByRole("status")).toHaveText("API connected");
    await expect(page.getByRole("region", { name: "Live backend status" })).toContainText("48");

    mode = "unavailable";
    await page.getByRole("button", { name: "Retry connection" }).click();
    await expect(page.getByRole("status")).toHaveText("API unavailable");
    await expect(page.getByRole("main")).toContainText("HTTP 503");

    mode = "timeout";
    await page.getByRole("button", { name: "Retry connection" }).click();
    await expect(page.getByRole("status"), "2.5-second timeout must be explicit").toHaveText("API timed out", { timeout: 5_000 });
    await expect(page.getByRole("main")).toContainText("did not answer within 2.5 seconds");
    await assertNoHorizontalOverflow(page);
  });

  test("workspace API loss shows recovery and a 401 immediately returns to sign-in", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run deterministic session failure once");
    let returnsMode: "down" | "expired" = "down";
    await page.route("**/v1/admin/auth/session", (route) => route.fulfill({ json: session }));
    await page.route("**/v1/admin/returns", (route) => returnsMode === "down"
      ? route.abort("connectionrefused")
      : route.fulfill({ status: 401, json: { ok: false, error: { code: "ADMIN_UNAUTHENTICATED", message: "Expired" } } }));
    for (const endpoint of ["orders", "audit", "outbox"]) {
      await page.route(`**/v1/admin/${endpoint}`, (route) => route.fulfill({ json: { ok: true, data: [] } }));
    }
    await page.goto(adminUrl);
    await page.getByRole("button", { name: "Open Returns" }).last().click();
    await expect(page.getByRole("alert").filter({ hasText: "API is unavailable" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Inspect with care. Resolve with proof." })).toBeVisible();

    returnsMode = "expired";
    await page.getByRole("button", { name: "Refresh ledgers" }).click();
    await expect(page.getByRole("heading", { name: "Atelier access." })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "secure session has expired" })).toBeVisible();
  });
});
