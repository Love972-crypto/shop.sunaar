import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import { assertMinimumTouchTargets, assertNoHorizontalOverflow } from "./qa-helpers";

const adminUrl = process.env.PLAYWRIGHT_ADMIN_URL ?? "http://127.0.0.1:3201";
const apiOrigin = process.env.PLAYWRIGHT_API_URL ?? "http://127.0.0.1:4200";
const ownerPassword = process.env.PLAYWRIGHT_ADMIN_PASSWORD ?? "Day10Browser!123";
const totpSecret = "JBSWY3DPEHPK3PXP";
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function decodeBase32(input: string): Buffer {
  let bits = "";
  for (const character of input.toUpperCase().replace(/=+$/u, "")) {
    bits += alphabet.indexOf(character).toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let offset = 0; offset + 8 <= bits.length; offset += 8) {
    bytes.push(Number.parseInt(bits.slice(offset, offset + 8), 2));
  }
  return Buffer.from(bytes);
}

function currentTotp(): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac("sha1", decodeBase32(totpSecret)).update(message).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const value =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);
  return (value % 1_000_000).toString().padStart(6, "0");
}

async function login(page: import("@playwright/test").Page) {
  await page.goto(adminUrl);
  await page.getByLabel("Password").fill(ownerPassword);
  await page.getByRole("button", { name: "Continue securely" }).click();
  await expect(page.getByRole("heading", { name: "Verification." })).toBeVisible();
  await page.getByLabel("6-digit code").fill(currentTotp());
  await page.getByRole("button", { name: "Open console" }).click();
  await expect(page.getByRole("heading", { name: "Every promise, in view." })).toBeVisible();
}

const mockSession = {
  ok: true,
  data: {
    id: "admin_session_day16",
    user: {
      id: "admin_owner_day16",
      email: "owner@sunaar.local",
      displayName: "Sunaar Owner",
      roles: ["owner"],
      permissions: ["catalogue.read", "inventory.read", "inventory.adjust"],
      twoFactorEnabled: true,
      active: true,
      lastLoginAt: "2026-08-05T08:00:00.000Z",
      createdAt: "2026-08-01T08:00:00.000Z",
      updatedAt: "2026-08-01T08:00:00.000Z",
    },
    expiresAt: "2026-08-05T16:00:00.000Z",
    idleExpiresAt: "2026-08-05T08:30:00.000Z",
  },
  requestId: "req_day16_session",
};

const mockProduct = {
  id: "product_day16",
  slug: "noor-zari-straight-suit",
  name: "Noor Zari Straight Suit",
  category: "suit-sets",
  categoryLabel: "Suit Sets",
  description: "A luminous zari suit.",
  fabric: "Silk blend",
  fit: "Straight",
  care: "Dry clean",
  image: "/images/products/01-noor-suit.webp",
  alternateImage: null,
  badge: "Bestseller",
  occasions: ["Festive"],
  tags: ["zari"],
  collectionSlugs: ["suit-sets"],
  status: "active",
  variants: [{
    id: "variant_day16",
    productId: "product_day16",
    sku: "SUN-001-PSUN-XS",
    size: "XS",
    colorId: "plum",
    colorName: "Midnight Plum",
    colorHex: "#21171D",
    pricePaise: 899_000,
    compareAtPaise: null,
    active: true,
  }],
  createdAt: "2026-08-01T08:00:00.000Z",
  updatedAt: "2026-08-01T08:00:00.000Z",
};

function inventory(version = 4) {
  return {
    variantId: "variant_day16",
    onHand: 8 + (version - 4),
    reserved: 1,
    available: 7 + (version - 4),
    version,
    updatedAt: "2026-08-05T09:00:00.000Z",
  };
}

async function mockInventoryWorkspace(page: import("@playwright/test").Page) {
  await page.route("**/v1/admin/auth/session", (route) => route.fulfill({ json: mockSession }));
  await page.route("**/v1/admin/products", (route) => route.fulfill({
    json: { ok: true, data: [mockProduct], requestId: "req_day16_products" },
  }));
  await page.route("**/v1/admin/inventory", (route) => route.fulfill({
    json: { ok: true, data: [inventory()], requestId: "req_day16_inventory" },
  }));
}

test.describe.serial("Day 16 admin inventory workspace", () => {
  test("renders searchable versioned stock without overflow on every device", async ({ page }) => {
    await mockInventoryWorkspace(page);
    await page.goto(adminUrl);
    await page.getByRole("button", { name: "Open Inventory" }).first().click();
    await expect(page.getByRole("heading", { name: "Stock, without the guesswork." })).toBeVisible();
    await expect(page.getByText("1 RESULTS")).toBeVisible();
    await expect(page.getByTestId("inventory-on-hand")).toHaveText("8");
    await expect(page.getByTestId("inventory-reserved")).toHaveText("1");
    await expect(page.getByTestId("inventory-available")).toHaveText("7");
    await expect(page.getByTestId("inventory-version")).toHaveText("4");
    await page.getByLabel("Find a variant").fill("PSUN-XS");
    await expect(page.getByText("1 RESULTS")).toBeVisible();
    await assertMinimumTouchTargets(page);
    await assertNoHorizontalOverflow(page);
  });

  test("commits a CSRF-protected movement and immediately changes storefront availability", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run shared inventory mutation once");
    await context.clearCookies();
    await login(page);
    await page.getByRole("button", { name: "Open Inventory" }).first().click();
    await expect(page.getByText("660 RESULTS")).toBeVisible();

    const productBeforeResponse = await page.request.get(`${apiOrigin}/v1/products/noor-zari-straight-suit`);
    expect(productBeforeResponse.status()).toBe(200);
    const productBefore = (await productBeforeResponse.json()).data;
    const variantBefore = productBefore.variants.find((variant: { sku: string }) => variant.sku === "SUN-001-PSUN-XS");
    expect(variantBefore).toBeTruthy();

    await page.getByLabel("Find a variant").fill("SUN-001-PSUN-XS");
    await expect(page.getByText("1 RESULTS")).toBeVisible();
    await page.getByRole("button", { name: /SKU SUN-001-PSUN-XS/u }).click();
    const initialOnHand = Number(await page.getByTestId("inventory-on-hand").textContent());
    const initialVersion = Number(await page.getByTestId("inventory-version").textContent());

    try {
      await page.getByLabel("Adjustment units").fill("1");
      await page.getByLabel("Movement reason").selectOption("manual_correction");
      await page.getByLabel("Reference (optional)").fill("DAY16-QA");
      await page.getByLabel("Internal note (optional)").fill("Reversible storefront availability proof");
      const adjustmentRequest = page.waitForRequest((request) =>
        request.method() === "POST" && request.url().endsWith("/v1/admin/inventory/adjustments"),
      );
      await page.getByRole("button", { name: "Commit audited movement" }).click();
      const request = await adjustmentRequest;
      expect(request.headers()["x-sunaar-admin-csrf"]).toBeTruthy();
      expect(request.postDataJSON()).toMatchObject({
        variantId: variantBefore.id,
        delta: 1,
        expectedVersion: initialVersion,
        reason: "manual_correction",
      });
      await expect(page.getByRole("status")).toContainText("+1 units committed and audited");
      await expect(page.getByTestId("inventory-on-hand")).toHaveText(String(initialOnHand + 1));
      await expect(page.getByTestId("inventory-version")).toHaveText(String(initialVersion + 1));

      const publicAfter = (await (await page.request.get(`${apiOrigin}/v1/products/noor-zari-straight-suit`)).json()).data;
      const variantAfter = publicAfter.variants.find((variant: { id: string }) => variant.id === variantBefore.id);
      expect(variantAfter.availability.availableQuantity).toBe(variantBefore.availability.availableQuantity + 1);
    } finally {
      const currentOnHand = Number(await page.getByTestId("inventory-on-hand").textContent());
      if (currentOnHand === initialOnHand + 1) {
        await page.getByLabel("Adjustment units").fill("-1");
        await page.getByLabel("Movement reason").selectOption("manual_correction");
        await page.getByLabel("Reference (optional)").fill("DAY16-QA-RESTORE");
        await page.getByLabel("Internal note (optional)").fill("Restore after reversible QA proof");
        await page.getByRole("button", { name: "Commit audited movement" }).click();
        await expect(page.getByRole("status")).toContainText("-1 units committed and audited");
      }
    }

    await expect(page.getByTestId("inventory-on-hand")).toHaveText(String(initialOnHand));
    const productRestored = (await (await page.request.get(`${apiOrigin}/v1/products/noor-zari-straight-suit`)).json()).data;
    const variantRestored = productRestored.variants.find((variant: { id: string }) => variant.id === variantBefore.id);
    expect(variantRestored.availability.availableQuantity).toBe(variantBefore.availability.availableQuantity);
    await page.getByRole("button", { name: "Secure logout" }).click();
  });

  test("detects a stale version, refreshes stock and requires an explicit retry", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run stale conflict UX once");
    await context.addCookies([{
      name: "sunaar_admin_csrf",
      value: "day16-mock-csrf",
      url: adminUrl,
    }]);
    let inventoryReads = 0;
    await page.route("**/v1/admin/auth/session", (route) => route.fulfill({ json: mockSession }));
    await page.route("**/v1/admin/products", (route) => route.fulfill({
      json: { ok: true, data: [mockProduct], requestId: "req_day16_products" },
    }));
    await page.route("**/v1/admin/inventory", (route) => {
      inventoryReads += 1;
      return route.fulfill({
        json: { ok: true, data: [inventory(inventoryReads === 1 ? 4 : 5)], requestId: "req_day16_inventory" },
      });
    });
    await page.route("**/v1/admin/inventory/adjustments", (route) => route.fulfill({
      status: 409,
      json: {
        ok: false,
        error: { code: "INVENTORY_VERSION_CONFLICT", message: "Inventory changed since it was loaded" },
        requestId: "req_day16_conflict",
      },
    }));

    await page.goto(adminUrl);
    await page.getByRole("button", { name: "Open Inventory" }).first().click();
    await expect(page.getByTestId("inventory-version")).toHaveText("4");
    await page.getByRole("button", { name: "Commit audited movement" }).click();
    await expect(page.locator(".inventory-message[role=alert]")).toContainText("Stock changed in another session");
    await expect(page.getByTestId("inventory-version")).toHaveText("5");
    expect(inventoryReads).toBe(2);
  });
});
