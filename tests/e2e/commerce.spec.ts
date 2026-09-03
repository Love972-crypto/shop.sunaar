import { expect, test, type Page } from "@playwright/test";
import { products } from "../../lib/catalog";
import { filterCatalog } from "../../lib/catalog-filter";
import {
  assertNoHorizontalOverflow,
  observeBrowserIssues,
  waitForStoreHydration,
} from "./qa-helpers";

const ringProduct = products.find((product) => product.id === "sun-012")!;
const earringProduct = products.find((product) => product.id === "sun-001")!;
const bridalNecklace = products.find((product) => product.id === "sun-032")!;
const apiUrl = process.env.PLAYWRIGHT_API_URL ?? "http://127.0.0.1:4200";
const inr = (value: number) => new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
}).format(value);

type CartSnapshot = {
  itemCount: number;
  subtotalPaise: number;
  items: Array<{
    productSlug: string;
    size: string;
    quantity: number;
    optionValues?: Record<string, string>;
    optionSignature?: string;
    commerceMode?: string;
    unitPricePaise?: number;
    specifications?: { specificationStatus?: string; certificationStatus?: string };
  }>;
};

async function apiCart(page: Page): Promise<CartSnapshot> {
  return page.evaluate(async (configuredApiUrl) => {
    const response = await fetch(
      `${configuredApiUrl}/v1/cart`,
      { credentials: "include", cache: "no-store" },
    );
    if (!response.ok) throw new Error(`Cart API returned ${response.status}`);
    return (await response.json()).data;
  }, apiUrl);
}

async function addFromShop(
  page: Page,
  product: (typeof products)[number],
  size = "18",
): Promise<void> {
  await page.goto("/shop");
  await waitForStoreHydration(page);
  const itemCountBeforeAdd = (await apiCart(page)).itemCount;
  await page.getByRole("button", { name: `Quick add ${product.name} to demo Bag` }).click();
  const chooser = page.getByRole("group", {
    name: `Choose a jewellery option for ${product.name}`,
  });
  await chooser.getByRole("button", { name: size, exact: true }).click();
  await chooser.getByRole("button", { name: `Add ${size} to demo Bag`, exact: true }).click();
  await expect.poll(async () => (await apiCart(page)).itemCount).toBeGreaterThan(itemCountBeforeAdd);
}

test.describe("API-backed storefront commerce", () => {
  test("a collection piece keeps its exact option from PDP through the demo Bag", async ({ page }, testInfo) => {
    const browser = observeBrowserIssues(page);
    await page.goto("/collections/bridal-edit?productType=necklace");
    await waitForStoreHydration(page);
    await expect(page.getByRole("region", { name: "Catalogue results" }))
      .toContainText(/02\s*pieces found\s*\/\s*07 in the edit/iu);

    const collectionProduct = page.getByRole("link", { name: bridalNecklace.name, exact: true });
    await collectionProduct.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(250);
    await collectionProduct.click();
    await expect(page).toHaveURL(new RegExp(`/product/${bridalNecklace.slug}$`, "u"));
    await expect(
      page.getByRole("region", { name: bridalNecklace.name, exact: true })
        .getByText("Demo catalogue · Sunaar The Jeweller", { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("tab", { name: "Details" })).toHaveAttribute("aria-selected", "true");

    const oneSize = page.getByRole("button", { name: "One Size", exact: true });
    await expect(oneSize).toHaveAttribute("aria-pressed", "true");
    const add = page.locator(".add-to-bag");
    await expect(add).toHaveAccessibleName("Add to demo Bag");
    await add.focus();
    await add.click();
    if (!testInfo.project.use.hasTouch) await expect(add).toBeFocused();
    await expect(page.getByRole("link", { name: "View demo Bag" })).toBeVisible();

    await expect.poll(async () => (await apiCart(page)).items[0]).toMatchObject({
      productSlug: bridalNecklace.slug,
      size: "One Size",
      optionValues: { size: "One Size" },
      optionSignature: "size=One%20Size",
      quantity: 1,
      unitPricePaise: 69_999_000,
      commerceMode: "demo",
      specifications: {
        specificationStatus: "synthetic",
        certificationStatus: "showroom_confirmation_required",
      },
    });

    await page.getByRole("link", { name: "View demo Bag" }).click();
    await expect(page.getByRole("link", { name: bridalNecklace.name, exact: true })).toBeVisible();
    await expect(page.getByText("Demo option · Size One Size")).toBeVisible();
    await expect(page.locator(".cart-summary .summary-total dd")).toHaveText(inr(699_990));
    await expect(page.getByRole("link", { name: "Demo checkout" })).toBeVisible();
    await expect(page.getByText("No shipment is created.")).toBeVisible();
    await assertNoHorizontalOverflow(page);
    browser.assertClean();
  });

  test("wishlist survives reload and is rendered on its dedicated page", async ({ page }) => {
    const browser = observeBrowserIssues(page);
    await page.goto("/shop");
    await waitForStoreHydration(page);
    const save = page.getByRole("button", { name: `Save ${ringProduct.name}` });
    await save.click();
    await expect(page.getByRole("button", { name: `Remove ${ringProduct.name} from wishlist` }))
      .toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => page.evaluate(() => localStorage.getItem("sunaar:wishlist:v1")))
      .toBeNull();

    await page.reload();
    await waitForStoreHydration(page);
    await expect(page.getByRole("button", { name: `Remove ${ringProduct.name} from wishlist` }))
      .toHaveAttribute("aria-pressed", "true");
    await page.goto("/wishlist");
    await waitForStoreHydration(page);
    await expect(page.getByRole("listitem", { name: ringProduct.name })).toBeVisible();
    browser.assertClean();
  });

  test("quick add requires size, merges duplicate lines, and Bag edits persist", async ({ page }) => {
    const browser = observeBrowserIssues(page);
    await page.goto("/shop");
    await waitForStoreHydration(page);
    await page.getByRole("button", { name: `Quick add ${ringProduct.name} to demo Bag` }).click();
    const chooser = page.getByRole("group", {
      name: `Choose a jewellery option for ${ringProduct.name}`,
    });
    await expect(
      chooser.getByRole("button", { name: "Choose an available option", exact: true }),
    ).toBeDisabled();
    await chooser.getByRole("button", { name: "16", exact: true }).click();
    await chooser.getByRole("button", {
      name: "Add 16 to demo Bag",
      exact: true,
    }).click();
    await expect.poll(async () => (await apiCart(page)).items).toMatchObject([
      { productSlug: ringProduct.slug, size: "16", quantity: 1 },
    ]);

    await addFromShop(page, ringProduct, "16");
    await expect.poll(async () => (await apiCart(page)).items).toMatchObject([
      { productSlug: ringProduct.slug, size: "16", quantity: 2 },
    ]);

    await page.goto("/cart");
    await waitForStoreHydration(page);
    await expect(page.getByRole("heading", { name: "2 pieces" })).toBeVisible();
    await page.getByLabel(`Size or length for ${ringProduct.name}`).selectOption("20");
    await expect.poll(async () => (await apiCart(page)).items).toMatchObject([
      { productSlug: ringProduct.slug, size: "20", quantity: 2 },
    ]);
    await page.reload();
    await waitForStoreHydration(page);
    await expect(page.getByRole("heading", { name: "2 pieces" })).toBeVisible();
    await assertNoHorizontalOverflow(page);
    browser.assertClean();
  });

  test("complimentary demo delivery stays explicit as Bag quantity changes", async ({ page }) => {
    await addFromShop(page, earringProduct, "One Size");
    await page.goto("/cart");
    await waitForStoreHydration(page);
    const summary = page.locator(".cart-summary");
    await expect(summary.locator(".summary-total dd")).toHaveText(inr(169_990));
    await expect(summary.locator("dl > div").filter({ hasText: "Delivery" }).locator("dd"))
      .toHaveText("Complimentary");

    await page.getByRole("button", { name: `Increase ${earringProduct.name} quantity` }).click();
    await expect(summary.locator("dl > div").filter({ hasText: "Delivery" }).locator("dd"))
      .toHaveText("Complimentary");
    await expect(summary.locator(".summary-total dd")).toHaveText(inr(339_980));
  });

  test("search and filters create deterministic catalogue URLs and results", async ({ page }) => {
    const browser = observeBrowserIssues(page);
    await page.goto("/search?q=diamond");
    const filters = page.getByRole("form", { name: "Filter collection" });
    await filters.getByRole("combobox", { name: "Collection" }).selectOption("diamond-love");
    await filters.getByRole("combobox", { name: "Product type" }).selectOption("ring");
    await filters.getByRole("button", { name: /Apply selection/iu }).click();
    await expect(page).toHaveURL(/\/search\?.*q=diamond/iu);
    await expect(page).toHaveURL(/collection=diamond-love/iu);
    await expect(page).toHaveURL(/productType=ring/iu);
    const expectedMatches = filterCatalog(
      { q: "diamond", collection: "diamond-love", productType: "ring" },
      products,
    );
    await expect(page.locator("[data-testid^='product-card-']"))
      .toHaveCount(expectedMatches.length);
    await expect(page.getByRole("heading", { name: `${expectedMatches.length} considered matches` }))
      .toBeVisible();
    browser.assertClean();
  });

  test("checkout validates details, stores only a safe order reference, and clears COD Bag", async ({ page }) => {
    const browser = observeBrowserIssues(page);
    await addFromShop(page, ringProduct, "16");
    await page.goto("/checkout");
    await waitForStoreHydration(page);
    await expect(page.locator("input[type='text'][name*='card' i], input[name*='upi' i]"))
      .toHaveCount(0);

    await page.getByRole("button", { name: "Review demo total" }).click();
    await expect(page.locator("form :invalid")).not.toHaveCount(0);
    await expect(page).toHaveURL(/\/checkout$/u);

    await page.getByLabel("Email address").fill("proof@example.test");
    await page.getByLabel("First name").fill("Sunaar");
    await page.getByLabel("Last name").fill("Proof");
    await page.getByLabel("Phone number").fill("9876543210");
    await page.getByLabel("Street address").fill("21 Showroom Road");
    await page.getByLabel("City").fill("Chandigarh");
    await page.getByLabel("State").fill("Chandigarh");
    await page.getByLabel("PIN code").fill("160017");
    await page.getByRole("checkbox", { name: /local technical test order/iu }).check();
    await page.getByRole("button", { name: "Review demo total" }).click();
    await expect(page.getByRole("button", { name: "Confirm demo order" })).toBeVisible();
    await page.getByRole("button", { name: "Confirm demo order" }).click();

    await expect(page).toHaveURL(/\/order\/success\?order=SUN-\d{4}-\d{6,12}$/u);
    const stored = await page.evaluate(() => ({
      order: sessionStorage.getItem("sunaar:order:v1"),
      cart: localStorage.getItem("sunaar:cart:v1"),
    }));
    expect(JSON.parse(stored.order ?? "null")).toMatchObject({
      itemCount: 1,
      totalPaise: 33_499_000,
      paymentMethod: "cod",
      orderStatus: "confirmed",
    });
    expect(stored.cart).toBeNull();
    expect((await apiCart(page)).items).toEqual([]);
    expect(stored.order).not.toContain("proof@example.test");
    expect(stored.order).not.toContain("21 Showroom Road");
    browser.assertClean();
  });
});
