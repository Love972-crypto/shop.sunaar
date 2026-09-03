import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { criticalStorefrontRoutes } from "./route-manifest";
import { assertMinimumTouchTargets, assertNoHorizontalOverflow } from "./qa-helpers";

const desktopNavigationProjects = new Set([
  "chromium-1366x768",
  "chrome-1440x900",
  "edge-1440x900",
  "firefox-1440x900",
  "webkit-1440x900",
  "chromium-1920x1080",
]);

const mobileNavigationProjects = new Set([
  "chromium-320x568-touch",
  "webkit-390x844-touch",
  "chromium-412x915-touch",
  "chromium-768x1024-tablet",
  "webkit-820x1180-tablet",
  "chromium-844x390-landscape",
  "webkit-390x844-reduced-motion",
]);

const knownAccessibilityProjects = new Set([
  ...desktopNavigationProjects,
  ...mobileNavigationProjects,
]);

function assertKnownAccessibilityProject(projectName: string) {
  expect(
    knownAccessibilityProjects.has(projectName),
    `Declare accessibility applicability for Playwright project ${projectName}`,
  ).toBe(true);
}

test.describe("accessibility closure", () => {
  for (const route of criticalStorefrontRoutes) {
    test(`zero critical/serious axe violations: ${route}`, async ({ page }) => {
      await page.goto(route);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const blocking = results.violations.filter(
        (violation) => violation.impact === "critical" || violation.impact === "serious",
      );
      expect(blocking, JSON.stringify(blocking, null, 2)).toEqual([]);
    });
  }

  test("keyboard navigation exposes skip link and a visible focus indicator", async ({ page }) => {
    await page.addInitScript(() => {
      sessionStorage.setItem("sunaar:intro:v3:single-logo-reveal", "1");
    });
    await page.goto("/");
    await page.keyboard.press("Tab");
    const focused = page.locator(":focus");
    await expect(focused).toHaveText(/Skip to content/iu);
    const indicator = await focused.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
        boxShadow: style.boxShadow,
      };
    });
    expect(
      indicator.outlineStyle !== "none" ||
        indicator.outlineWidth !== "0px" ||
        indicator.boxShadow !== "none",
    ).toBe(true);
  });

  test("mobile navigation traps focus and returns it to the opener", async ({ page }, testInfo) => {
    assertKnownAccessibilityProject(testInfo.project.name);
    test.skip(
      desktopNavigationProjects.has(testInfo.project.name),
      "Desktop projects use the persistent navigation declared by the support matrix",
    );

    await page.goto("/");
    const opener = page.getByRole("button", { name: "Open menu" });
    await expect(opener).toBeVisible();

    await opener.click();
    const dialog = page.getByRole("dialog", { name: "Navigation menu" });
    await expect(dialog).toBeVisible();
    for (let index = 0; index < 12; index += 1) {
      await page.keyboard.press("Tab");
      expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test("visible form controls meet 44px touch target minimum", async ({ page }) => {
    await page.goto("/shop?productType=ring");
    await assertMinimumTouchTargets(page, 44);
    await page.goto("/product/turkish-treasure-01-enamel-drop-earrings");
    await assertMinimumTouchTargets(page, 44);
  });

  test("200% equivalent reflow has no horizontal page overflow", async ({ page }, testInfo) => {
    assertKnownAccessibilityProject(testInfo.project.name);
    test.skip(
      mobileNavigationProjects.has(testInfo.project.name),
      "200% reflow is measured only from desktop layout projects declared by the support matrix",
    );

    const viewport = page.viewportSize();
    expect(viewport, "Desktop reflow projects must declare a viewport").not.toBeNull();
    if (!viewport) throw new Error("Desktop reflow project has no configured viewport");
    await page.goto("/shop");
    await page.setViewportSize({
      width: Math.floor(viewport.width / 2),
      height: viewport.height,
    });
    await assertNoHorizontalOverflow(page, 2);
  });
});
