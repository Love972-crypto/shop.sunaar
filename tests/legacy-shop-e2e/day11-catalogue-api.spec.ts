import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { observeBrowserIssues } from "./qa-helpers";

const apiUrl = process.env.PLAYWRIGHT_API_URL ?? "http://127.0.0.1:4200";

test.describe("Day 11 catalogue API handoff", () => {
  test("customer catalogue routes no longer read the static catalogue", async () => {
    for (const file of [
      "app/shop/page.tsx",
      "app/search/page.tsx",
      "app/collections/[slug]/page.tsx",
      "app/product/[slug]/page.tsx",
      "components/filter-bar.tsx",
      "components/catalogue-category-index.tsx",
    ]) {
      const source = await readFile(file, "utf8");
      expect(source, file).not.toMatch(/from ["']@\/lib\/catalog["']/u);
    }
  });

  test("shop renders the authoritative API count and product price", async ({ page, request }) => {
    const browser = observeBrowserIssues(page);
    const response = await request.get(`${apiUrl}/v1/products?page=1&pageSize=1`);
    expect(response.ok()).toBeTruthy();
    const payload = await response.json() as {
      data: {
        items: Array<{ name: string; startingPricePaise: number }>;
        pageInfo: { totalItems: number };
      };
    };
    const first = payload.data.items[0];

    await page.goto("/shop");
    await expect(page.getByText(`The complete wardrobe / ${payload.data.pageInfo.totalItems} looks`))
      .toBeVisible();
    const card = page.getByRole("listitem", { name: first.name });
    await expect(card).toContainText(
      new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 0,
      }).format(first.startingPricePaise / 100),
    );
    browser.assertClean();
  });

  test("search and collection filters match API results", async ({ page, request }) => {
    const browser = observeBrowserIssues(page);
    const searchResponse = await request.get(
      `${apiUrl}/v1/search?q=denim&size=M&page=1&pageSize=100&sort=featured`,
    );
    expect(searchResponse.ok()).toBeTruthy();
    const searchPayload = await searchResponse.json() as {
      data: { pageInfo: { totalItems: number } };
    };

    await page.goto("/search?q=denim&size=M");
    await expect(page.locator("[data-testid^='product-card-']"))
      .toHaveCount(searchPayload.data.pageInfo.totalItems);

    const collectionResponse = await request.get(
      `${apiUrl}/v1/collections/sarees?size=M&page=1&pageSize=100&sort=price_asc`,
    );
    expect(collectionResponse.ok()).toBeTruthy();
    const collectionPayload = await collectionResponse.json() as {
      data: { products: { pageInfo: { totalItems: number } } };
    };
    await page.goto("/collections/sarees?size=M&sort=price-low");
    await expect(page.locator("[data-testid^='product-card-']"))
      .toHaveCount(collectionPayload.data.products.pageInfo.totalItems);
    browser.assertClean();
  });

  test("product page exposes API variants without layout overflow", async ({ page, request }) => {
    const browser = observeBrowserIssues(page);
    const response = await request.get(`${apiUrl}/v1/products/nysa-wine-satin-saree`);
    expect(response.ok()).toBeTruthy();
    const payload = await response.json() as {
      data: { name: string; sizes: string[]; colours: unknown[] };
    };

    await page.goto("/product/nysa-wine-satin-saree");
    await expect(page.getByRole("heading", { level: 1, name: payload.data.name })).toBeVisible();
    await expect(page.locator(".detail-sizes button")).toHaveCount(payload.data.sizes.length);
    await expect(page.locator(".detail-colors button")).toHaveCount(payload.data.colours.length);
    expect(await page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(await page.evaluate(() => document.documentElement.clientWidth));
    browser.assertClean();
  });
});
