import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import {
  assertMinimumTouchTargets,
  assertNoHorizontalOverflow,
  observeBrowserIssues,
} from "./qa-helpers";

const adminUrl = process.env.PLAYWRIGHT_ADMIN_URL ?? "http://127.0.0.1:3201";
const storefrontUrl = process.env.PLAYWRIGHT_STOREFRONT_URL ?? "http://127.0.0.1:3200";
const apiOrigin = process.env.PLAYWRIGHT_API_URL ?? "http://127.0.0.1:4200";
const ownerEmail = "owner@sunaar.local";
const ownerPassword = process.env.PLAYWRIGHT_ADMIN_PASSWORD ?? "Day10Browser!123";
const totpSecret = "JBSWY3DPEHPK3PXP";
const base32Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

type UploadedMedia = {
  id: string;
  url: string;
  contentType: string;
  width: number;
  height: number;
  bytes: number;
  originalFilename: string;
};

type CreatedProduct = {
  id: string;
  slug: string;
  name: string;
  status: "draft" | "active" | "archived";
};

type AdminProductRecord = CreatedProduct & {
  variants: Array<{
    id: string;
    sku: string;
    pricePaise: number;
  }>;
};

type PublicProduct = CreatedProduct & {
  primaryMedia: { url: string };
  variants: Array<{
    id: string;
    sku: string;
    pricePaise: number;
    availability: { inStock: boolean; availableQuantity?: number };
  }>;
};

type ErrorEnvelope = {
  ok: false;
  error: { code: string; message: string; details?: unknown };
  requestId: string;
};

function decodeBase32(input: string): Buffer {
  let bits = "";
  for (const character of input.toUpperCase().replace(/=+$/u, "")) {
    const index = base32Alphabet.indexOf(character);
    if (index < 0) throw new Error("Invalid base32 test secret");
    bits += index.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let offset = 0; offset + 8 <= bits.length; offset += 8) {
    bytes.push(Number.parseInt(bits.slice(offset, offset + 8), 2));
  }
  return Buffer.from(bytes);
}

function currentTotp(): string {
  const counter = Math.floor(Date.now() / 30_000);
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", decodeBase32(totpSecret)).update(message).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const code =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);
  return (code % 1_000_000).toString().padStart(6, "0");
}

async function login(page: Page): Promise<void> {
  await page.goto(adminUrl);
  await page.getByLabel("Work email").fill(ownerEmail);
  await page.getByLabel("Password").fill(ownerPassword);
  await page.getByRole("button", { name: "Continue securely" }).click();
  await expect(page.getByRole("heading", { name: "Verification." })).toBeVisible();
  await page.getByLabel("6-digit code").fill(currentTotp());
  await page.getByRole("button", { name: "Open console" }).click();
  await expect(page.getByRole("heading", { name: "Every promise, in view." })).toBeVisible();
}

async function adminCsrf(context: BrowserContext): Promise<string> {
  const cookies = await context.cookies(apiOrigin);
  const value = cookies.find((cookie) => cookie.name === "sunaar_admin_csrf")?.value;
  if (!value) throw new Error("Admin CSRF cookie was not issued");
  return value;
}

async function uploadImage(
  page: Page,
  csrf: string,
  input: { fileName: string; contentType: string; bytes: Buffer },
): Promise<UploadedMedia> {
  const response = await page.request.post(`${apiOrigin}/v1/admin/media/uploads`, {
    headers: { "x-sunaar-admin-csrf": csrf },
    data: {
      fileName: input.fileName,
      contentType: input.contentType,
      dataBase64: input.bytes.toString("base64"),
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  return ((await response.json()) as { data: UploadedMedia }).data;
}

function productPayload(input: {
  slug: string;
  sku: string;
  media: UploadedMedia;
  openingStock?: number;
  pricePaise?: number;
}) {
  return {
    slug: input.slug,
    name: "QA Moonlight Column Dress",
    categorySlug: "dresses",
    categoryName: "Dresses",
    description: "A clean column silhouette created to verify the real catalogue workflow.",
    fabric: "Silk satin",
    fit: "Column fit",
    care: "Dry clean only",
    badge: "new" as const,
    occasions: ["evening"],
    tags: ["qa-created"],
    collectionSlugs: ["dresses"],
    media: [{
      id: input.media.id,
      url: input.media.url,
      alt: "Model wearing the QA Moonlight Column Dress",
      width: input.media.width,
      height: input.media.height,
      position: 0,
    }],
    variants: [{
      sku: input.sku,
      size: "M",
      colour: { name: "Moonlight Ivory", hex: "#F7F2E9" },
      pricePaise: input.pricePaise ?? 749_000,
      compareAtPricePaise: 899_000,
      openingStock: input.openingStock ?? 7,
      active: true,
    }],
  };
}

async function expectApiError(
  response: import("@playwright/test").APIResponse,
  expectedStatus: number,
  expectedCode: string,
): Promise<ErrorEnvelope> {
  expect(response.status(), await response.text()).toBe(expectedStatus);
  const payload = (await response.json()) as ErrorEnvelope;
  expect(payload.ok).toBe(false);
  expect(payload.error.code).toBe(expectedCode);
  expect(payload.requestId).toBeTruthy();
  return payload;
}

test.describe.serial("Add new product regression", () => {
  test("requires an authenticated, CSRF-protected administrator", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run shared authentication mutation once");
    const image = await readFile("public/images/products/01-noor-straight-suit.webp");
    const anonymous = await page.request.post(`${apiOrigin}/v1/admin/media/uploads`, {
      data: {
        fileName: "anonymous.webp",
        contentType: "image/webp",
        dataBase64: image.toString("base64"),
      },
    });
    await expectApiError(anonymous, 401, "ADMIN_UNAUTHENTICATED");

    await login(page);
    const withoutCsrf = await page.request.post(`${apiOrigin}/v1/admin/media/uploads`, {
      data: {
        fileName: "missing-csrf.webp",
        contentType: "image/webp",
        dataBase64: image.toString("base64"),
      },
    });
    await expectApiError(withoutCsrf, 403, "CSRF_INVALID");
    expect(await adminCsrf(context)).toBeTruthy();
  });

  test("rejects spoofed, corrupt and oversized image uploads", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run shared upload mutations once");
    test.setTimeout(120_000);
    await login(page);
    const csrf = await adminCsrf(context);
    const validImage = await readFile("public/images/products/01-noor-straight-suit.webp");

    const unsupported = await page.request.post(`${apiOrigin}/v1/admin/media/uploads`, {
      headers: { "x-sunaar-admin-csrf": csrf },
      data: {
        fileName: "spoofed.gif",
        contentType: "image/gif",
        dataBase64: validImage.toString("base64"),
      },
    });
    await expectApiError(unsupported, 400, "UNSUPPORTED_MEDIA_TYPE");

    const corrupt = await page.request.post(`${apiOrigin}/v1/admin/media/uploads`, {
      headers: { "x-sunaar-admin-csrf": csrf },
      data: {
        fileName: "corrupt.webp",
        contentType: "image/webp",
        dataBase64: Buffer.from("not an image").toString("base64"),
      },
    });
    await expectApiError(corrupt, 400, "INVALID_IMAGE_DATA");

    const oversized = await page.request.post(`${apiOrigin}/v1/admin/media/uploads`, {
      headers: { "x-sunaar-admin-csrf": csrf },
      data: {
        fileName: "oversized.webp",
        contentType: "image/webp",
        dataBase64: Buffer.alloc(12 * 1024 * 1024 + 1).toString("base64"),
      },
    });
    await expectApiError(oversized, 413, "IMAGE_TOO_LARGE");
  });

  test("creates a draft with opening stock, protects uniqueness, then publishes it", async ({
    page,
    context,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run shared catalogue mutation once");
    test.setTimeout(120_000);
    await login(page);
    const browser = observeBrowserIssues(page);
    const csrf = await adminCsrf(context);
    const primaryBytes = await readFile("public/images/products/01-noor-straight-suit.webp");
    const media = await uploadImage(page, csrf, {
      fileName: "qa-moonlight-column.webp",
      contentType: "image/webp",
      bytes: primaryBytes,
    });
    expect(media.url).toMatch(/^https?:\/\//u);
    expect(media.width).toBeGreaterThan(0);
    expect(media.height).toBeGreaterThan(0);
    expect(media.bytes).toBe(primaryBytes.byteLength);
    const publicMedia = await page.request.get(media.url);
    expect(publicMedia.ok()).toBeTruthy();
    expect(publicMedia.headers()["content-type"]).toContain("image/webp");
    expect(publicMedia.headers()["cross-origin-resource-policy"]).toBe("cross-origin");
    expect(Buffer.compare(Buffer.from(await publicMedia.body()), primaryBytes)).toBe(0);

    const unique = `${Date.now()}-${testInfo.workerIndex}`;
    const slug = `qa-moonlight-column-${unique}`;
    const sku = `QA-MOON-${unique}`.toUpperCase();
    const payload = productPayload({ slug, sku, media });

    const invalidPrice = await page.request.post(`${apiOrigin}/v1/admin/products`, {
      headers: {
        "x-sunaar-admin-csrf": csrf,
        "idempotency-key": `qa-invalid-price-${unique}`,
      },
      data: productPayload({ slug: `${slug}-bad-price`, sku: `${sku}-BADP`, media, pricePaise: 0 }),
    });
    await expectApiError(invalidPrice, 400, "VALIDATION_FAILED");

    const invalidStock = await page.request.post(`${apiOrigin}/v1/admin/products`, {
      headers: {
        "x-sunaar-admin-csrf": csrf,
        "idempotency-key": `qa-invalid-stock-${unique}`,
      },
      data: productPayload({ slug: `${slug}-bad-stock`, sku: `${sku}-BADS`, media, openingStock: -1 }),
    });
    await expectApiError(invalidStock, 400, "VALIDATION_FAILED");

    const create = await page.request.post(`${apiOrigin}/v1/admin/products`, {
      headers: {
        "x-sunaar-admin-csrf": csrf,
        "idempotency-key": `qa-product-create-${unique}`,
      },
      data: payload,
    });
    expect(create.status(), await create.text()).toBe(201);
    const created = ((await create.json()) as { data: CreatedProduct }).data;
    expect(created).toEqual({
      id: expect.any(String),
      slug,
      name: payload.name,
      status: "draft",
    });

    const adminProductsResponse = await page.request.get(`${apiOrigin}/v1/admin/products`);
    expect(adminProductsResponse.ok()).toBeTruthy();
    const adminProduct = ((await adminProductsResponse.json()) as { data: AdminProductRecord[] })
      .data.find((product) => product.id === created.id);
    expect(adminProduct).toBeTruthy();
    expect(adminProduct?.variants).toHaveLength(1);
    expect(adminProduct?.variants[0]).toMatchObject({ sku, pricePaise: 749_000 });
    const variantId = adminProduct?.variants[0]?.id;
    expect(variantId).toBeTruthy();

    const hidden = await page.request.get(`${apiOrigin}/v1/products/${slug}`, {
      failOnStatusCode: false,
    });
    expect(hidden.status()).toBe(404);

    const inventoryResponse = await page.request.get(`${apiOrigin}/v1/admin/inventory`);
    expect(inventoryResponse.ok()).toBeTruthy();
    const inventory = ((await inventoryResponse.json()) as {
      data: Array<{
        variantId: string;
        onHand: number;
        reserved: number;
        available: number;
        version: number;
      }>;
    }).data.find((record) => record.variantId === variantId);
    expect(inventory).toMatchObject({
      variantId,
      onHand: 7,
      reserved: 0,
      available: 7,
      version: 1,
    });

    const duplicateSlug = await page.request.post(`${apiOrigin}/v1/admin/products`, {
      headers: {
        "x-sunaar-admin-csrf": csrf,
        "idempotency-key": `qa-duplicate-slug-${unique}`,
      },
      data: productPayload({ slug, sku: `${sku}-OTHER`, media }),
    });
    await expectApiError(duplicateSlug, 409, "PRODUCT_SLUG_CONFLICT");

    const duplicateSku = await page.request.post(`${apiOrigin}/v1/admin/products`, {
      headers: {
        "x-sunaar-admin-csrf": csrf,
        "idempotency-key": `qa-duplicate-sku-${unique}`,
      },
      data: productPayload({ slug: `${slug}-other`, sku, media }),
    });
    await expectApiError(duplicateSku, 409, "SKU_CONFLICT");

    const publish = await page.request.post(
      `${apiOrigin}/v1/admin/products/${encodeURIComponent(created.id)}/publish`,
      {
        headers: { "x-sunaar-admin-csrf": csrf },
        data: {},
      },
    );
    expect(publish.status(), await publish.text()).toBe(200);
    expect(((await publish.json()) as { data: CreatedProduct }).data.status).toBe("active");

    const publicProduct = await page.request.get(`${apiOrigin}/v1/products/${slug}`);
    expect(publicProduct.ok()).toBeTruthy();
    const publicData = ((await publicProduct.json()) as { data: PublicProduct }).data;
    expect(publicData).toMatchObject({ slug, name: payload.name });
    expect(publicData.variants[0]?.availability).toEqual({
      inStock: true,
      availableQuantity: 7,
    });

    await page.goto(`/product/${slug}`);
    await expect(page.getByRole("heading", { level: 1, name: payload.name })).toBeVisible();
    await expect(page.getByText("₹7,490").first()).toBeVisible();
    await assertNoHorizontalOverflow(page);
    browser.assertClean();
  });

  test("publishes a real product through the complete keyboard-addressable admin workflow", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run shared UI catalogue mutation once");
    test.setTimeout(120_000);
    const unique = Date.now().toString(36);
    const productName = `UI QA Moonlight ${unique.toUpperCase()}`;
    const sku = `QA-UI-${unique.toUpperCase()}`;

    await login(page);
    const browser = observeBrowserIssues(page);
    await page.getByRole("button", { name: "Open Catalogue" }).first().click();
    await page.getByRole("button", { name: "Add new product" }).click();
    await expect(page.getByRole("heading", { name: "Create a new piece." })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Product identity" })).toBeFocused();

    await page.getByLabel("Product name").fill(productName);
    const slug = await page.getByLabel("URL slug").inputValue();
    expect(slug).toMatch(/^ui-qa-moonlight-/u);
    await page.getByLabel("Category").selectOption("dresses");
    await page.getByLabel("Collection").selectOption("dresses");
    await page.getByLabel("Occasion").selectOption("evening");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "Story and photography" })).toBeFocused();

    await expect(page.getByRole("button", { name: "02 Story & media" })).toHaveAttribute(
      "aria-current",
      "step",
    );
    await page.getByLabel("Product description").fill(
      "A luminous satin column dress with a clean neckline and fluid evening movement.",
    );
    await page.getByLabel("Fabric and construction").fill("Silk satin with a lined bodice");
    await page.getByLabel("Fit and silhouette").fill("Fitted column silhouette");
    const choosePrimaryImage = page.getByRole("button", { name: "Choose primary image" });
    await expect(choosePrimaryImage).toBeVisible();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(choosePrimaryImage).toBeFocused();
    await expect(choosePrimaryImage).toHaveAttribute("data-validation-invalid", "true");
    await page.locator("#new-product-primary-image").setInputFiles(
      "public/images/products/01-noor-straight-suit.webp",
    );
    await expect(page.getByText("Primary image upload complete.")).toBeVisible();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "Sizes, prices and stock" })).toBeFocused();

    await page.getByLabel("SKU 1").fill(sku);
    await page.getByLabel("Size 1").selectOption("M");
    await page.getByLabel("Colour name 1").fill("Moonlight Ivory");
    await page.getByLabel("Colour hex 1").fill("#F7F2E9");
    await page.getByLabel("Price 1", { exact: true }).fill("7490");
    await page.getByLabel("Compare-at price 1", { exact: true }).fill("8990");
    await page.getByLabel("Opening stock 1").fill("7");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "Review and publish" })).toBeFocused();

    await expect(page.getByRole("button", { name: "04 Review" })).toHaveAttribute(
      "aria-current",
      "step",
    );
    await expect(page.getByText(sku)).toBeVisible();
    await page.getByRole("button", { name: "Publish product" }).click();
    await expect(page.getByRole("heading", { name: "Ready for the atelier." })).toBeVisible();
    await expect(page.locator(".creation-complete")).toBeFocused();
    await page.getByRole("button", { name: "Return to catalogue" }).click();
    await expect(page.getByRole("button", { name: "Add new product" })).toBeFocused();

    const publicResponse = await page.request.get(`${apiOrigin}/v1/products/${slug}`);
    expect(publicResponse.ok(), await publicResponse.text()).toBeTruthy();
    const published = ((await publicResponse.json()) as { data: PublicProduct }).data;
    expect(published).toMatchObject({ slug, name: productName });
    expect(published.variants[0]?.availability.availableQuantity).toBe(7);
    expect(published.primaryMedia.url).toMatch(
      new RegExp(`^${apiOrigin.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}/v1/media/uploads/`, "u"),
    );
    const mediaPath = new URL(published.primaryMedia.url).pathname;
    const storefrontMedia = await page.request.get(`${storefrontUrl}${mediaPath}`);
    expect(storefrontMedia.status()).toBe(200);
    expect(storefrontMedia.headers()["content-type"]).toContain("image/webp");
    expect(storefrontMedia.headers()["cache-control"]).toContain("immutable");
    expect(storefrontMedia.headers()["x-content-type-options"]).toBe("nosniff");
    expect(storefrontMedia.headers()["cross-origin-resource-policy"]).toBe("same-origin");

    await page.goto(`/product/${slug}`);
    await expect(page.getByRole("heading", { level: 1, name: productName })).toBeVisible();
    const modelImage = page.locator(".product-main-model");
    await expect(modelImage).toHaveAttribute("src", mediaPath);
    await expect.poll(() => modelImage.evaluate((image) => {
      const element = image as HTMLImageElement;
      return element.complete && element.naturalWidth > 0 && element.naturalHeight > 0;
    })).toBe(true);
    await assertNoHorizontalOverflow(page);
    browser.assertClean();
  });

  test("blocks API-hostile identifiers, money and stock before review", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run the adversarial wizard flow once");
    test.setTimeout(120_000);
    const createKeys: string[] = [];
    let submittedProduct: ReturnType<typeof productPayload> | null = null;
    await page.context().addCookies([{ name: "sunaar_admin_csrf", value: "qa-csrf", url: adminUrl }]);
    await page.route("**/v1/admin/auth/session", (route) => route.fulfill({ json: {
      ok: true,
      data: {
        id: "admin_session_boundary",
        user: {
          id: "admin_owner_boundary",
          email: ownerEmail,
          displayName: "Sunaar Owner",
          roles: ["owner"],
          permissions: ["catalogue.read", "catalogue.write", "catalogue.publish", "inventory.read"],
          twoFactorEnabled: true,
          active: true,
          lastLoginAt: "2030-08-06T08:00:00.000Z",
          createdAt: "2030-08-01T08:00:00.000Z",
          updatedAt: "2030-08-01T08:00:00.000Z",
        },
        expiresAt: "2030-08-06T16:00:00.000Z",
        idleExpiresAt: "2030-08-06T08:30:00.000Z",
      },
      requestId: "req_boundary_session",
    } }));
    await page.route("**/v1/admin/products", async (route) => {
      if (route.request().method() === "GET") {
        await route.fulfill({ json: { ok: true, data: [], requestId: "req_boundary_catalogue" } });
        return;
      }
      createKeys.push(route.request().headers()["idempotency-key"] ?? "");
      submittedProduct = route.request().postDataJSON() as ReturnType<typeof productPayload>;
      if (createKeys.length === 1) {
        await route.fulfill({ status: 503, json: {
          ok: false,
          error: { code: "TEMPORARY_FAILURE", message: "Temporary create failure." },
          requestId: "req_boundary_create_failed",
        } });
        return;
      }
      await route.fulfill({ status: 201, json: {
        ok: true,
        data: {
          id: "10000000-0000-4000-8000-000000000099",
          slug: "a".repeat(100),
          name: "Contract Boundary Dress",
          status: "draft",
        },
        requestId: "req_boundary_created",
      } });
    });
    await page.route("**/v1/admin/media/uploads", async (route) => {
      const payload = route.request().postDataJSON() as { fileName: string };
      if (payload.fileName.startsWith("fail-alternate-")) {
        await route.fulfill({ status: 503, json: {
          ok: false,
          error: { code: "TEMPORARY_FAILURE", message: "Alternate upload failed." },
          requestId: "req_boundary_upload_failed",
        } });
        return;
      }
      if (payload.fileName.startsWith("slow-")) {
        await new Promise((resolve) => setTimeout(resolve, 280));
      } else if (payload.fileName.startsWith("fast-")) {
        await new Promise((resolve) => setTimeout(resolve, 15));
      }
      await route.fulfill({ status: 201, json: {
        ok: true,
        data: {
          id: "10000000-0000-4000-8000-000000000001",
          url: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
          contentType: "image/webp",
          width: 1600,
          height: 2000,
          bytes: 1024,
          originalFilename: payload.fileName,
        },
        requestId: "req_boundary_upload",
      } });
    });
    await page.goto(adminUrl);
    await page.getByRole("button", { name: "Open Catalogue" }).first().click();
    await page.getByRole("button", { name: "Add new product" }).click();

    await page.getByLabel("Product name").fill("Contract Boundary Dress");
    await page.getByLabel("URL slug").fill("a".repeat(101));
    await expect(page.getByLabel("URL slug")).toHaveValue("a".repeat(100));
    await page.getByLabel("Category").selectOption("dresses");
    await page.getByLabel("Collection").selectOption("dresses");
    await page.getByLabel("Occasion").selectOption("evening");
    await page.getByRole("button", { name: "Continue" }).click();

    await page.getByLabel("Product description").fill(
      "A contract-boundary dress with enough detail to exercise every client validation edge.",
    );
    await page.getByLabel("Fabric and construction").fill("Silk satin with a lined bodice");
    await page.getByLabel("Fit and silhouette").fill("Fitted column silhouette");
    const imageBytes = await readFile("public/images/products/01-noor-straight-suit.webp");
    const primaryInput = page.locator("#new-product-primary-image");
    await primaryInput.setInputFiles({ name: "slow-first.webp", mimeType: "image/webp", buffer: imageBytes });
    await primaryInput.setInputFiles({ name: "fast-second.webp", mimeType: "image/webp", buffer: imageBytes });
    await expect(page.getByText("fast-second.webp")).toBeVisible();
    await page.waitForTimeout(350);
    await expect(page.getByText("slow-first.webp")).toHaveCount(0);

    await primaryInput.setInputFiles({ name: "slow-before-invalid.webp", mimeType: "image/webp", buffer: imageBytes });
    await primaryInput.setInputFiles({ name: "invalid.txt", mimeType: "text/plain", buffer: Buffer.from("not an image") });
    await expect(page.getByText("Choose a JPG, PNG, WebP or AVIF image.")).toBeVisible();
    await page.waitForTimeout(350);
    await expect(page.getByText("slow-before-invalid.webp")).toHaveCount(0);
    await expect(page.locator(".creation-image-picker").first().locator("figure")).toHaveCount(0);

    await primaryInput.setInputFiles({ name: "slow-removed.webp", mimeType: "image/webp", buffer: imageBytes });
    await page.getByRole("button", { name: "Remove primary image" }).click();
    await page.waitForTimeout(350);
    await expect(page.locator(".creation-image-picker").first().locator("figure")).toHaveCount(0);

    await primaryInput.setInputFiles({ name: "boundary.webp", mimeType: "image/webp", buffer: imageBytes });
    await expect(page.getByText("Primary image upload complete.")).toBeVisible();
    const alternateInput = page.locator("#new-product-alternate-image");
    await alternateInput.setInputFiles({ name: "fail-alternate-view.webp", mimeType: "image/webp", buffer: imageBytes });
    await expect(page.getByText("Alternate upload failed.")).toBeVisible();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("button", { name: "Replace alternate image" })).toBeFocused();
    await expect(page.getByRole("button", { name: "02 Story & media" })).toHaveAttribute("aria-current", "step");
    await page.getByRole("button", { name: "Remove alternate image" }).click();
    await page.getByRole("button", { name: "Continue" }).click();

    await page.getByLabel("SKU 1").fill("A");
    await page.getByLabel("Size 1").selectOption("M");
    await page.getByLabel("Colour name 1").fill("Wine Red");
    await page.getByLabel("Colour hex 1").fill("#6B2F45");
    await page.getByLabel("Price 1", { exact: true }).fill("1e3");
    await page.getByLabel("Opening stock 1").fill("1e3");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByLabel("SKU 1")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Price 1", { exact: true })).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Opening stock 1")).toHaveAttribute("aria-invalid", "true");

    await page.getByLabel("SKU 1").fill("QA.VALID_01");
    await page.getByLabel("Price 1", { exact: true }).fill("7490.999");
    await page.getByLabel("Opening stock 1").fill("1.0");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText("Enter a price above ₹0 with no more than 2 decimal places.")).toBeVisible();
    await expect(page.getByText("Enter digits only, from 0 to 1,000,000, without decimals or exponents.")).toBeVisible();

    await page.getByLabel("Price 1", { exact: true }).fill("7490.99");
    await page.getByLabel("Compare-at price 1", { exact: true }).fill("7490.99");
    await page.getByLabel("Opening stock 1").fill("1000000");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText("Compare-at price must be above the selling price.")).toBeVisible();

    await page.getByLabel("Compare-at price 1", { exact: true }).fill("8990");
    await page.getByRole("button", { name: "Add another variant" }).click();
    await page.getByLabel("SKU 2").fill("QA_VALID.02");
    await page.getByLabel("Size 2").selectOption("M");
    await page.getByLabel("Colour name 2").fill("Wine-Red");
    await page.getByLabel("Colour hex 2").fill("#6B2F45");
    await page.getByLabel("Price 2", { exact: true }).fill("7490.99");
    await page.getByLabel("Opening stock 2").fill("0");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText("Every size and colour combination must be unique.")).toBeVisible();

    await page.getByLabel("Colour name 2").fill("Wine & Red");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText("Every size and colour combination must be unique.")).toBeVisible();

    await page.getByLabel("Size 2").selectOption("L");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("button", { name: "04 Review" })).toHaveAttribute("aria-current", "step");
    await expect(page.getByText("₹7,490.99").first()).toBeVisible();

    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Temporary create failure.")).toBeVisible();
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByRole("heading", { name: "Ready for the atelier." })).toBeVisible();
    await expect(page.locator(".creation-complete")).toBeFocused();
    expect(createKeys).toHaveLength(2);
    expect(createKeys[0]).toHaveLength(36);
    expect(createKeys[1]).toBe(createKeys[0]);
    expect(submittedProduct).toMatchObject({
      collectionSlugs: ["dresses"],
      media: [{ id: "10000000-0000-4000-8000-000000000001", position: 0 }],
      variants: [
        { sku: "QA.VALID_01", pricePaise: 749_099, openingStock: 1_000_000 },
        { sku: "QA_VALID.02", pricePaise: 749_099, openingStock: 0 },
      ],
    });
  });

  test("renders a keyboard-usable creation workspace without responsive overflow", async ({ page }, testInfo) => {
    const session = {
      ok: true,
      data: {
        id: "admin_session_product_create",
        user: {
          id: "admin_owner_product_create",
          email: ownerEmail,
          displayName: "Sunaar Owner",
          roles: ["owner"],
          permissions: ["catalogue.read", "catalogue.write", "catalogue.publish", "inventory.read"],
          twoFactorEnabled: true,
          active: true,
          lastLoginAt: "2026-08-06T08:00:00.000Z",
          createdAt: "2026-08-01T08:00:00.000Z",
          updatedAt: "2026-08-01T08:00:00.000Z",
        },
        expiresAt: "2026-08-06T16:00:00.000Z",
        idleExpiresAt: "2026-08-06T08:30:00.000Z",
      },
      requestId: "req_product_create_session",
    };
    await page.route("**/v1/admin/auth/session", (route) => route.fulfill({ json: session }));
    await page.route("**/v1/admin/products", (route) => {
      if (route.request().method() === "GET") {
        return route.fulfill({ json: { ok: true, data: [], requestId: "req_empty_catalogue" } });
      }
      return route.continue();
    });

    await page.goto(adminUrl);
    await page.getByRole("button", { name: "Open Catalogue" }).first().click();
    await page.getByRole("button", { name: "Add new product" }).click();
    await expect(page.getByRole("heading", { name: "Create a new piece." })).toBeVisible();
    for (const step of ["01 Product", "02 Story & media", "03 Variants", "04 Review"]) {
      await expect(page.getByRole("button", { name: step })).toBeVisible();
    }
    await expect(page.getByLabel("Product name")).toBeVisible();
    await expect(page.getByLabel("URL slug")).toBeVisible();

    await page.getByRole("button", { name: "01 Product" }).focus();
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
    await assertNoHorizontalOverflow(page);
    await assertMinimumTouchTargets(page);

    if (testInfo.project.name === "chrome-1440x900") {
      await page.getByLabel("Product name").fill("Keyboard QA Dress");
      await expect(page.getByLabel("URL slug")).toHaveValue("keyboard-qa-dress");
    }
  });
});
