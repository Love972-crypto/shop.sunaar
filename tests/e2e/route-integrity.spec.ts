import { expect, test } from "@playwright/test";
import { collections, products } from "../../lib/catalog";
import {
  adminUtilityRoutes,
  adminRoutes,
  expectedRouteCounts,
  storefrontUtilityRoutes,
  storefrontRoutes,
} from "./route-manifest";
import {
  assertHttpResourcesHealthy,
  assertImagesHealthy,
  assertNoHorizontalOverflow,
  observeBrowserIssues,
  waitForInteractivePage,
  waitForStoreHydration,
} from "./qa-helpers";

test.describe("canonical route manifest", () => {
  test("local metadata resolves to a reachable HTTP social image", async ({ page, request }) => {
    await page.goto("/");
    const socialImage = page.locator("meta[property='og:image']");
    await expect(socialImage).toHaveAttribute("content", /^https?:\/\//u);
    const socialImageUrl = await socialImage.getAttribute("content");
    expect(socialImageUrl).not.toBeNull();
    if (!socialImageUrl) throw new Error("Open Graph image metadata is missing");
    const expectedImageUrl = new URL(socialImageUrl);
    expect(expectedImageUrl.protocol).toMatch(/^https?:$/u);
    expect(expectedImageUrl.pathname).toBe("/og.png");
    expect(expectedImageUrl.search).toBe("");
    expect(expectedImageUrl.hash).toBe("");
    await expect(page.locator("meta[name='twitter:image']"))
      .toHaveAttribute("content", expectedImageUrl.toString());

    const imageResponse = await request.get(new URL("/og.png", page.url()).toString());
    expect(imageResponse.status()).toBe(200);
    expect(imageResponse.headers()["content-type"]).toMatch(/^image\//u);

    const icon = page.locator("link[rel~='icon'][href='/favicon.svg']");
    await expect(icon).toHaveAttribute("href", "/favicon.svg");
    const iconResponse = await request.get(new URL("/favicon.svg", page.url()).toString());
    expect(iconResponse.status()).toBe(200);
    expect(iconResponse.headers()["content-type"]).toMatch(/^image\/svg\+xml/u);
    const legacyIconResponse = await request.get(new URL("/favicon.ico", page.url()).toString());
    expect(legacyIconResponse.status()).toBe(200);
    expect(legacyIconResponse.headers()["content-type"]).toMatch(/^image\/(?:x-icon|vnd\.microsoft\.icon)/u);
  });

  test("document revalidation keeps static font caching intact", async ({ request }) => {
    const documentResponse = await request.get("http://127.0.0.1:3200/shop");
    expect(documentResponse.status()).toBe(200);
    expect(documentResponse.headers()["cache-control"]).toBe(
      "private, max-age=0, must-revalidate",
    );

    const fontResponse = await request.get(
      "http://127.0.0.1:3200/fonts/manrope-latin.woff2",
    );
    expect(fontResponse.status()).toBe(200);
    expect(fontResponse.headers()["cache-control"]).toMatch(/\bpublic\b/u);
    expect(fontResponse.headers()["cache-control"]).not.toMatch(/\b(?:private|no-store)\b/u);
  });

  test("has the frozen Day 1–10 route counts and no duplicate paths", async () => {
    expect(products).toHaveLength(expectedRouteCounts.products);
    expect(collections).toHaveLength(expectedRouteCounts.collections);
    expect(storefrontRoutes).toHaveLength(expectedRouteCounts.storefront);
    expect(adminRoutes).toHaveLength(expectedRouteCounts.admin);
    expect(storefrontUtilityRoutes).toHaveLength(expectedRouteCounts.storefrontUtilities);
    expect(adminUtilityRoutes).toHaveLength(expectedRouteCounts.adminUtilities);
    expect(new Set(storefrontRoutes.map((route) => route.path)).size).toBe(
      expectedRouteCounts.storefront,
    );
  });

  test("homepage House Index preserves category URL state and keyboard reachability", async ({
    page,
  }) => {
    await page.goto("/");
    await waitForInteractivePage(page);
    await waitForStoreHydration(page);

    const categoryCards = page.locator(".shop-home__category-card");
    await expect(categoryCards).toHaveCount(6);
    const categoryHrefs = await categoryCards.evaluateAll((cards) =>
      cards.map((card) => card.getAttribute("href")),
    );
    expect(categoryHrefs).toEqual([
      "/shop?productType=ring",
      "/shop?productType=earring",
      "/shop?productType=necklace",
      "/shop?productType=bangle",
      "/shop?productType=chain",
      "/shop?productType=set",
    ]);

    expect(await categoryCards.first().evaluate((card) => (card as HTMLElement).tabIndex)).toBe(0);
    await categoryCards.first().click();
    await expect(page).toHaveURL(/\/shop\?productType=ring$/u);
  });

  for (const route of storefrontUtilityRoutes) {
    test(`storefront utility: ${route.path}`, async ({ request }) => {
      const response = await request.get(`http://127.0.0.1:3200${route.path}`);
      expect(response.status()).toBe(200);
      expect(response.headers()["content-type"]).toMatch(route.contentType);
    });
  }

  for (const route of storefrontRoutes) {
    test(`${route.kind}: ${route.path}`, async ({ page, request }) => {
      const browser = observeBrowserIssues(page);
      const response = await page.goto(route.path, { waitUntil: "networkidle" });

      expect(response, `No document response for ${route.path}`).not.toBeNull();
      expect(response?.status(), route.path).toBeLessThan(400);
      await waitForInteractivePage(page);
      await waitForStoreHydration(page);
      await expect(page.locator("main")).toBeVisible();
      await expect(page).toHaveTitle(/Sunaar/iu);
      await assertNoHorizontalOverflow(page);
      await assertImagesHealthy(page, request);
      browser.assertClean();
    });
  }

  test("every rendered internal link resolves without a 4xx/5xx", async ({ page, request }) => {
    // Six source pages plus their server-rendered query variants take ~49s on a cold
    // local vinext server. Keep the probes exhaustive while giving this one matrix
    // check a measured ceiling above the global 45s interaction budget.
    test.setTimeout(75_000);
    const discovered = new Set<string>();

    for (const route of ["/", "/shop", "/story", "/help", "/cart", "/wishlist"]) {
      const response = await page.goto(route, { waitUntil: "networkidle" });
      expect(response?.status(), route).toBeLessThan(400);
      await waitForInteractivePage(page);
      await waitForStoreHydration(page);
      const storefrontOrigin = new URL(page.url()).origin;
      const links = await page.locator("a[href]").evaluateAll((anchors) =>
        anchors.map((anchor) => (anchor as HTMLAnchorElement).href),
      );
      for (const href of links) {
        const url = new URL(href);
        if (url.origin === storefrontOrigin) discovered.add(`${url.pathname}${url.search}`);
      }
    }

    const canonicalPaths = new Set(storefrontRoutes.map((route) => route.path));
    const unknownPaths = [...discovered]
      .map((href) => new URL(href, page.url()).pathname)
      .filter((path) => !canonicalPaths.has(path));
    expect([...new Set(unknownPaths)].sort()).toEqual([]);

    const queryVariants = [...discovered]
      .filter((href) => new URL(href, page.url()).search.length > 0)
      .sort();
    await assertHttpResourcesHealthy(request, queryVariants, {
      concurrency: 3,
    });
  });
});

test.describe("admin route integrity", () => {
  for (const route of adminUtilityRoutes) {
    test(`admin utility: ${route.path}`, async ({ request }) => {
      const response = await request.get(`http://127.0.0.1:3201${route.path}`);
      expect(response.status()).toBe(200);
      expect(response.headers()["content-type"]).toMatch(route.contentType);
    });
  }

  for (const route of adminRoutes) {
    test(`admin: ${route}`, async ({ page }) => {
      const expectedAdminSessionUrl = new URL(
        "/v1/admin/auth/session",
        process.env.PLAYWRIGHT_API_URL ?? "http://127.0.0.1:4200",
      ).toString();
      const isAnonymousSessionProbe = (url: string) =>
        route === "/" && url === expectedAdminSessionUrl;
      const browser = observeBrowserIssues(page, {
        allowHttp: (status, url) => status === 401 && isAnonymousSessionProbe(url),
        allowConsole: (message, url) =>
          /(?:\b401\b|Unauthorized)/iu.test(message) && isAnonymousSessionProbe(url),
      });
      const response = await page.goto(`http://127.0.0.1:3201${route}`, {
        waitUntil: "networkidle",
      });
      expect(response?.status(), route).toBeLessThan(400);
      await waitForInteractivePage(page);
      await expect(page.locator("main")).toBeVisible();
      if (route === "/") {
        await expect(page.getByRole("heading", { name: "Demo console access." })).toBeVisible();
      }
      await assertNoHorizontalOverflow(page);
      browser.assertClean();
    });
  }
});
