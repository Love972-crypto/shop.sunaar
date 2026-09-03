import { expect, test, type Locator } from "@playwright/test";
import {
  assertNoHorizontalOverflow,
  observeBrowserIssues,
  waitForInteractivePage,
  waitForStoreHydration,
} from "./qa-helpers";

async function activate(control: Locator, hasTouch: boolean) {
  if (hasTouch) await control.tap();
  else await control.click();
}

test.describe("world-class commerce experience", () => {
  test("sitemap reflects the published API catalogue without indexing utility journeys", async ({ page }) => {
    const response = await page.request.get("/sitemap.xml");
    const xml = await response.text();
    expect(response.ok(), xml).toBeTruthy();
    expect(response.headers()["x-sunaar-sitemap-source"]).toBe("api");
    expect(xml).toContain("/product/turkish-treasure-01-enamel-drop-earrings");
    expect(xml).toContain("/collections/bridal-edit");
    expect(xml).toContain("/stores/chandigarh-sector-22");
    for (const path of ["/search", "/wishlist", "/cart", "/checkout", "/order/success"]) {
      expect(xml).not.toContain(`<loc>${new URL(path, response.url()).toString()}</loc>`);
    }
  });

  test("predictive search is fast, accessible, and visually bounded", async ({ page }) => {
    const browser = observeBrowserIssues(page);
    await page.goto("/search");
    await waitForInteractivePage(page);
    await waitForStoreHydration(page);

    const search = page.getByRole("combobox", { name: "Search Sunaar jewellery" });
    await search.fill("diamond");
    await expect(search).toHaveAttribute("aria-expanded", "true");
    const suggestions = page.getByRole("listbox", { name: "Search suggestions" });
    await expect(suggestions).toBeVisible();
    await expect(suggestions.getByRole("option")).toHaveCount(5);
    await expect(suggestions.getByText("Diamond bracelet trio")).toBeVisible();
    await expect.poll(() => page.locator(".catalogue-search-hero").evaluate(
      (element) => getComputedStyle(element).overflowY,
    )).toBe("visible");
    await suggestions.getByRole("option").last().scrollIntoViewIfNeeded();
    await expect(suggestions.getByRole("option").last()).toBeVisible();
    await search.fill("green kundan");
    await expect(suggestions.getByText("Green kundan necklace set")).toBeVisible();
    await search.press("ArrowDown");
    await expect(search).toHaveAttribute("aria-activedescendant", /.+-0$/u);
    await search.press("Escape");
    await expect(search).toHaveValue("green kundan");
    await expect(search).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("listbox", { name: "Search suggestions" })).toHaveCount(0);
    await assertNoHorizontalOverflow(page);
    browser.assertClean();
  });

  test("Quick Add exposes live combination availability and preserves the exact selection", async ({ page }, testInfo) => {
    test.setTimeout(75_000);
    const browser = observeBrowserIssues(page);
    await page.goto("/shop?q=everyday+gold+ring");
    await waitForStoreHydration(page);
    const hasTouch = Boolean(testInfo.project.use.hasTouch);
    const trigger = page.getByRole("button", { name: "Quick add Everyday gold ring edit to demo Bag" });
    await activate(trigger, hasTouch);

    const panel = page.getByRole("group", {
      name: "Choose a jewellery option for Everyday gold ring edit",
    });
    await expect(panel).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "14 unavailable in this demo" }),
    ).toBeDisabled();

    await activate(panel.getByRole("button", { name: "16", exact: true }), hasTouch);
    const add = panel.getByRole("button", { name: "Add 16 to demo Bag" });
    await expect(add).toBeEnabled();
    await activate(add, hasTouch);
    await expect(panel.getByText("Added to demo Bag")).toBeVisible();

    await page.goto("/cart");
    await waitForStoreHydration(page);
    await expect(page.getByLabel("Size or length for Everyday gold ring edit")).toHaveValue("16");
    await assertNoHorizontalOverflow(page);
    browser.assertClean();
  });

  test("an intentional catalogue route prioritizes products and reveals progressively", async ({ page }) => {
    const browser = observeBrowserIssues(page);
    await page.goto("/shop?sort=newest");
    await waitForStoreHydration(page);

    await expect(page.getByRole("heading", { name: "Your selection, without the detour." })).toBeVisible();
    await expect(page.locator(".catalogue-cinematic-reveal")).toHaveCount(0);
    await expect(page.locator(".product-card")).toHaveCount(16);
    const revealButton = page.getByRole("button", { name: "Reveal the next 16 pieces" });
    await revealButton.focus();
    await revealButton.press("Enter");
    await expect(page.locator(".product-card")).toHaveCount(32);
    await expect(page.getByText("32 of 62 pieces revealed")).toBeVisible();

    await page.getByRole("navigation", { name: "Primary navigation" })
      .getByRole("link", { name: "Rings", exact: true })
      .click();
    await expect(page.locator(".catalogue-product-grid .product-card")).toHaveCount(14);
    await page.getByRole("link", { name: "Reset edit", exact: true }).click();
    await expect(page.locator(".catalogue-product-grid .product-card")).toHaveCount(16);
    await expect(page.getByText("16 of 62 pieces revealed")).toBeVisible();
    await expect(page.getByRole("button", { name: "Reveal the next 16 pieces" })).toBeVisible();
    await assertNoHorizontalOverflow(page);
    browser.assertClean();
  });

  test("product confidence, detail crop, zoom, delivery, and merchant data work together", async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const browser = observeBrowserIssues(page);
    await page.goto("/product/swarna-mohini-05-everyday-gold-ring-edit");
    await waitForStoreHydration(page);

    const views = page.getByLabel("Product views");
    await expect(views.getByRole("button")).toHaveCount(2);
    await expect(page.locator(".product-gallery")).toHaveClass(/is-site-visible/u);
    await page.waitForTimeout(1_000);
    const hasTouch = Boolean(testInfo.project.use.hasTouch);
    await activate(views.getByRole("button", { name: "Show Detail crop" }), hasTouch);
    await expect(page.locator(".product-main-model")).toHaveClass(/product-main-model--detail/u);

    const expandButton = page.getByRole("button", {
      name: "Open a larger view of Everyday gold ring edit",
    });
    await expandButton.focus();
    await activate(expandButton, hasTouch);
    const dialog = page.getByRole("dialog", { name: "Everyday gold ring edit, enlarged view" });
    await expect(dialog).toBeVisible();
    await activate(dialog.getByRole("button", { name: "Close enlarged view" }), hasTouch);
    await expect(dialog).not.toBeVisible();
    await expect(expandButton).toBeFocused();

    const delivery = page.locator(".delivery-estimator");
    await expect(page.getByRole("tab", { name: "Details" })).toHaveAttribute("aria-selected", "true");
    await delivery.getByRole("textbox", { name: "Demo delivery PIN code" }).fill("110001");
    const deliveryButton = delivery.getByRole("button", { name: "Check", exact: true });
    await deliveryButton.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(250);
    await activate(deliveryButton, hasTouch);
    await expect(delivery.getByRole("status")).toContainText("Demo delivery estimate");

    const confidence = page.getByRole("heading", { name: "Know what needs showroom confirmation." });
    await confidence.scrollIntoViewIfNeeded();
    await expect(confidence).toBeVisible();

    const structuredData = await page.locator('script[type="application/ld+json"]').allTextContents();
    const productData = structuredData
      .map((value) => JSON.parse(value) as { "@type"?: string; offers?: unknown })
      .find((value) => value["@type"] === "Product");
    expect(productData).toBeTruthy();
    expect(productData?.offers).toBeUndefined();
    await assertNoHorizontalOverflow(page);
    browser.assertClean();
  });
});
