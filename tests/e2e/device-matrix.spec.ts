import { expect, test } from "@playwright/test";
import {
  assertNoHorizontalOverflow,
  observeBrowserIssues,
  waitForInteractivePage,
  waitForStoreHydration,
} from "./qa-helpers";

const criticalRoutes = ["/", "/shop", "/collections/bridal-edit", "/wishlist", "/cart", "/checkout"];

async function visibleWishlistLink(page: import("@playwright/test").Page) {
  const desktopLink = page.getByRole("link", { name: "Wishlist" }).first();
  if (await desktopLink.isVisible()) return desktopLink;

  await page.getByRole("button", { name: "Open menu" }).click();
  const navigation = page.getByRole("dialog", { name: "Navigation menu" });
  await expect(navigation).toBeVisible();
  return navigation.getByRole("link", { name: "Wishlist" });
}

test.describe("declared viewport smoke matrix", () => {
  for (const route of criticalRoutes) {
    test(`${route} reflows without clipped page chrome`, async ({ page }) => {
      await page.goto(route);
      await waitForInteractivePage(page);
      await expect(page.locator("main")).toBeVisible();
      await assertNoHorizontalOverflow(page);

      const viewport = page.viewportSize();
      expect(viewport?.width).toBeGreaterThanOrEqual(320);
      await expect(page.getByRole("link", { name: "Sunaar home" })).toBeVisible();
      await expect(page.getByRole("link", { name: /Bag with/iu })).toBeVisible();

      if (route === "/shop" || route === "/collections/bridal-edit") {
        const hero = page.locator("[data-site-parallax]").first();
        const collectionRoute = route === "/collections/bridal-edit";
        const reducedMotion = await page.evaluate(() =>
          matchMedia("(prefers-reduced-motion: reduce)").matches,
        );
        const mobileHeader = (viewport?.width ?? 0) <= 820
          ? page.locator(".site-header")
          : null;

        if (mobileHeader) {
          if (collectionRoute) {
            await expect(mobileHeader).not.toHaveClass(/is-over-home-hero/u);
            await expect(mobileHeader).toHaveCSS("color", "rgb(33, 23, 29)");
            await expect
              .poll(() => mobileHeader.evaluate(
                (node) => getComputedStyle(node).backgroundColor,
              ))
              .toMatch(
                /^rgba\(247, 242, 233, 0\.97[5-9]\)$/u,
              );
          } else {
            await expect(mobileHeader).toHaveClass(/is-over-home-hero/u);
            await expect(mobileHeader).toHaveCSS("color", "rgb(247, 242, 233)");
            await expect(mobileHeader).toHaveCSS(
              "background-color",
              "rgba(16, 11, 15, 0.34)",
            );
          }
        }

        if (reducedMotion) {
          await expect(hero).not.toHaveAttribute("data-site-parallax-active", "");
          await expect(hero.locator("[data-site-hero-copy]")).toHaveCSS(
            "transform",
            "none",
          );
          await expect(hero.locator("[data-site-hero-copy]")).toHaveCSS("opacity", "1");
          await expect
            .poll(() => hero.evaluate((node) =>
              getComputedStyle(node).getPropertyValue("--site-parallax-progress").trim(),
            ))
            .toBe("0");
        } else {
          await expect(hero).toHaveAttribute("data-site-parallax-active", "");
          const initialProgress = Number(
            await hero.evaluate((node) =>
              getComputedStyle(node).getPropertyValue("--site-parallax-progress") || "0",
            ),
          );
          await hero.evaluate((node, isCollectionRoute) => {
            document.documentElement.style.scrollBehavior = "auto";
            const media = node.querySelector<HTMLElement>(
              ".catalogue-editorial-hero__media",
            );
            const collectionMediaTop = media
              ? media.getBoundingClientRect().top + window.scrollY + 120 - window.innerHeight * 0.12
              : 0;
            window.scrollTo(
              0,
              isCollectionRoute && window.innerWidth <= 820
                ? Math.max(0, collectionMediaTop)
                : (node as HTMLElement).offsetHeight * 0.45,
            );
          }, collectionRoute);
          await expect
            .poll(() => hero.evaluate((node) =>
              Number(
                getComputedStyle(node).getPropertyValue("--site-parallax-progress") || "0",
              ),
            ))
            .toBeGreaterThan(initialProgress + 0.1);
          const copyOpacity = Number(
            await hero.locator("[data-site-hero-copy]").evaluate((node) =>
              getComputedStyle(node).opacity,
            ),
          );
          expect(copyOpacity).toBeGreaterThan(0.35);
          expect(copyOpacity).toBeLessThan(1);
          if (mobileHeader) {
            await expect(mobileHeader).toHaveClass(/is-scrolled/u);
            await expect(mobileHeader).toHaveClass(/is-over-home-hero/u);
            await expect(mobileHeader).toHaveCSS("color", "rgb(247, 242, 233)");
            await expect(mobileHeader).toHaveCSS(
              "background-color",
              "rgba(16, 11, 15, 0.34)",
            );
          }
        }

        const supportsFinePointer = await page.evaluate(() =>
          matchMedia(
            "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)",
          ).matches,
        );
        if (route === "/shop" && supportsFinePointer) {
          const reveal = page.locator(".catalogue-cinematic-reveal").first();
          const sticky = reveal.locator(".catalogue-cinematic-reveal__sticky");
          await reveal.evaluate((node) => {
            const top = node.getBoundingClientRect().top + window.scrollY;
            window.scrollTo(0, Math.max(0, top - window.innerHeight * 0.35));
          });
          await expect
            .poll(() => sticky.evaluate((node) => node.getBoundingClientRect().top))
            .toBeGreaterThan(20);

          const bounds = await sticky.boundingBox();
          expect(bounds).not.toBeNull();
          const pointer = {
            x: (bounds?.x ?? 0) + (bounds?.width ?? 0) * 0.72,
            y: (bounds?.y ?? 0) + (bounds?.height ?? 0) * 0.38,
          };
          await page.mouse.move(pointer.x, pointer.y);
          const glow = reveal.locator(".catalogue-cinematic-reveal__light");
          await expect
            .poll(() => glow.evaluate((node, expected) => {
              const glowBounds = node.getBoundingClientRect();
              return Math.max(
                Math.abs(glowBounds.left + glowBounds.width / 2 - expected.x),
                Math.abs(glowBounds.top + glowBounds.height / 2 - expected.y),
              );
            }, pointer))
            .toBeLessThan(3);
        }
      }
    });
  }

  test("back/forward journey preserves state and Chrome/Edge prove native BFCache", async ({
    page,
  }) => {
    const nativeBfcacheProject = /^(?:chrome|edge)-/u.test(test.info().project.name);
    if (!nativeBfcacheProject) {
      test.info().annotations.push({
        type: "native-bfcache-boundary",
        description:
          "This automation project proves history-state fallback; native persisted restoration is system Chrome/Edge-proven and physical Safari remains manual.",
      });
    }
    await page.addInitScript(() => {
      const events: Array<{ persisted: boolean; pathname: string }> = [];
      Reflect.set(globalThis, "__sunaarPageShowEvents", events);
      window.addEventListener("pageshow", (event) => {
        events.push({ persisted: event.persisted, pathname: window.location.pathname });
      });
    });
    await page.goto("/shop");
    await waitForStoreHydration(page);
    const save = page.getByRole("button", { name: /^Save /u }).first();
    await expect(save).toBeEnabled();
    await save.click();
    await page.goto("/wishlist");
    await waitForStoreHydration(page);
    // A BFCache restore has no new `load` event; wait for navigation commit.
    await page.goBack({ waitUntil: "commit" });
    await waitForStoreHydration(page);
    const restorationSnapshot = () => page.evaluate(() => {
      const events = Reflect.get(globalThis, "__sunaarPageShowEvents") as
        | Array<{ persisted: boolean; pathname: string }>
        | undefined;
      const navigation = performance.getEntriesByType("navigation").at(-1);
      return {
        event: events?.at(-1),
        notRestoredReasons: navigation ? Reflect.get(navigation, "notRestoredReasons") : null,
      };
    });
    await expect.poll(restorationSnapshot).toMatchObject({
      event: {
        pathname: "/shop",
        ...(nativeBfcacheProject ? { persisted: true } : {}),
      },
    });
    await expect(page.getByRole("button", { name: /^Remove .* from wishlist$/u }).first())
      .toHaveAttribute("aria-pressed", "true");
    await page.goForward({ waitUntil: "commit" });
    await waitForStoreHydration(page);
    await expect(page).toHaveURL(/\/wishlist$/u);
    await expect.poll(restorationSnapshot).toMatchObject({
      event: {
        pathname: "/wishlist",
        ...(nativeBfcacheProject ? { persisted: true } : {}),
      },
    });
    await expect(page.getByRole("button", { name: /^Remove .* from wishlist$/u }).first())
      .toBeVisible();
  });

  test("actual Link back/forward journey preserves Wishlist state", async ({ page }) => {
    await page.goto("/shop");
    await waitForStoreHydration(page);
    const save = page.getByRole("button", { name: /^Save /u }).first();
    await expect(save).toBeEnabled();
    await save.click();

    const wishlistLink = await visibleWishlistLink(page);
    await Promise.all([
      page.waitForURL(/\/wishlist$/u, { timeout: 20_000 }),
      wishlistLink.click(),
    ]);
    await waitForStoreHydration(page);
    await expect(page.getByRole("button", { name: /^Remove .* from wishlist$/u }).first())
      .toBeVisible();

    await Promise.all([
      page.waitForURL(/\/shop$/u),
      page.evaluate(() => window.history.back()),
    ]);
    await waitForStoreHydration(page);
    await expect(page.getByRole("button", { name: /^Remove .* from wishlist$/u }).first())
      .toHaveAttribute("aria-pressed", "true");

    await Promise.all([
      page.waitForURL(/\/wishlist$/u),
      page.evaluate(() => window.history.forward()),
    ]);
    await waitForStoreHydration(page);
    await expect(page.getByRole("button", { name: /^Remove .* from wishlist$/u }).first())
      .toBeVisible();
  });

  test("already-hydrated offline navigation stays safe and announces recovery", async ({
    page,
    context,
  }) => {
    const browser = observeBrowserIssues(page);
    await page.goto("/shop");
    await waitForStoreHydration(page);
    await page.waitForLoadState("networkidle");
    const visibleLeadImage = page.locator("main img:visible").first();
    await expect(visibleLeadImage).toBeVisible();
    await expect.poll(() => visibleLeadImage.evaluate((node) => {
      const image = node as HTMLImageElement;
      return image.complete && image.naturalWidth > 0;
    })).toBe(true);
    const wishlistLink = await visibleWishlistLink(page);
    const navigationDialog = page.getByRole("dialog", { name: "Navigation menu" });
    const mobileMenuWasOpen = await navigationDialog.isVisible();
    await context.setOffline(true);
    try {
      await wishlistLink.focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/shop$/u);
      if (mobileMenuWasOpen) await expect(navigationDialog).toBeHidden();
      await expect(page.locator(".offline-navigation-notice")).toContainText(
        "reconnect before opening another page",
      );
      await expect(page.locator("main")).toBeVisible();
      browser.assertClean();
    } finally {
      await context.setOffline(false);
    }
  });
});
