import { defineConfig, devices } from "@playwright/test";

const storefrontUrl = process.env.PLAYWRIGHT_STOREFRONT_URL ?? "http://127.0.0.1:3200";
const adminUrl = process.env.PLAYWRIGHT_ADMIN_URL ?? "http://127.0.0.1:3201";
const apiUrl = process.env.PLAYWRIGHT_API_URL ?? "http://127.0.0.1:4200";
const apiPort = new URL(apiUrl).port || (apiUrl.startsWith("https:") ? "443" : "80");
const servicesAreVerifierManaged = process.env.DAY10_BROWSER_SERVICES_MANAGED === "1";
const servicesUsePrebuiltBundles = process.env.DAY20_BROWSER_PREBUILT === "1";
const evidenceRoot = process.env.PLAYWRIGHT_EVIDENCE_ROOT ?? "docs/evidence/day10";

const localApiEnvironment = {
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: apiPort,
  STORE_DRIVER: "memory",
  CORS_ORIGINS: `${storefrontUrl},${adminUrl}`,
  MEDIA_ORIGIN: storefrontUrl,
  API_PUBLIC_ORIGIN: apiUrl,
  COOKIE_SECRET: "day10-browser-cookie-secret-32-characters",
  ADMIN_DATA_ENCRYPTION_KEY: "day10-browser-encryption-key-32-characters",
  INTERNAL_JOB_SECRET: "day10-browser-internal-secret-32-characters",
  ADMIN_BOOTSTRAP_PASSWORD: "Day10Browser!123",
  PAYMENT_DRIVER: "mock",
  SHIPPING_DRIVER: "mock",
  EMAIL_DRIVER: "memory",
  SHIPMENT_CREATION_ENABLED: "false",
};

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: `./${evidenceRoot}/playwright-artifacts`,
  snapshotPathTemplate:
    "{testDir}/__screenshots__/{projectName}/{testFilePath}/{arg}{ext}",
  fullyParallel: true,
  forbidOnly: true,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 3 : 4,
  timeout: 45_000,
  expect: { timeout: 7_500 },
  reporter: [
    ["list"],
    ["html", { outputFolder: `${evidenceRoot}/playwright-report`, open: "never" }],
    ["json", { outputFile: `${evidenceRoot}/playwright-report/results.json` }],
  ],
  use: {
    baseURL: storefrontUrl,
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
    colorScheme: "light",
    contextOptions: { reducedMotion: "no-preference" },
    actionTimeout: 10_000,
    navigationTimeout: 30_000,
    // Playwright disables Chromium BFCache by default for determinism. The
    // closure matrix explicitly verifies real page freezing/restoration, so
    // run browsers with their native back/forward cache behavior enabled.
    launchOptions: { ignoreDefaultArgs: ["--disable-back-forward-cache"] },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: "retain-on-failure",
  },
  webServer: servicesAreVerifierManaged ? undefined : [
    {
      // Exercise the release build. This avoids dev/HMR-only resource races and
      // verifies the exact static asset server used by the production probe.
      command: servicesUsePrebuiltBundles
        ? "npm run start -- -p 3200 -H 127.0.0.1"
        : "npm run test:serve:storefront",
      url: storefrontUrl,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
      stderr: "pipe",
    },
    {
      // Exercise the same optimized client bundle and server mode used at release.
      // This deliberately excludes dev-only HMR traffic from the console-error gate.
      command: servicesUsePrebuiltBundles
        ? "npm run start --workspace @sunaar/admin -- -H 127.0.0.1"
        : "npm run test:serve --workspace @sunaar/admin",
      url: adminUrl,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        NEXT_PUBLIC_API_URL: `${apiUrl}/v1`,
      },
    },
    {
      // Start the compiled API so browser coverage never depends on tsx/watch mode.
      command: servicesUsePrebuiltBundles
        ? "npm run start --workspace @sunaar/api"
        : "npm run test:serve:api",
      url: `${apiUrl}/v1/health`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
      stderr: "pipe",
      env: localApiEnvironment,
    },
  ],
  projects: [
    {
      name: "chromium-1366x768",
      use: { browserName: "chromium", viewport: { width: 1366, height: 768 } },
    },
    {
      name: "chrome-1440x900",
      use: { browserName: "chromium", channel: "chrome", viewport: { width: 1440, height: 900 } },
    },
    {
      name: "edge-1440x900",
      use: { browserName: "chromium", channel: "msedge", viewport: { width: 1440, height: 900 } },
    },
    {
      name: "firefox-1440x900",
      use: { browserName: "firefox", viewport: { width: 1440, height: 900 } },
    },
    {
      name: "webkit-1440x900",
      use: { browserName: "webkit", viewport: { width: 1440, height: 900 } },
    },
    {
      name: "chromium-1920x1080",
      use: { browserName: "chromium", viewport: { width: 1920, height: 1080 } },
    },
    {
      name: "chromium-320x568-touch",
      use: {
        ...devices["iPhone SE"],
        browserName: "chromium",
        viewport: { width: 320, height: 568 },
      },
    },
    {
      name: "webkit-390x844-touch",
      use: {
        ...devices["iPhone 13"],
        browserName: "webkit",
        viewport: { width: 390, height: 844 },
      },
    },
    {
      name: "chromium-412x915-touch",
      use: {
        ...devices["Pixel 7"],
        browserName: "chromium",
        viewport: { width: 412, height: 915 },
      },
    },
    {
      name: "chromium-768x1024-tablet",
      use: {
        browserName: "chromium",
        viewport: { width: 768, height: 1024 },
        hasTouch: true,
        isMobile: true,
      },
    },
    {
      name: "webkit-820x1180-tablet",
      use: {
        ...devices["iPad Air"],
        browserName: "webkit",
        viewport: { width: 820, height: 1180 },
      },
    },
    {
      name: "chromium-844x390-landscape",
      use: {
        ...devices["iPhone 13 landscape"],
        browserName: "chromium",
        viewport: { width: 844, height: 390 },
      },
    },
    {
      name: "webkit-390x844-reduced-motion",
      use: {
        ...devices["iPhone 13"],
        browserName: "webkit",
        viewport: { width: 390, height: 844 },
        contextOptions: { reducedMotion: "reduce" },
        // WebKit can wedge while BrowserContext.newPage initializes its video
        // recorder under sustained Windows process pressure. Trace and failure
        // screenshots remain enabled, so this removes only the implicated
        // fixture resource without weakening product assertions or retries.
        video: "off",
      },
    },
  ],
});
