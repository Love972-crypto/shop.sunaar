import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { products } from "../../lib/catalog";
import { observeBrowserIssues, waitForStoreHydration } from "./qa-helpers";

const noor = products.find((product) => product.id === "sun-012")!;
const naira = products.find((product) => product.id === "sun-001")!;
const apiUrl = process.env.PLAYWRIGHT_API_URL ?? "http://127.0.0.1:4200";

async function addFromShop(
  page: Page,
  product: (typeof products)[number],
  size = "18",
): Promise<void> {
  await page.goto("/shop");
  await waitForStoreHydration(page);
  await page.getByRole("button", { name: `Quick add ${product.name} to demo Bag` }).click();
  const chooser = page.getByRole("group", {
    name: `Choose a jewellery option for ${product.name}`,
  });
  await chooser.getByRole("button", { name: size, exact: true }).click();
  await chooser.getByRole("button", { name: `Add ${size} to demo Bag`, exact: true }).click();
}

async function state(page: Page) {
  return page.evaluate(async (configuredApiUrl) => {
    const origin = `${configuredApiUrl}/v1`;
    const [sessionResponse, cartResponse, wishlistResponse] = await Promise.all([
      fetch(`${origin}/sessions/guest`, { credentials: "include", cache: "no-store" }),
      fetch(`${origin}/cart`, { credentials: "include", cache: "no-store" }),
      fetch(`${origin}/wishlist`, { credentials: "include", cache: "no-store" }),
    ]);
    return {
      session: (await sessionResponse.json()).data,
      cart: (await cartResponse.json()).data,
      wishlist: (await wishlistResponse.json()).data,
      cookies: document.cookie,
      legacyCart: localStorage.getItem("sunaar:cart:v1"),
      legacyWishlist: localStorage.getItem("sunaar:wishlist:v1"),
    };
  }, apiUrl);
}

test.describe("Day 12 guest session, Bag and wishlist handoff", () => {
  test("storefront state is server-backed and the session bearer remains HttpOnly", async ({ page, context }) => {
    const browser = observeBrowserIssues(page);
    await addFromShop(page, noor);
    await page.getByRole("button", { name: `Save ${noor.name}` }).click();
    const snapshot = await state(page);

    expect(snapshot.session.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu,
    );
    expect(snapshot.cart).toMatchObject({ itemCount: 1, subtotalPaise: 899_000 });
    expect(snapshot.wishlist.items).toHaveLength(1);
    expect(snapshot.legacyCart).toBeNull();
    expect(snapshot.legacyWishlist).toBeNull();
    expect(snapshot.cookies).toContain("sunaar_csrf=");
    expect(snapshot.cookies).not.toContain("sunaar_guest=");
    const cookies = await context.cookies();
    expect(cookies.find((item) => item.name === "sunaar_guest")?.httpOnly).toBe(true);
    browser.assertClean();
  });

  test("legacy device state migrates once without incrementing duplicates", async ({ page }) => {
    await page.goto("/");
    await waitForStoreHydration(page);
    await page.evaluate(({ cart, wishlist }) => {
      localStorage.setItem("sunaar:cart:v1", JSON.stringify(cart));
      localStorage.setItem("sunaar:wishlist:v1", JSON.stringify(wishlist));
    }, {
      cart: [{ productId: noor.id, colorId: "legacy", size: "18", quantity: 2 }],
      wishlist: [naira.id],
    });

    await page.reload();
    await waitForStoreHydration(page);
    await expect.poll(async () => state(page)).toMatchObject({
      cart: { itemCount: 2, items: [{ productSlug: noor.slug, size: "18", quantity: 2 }] },
      wishlist: { items: [{ productSlug: naira.slug }] },
      legacyCart: null,
      legacyWishlist: null,
    });

    await page.reload();
    await waitForStoreHydration(page);
    expect((await state(page)).cart).toMatchObject({ itemCount: 2, items: [{ quantity: 2 }] });
  });

  test("wishlist changes synchronize across two tabs and survive navigation", async ({ page, context }) => {
    const second = await context.newPage();
    await Promise.all([page.goto("/shop"), second.goto("/shop")]);
    await Promise.all([waitForStoreHydration(page), waitForStoreHydration(second)]);
    await page.getByRole("button", { name: `Save ${noor.name}` }).click();
    await expect(second.getByRole("button", { name: `Remove ${noor.name} from wishlist` }))
      .toHaveAttribute("aria-pressed", "true");
    await second.goto("/wishlist");
    await waitForStoreHydration(second);
    await expect(second.getByRole("listitem", { name: noor.name })).toBeVisible();
    await second.close();
  });

  test("a corrupted CSRF cookie is rotated and the customer mutation is retried once", async ({ page, context }) => {
    const isExpectedCsrfRejection = (url: string) => {
      const actual = new URL(url);
      const expected = new URL(apiUrl);
      return actual.origin === expected.origin &&
        actual.pathname === "/v1/cart/items" &&
        actual.search === "" &&
        actual.hash === "";
    };
    const browser = observeBrowserIssues(page, {
      allowHttp: (status, url) => status === 403 && isExpectedCsrfRejection(url),
      allowConsole: (message, url) =>
        isExpectedCsrfRejection(url) &&
        message === "Failed to load resource: the server responded with a status of 403 (Forbidden)",
    });
    await page.goto("/shop");
    await waitForStoreHydration(page);
    await page.getByRole("button", { name: `Quick add ${noor.name} to demo Bag` }).click();
    const chooser = page.getByRole("group", {
      name: `Choose a jewellery option for ${noor.name}`,
    });
    await chooser.getByRole("button", { name: "18", exact: true }).click();
    await context.addCookies([{
      name: "sunaar_csrf",
      value: "corrupted-token",
      domain: "127.0.0.1",
      path: "/",
      sameSite: "Lax",
    }]);
    await chooser.getByRole("button", {
      name: "Add 18 to demo Bag",
      exact: true,
    }).click();
    await expect.poll(async () => (await state(page)).cart.itemCount).toBe(1);
    expect((await state(page)).cookies).not.toContain("corrupted-token");
    browser.assertClean();
  });

  test("localStorage is migration-only and Bag/Wishlist views consume API payloads", async () => {
    const [store, cartView, wishlistView] = await Promise.all([
      readFile("lib/store.tsx", "utf8"),
      readFile("components/cart-view.tsx", "utf8"),
      readFile("components/wishlist-view.tsx", "utf8"),
    ]);
    expect(store.match(/localStorage\.setItem/gu) ?? []).toHaveLength(0);
    expect(store).toContain("removeItem(LEGACY_CART_KEY)");
    expect(store).toContain("BroadcastChannel");
    expect(cartView).not.toMatch(/from ["']@\/lib\/catalog["']/u);
    expect(wishlistView).not.toMatch(/from ["']@\/lib\/catalog["']/u);
  });
});
