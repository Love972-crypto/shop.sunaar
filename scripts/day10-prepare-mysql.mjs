import { createHash } from "node:crypto";
import { spawn } from "node:child_process";

import {
  connect,
  databaseManifest,
  migrationInventory,
  recreateExactTestDatabase,
  redactMysqlUrl,
  testDatabaseUrl,
} from "./day10-mysql-safety.mjs";

const databaseUrl = testDatabaseUrl();

const runNpm = (args) =>
  new Promise((resolve, reject) => {
    const npmCli = process.env.npm_execpath;
    if (!npmCli) {
      reject(new Error("npm_execpath is unavailable; invoke this script through npm"));
      return;
    }
    const child = spawn(process.execPath, [npmCli, ...args], {
      env: { ...process.env, DATABASE_URL: databaseUrl, DAY10_DATABASE_URL: databaseUrl },
      stdio: "inherit",
      windowsHide: true,
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`npm ${args.join(" ")} failed (${signal ?? `exit ${code}`})`));
    });
  });

const assertSeedCounts = async () => {
  const connection = await connect(databaseUrl);
  try {
    const [rows] = await connection.query(`
      SELECT
        (SELECT COUNT(*) FROM products) AS products,
        (SELECT COUNT(*) FROM product_variants) AS variants,
        (SELECT COUNT(*) FROM inventory) AS inventoryRows,
        (SELECT COUNT(*) FROM collections) AS collections,
        (SELECT COUNT(*) FROM roles) AS roles,
        (SELECT COUNT(*) FROM permissions) AS permissions,
        (SELECT COUNT(*) FROM __drizzle_migrations) AS migrations
    `);
    const counts = Object.fromEntries(
      Object.entries(rows[0]).map(([key, value]) => [key, Number(value)]),
    );
    const expected = {
      products: 48,
      variants: 660,
      inventoryRows: 660,
      collections: 11,
      roles: 6,
      permissions: 19,
      migrations: 7,
    };
    if (JSON.stringify(counts) !== JSON.stringify(expected)) {
      throw new Error(
        `MySQL seed gate failed: expected ${JSON.stringify(expected)}, received ${JSON.stringify(counts)}`,
      );
    }
    return counts;
  } finally {
    await connection.end();
  }
};

const migrations = await migrationInventory();
await recreateExactTestDatabase();
process.stdout.write(`Prepared guarded database ${redactMysqlUrl(databaseUrl)}\n`);

await runNpm(["run", "db:migrate"]);
const migratedManifest = await databaseManifest(databaseUrl);
await runNpm(["run", "db:migrate"]);
const repeatedMigrationManifest = await databaseManifest(databaseUrl);
if (migratedManifest.sha256 !== repeatedMigrationManifest.sha256) {
  throw new Error("Migration rerun changed the database; migrations are not repeat-safe");
}

await runNpm(["run", "db:seed"]);
const firstSeedManifest = await databaseManifest(databaseUrl, {
  ignoreLifecycleTimestamps: true,
});
await runNpm(["run", "db:seed"]);
const secondSeedManifest = await databaseManifest(databaseUrl, {
  ignoreLifecycleTimestamps: true,
});
const counts = await assertSeedCounts();

const catalogueTables = [
  "categories",
  "products",
  "product_variants",
  "product_media",
  "product_tags",
  "collections",
  "collection_products",
  "inventory",
  "inventory_movements",
  "roles",
  "permissions",
  "role_permissions",
  "settings",
];
const catalogueDigest = (manifest) =>
  createHash("sha256")
    .update(
      JSON.stringify(
        catalogueTables.map((name) => ({ name, ...(manifest.tables[name] ?? null) })),
      ),
    )
    .digest("hex");
if (catalogueDigest(firstSeedManifest) !== catalogueDigest(secondSeedManifest)) {
  throw new Error("Second seed changed deterministic seed-owned records");
}

process.stdout.write(
  `${JSON.stringify(
    {
      ok: true,
      database: redactMysqlUrl(databaseUrl),
      migrations,
      counts,
      cleanMigrationSha256: migratedManifest.sha256,
      seedOwnedSha256: catalogueDigest(secondSeedManifest),
    },
    null,
    2,
  )}\n`,
);
