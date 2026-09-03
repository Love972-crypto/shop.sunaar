import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");

const parseExample = async (relativePath) => {
  const source = await readFile(resolve(root, relativePath), "utf8");
  const values = new Map();
  for (const [index, rawLine] of source.split(/\r?\n/u).entries()) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator < 1) throw new Error(`${relativePath}:${index + 1} is not KEY=value`);
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    if (!/^[A-Z][A-Z0-9_]*$/u.test(key)) {
      throw new Error(`${relativePath}:${index + 1} has invalid key ${key}`);
    }
    if (values.has(key)) throw new Error(`${relativePath} contains duplicate key ${key}`);
    values.set(key, value);
  }
  return values;
};

const apiKeys = [
  "NODE_ENV",
  "SERVICE_VERSION",
  "RELEASE_COMMIT",
  "SUNAAR_BUILD_ID",
  "DATABASE_MIGRATION_VERSION",
  "LOG_LEVEL",
  "HOST",
  "PORT",
  "GRACEFUL_SHUTDOWN_TIMEOUT_MS",
  "SUNAAR_CLOSURE_SHUTDOWN_SECRET",
  "STORE_DRIVER",
  "CORS_ORIGINS",
  "MEDIA_ORIGIN",
  "API_PUBLIC_ORIGIN",
  "MEDIA_UPLOAD_DIR",
  "MEDIA_UPLOAD_MAX_BYTES",
  "COOKIE_SECRET",
  "COOKIE_DOMAIN",
  "ADMIN_DATA_ENCRYPTION_KEY",
  "DATABASE_URL",
  "DATABASE_SSL",
  "DATABASE_POOL_SIZE",
  "ADMIN_BOOTSTRAP_EMAIL",
  "ADMIN_BOOTSTRAP_PASSWORD",
  "ADMIN_BOOTSTRAP_TOTP_SECRET",
  "PAYMENT_DRIVER",
  "RAZORPAY_KEY_ID",
  "RAZORPAY_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET",
  "SHIPPING_DRIVER",
  "SHIPROCKET_TOKEN",
  "SHIPROCKET_WEBHOOK_SECRET",
  "EMAIL_DRIVER",
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_SECURE",
  "SMTP_USER",
  "SMTP_PASSWORD",
  "SMTP_FROM",
  "INTERNAL_JOB_SECRET",
  "CHECKOUT_ENABLED",
  "SHIPMENT_CREATION_ENABLED",
  "RESERVATION_MINUTES",
  "QUOTE_MINUTES",
  "SESSION_DAYS",
  "ADMIN_SESSION_HOURS",
  "ADMIN_SESSION_IDLE_MINUTES",
  "ADMIN_LOGIN_CHALLENGE_MINUTES",
  "ADMIN_MAX_FAILED_ATTEMPTS",
  "ADMIN_LOCK_MINUTES",
  "OUTBOX_POLL_INTERVAL_MS",
  "RESERVATION_POLL_INTERVAL_MS",
  "STALE_CLAIM_MINUTES",
  "WORKER_BATCH_SIZE",
  "OUTBOX_MAX_ATTEMPTS",
  "CLEANUP_POLL_INTERVAL_MS",
  "WEBHOOK_RETENTION_DAYS",
  "SESSION_RETENTION_DAYS",
  "WORKER_HEALTH_PORT",
];

const adminKeys = ["RELEASE_COMMIT", "SUNAAR_BUILD_ID", "NEXT_PUBLIC_API_URL"];
const storefrontKeys = [
  "RELEASE_COMMIT",
  "SUNAAR_BUILD_ID",
  "NEXT_PUBLIC_SITE_URL",
  "COMMERCE_API_URL",
  "NEXT_PUBLIC_API_URL",
  "STOREFRONT_LAUNCH_READY",
];
const databaseKeys = [
  "DATABASE_URL",
  "DATABASE_POOL_SIZE",
  "DATABASE_SSL",
  "SEED_INITIAL_STOCK",
];
const embeddedBuildKeys = [
  "SUNAAR_EMBEDDED_RELEASE_COMMIT",
  "SUNAAR_EMBEDDED_BUILD_ID",
];
const embeddedBuildSources = new Map([
  ["SUNAAR_EMBEDDED_RELEASE_COMMIT", "RELEASE_COMMIT"],
  ["SUNAAR_EMBEDDED_BUILD_ID", "SUNAAR_BUILD_ID"],
]);

const canonicalRootKeys = [
  ...new Set([...apiKeys, ...adminKeys, ...storefrontKeys, ...databaseKeys]),
];

const collectProcessEnvKeys = async (...relativeDirectories) => {
  const keys = new Set();
  const visit = async (relativeDirectory) => {
    const entries = await readdir(resolve(root, relativeDirectory), { withFileTypes: true });
    for (const entry of entries) {
      const relative = `${relativeDirectory}/${entry.name}`;
      if (entry.isDirectory()) {
        await visit(relative);
      } else if (entry.isFile() && /\.[cm]?[jt]sx?$/u.test(entry.name)) {
        const source = await readFile(resolve(root, relative), "utf8");
        for (const match of source.matchAll(/\bprocess\.env\.([A-Z][A-Z0-9_]*)/gu)) {
          keys.add(match[1]);
        }
      }
    }
  };
  for (const directory of relativeDirectories) await visit(directory);
  return [...keys].sort();
};

const rootValues = await parseExample(".env.example");
const apiValues = await parseExample("apps/api/.env.example");
const adminValues = await parseExample("apps/admin/.env.example");
const databaseValues = await parseExample("packages/database/.env.example");

const failures = [];
for (const key of storefrontKeys) {
  if (!rootValues.has(key)) failures.push(`root .env.example is missing ${key}`);
}
try {
  const siteUrl = new URL(rootValues.get("NEXT_PUBLIC_SITE_URL"));
  if (
    !["http:", "https:"].includes(siteUrl.protocol) ||
    siteUrl.username ||
    siteUrl.password ||
    siteUrl.origin !== siteUrl.href.replace(/\/$/u, "")
  ) {
    failures.push("NEXT_PUBLIC_SITE_URL must be an absolute origin without a path, query, or hash");
  }
} catch {
  failures.push("NEXT_PUBLIC_SITE_URL must be an absolute URL origin");
}
try {
  const apiUrl = new URL(rootValues.get("NEXT_PUBLIC_API_URL"));
  if (
    !["http:", "https:"].includes(apiUrl.protocol) ||
    apiUrl.username ||
    apiUrl.password ||
    apiUrl.pathname !== "/v1" ||
    apiUrl.search ||
    apiUrl.hash
  ) {
    failures.push("NEXT_PUBLIC_API_URL must be an absolute HTTP(S) /v1 URL without credentials, query, or hash");
  }
} catch {
  failures.push("NEXT_PUBLIC_API_URL must be an absolute HTTP(S) /v1 URL");
}
if (rootValues.get("STOREFRONT_LAUNCH_READY") !== "false") {
  failures.push("The canonical local STOREFRONT_LAUNCH_READY value must default to false");
}
const compare = (keys, source, sourceName) => {
  for (const key of keys) {
    if (!rootValues.has(key)) failures.push(`root .env.example is missing ${key}`);
    if (!source.has(key)) failures.push(`${sourceName} is missing ${key}`);
    if (rootValues.has(key) && source.has(key) && rootValues.get(key) !== source.get(key)) {
      failures.push(`${sourceName} disagrees with root for ${key}`);
    }
  }
};

compare(apiKeys, apiValues, "apps/api/.env.example");
compare(adminKeys, adminValues, "apps/admin/.env.example");
compare(databaseKeys, databaseValues, "packages/database/.env.example");

const requireExactKeys = (values, expected, name) => {
  const unexpected = [...values.keys()].filter((key) => !expected.includes(key));
  const missing = expected.filter((key) => !values.has(key));
  if (unexpected.length > 0) failures.push(`${name} has undocumented keys: ${unexpected.join(", ")}`);
  if (missing.length > 0) failures.push(`${name} is missing canonical keys: ${missing.join(", ")}`);
};

requireExactKeys(rootValues, canonicalRootKeys, "root .env.example");
requireExactKeys(apiValues, apiKeys, "apps/api/.env.example");
requireExactKeys(adminValues, adminKeys, "apps/admin/.env.example");
requireExactKeys(databaseValues, databaseKeys, "packages/database/.env.example");

const compareSourceUsage = async (expected, name, directories, derived = []) => {
  const used = await collectProcessEnvKeys(...directories);
  const effectiveUsed = new Set(used);
  for (const derivedKey of derived) {
    if (effectiveUsed.has(derivedKey)) effectiveUsed.add(embeddedBuildSources.get(derivedKey));
  }
  const missingFromContract = used.filter(
    (key) => !expected.includes(key) && !derived.includes(key),
  );
  const unusedContractKeys = expected.filter((key) => !effectiveUsed.has(key));
  if (missingFromContract.length > 0) {
    failures.push(`${name} source uses unregistered keys: ${missingFromContract.join(", ")}`);
  }
  if (unusedContractKeys.length > 0) {
    failures.push(`${name} contract has unused keys: ${unusedContractKeys.join(", ")}`);
  }
};

await compareSourceUsage(apiKeys, "API", ["apps/api/src"]);
await compareSourceUsage(
  adminKeys,
  "admin",
  ["apps/admin/app", "apps/admin/lib"],
  embeddedBuildKeys,
);
await compareSourceUsage(databaseKeys, "database", ["packages/database/src"]);
await compareSourceUsage(storefrontKeys, "storefront", ["app", "lib"], embeddedBuildKeys);

const compose = await readFile(resolve(root, "compose.yaml"), "utf8");
for (const expected of [
  "MYSQL_DATABASE: sunaar",
  "MYSQL_USER: sunaar",
  "MYSQL_PASSWORD: sunaar_local_only",
  "image: axllent/mailpit:v1.30.6",
  "MP_DATABASE: /data/mailpit.db",
  "- sunaar_mailpit:/data",
  "sunaar_mailpit:",
  '"127.0.0.1:3307:3306"',
  '"127.0.0.1:1025:1025"',
  '"127.0.0.1:8025:8025"',
]) {
  if (!compose.includes(expected)) failures.push(`compose.yaml is missing canonical value ${expected}`);
}

if (!process.argv.includes("--contract-only")) {
  const [major] = process.versions.node.split(".").map(Number);
  if (major !== 22) failures.push(`Node 22 LTS is required; running ${process.version}`);
}

if (failures.length > 0) {
  process.stderr.write(`${JSON.stringify({ ok: false, check: "environment-contract", failures }, null, 2)}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(
    `${JSON.stringify({
      ok: true,
      check: "environment-contract",
      canonicalApiKeys: apiKeys.length,
      canonicalStorefrontKeys: storefrontKeys.length,
      canonicalAdminKeys: adminKeys.length,
      canonicalDatabaseKeys: databaseKeys.length,
      node: process.version,
    })}\n`,
  );
}
