import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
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
    id: "admin_session_mock",
    user: {
      id: "admin_owner_mock",
      email: "owner@sunaar.local",
      displayName: "Sunaar Owner",
      roles: ["owner"],
      permissions: ["catalogue.read", "catalogue.write", "catalogue.publish"],
      twoFactorEnabled: true,
      active: true,
      lastLoginAt: "2026-08-05T08:00:00.000Z",
      createdAt: "2026-08-01T08:00:00.000Z",
      updatedAt: "2026-08-01T08:00:00.000Z",
    },
    expiresAt: "2026-08-05T16:00:00.000Z",
    idleExpiresAt: "2026-08-05T08:30:00.000Z",
  },
  requestId: "req_day15_mock",
};

const mockProduct = {
  id: "product_mock_aabha",
  slug: "aabha-antique-gold-lehenga",
  name: "Aabha Antique Gold Lehenga",
  category: "lehengas",
  categoryLabel: "Lehengas",
  description: "An antique-gold lehenga shaped for contemporary ceremony.",
  fabric: "Silk blend",
  fit: "Fitted",
  care: "Dry clean",
  image: "/images/products/11-aabha-lehenga.webp",
  alternateImage: "/images/products/alt-11-aabha-lehenga.webp",
  badge: "Limited",
  occasions: ["Wedding"],
  tags: ["gold"],
  collectionSlugs: ["lehengas"],
  status: "active",
  variants: [{
    id: "variant_mock_aabha",
    productId: "product_mock_aabha",
    sku: "SUN-AAB-GOL-XS",
    size: "XS",
    colorId: "gold",
    colorName: "Antique Gold",
    colorHex: "#b9975b",
    pricePaise: 1_999_000,
    compareAtPaise: null,
    active: true,
  }],
  createdAt: "2026-08-01T08:00:00.000Z",
  updatedAt: "2026-08-01T08:00:00.000Z",
};

test.describe.serial("Day 15 admin catalogue workspace", () => {
  test("renders the API catalogue workspace without overflow on every device", async ({ page }) => {
    await page.route("**/v1/admin/auth/session", (route) => route.fulfill({ json: mockSession }));
    await page.route("**/v1/admin/products", (route) => route.fulfill({
      json: { ok: true, data: [mockProduct], requestId: "req_day15_products" },
    }));
    await page.goto(adminUrl);
    await page.getByRole("button", { name: "Open Catalogue" }).first().click();
    await expect(page.getByRole("heading", { name: "Every look, in focus." })).toBeVisible();
    await expect(page.getByText("1 RESULTS")).toBeVisible();
    await expect(page.getByLabel("Product name")).toHaveValue(mockProduct.name);
    await expect(page.locator(".media-inspector img")).toHaveCount(2);
    await assertMinimumTouchTargets(page);
    await assertNoHorizontalOverflow(page);
  });

  test("searches, edits, drafts and explicitly publishes through CSRF-protected API calls", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run shared catalogue mutations once");
    await context.clearCookies();
    await login(page);
    await page.getByRole("button", { name: "Open Catalogue" }).first().click();
    await expect(page.getByText("48 RESULTS")).toBeVisible();

    await page.getByLabel("Search catalogue").fill("Noor Zari");
    const row = page.getByRole("button", { name: /Noor Zari Straight Suit/u });
    await expect(row).toHaveCount(1);
    await row.click();
    await expect(page.getByLabel("Product name")).toHaveValue("Noor Zari Straight Suit");
    const originalPublic = await page.request.get(`${apiOrigin}/v1/products/noor-zari-straight-suit`);
    expect(originalPublic.status()).toBe(200);

    const media = page.locator(".media-inspector img");
    await expect(media).toHaveCount(2);
    expect(await media.evaluateAll((images) => images.map((image) => ({
      alt: image.getAttribute("alt"),
      width: (image as HTMLImageElement).naturalWidth,
      height: (image as HTMLImageElement).naturalHeight,
    })))).toEqual([
      { alt: "Noor Zari Straight Suit, primary catalogue view", width: 960, height: 1200 },
      { alt: "Noor Zari Straight Suit, alternate catalogue view", width: 960, height: 1501 },
    ]);

    const originalName = "Noor Zari Straight Suit";
    const qaName = `${originalName} · Day 15 QA`;
    try {
      await page.getByLabel("Product name").fill(qaName);
      const updateRequest = page.waitForRequest((request) =>
        request.method() === "PATCH" && request.url().includes("/v1/admin/products/"),
      );
      await page.getByRole("button", { name: "Save audited changes" }).click();
      const savedRequest = await updateRequest;
      expect(savedRequest.headers()["x-sunaar-admin-csrf"]).toBeTruthy();
      expect(savedRequest.postDataJSON()).not.toHaveProperty("status");
      await expect(page.getByRole("status")).toContainText("saved and audited");

      const publicRenamed = await page.request.get(`${apiOrigin}/v1/products/noor-zari-straight-suit`);
      expect(publicRenamed.status()).toBe(200);
      expect((await publicRenamed.json()).data.name).toBe(qaName);

      await page.getByLabel("Lifecycle").last().selectOption("draft");
      const draftRequest = page.waitForRequest((request) =>
        request.method() === "PATCH" && request.url().includes("/v1/admin/products/"),
      );
      await page.getByRole("button", { name: "Save audited changes" }).click();
      expect((await draftRequest).postDataJSON()).toMatchObject({ status: "draft" });
      await expect(page.getByRole("button", { name: "Publish product" })).toBeVisible();
      const hiddenPublic = await page.request.get(`${apiOrigin}/v1/products/noor-zari-straight-suit`, { failOnStatusCode: false });
      expect(hiddenPublic.status()).toBe(404);

      await page.getByRole("button", { name: "Publish product" }).click();
      const publishRequest = page.waitForRequest((request) =>
        request.method() === "POST" && request.url().endsWith("/publish"),
      );
      await page.getByRole("button", { name: "Yes, publish" }).click();
      const publishedRequest = await publishRequest;
      expect(publishedRequest.headers()["x-sunaar-admin-csrf"]).toBeTruthy();
      await expect(page.getByRole("status")).toContainText("published to the customer catalogue");
      expect((await page.request.get(`${apiOrigin}/v1/products/noor-zari-straight-suit`)).status()).toBe(200);
    } finally {
      const nameField = page.getByLabel("Product name");
      if (await nameField.count()) {
        await nameField.fill(originalName);
        await page.getByLabel("Lifecycle").last().selectOption("active");
        const saveButton = page.getByRole("button", { name: "Save audited changes" });
        if (await saveButton.isEnabled()) {
          await saveButton.click();
          await expect(page.getByRole("status")).toContainText("saved and audited");
        }
      }
    }

    await page.getByRole("button", { name: "Secure logout" }).click();
    await expect(page.getByRole("heading", { name: "Atelier access." })).toBeVisible();
  });

  test("keeps existing variants inspection-only while secure onboarding owns uploads", async ({}, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run source contract once");
    const implementation = await readFile("apps/admin/app/catalogue-workspace.tsx", "utf8");
    const creation = await readFile("apps/admin/app/product-creation-workspace.tsx", "utf8");
    const apiClient = await readFile("apps/admin/lib/admin-api.ts", "utf8");
    expect(implementation).toContain("VARIANTS / INSPECTION");
    expect(implementation).toContain("ProductCreationWorkspace");
    expect(creation).toContain('type="file"');
    expect(creation).toContain('accept="image/jpeg,image/png,image/webp,image/avif"');
    expect(creation).toContain("onUploadImage");
    expect(apiClient).toContain("uploadAdminProductMedia");
    expect(apiClient).toContain('"/admin/media/uploads"');
    expect(apiClient).toMatch(/uploadAdminProductMedia[\s\S]*?\{ mutation: true \}/u);
  });
});
