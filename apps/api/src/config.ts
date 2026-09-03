import { DomainError } from "./domain.js";

export type StoreDriver = "memory" | "mysql";
export type PaymentDriver = "mock" | "razorpay_test" | "razorpay_live";
export type ShippingDriver = "mock" | "shiprocket";
export type ShippingMode = "complimentary" | "threshold" | "showroom_pickup";
export type EmailDriver = "console" | "memory" | "mailpit" | "smtp";
export type LogLevel = "silent" | "fatal" | "error" | "warn" | "info" | "debug" | "trace";

export type AppConfig = {
  nodeEnv: "development" | "test" | "production";
  serviceVersion: string;
  releaseCommit: string;
  buildId: string;
  expectedMigration: string;
  logLevel: LogLevel;
  host: string;
  port: number;
  gracefulShutdownTimeoutMs: number;
  storeDriver: StoreDriver;
  databaseUrl: string;
  databaseSsl: boolean;
  databasePoolSize: number;
  corsOrigins: string[];
  mediaOrigin: string;
  apiPublicOrigin: string;
  mediaUploadDir: string;
  mediaUploadMaxBytes: number;
  cookieSecret: string;
  cookieDomain: string | undefined;
  adminDataEncryptionKey: string;
  guestCookieName: string;
  guestCsrfCookieName: string;
  adminCookieName: string;
  adminCsrfCookieName: string;
  adminBootstrapEmail: string;
  adminBootstrapPassword: string;
  adminBootstrapTotpSecret: string;
  paymentDriver: PaymentDriver;
  razorpayKeyId: string;
  razorpayKeySecret: string;
  razorpayWebhookSecret: string;
  shippingDriver: ShippingDriver;
  shippingMode: ShippingMode;
  shippingThresholdPaise: number;
  shippingFeePaise: number;
  shiprocketToken: string;
  shiprocketWebhookSecret: string;
  emailDriver: EmailDriver;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPassword: string;
  smtpFrom: string;
  internalJobSecret: string;
  closureShutdownSecret: string | null;
  checkoutEnabled: boolean;
  shipmentCreationEnabled: boolean;
  reservationMinutes: number;
  quoteMinutes: number;
  sessionDays: number;
  adminSessionHours: number;
  adminSessionIdleMinutes: number;
  loginChallengeMinutes: number;
  adminMaxFailedAttempts: number;
  adminLockMinutes: number;
  outboxPollIntervalMs: number;
  reservationPollIntervalMs: number;
  staleClaimMinutes: number;
  workerBatchSize: number;
  outboxMaxAttempts: number;
  cleanupPollIntervalMs: number;
  webhookRetentionDays: number;
  sessionRetentionDays: number;
  workerHealthPort: number;
};

const integer = (value: string | undefined, fallback: number, name: string): number => {
  if (value === undefined || value === "") return fallback;
  if (!/^\d+$/u.test(value.trim())) {
    throw new DomainError(500, "INVALID_CONFIGURATION", `${name} must be an integer`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new DomainError(500, "INVALID_CONFIGURATION", `${name} must be a safe integer`);
  }
  return parsed;
};

const list = (value: string | undefined, fallback: string[]): string[] =>
  value
    ? value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
    : fallback;

const boolean = (value: string | undefined, fallback: boolean, name: string): boolean => {
  if (value === undefined) return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized !== "true" && normalized !== "false") {
    throw new DomainError(500, "INVALID_CONFIGURATION", `${name} must be true or false`);
  }
  return normalized === "true";
};

const looksLikePlaceholder = (value: string): boolean =>
  /(?:replace|change.?me|example|local[_-]|local-only|default)/iu.test(value);

const nonEmpty = (value: string, name: string): string => {
  const normalized = value.trim();
  if (!normalized) {
    throw new DomainError(500, "INVALID_CONFIGURATION", `${name} must not be empty`);
  }
  return normalized;
};

const cookieDomain = (value: string | undefined): string | undefined => {
  if (value === undefined || value.trim() === "") return undefined;
  const normalized = value.trim().toLowerCase();
  if (
    normalized.includes("://") ||
    normalized.includes("/") ||
    normalized.includes(":") ||
    /\s/u.test(normalized) ||
    !/^\.?[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/u.test(normalized)
  ) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "COOKIE_DOMAIN must be a hostname only, with an optional leading dot",
    );
  }
  return normalized;
};

const parseExactOrigin = (value: string, name: string): URL => {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new DomainError(500, "INVALID_CONFIGURATION", `${name} must contain absolute URL origins`);
  }
  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== "/" ||
    parsed.search ||
    parsed.hash ||
    parsed.origin !== value
  ) {
    throw new DomainError(500, "INVALID_CONFIGURATION", `${name} must contain exact URL origins`);
  }
  return parsed;
};

export const loadConfig = (overrides: Partial<AppConfig> = {}): AppConfig => {
  const environment = process.env.NODE_ENV;
  const environmentNodeEnv =
    environment === "production" || environment === "test" ? environment : "development";
  const nodeEnv = overrides.nodeEnv ?? environmentNodeEnv;

  const config: AppConfig = {
    nodeEnv,
    serviceVersion: process.env.SERVICE_VERSION || "1.0.0-local",
    releaseCommit: process.env.RELEASE_COMMIT || "working-tree",
    buildId: process.env.SUNAAR_BUILD_ID || "working-tree",
    expectedMigration: process.env.DATABASE_MIGRATION_VERSION || "0007",
    logLevel: (process.env.LOG_LEVEL || (nodeEnv === "test" ? "silent" : "info")) as LogLevel,
    host: process.env.HOST || "0.0.0.0",
    port: integer(process.env.PORT, 4200, "PORT"),
    gracefulShutdownTimeoutMs: integer(
      process.env.GRACEFUL_SHUTDOWN_TIMEOUT_MS,
      10_000,
      "GRACEFUL_SHUTDOWN_TIMEOUT_MS",
    ),
    storeDriver: (process.env.STORE_DRIVER || "memory") as StoreDriver,
    databaseUrl:
      process.env.DATABASE_URL ||
      "mysql://sunaar:sunaar_local_only@127.0.0.1:3307/sunaar",
    databaseSsl: boolean(process.env.DATABASE_SSL, false, "DATABASE_SSL"),
    databasePoolSize: integer(process.env.DATABASE_POOL_SIZE, 10, "DATABASE_POOL_SIZE"),
    corsOrigins: list(process.env.CORS_ORIGINS, [
      "http://localhost:3200",
      "http://127.0.0.1:3200",
      "http://localhost:3201",
      "http://127.0.0.1:3201",
    ]),
    mediaOrigin: process.env.MEDIA_ORIGIN || "http://localhost:3200",
    apiPublicOrigin: process.env.API_PUBLIC_ORIGIN || "http://127.0.0.1:4200",
    mediaUploadDir: process.env.MEDIA_UPLOAD_DIR || "./.data/uploads/products",
    mediaUploadMaxBytes: integer(
      process.env.MEDIA_UPLOAD_MAX_BYTES,
      12 * 1024 * 1024,
      "MEDIA_UPLOAD_MAX_BYTES",
    ),
    cookieSecret: process.env.COOKIE_SECRET || "local-only-cookie-secret-change-before-production",
    cookieDomain: cookieDomain(process.env.COOKIE_DOMAIN),
    adminDataEncryptionKey: process.env.ADMIN_DATA_ENCRYPTION_KEY || "",
    guestCookieName: "sunaar_guest",
    guestCsrfCookieName: "sunaar_csrf",
    adminCookieName: "sunaar_admin",
    adminCsrfCookieName: "sunaar_admin_csrf",
    adminBootstrapEmail: process.env.ADMIN_BOOTSTRAP_EMAIL || "owner@sunaar.local",
    adminBootstrapPassword: process.env.ADMIN_BOOTSTRAP_PASSWORD || "ChangeMe!123",
    adminBootstrapTotpSecret: process.env.ADMIN_BOOTSTRAP_TOTP_SECRET || "JBSWY3DPEHPK3PXP",
    paymentDriver: (process.env.PAYMENT_DRIVER || "mock") as PaymentDriver,
    razorpayKeyId: process.env.RAZORPAY_KEY_ID || "rzp_test_sunaar",
    razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET || "local_razorpay_key_secret",
    razorpayWebhookSecret:
      process.env.RAZORPAY_WEBHOOK_SECRET || "local_razorpay_webhook_secret",
    shippingDriver: (process.env.SHIPPING_DRIVER || "mock") as ShippingDriver,
    shippingMode: (process.env.SHIPPING_MODE || "complimentary") as ShippingMode,
    shippingThresholdPaise: integer(process.env.SHIPPING_THRESHOLD_PAISE, 0, "SHIPPING_THRESHOLD_PAISE"),
    shippingFeePaise: integer(process.env.SHIPPING_FEE_PAISE, 0, "SHIPPING_FEE_PAISE"),
    shiprocketToken: process.env.SHIPROCKET_TOKEN || "",
    shiprocketWebhookSecret:
      process.env.SHIPROCKET_WEBHOOK_SECRET || "local_shiprocket_webhook_secret",
    emailDriver: (process.env.EMAIL_DRIVER || "console") as EmailDriver,
    smtpHost: process.env.SMTP_HOST || "127.0.0.1",
    smtpPort: integer(process.env.SMTP_PORT, 1025, "SMTP_PORT"),
    smtpSecure: boolean(process.env.SMTP_SECURE, false, "SMTP_SECURE"),
    smtpUser: process.env.SMTP_USER || "",
    smtpPassword: process.env.SMTP_PASSWORD || "",
    smtpFrom: process.env.SMTP_FROM || "Sunaar Demo <orders@sunaar.local>",
    internalJobSecret: process.env.INTERNAL_JOB_SECRET || "local_internal_job_secret",
    closureShutdownSecret: process.env.SUNAAR_CLOSURE_SHUTDOWN_SECRET?.trim() || null,
    checkoutEnabled: boolean(
      process.env.CHECKOUT_ENABLED,
      nodeEnv !== "production",
      "CHECKOUT_ENABLED",
    ),
    shipmentCreationEnabled: boolean(
      process.env.SHIPMENT_CREATION_ENABLED,
      false,
      "SHIPMENT_CREATION_ENABLED",
    ),
    reservationMinutes: integer(process.env.RESERVATION_MINUTES, 15, "RESERVATION_MINUTES"),
    quoteMinutes: integer(process.env.QUOTE_MINUTES, 15, "QUOTE_MINUTES"),
    sessionDays: integer(process.env.SESSION_DAYS, 30, "SESSION_DAYS"),
    adminSessionHours: integer(process.env.ADMIN_SESSION_HOURS, 8, "ADMIN_SESSION_HOURS"),
    adminSessionIdleMinutes: integer(
      process.env.ADMIN_SESSION_IDLE_MINUTES,
      30,
      "ADMIN_SESSION_IDLE_MINUTES",
    ),
    loginChallengeMinutes: integer(
      process.env.ADMIN_LOGIN_CHALLENGE_MINUTES,
      5,
      "ADMIN_LOGIN_CHALLENGE_MINUTES",
    ),
    adminMaxFailedAttempts: integer(
      process.env.ADMIN_MAX_FAILED_ATTEMPTS,
      5,
      "ADMIN_MAX_FAILED_ATTEMPTS",
    ),
    adminLockMinutes: integer(process.env.ADMIN_LOCK_MINUTES, 15, "ADMIN_LOCK_MINUTES"),
    outboxPollIntervalMs: integer(
      process.env.OUTBOX_POLL_INTERVAL_MS,
      5_000,
      "OUTBOX_POLL_INTERVAL_MS",
    ),
    reservationPollIntervalMs: integer(
      process.env.RESERVATION_POLL_INTERVAL_MS,
      60_000,
      "RESERVATION_POLL_INTERVAL_MS",
    ),
    staleClaimMinutes: integer(process.env.STALE_CLAIM_MINUTES, 5, "STALE_CLAIM_MINUTES"),
    workerBatchSize: integer(process.env.WORKER_BATCH_SIZE, 25, "WORKER_BATCH_SIZE"),
    outboxMaxAttempts: integer(process.env.OUTBOX_MAX_ATTEMPTS, 6, "OUTBOX_MAX_ATTEMPTS"),
    cleanupPollIntervalMs: integer(
      process.env.CLEANUP_POLL_INTERVAL_MS,
      60 * 60_000,
      "CLEANUP_POLL_INTERVAL_MS",
    ),
    webhookRetentionDays: integer(
      process.env.WEBHOOK_RETENTION_DAYS,
      30,
      "WEBHOOK_RETENTION_DAYS",
    ),
    sessionRetentionDays: integer(
      process.env.SESSION_RETENTION_DAYS,
      7,
      "SESSION_RETENTION_DAYS",
    ),
    workerHealthPort: integer(process.env.WORKER_HEALTH_PORT, 4201, "WORKER_HEALTH_PORT"),
    ...overrides,
  };

  config.cookieDomain = cookieDomain(config.cookieDomain);
  config.apiPublicOrigin = parseExactOrigin(config.apiPublicOrigin, "API_PUBLIC_ORIGIN").origin;
  config.mediaUploadDir = nonEmpty(config.mediaUploadDir, "MEDIA_UPLOAD_DIR");
  if (
    /^(?:\.{1,2}[\\/]*|[\\/]+)$/u.test(config.mediaUploadDir) ||
    /^[A-Za-z]:[\\/]?$/u.test(config.mediaUploadDir)
  ) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "MEDIA_UPLOAD_DIR must be a dedicated directory, not a filesystem or workspace root",
    );
  }
  if (config.mediaUploadMaxBytes < 1 || config.mediaUploadMaxBytes > 12 * 1024 * 1024) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "MEDIA_UPLOAD_MAX_BYTES must be between 1 byte and 12582912 bytes",
    );
  }

  if (!(["memory", "mysql"] as string[]).includes(config.storeDriver)) {
    throw new DomainError(500, "INVALID_CONFIGURATION", "STORE_DRIVER must be memory or mysql");
  }
  if (!(["mock", "razorpay_test", "razorpay_live"] as string[]).includes(config.paymentDriver)) {
    throw new DomainError(500, "INVALID_CONFIGURATION", "Unsupported PAYMENT_DRIVER");
  }
  if (!(["mock", "shiprocket"] as string[]).includes(config.shippingDriver)) {
    throw new DomainError(500, "INVALID_CONFIGURATION", "Unsupported SHIPPING_DRIVER");
  }
  if (!(["console", "memory", "mailpit", "smtp"] as string[]).includes(config.emailDriver)) {
    throw new DomainError(500, "INVALID_CONFIGURATION", "Unsupported EMAIL_DRIVER");
  }
  if (!(["silent", "fatal", "error", "warn", "info", "debug", "trace"] as string[]).includes(config.logLevel)) {
    throw new DomainError(500, "INVALID_CONFIGURATION", "Unsupported LOG_LEVEL");
  }
  if (
    !Number.isInteger(config.port) ||
    config.port < 1 ||
    config.port > 65_535 ||
    !Number.isInteger(config.smtpPort) ||
    config.smtpPort < 1 ||
    config.smtpPort > 65_535 ||
    !Number.isInteger(config.workerHealthPort) ||
    config.workerHealthPort < 1 ||
    config.workerHealthPort > 65_535
  ) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "PORT, SMTP_PORT, and WORKER_HEALTH_PORT must be between 1 and 65535",
    );
  }
  if (config.workerHealthPort === config.port) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "WORKER_HEALTH_PORT must be different from the API PORT",
    );
  }
  if (
    [
      config.reservationMinutes,
      config.quoteMinutes,
      config.sessionDays,
      config.adminSessionHours,
      config.adminSessionIdleMinutes,
      config.loginChallengeMinutes,
      config.adminMaxFailedAttempts,
      config.adminLockMinutes,
      config.outboxPollIntervalMs,
      config.reservationPollIntervalMs,
      config.staleClaimMinutes,
      config.workerBatchSize,
      config.outboxMaxAttempts,
      config.cleanupPollIntervalMs,
      config.webhookRetentionDays,
      config.sessionRetentionDays,
      config.gracefulShutdownTimeoutMs,
      config.databasePoolSize,
    ].some((value) => !Number.isSafeInteger(value) || value <= 0)
  ) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "Configuration durations must be positive integers; retry limits, worker intervals, and batch sizes must also be positive",
    );
  }
  nonEmpty(config.serviceVersion, "SERVICE_VERSION");
  nonEmpty(config.releaseCommit, "RELEASE_COMMIT");
  nonEmpty(config.buildId, "SUNAAR_BUILD_ID");
  nonEmpty(config.expectedMigration, "DATABASE_MIGRATION_VERSION");
  if (config.closureShutdownSecret !== null) {
    if (
      typeof config.closureShutdownSecret !== "string" ||
      !/^[\x21-\x7e]{32,256}$/u.test(config.closureShutdownSecret)
    ) {
      throw new DomainError(
        500,
        "INVALID_CONFIGURATION",
        "SUNAAR_CLOSURE_SHUTDOWN_SECRET must be 32-256 printable non-space ASCII characters",
      );
    }
    if (config.nodeEnv === "production") {
      throw new DomainError(
        500,
        "INVALID_CONFIGURATION",
        "SUNAAR_CLOSURE_SHUTDOWN_SECRET is a local verification control and is forbidden in production",
      );
    }
  }
  if (config.databasePoolSize > 100) {
    throw new DomainError(500, "INVALID_CONFIGURATION", "DATABASE_POOL_SIZE must be between 1 and 100");
  }
  if (
    config.reservationMinutes > 24 * 60 ||
    config.quoteMinutes > 24 * 60 ||
    config.sessionDays > 365 ||
    config.adminSessionHours > 24 ||
    config.adminSessionIdleMinutes > 8 * 60 ||
    config.loginChallengeMinutes > 30 ||
    config.adminMaxFailedAttempts > 20 ||
    config.adminLockMinutes > 24 * 60 ||
    config.outboxPollIntervalMs < 100 ||
    config.outboxPollIntervalMs > 5 * 60_000 ||
    config.reservationPollIntervalMs < 1_000 ||
    config.reservationPollIntervalMs > 60 * 60_000 ||
    config.staleClaimMinutes > 24 * 60 ||
    config.workerBatchSize > 1_000 ||
    config.outboxMaxAttempts > 100 ||
    config.cleanupPollIntervalMs < 1_000 ||
    config.cleanupPollIntervalMs > 24 * 60 * 60_000 ||
    config.webhookRetentionDays > 365 ||
    config.sessionRetentionDays > 365 ||
    config.gracefulShutdownTimeoutMs < 1_000 ||
    config.gracefulShutdownTimeoutMs > 60_000
  ) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "Configuration duration, retry, polling, or batch value is outside its safe operating range",
    );
  }
  if (config.storeDriver === "mysql") {
    let databaseUrl: URL;
    try {
      databaseUrl = new URL(config.databaseUrl);
    } catch {
      throw new DomainError(500, "INVALID_CONFIGURATION", "DATABASE_URL must be a valid MySQL URL");
    }
    if (
      databaseUrl.protocol !== "mysql:" ||
      !databaseUrl.hostname ||
      !databaseUrl.username ||
      !databaseUrl.pathname.replace(/^\//u, "")
    ) {
      throw new DomainError(
        500,
        "INVALID_CONFIGURATION",
        "DATABASE_URL must include the mysql protocol, host, user, and database name",
      );
    }
    if (config.nodeEnv === "production" && !config.databaseSsl) {
      throw new DomainError(500, "INVALID_CONFIGURATION", "DATABASE_SSL=true is required in production");
    }
  }
  if (config.corsOrigins.length === 0) {
    throw new DomainError(500, "INVALID_CONFIGURATION", "CORS_ORIGINS must contain at least one origin");
  }
  const parsedCorsOrigins = config.corsOrigins.map((origin) =>
    parseExactOrigin(origin, "CORS_ORIGINS"),
  );
  let parsedMediaOrigin: URL;
  try {
    parsedMediaOrigin = new URL(config.mediaOrigin);
  } catch {
    throw new DomainError(500, "INVALID_CONFIGURATION", "MEDIA_ORIGIN must be an absolute URL origin");
  }
  if (parsedMediaOrigin.origin !== config.mediaOrigin.replace(/\/$/u, "")) {
    throw new DomainError(500, "INVALID_CONFIGURATION", "MEDIA_ORIGIN must not include a path");
  }
  if (
    !["complimentary", "threshold", "showroom_pickup"].includes(config.shippingMode)
  ) {
    throw new DomainError(500, "INVALID_CONFIGURATION", "SHIPPING_MODE must be complimentary, threshold, or showroom_pickup");
  }
  if (config.shippingMode === "threshold" && config.shippingThresholdPaise <= 0) {
    throw new DomainError(500, "INVALID_CONFIGURATION", "Threshold shipping requires SHIPPING_THRESHOLD_PAISE above zero");
  }
  if (
    config.paymentDriver === "razorpay_live"
  ) {
    throw new DomainError(500, "LIVE_PAYMENT_DISABLED", "Razorpay live mode is disabled in the Sunaar demo fork");
  }
  if (
    config.nodeEnv === "production" &&
    config.storeDriver !== "memory" &&
    parsedMediaOrigin.protocol !== "https:"
  ) {
    throw new DomainError(500, "INVALID_CONFIGURATION", "MEDIA_ORIGIN must use HTTPS in production");
  }
  if (config.nodeEnv === "production") {
    const parsedApiPublicOrigin = new URL(config.apiPublicOrigin);
    const localHostname = (hostname: string): boolean =>
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname.endsWith(".local");
    if (
      parsedCorsOrigins.some(
        (origin) => origin.protocol !== "https:" || localHostname(origin.hostname),
      )
    ) {
      throw new DomainError(
        500,
        "INVALID_CONFIGURATION",
        "Production CORS_ORIGINS must be exact public HTTPS origins",
      );
    }
    if (localHostname(parsedMediaOrigin.hostname)) {
      throw new DomainError(500, "INVALID_CONFIGURATION", "Production MEDIA_ORIGIN must be public");
    }
    if (
      parsedApiPublicOrigin.protocol !== "https:" ||
      localHostname(parsedApiPublicOrigin.hostname)
    ) {
      throw new DomainError(
        500,
        "INVALID_CONFIGURATION",
        "Production API_PUBLIC_ORIGIN must be an exact public HTTPS origin",
      );
    }
  }
  if (config.emailDriver === "smtp" && (!config.smtpHost || !config.smtpFrom)) {
    throw new DomainError(500, "INVALID_CONFIGURATION", "SMTP host and sender are required");
  }
  if (config.nodeEnv === "production" && config.storeDriver === "memory") {
    throw new DomainError(
      500,
      "EPHEMERAL_STORE_FORBIDDEN",
      "STORE_DRIVER=memory is forbidden in production",
    );
  }
  if (config.nodeEnv === "production" && config.cookieSecret.length < 32) {
    throw new DomainError(500, "INVALID_CONFIGURATION", "COOKIE_SECRET must be at least 32 characters");
  }
  if (config.nodeEnv === "production" && looksLikePlaceholder(config.cookieSecret)) {
    throw new DomainError(500, "INVALID_CONFIGURATION", "COOKIE_SECRET must not be a placeholder");
  }
  if (
    config.nodeEnv === "production" &&
    (config.adminDataEncryptionKey.length < 32 || looksLikePlaceholder(config.adminDataEncryptionKey))
  ) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "ADMIN_DATA_ENCRYPTION_KEY must be a unique secret of at least 32 characters",
    );
  }
  if (
    config.nodeEnv === "production" &&
    (config.cookieSecret === config.adminDataEncryptionKey ||
      config.cookieSecret === config.internalJobSecret ||
      config.adminDataEncryptionKey === config.internalJobSecret)
  ) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "Cookie, admin-data encryption, and internal-job secrets must be different",
    );
  }
  if (
    config.nodeEnv === "production" &&
    (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(config.adminBootstrapEmail) ||
      /(?:\.local|\.example)$/iu.test(config.adminBootstrapEmail))
  ) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "A non-placeholder ADMIN_BOOTSTRAP_EMAIL is required in production",
    );
  }
  if (
    config.nodeEnv === "production" &&
    (config.adminBootstrapPassword.length < 12 || looksLikePlaceholder(config.adminBootstrapPassword))
  ) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "Development or placeholder admin password is forbidden in production",
    );
  }
  if (
    config.nodeEnv === "production" &&
    (config.adminBootstrapTotpSecret === "JBSWY3DPEHPK3PXP" ||
      config.adminBootstrapTotpSecret.length < 16)
  ) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "A unique ADMIN_BOOTSTRAP_TOTP_SECRET is required in production",
    );
  }
  if (
    config.nodeEnv === "production" &&
    (config.internalJobSecret.length < 32 || looksLikePlaceholder(config.internalJobSecret))
  ) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "INTERNAL_JOB_SECRET must be a unique secret of at least 32 characters",
    );
  }
  if (
    config.nodeEnv === "production" &&
    [config.razorpayWebhookSecret, config.shiprocketWebhookSecret].some(
      (value) => value.length < 24 || looksLikePlaceholder(value),
    )
  ) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "Unique Razorpay and Shiprocket webhook secrets are required in production",
    );
  }
  if (config.nodeEnv === "production" && config.checkoutEnabled && config.paymentDriver === "mock") {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "PAYMENT_DRIVER=mock is forbidden when production checkout is enabled",
    );
  }
  if (
    config.nodeEnv === "production" &&
    config.shipmentCreationEnabled &&
    config.shippingDriver === "mock"
  ) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "SHIPPING_DRIVER=mock is forbidden when production shipment creation is enabled",
    );
  }
  if (
    config.nodeEnv === "production" &&
    config.checkoutEnabled &&
    [config.razorpayKeyId, config.razorpayKeySecret, config.razorpayWebhookSecret].some(
      (value) => !value || looksLikePlaceholder(value),
    )
  ) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "Non-placeholder Razorpay credentials are required when production checkout is enabled",
    );
  }
  if (
    config.nodeEnv === "production" &&
    config.shipmentCreationEnabled &&
    (!config.shiprocketToken || looksLikePlaceholder(config.shiprocketWebhookSecret))
  ) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "Shiprocket credentials are required when production shipment creation is enabled",
    );
  }
  if (
    config.nodeEnv === "production" &&
    config.checkoutEnabled &&
    config.emailDriver !== "smtp"
  ) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "EMAIL_DRIVER=smtp is required when production checkout is enabled",
    );
  }
  if (
    config.paymentDriver !== "mock" &&
    [config.razorpayKeyId, config.razorpayKeySecret, config.razorpayWebhookSecret].some(
      (value) => !value || looksLikePlaceholder(value),
    )
  ) {
    throw new DomainError(
      500,
      "INVALID_CONFIGURATION",
      "Non-placeholder Razorpay key and webhook credentials are required for a Razorpay driver",
    );
  }
  if (
    config.paymentDriver === "razorpay_test" &&
    !config.razorpayKeyId.startsWith("rzp_test_")
  ) {
    throw new DomainError(500, "INVALID_CONFIGURATION", "razorpay_test requires an rzp_test_ key");
  }
  if (config.shippingDriver === "shiprocket" && config.shipmentCreationEnabled) {
    throw new DomainError(
      500,
      "UNSUPPORTED_PROVIDER_CONFIGURATION",
      "SHIPROCKET live shipment creation is not implemented; disable SHIPMENT_CREATION_ENABLED or use SHIPPING_DRIVER=mock",
    );
  }

  return config;
};
