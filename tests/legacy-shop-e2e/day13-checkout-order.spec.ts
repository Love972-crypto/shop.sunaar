import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { products } from "../../lib/catalog";
import { observeBrowserIssues, waitForStoreHydration } from "./qa-helpers";

const noor = products.find((product) => product.id === "sun-012")!;
const apiUrl = process.env.PLAYWRIGHT_API_URL ?? "http://127.0.0.1:4200";

async function addFromShop(page: Page): Promise<void> {
  await page.goto("/shop");
  await waitForStoreHydration(page);
  await page.getByRole("button", { name: `Quick add ${noor.name} to demo Bag` }).click();
  const chooser = page.getByRole("group", {
    name: `Choose a jewellery option for ${noor.name}`,
  });
  await chooser.getByRole("button", { name: "18", exact: true }).click();
  await chooser.getByRole("button", {
    name: "Add 18 to demo Bag",
    exact: true,
  }).click();
  await expect(page.getByRole("link", { name: "Bag with 1 item" })).toBeVisible();
}

async function fillCheckout(page: Page, pin = "160017"): Promise<void> {
  await page.getByLabel("Email address").fill("day13@example.test");
  await page.getByLabel("First name").fill("Lumière");
  await page.getByLabel("Last name").fill("Closure");
  await page.getByLabel("Phone number").fill("9876543210");
  await page.getByLabel("Street address").fill("21 Atelier Road");
  await page.getByLabel("Apartment, floor, landmark (optional)").fill("Studio 3");
  await page.getByLabel("City").fill("Chandigarh");
  await page.getByLabel("State").fill("Chandigarh");
  await page.getByLabel("PIN code").fill(pin);
  await page.getByRole("checkbox", { name: /local technical test order/iu }).check();
}

async function apiCartCount(page: Page): Promise<number> {
  return page.evaluate(async (configuredApiUrl) => {
    const response = await fetch(
      `${configuredApiUrl}/v1/cart`,
      { credentials: "include", cache: "no-store" },
    );
    return (await response.json()).data.itemCount;
  }, apiUrl);
}

test.describe("Day 13 server quote, order, payment intent and tracking", () => {
  test("COD checkout uses a signed server quote, creates one order and shows tracking", async ({ page }) => {
    const browser = observeBrowserIssues(page);
    const writes: Array<{ url: string; body: unknown; idempotency?: string }> = [];
    page.on("request", (request) => {
      if (request.method() !== "POST" || !request.url().startsWith(`${apiUrl}/v1/`)) return;
      writes.push({
        url: request.url(),
        body: request.postDataJSON(),
        idempotency: request.headers()["idempotency-key"],
      });
    });

    await addFromShop(page);
    await page.goto("/checkout");
    await waitForStoreHydration(page);
    await fillCheckout(page);
    await page.getByRole("button", { name: "Review server total" }).click();
    await expect(page.getByText("PIN 160017 is serviceable · approximately 4 days")).toBeVisible();
    await expect(page.locator(".checkout-summary .summary-total dd")).toHaveText("₹8,990");
    await page.getByRole("button", { name: "Confirm reviewed order" }).click();

    await expect(page).toHaveURL(/\/order\/success\?order=SUN-\d{4}-\d{6,12}$/u);
    await expect(page.getByText(/Order SUN-\d{4}-\d{6,12}/u)).toBeVisible();
    await expect(page.getByRole("definition").filter({ hasText: "confirmed" })).toBeVisible();
    await expect(page.getByRole("definition").filter({ hasText: "not required" })).toBeVisible();
    await expect(page.getByRole("definition").filter({ hasText: "unfulfilled" })).toBeVisible();
    await expect.poll(() => apiCartCount(page)).toBe(0);

    const quoteWrite = writes.find((entry) => entry.url.endsWith("/v1/checkout/quote"));
    const orderWrite = writes.find((entry) => entry.url.endsWith("/v1/orders"));
    expect(quoteWrite?.body).toMatchObject({ shippingMethod: "standard" });
    expect(JSON.stringify(quoteWrite?.body)).not.toMatch(/price|subtotal|totalPaise|items/iu);
    expect(orderWrite?.body).toMatchObject({ paymentMethod: "cod", termsAccepted: true });
    expect(JSON.stringify(orderWrite?.body)).not.toMatch(/price|subtotal|totalPaise|items/iu);
    expect(orderWrite?.idempotency).toMatch(/^sunaar_[a-f0-9]{32}$/u);

    const stored = await page.evaluate(() => sessionStorage.getItem("sunaar:order:v1"));
    expect(stored).toContain("SUN-");
    expect(stored).not.toContain("day13@example.test");
    expect(stored).not.toContain("Atelier Road");
    browser.assertClean();
  });

  test("Razorpay selection creates only a mock pending intent and collects no payment fields", async ({ page }) => {
    const browser = observeBrowserIssues(page);
    await addFromShop(page);
    await page.goto("/checkout");
    await waitForStoreHydration(page);
    await fillCheckout(page);
    await page.getByRole("radio", { name: /Razorpay test intent/iu }).check();
    await expect(page.locator("input[name*='card' i], input[name*='upi' i], input[name*='bank' i]"))
      .toHaveCount(0);
    await page.getByRole("button", { name: "Review server total" }).click();
    await page.getByRole("button", { name: "Confirm reviewed order" }).click();

    await expect(page).toHaveURL(/\/order\/success\?order=/u);
    await expect(page.getByText("Test payment intent created")).toBeVisible();
    await expect(page.getByText(/mock Razorpay order was created/iu)).toBeVisible();
    const stored = JSON.parse(await page.evaluate(() => sessionStorage.getItem("sunaar:order:v1") ?? "null"));
    expect(stored).toMatchObject({ paymentMethod: "razorpay", paymentStatus: "pending" });
    expect(stored.providerOrderId).toMatch(/^order_MOCK\d+$/u);
    expect(await apiCartCount(page)).toBe(1);
    browser.assertClean();
  });

  test("unserviceable PIN stops before quote or order creation", async ({ page }) => {
    const writes: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST") writes.push(request.url());
    });
    await addFromShop(page);
    await page.goto("/checkout");
    await waitForStoreHydration(page);
    await fillCheckout(page, "160000");
    await page.getByRole("button", { name: "Review server total" }).click();
    await expect(page.getByRole("alert")).toContainText("not available for this PIN code");
    expect(writes.some((url) => url.endsWith("/v1/checkout/quote"))).toBe(false);
    expect(writes.some((url) => url.endsWith("/v1/orders"))).toBe(false);
  });

  test("checkout implementation has no client price/order authority or fake clear-cart path", async () => {
    const [checkout, client] = await Promise.all([
      readFile("components/checkout-form.tsx", "utf8"),
      readFile("lib/commerce-client.ts", "utf8"),
    ]);
    expect(checkout).not.toContain("clearCart");
    expect(checkout).toContain("createCheckoutQuote");
    expect(checkout).toContain("createCustomerOrder");
    expect(client).toContain('headers: { "idempotency-key": idempotencyKey }');
    expect(client).not.toMatch(/JSON\.stringify\(\{[\s\S]*?totalPaise/u);
  });
});
