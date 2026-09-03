import { expect, test } from "@playwright/test";
import { assertNoHorizontalOverflow } from "./qa-helpers";

const adminStatusUrl = "http://127.0.0.1:3201/status";

const healthEnvelope = {
  ok: true,
  data: { status: "ok", service: "sunaar-api", storeDriver: "memory" },
  requestId: "req_browser",
  timestamp: "2026-08-03T00:00:00.000Z",
};

const catalogueEnvelope = {
  ok: true,
  data: { pageInfo: { totalItems: 62 } },
  requestId: "req_browser",
  timestamp: "2026-08-03T00:00:00.000Z",
};

async function mockConnected(page: import("@playwright/test").Page) {
  await page.route("**/v1/health", (route) => route.fulfill({ json: healthEnvelope }));
  await page.route("**/v1/products?page=1", (route) => route.fulfill({ json: catalogueEnvelope }));
}

test.describe("admin system status", () => {
  test("renders connected state with live catalogue count and last-check time", async ({ page }) => {
    await mockConnected(page);
    await page.goto(adminStatusUrl);
    await expect(page.getByRole("status")).toContainText("API connected");
    await expect(page.locator(".status-grid")).toContainText("62");
    await expect(page.getByText(/Last checked:/u)).not.toContainText("Not checked yet");
    await assertNoHorizontalOverflow(page);
  });

  test("renders unavailable state without blanking or crashing", async ({ page }) => {
    await page.route("**/v1/**", (route) => route.fulfill({ status: 503, json: { ok: false } }));
    await page.goto(adminStatusUrl);
    await expect(page.getByRole("status")).toContainText("API unavailable");
    await expect(page.getByRole("button", { name: "Retry connection" })).toBeEnabled();
    await expect(page.getByRole("link", { name: "Sunaar" })).toBeVisible();
  });

  test("retry recovers an unavailable state", async ({ page }) => {
    let healthy = false;
    await page.route("**/v1/health", (route) =>
      healthy
        ? route.fulfill({ json: healthEnvelope })
        : route.fulfill({ status: 503, json: { ok: false } }),
    );
    await page.route("**/v1/products?page=1", (route) =>
      healthy
        ? route.fulfill({ json: catalogueEnvelope })
        : route.fulfill({ status: 503, json: { ok: false } }),
    );
    await page.goto(adminStatusUrl);
    await expect(page.getByRole("status")).toContainText("API unavailable");
    healthy = true;
    await page.getByRole("button", { name: "Retry connection" }).click();
    await expect(page.getByRole("status")).toContainText("API connected");
  });

  test("classifies a 2.5-second abort as timeout", async ({ page }) => {
    await page.route("**/v1/**", () => new Promise(() => undefined));
    await page.goto(adminStatusUrl);
    await expect(page.getByRole("status")).toContainText("API timed out", { timeout: 5_000 });
    await expect(page.getByText("The API did not answer within 2.5 seconds.")).toBeVisible();
  });
});
