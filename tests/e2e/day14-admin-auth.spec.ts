import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import { assertMinimumTouchTargets, assertNoHorizontalOverflow } from "./qa-helpers";

const adminUrl = process.env.PLAYWRIGHT_ADMIN_URL ?? "http://127.0.0.1:3201";
const apiUrl = `${process.env.PLAYWRIGHT_API_URL ?? "http://127.0.0.1:4200"}/v1`;
const ownerEmail = "owner@sunaar.local";
const ownerPassword = process.env.PLAYWRIGHT_ADMIN_PASSWORD ?? "Day10Browser!123";
const ownerTotpSecret = "JBSWY3DPEHPK3PXP";
const base32Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function decodeBase32(input: string): Buffer {
  const normalized = input.toUpperCase().replace(/=+$/u, "").replace(/\s+/gu, "");
  let bits = "";
  for (const character of normalized) {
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

function currentTotp(secret = ownerTotpSecret): string {
  const counter = Math.floor(Date.now() / 30_000);
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", decodeBase32(secret)).update(message).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const code =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);
  return (code % 1_000_000).toString().padStart(6, "0");
}

async function submitPassword(page: import("@playwright/test").Page, password = ownerPassword) {
  await page.getByLabel("Work email").fill(ownerEmail);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Continue securely" }).click();
}

test.describe.serial("Day 14 secure admin console", () => {
  test.beforeEach(async ({ context }) => {
    await context.clearCookies();
  });

  test("keeps the dashboard behind an authenticated session", async ({ page }) => {
    await page.goto(adminUrl);
    await expect(page.getByRole("heading", { name: "Demo console access." })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Every promise, in view." })).toHaveCount(0);
    await expect(page.getByLabel("Password")).toHaveAttribute("type", "password");
    await assertNoHorizontalOverflow(page);
  });

  test("surfaces invalid credentials without leaking backend detail", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run shared rate-limit mutation once");
    await page.goto(adminUrl);
    await submitPassword(page, "DefinitelyWrong!123");
    await expect(page.locator(".form-error[role='alert']")).toHaveText("Email or password is incorrect.");
    await expect(page.getByLabel("Password")).toHaveValue("");
    await expect(page.getByRole("heading", { name: "Verification." })).toHaveCount(0);
  });

  test("consumes an invalid TOTP challenge and safely restarts sign-in", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run shared rate-limit mutation once");
    await page.goto(adminUrl);
    await submitPassword(page);
    await expect(page.getByRole("heading", { name: "Verification." })).toBeVisible();
    await expect(page.getByLabel("Password")).toHaveCount(0);
    await page.getByLabel("6-digit code").fill("000000");
    await page.getByRole("button", { name: "Open console" }).click();
    await expect(page.getByRole("heading", { name: "Demo console access." })).toBeVisible();
    await expect(page.locator(".form-error[role='alert']")).toContainText("fresh challenge");
  });

  test("creates signed-cookie session, renders owner permissions and revokes it on logout", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run shared authentication mutation once");
    await page.goto(adminUrl);
    await submitPassword(page);
    await expect(page.getByRole("heading", { name: "Verification." })).toBeVisible();
    await expect(page.getByLabel("Password")).toHaveCount(0);
    await page.getByLabel("6-digit code").fill(currentTotp());
    await page.getByRole("button", { name: "Open console" }).click();

    await expect(page.getByRole("heading", { name: "Every promise, in view." })).toBeVisible();
    await expect(page.getByText("2FA SECURED")).toBeVisible();
    await expect(page.getByText("ACTIVE PERMISSIONS")).toBeVisible();

    const cookies = await context.cookies(apiUrl);
    const sessionCookie = cookies.find((cookie) => cookie.name === "sunaar_admin");
    const csrfCookie = cookies.find((cookie) => cookie.name === "sunaar_admin_csrf");
    expect(sessionCookie?.httpOnly).toBe(true);
    expect(sessionCookie?.sameSite).toBe("Strict");
    expect(csrfCookie?.httpOnly).toBe(false);
    expect(csrfCookie?.sameSite).toBe("Strict");
    const browserStorage = await page.evaluate(() => ({
      local: Object.fromEntries(Object.entries(localStorage)),
      session: Object.fromEntries(Object.entries(sessionStorage)),
    }));
    const storedKeys = [...Object.keys(browserStorage.local), ...Object.keys(browserStorage.session)];
    const storedPayload = JSON.stringify(browserStorage);
    expect(storedKeys.filter((key) => /sunaar.*(?:admin|auth|session|token)/iu.test(key))).toEqual([]);
    expect(storedPayload).not.toContain(sessionCookie?.value ?? "missing-session-cookie");
    expect(storedPayload).not.toContain(csrfCookie?.value ?? "missing-csrf-cookie");
    expect(storedPayload).not.toContain(ownerPassword);

    await assertMinimumTouchTargets(page);
    await assertNoHorizontalOverflow(page);
    await page.getByRole("button", { name: "Secure logout" }).click();
    await expect(page.getByRole("heading", { name: "Demo console access." })).toBeVisible();

    if (!sessionCookie || !csrfCookie) throw new Error("Expected admin cookies were not issued");
    await context.addCookies([sessionCookie, csrfCookie]);
    const revokedStatus = await page.evaluate(async (url) => {
      const response = await fetch(`${url}/admin/auth/session`, { credentials: "include", cache: "no-store" });
      return response.status;
    }, apiUrl);
    expect(revokedStatus).toBe(401);
  });
});
