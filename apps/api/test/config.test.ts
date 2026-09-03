import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { loadBuildIdentity } from "../src/build-identity.js";
import { loadConfig, type AppConfig } from "../src/config.js";
import { DomainError } from "../src/domain.js";

const productionOverrides: Partial<AppConfig> = {
  nodeEnv: "production",
  storeDriver: "mysql",
  databaseSsl: true,
  corsOrigins: ["https://shop.sunaar.com", "https://admin.sunaar.com"],
  mediaOrigin: "https://cdn.sunaar.example",
  apiPublicOrigin: "https://api.sunaar.example",
  cookieSecret: "cookie-secret-production-2026-very-long-and-unique",
  adminDataEncryptionKey: "admin-encryption-production-2026-unique-key",
  adminBootstrapEmail: "owner@sunaar.com",
  adminBootstrapPassword: "OwnerPassphrase!2026",
  adminBootstrapTotpSecret: "KRSXG5DSNFXGOIDBNZ2A",
  internalJobSecret: "internal-job-production-2026-unique-secret",
  razorpayWebhookSecret: "razorpay-webhook-production-2026-unique",
  shiprocketWebhookSecret: "shiprocket-webhook-production-2026-unique",
  checkoutEnabled: false,
  shipmentCreationEnabled: false,
  paymentDriver: "mock",
  shippingDriver: "mock",
  emailDriver: "console",
};

describe("production configuration safety", () => {
  it("accepts both local hostname forms in the default development origin set", () => {
    assert.deepEqual(loadConfig({ nodeEnv: "development" }).corsOrigins, [
      "http://localhost:3200",
      "http://127.0.0.1:3200",
      "http://localhost:3201",
      "http://127.0.0.1:3201",
    ]);
  });

  it("accepts a fail-closed production boot with unique secrets and commerce disabled", () => {
    const config = loadConfig(productionOverrides);
    assert.equal(config.checkoutEnabled, false);
    assert.equal(config.shipmentCreationEnabled, false);
    assert.equal(config.storeDriver, "mysql");
  });

  it("rejects ephemeral storage and placeholder or shared secrets", () => {
    assert.throws(
      () => loadConfig({ ...productionOverrides, storeDriver: "memory" }),
      /memory is forbidden in production/u,
    );
    assert.throws(
      () => loadConfig({ ...productionOverrides, cookieSecret: "replace-with-at-least-32-random-characters" }),
      /must not be a placeholder/u,
    );
    assert.throws(
      () => loadConfig({ ...productionOverrides, adminDataEncryptionKey: "" }),
      /ADMIN_DATA_ENCRYPTION_KEY/u,
    );
    assert.throws(
      () => loadConfig({ ...productionOverrides, adminBootstrapTotpSecret: "JBSWY3DPEHPK3PXP" }),
      /unique ADMIN_BOOTSTRAP_TOTP_SECRET/u,
    );
    assert.throws(
      () => loadConfig({ ...productionOverrides, mediaOrigin: "http://cdn.sunaar.example" }),
      /MEDIA_ORIGIN must use HTTPS/u,
    );
    assert.throws(
      () => loadConfig({ ...productionOverrides, mediaOrigin: "https://cdn.sunaar.example/assets" }),
      /MEDIA_ORIGIN must not include a path/u,
    );
    assert.throws(
      () =>
        loadConfig({
          ...productionOverrides,
          adminDataEncryptionKey: productionOverrides.cookieSecret,
        }),
      /must be different/u,
    );
  });

  it("rejects unsafe production origins, bootstrap identity, webhooks, and durations", () => {
    assert.throws(
      () => loadConfig({ ...productionOverrides, corsOrigins: ["http://localhost:3200"] }),
      /public HTTPS origins/u,
    );
    assert.throws(
      () => loadConfig({ ...productionOverrides, corsOrigins: ["https://shop.sunaar.com/path"] }),
      /exact URL origins/u,
    );
    assert.throws(
      () => loadConfig({ ...productionOverrides, apiPublicOrigin: "http://api.sunaar.example" }),
      /API_PUBLIC_ORIGIN/u,
    );
    assert.throws(
      () => loadConfig({ ...productionOverrides, apiPublicOrigin: "https://localhost" }),
      /API_PUBLIC_ORIGIN/u,
    );
    assert.throws(
      () => loadConfig({ ...productionOverrides, adminBootstrapEmail: "owner@sunaar.local" }),
      /ADMIN_BOOTSTRAP_EMAIL/u,
    );
    assert.throws(
      () => loadConfig({ ...productionOverrides, razorpayWebhookSecret: "local_webhook" }),
      /webhook secrets/u,
    );
    assert.throws(
      () => loadConfig({ ...productionOverrides, quoteMinutes: 0 }),
      /durations must be positive integers/u,
    );
    assert.throws(
      () => loadConfig({ ...productionOverrides, port: 70_000 }),
      /between 1 and 65535/u,
    );
    assert.throws(
      () => loadConfig({ ...productionOverrides, databaseSsl: false }),
      /DATABASE_SSL=true/u,
    );
    assert.throws(
      () => loadConfig({ ...productionOverrides, databasePoolSize: 101 }),
      /DATABASE_POOL_SIZE/u,
    );
    assert.throws(
      () => loadConfig({ ...productionOverrides, workerBatchSize: 1_001 }),
      /safe operating range/u,
    );
  });

  it("forbids mock providers and non-SMTP delivery when production switches are enabled", () => {
    assert.throws(
      () => loadConfig({ ...productionOverrides, checkoutEnabled: true }),
      /PAYMENT_DRIVER=mock/u,
    );
    assert.throws(
      () => loadConfig({ ...productionOverrides, shipmentCreationEnabled: true }),
      /SHIPPING_DRIVER=mock/u,
    );

    const liveProviders: Partial<AppConfig> = {
      ...productionOverrides,
      checkoutEnabled: true,
      paymentDriver: "razorpay_live",
      razorpayKeyId: "rzp_live_real_account_key",
      razorpayKeySecret: "razorpay-production-secret-value",
      razorpayWebhookSecret: "razorpay-production-webhook-value",
      emailDriver: "console",
    };
    assert.throws(
      () => loadConfig(liveProviders),
      /Razorpay live mode is disabled in the Sunaar demo fork/u,
    );
  });

  it("fails before traffic when the unimplemented live Shiprocket path is enabled", () => {
    assert.throws(
      () =>
        loadConfig({
          nodeEnv: "development",
          shippingDriver: "shiprocket",
          shipmentCreationEnabled: true,
          shiprocketToken: "test-account-token",
        }),
      (error: unknown) =>
        error instanceof DomainError &&
        error.statusCode === 500 &&
        error.code === "UNSUPPORTED_PROVIDER_CONFIGURATION" &&
        /live shipment creation is not implemented/u.test(error.message),
    );

    const disabled = loadConfig({
      nodeEnv: "development",
      shippingDriver: "shiprocket",
      shipmentCreationEnabled: false,
      shiprocketToken: "",
    });
    assert.equal(disabled.shipmentCreationEnabled, false);
  });

  it("requires driver-specific, non-placeholder Razorpay credentials", () => {
    assert.throws(
      () =>
        loadConfig({
          nodeEnv: "development",
          paymentDriver: "razorpay_test",
          razorpayKeyId: "",
          razorpayKeySecret: "",
        }),
      /Non-placeholder Razorpay/u,
    );
    assert.throws(
      () =>
        loadConfig({
          nodeEnv: "development",
          paymentDriver: "razorpay_test",
          razorpayKeyId: "rzp_live_wrong_environment",
          razorpayKeySecret: "rp_K8x3V7q2Mz9Nc6Bw4Hs1",
          razorpayWebhookSecret: "wh_K6b8V3n5Q2p9J7x4R1c0",
        }),
      /rzp_test_/u,
    );
  });

  it("validates cross-subdomain cookie scope and build-bound closure metadata", async () => {
    assert.equal(loadConfig({ nodeEnv: "test" }).closureShutdownSecret, null);

    const configured = loadConfig({
      nodeEnv: "development",
      cookieDomain: ".sunaar.in",
      serviceVersion: "1.0.0-rc.1",
      releaseCommit: "abcdef123456",
      buildId: "candidate-sha256",
      closureShutdownSecret: "closure-test-secret-1234567890abcdef",
      expectedMigration: "0007",
      loginChallengeMinutes: 5,
      adminSessionIdleMinutes: 30,
      adminMaxFailedAttempts: 5,
      adminLockMinutes: 15,
    });
    assert.equal(configured.cookieDomain, ".sunaar.in");
    assert.equal(configured.loginChallengeMinutes, 5);
    assert.equal(configured.adminSessionIdleMinutes, 30);
    assert.equal(configured.releaseCommit, "abcdef123456");
    assert.equal(configured.buildId, "candidate-sha256");
    assert.equal(configured.closureShutdownSecret, "closure-test-secret-1234567890abcdef");

    assert.throws(
      () => loadConfig({ nodeEnv: "development", cookieDomain: "https://sunaar.in/path" }),
      /COOKIE_DOMAIN/u,
    );
    assert.throws(
      () => loadConfig({ nodeEnv: "development", serviceVersion: " " }),
      /SERVICE_VERSION/u,
    );
    assert.throws(
      () => loadConfig({ nodeEnv: "development", buildId: " " }),
      /SUNAAR_BUILD_ID/u,
    );
    assert.throws(
      () => loadConfig({ nodeEnv: "test", closureShutdownSecret: "too-short" }),
      /SUNAAR_CLOSURE_SHUTDOWN_SECRET/u,
    );
    assert.throws(
      () =>
        loadConfig({
          nodeEnv: "production",
          closureShutdownSecret: "closure-test-secret-1234567890abcdef",
        }),
      /forbidden in production/u,
    );

    const directory = await mkdtemp(join(tmpdir(), "sunaar-api-build-identity-"));
    try {
      const artifactUrl = pathToFileURL(join(directory, "build-identity.json"));
      await writeFile(
        artifactUrl,
        `${JSON.stringify({
          schemaVersion: 1,
          releaseCommit: "artifact-commit",
          buildId: "artifact-build",
        })}\n`,
        "utf8",
      );
      assert.deepEqual(
        await loadBuildIdentity({
          artifactUrl,
          environment: {
            RELEASE_COMMIT: "runtime-spoof-commit",
            SUNAAR_BUILD_ID: "runtime-spoof-build",
          },
          requireArtifact: true,
        }),
        { releaseCommit: "artifact-commit", buildId: "artifact-build" },
      );

      const missingArtifactUrl = pathToFileURL(join(directory, "missing-build-identity.json"));
      await assert.rejects(
        loadBuildIdentity({ artifactUrl: missingArtifactUrl, requireArtifact: true }),
        /Required API build identity artifact is missing/u,
      );
      assert.deepEqual(
        await loadBuildIdentity({
          artifactUrl: missingArtifactUrl,
          environment: {
            RELEASE_COMMIT: "development-commit",
            SUNAAR_BUILD_ID: "development-build",
          },
          requireArtifact: false,
        }),
        { releaseCommit: "development-commit", buildId: "development-build" },
      );

      await writeFile(artifactUrl, '{"schemaVersion":2}\n', "utf8");
      await assert.rejects(
        loadBuildIdentity({ artifactUrl, requireArtifact: true }),
        /schemaVersion must be 1/u,
      );
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it("derives silent test logging from the effective override environment", () => {
    assert.equal(loadConfig({ nodeEnv: "test" }).logLevel, "silent");
    assert.equal(loadConfig({ nodeEnv: "test", logLevel: "debug" }).logLevel, "debug");
  });

  it("validates durable worker retry, cleanup, retention, and health settings", () => {
    const configured = loadConfig({ nodeEnv: "test" });
    assert.equal(configured.outboxMaxAttempts, 6);
    assert.equal(configured.cleanupPollIntervalMs, 60 * 60_000);
    assert.equal(configured.webhookRetentionDays, 30);
    assert.equal(configured.sessionRetentionDays, 7);
    assert.equal(configured.workerHealthPort, 4201);

    assert.throws(
      () => loadConfig({ nodeEnv: "test", outboxMaxAttempts: 0 }),
      /positive integers/u,
    );
    assert.throws(
      () => loadConfig({ nodeEnv: "test", cleanupPollIntervalMs: 999 }),
      /safe operating range/u,
    );
    assert.throws(
      () => loadConfig({ nodeEnv: "test", webhookRetentionDays: 366 }),
      /safe operating range/u,
    );
    assert.throws(
      () => loadConfig({ nodeEnv: "test", workerHealthPort: 65_536 }),
      /WORKER_HEALTH_PORT/u,
    );
    assert.throws(
      () => loadConfig({ nodeEnv: "test", workerHealthPort: 4200 }),
      /different from the API PORT/u,
    );
  });
});
