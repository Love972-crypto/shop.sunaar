import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import mysql from "mysql2/promise";

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const expectedTestDatabase = "sunaar_test";
export const defaultTestUrl =
  "mysql://sunaar:sunaar_local_only@127.0.0.1:3307/sunaar_test";
export const defaultAdminUrl = "mysql://root@127.0.0.1:3307/mysql";

const loopbackHosts = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function requireSafeLocalUrl(value, expectedDatabase, label) {
  const url = new URL(value);
  const database = decodeURIComponent(url.pathname.replace(/^\//u, ""));
  const port = Number(url.port || 3306);
  if (
    url.protocol !== "mysql:" ||
    !loopbackHosts.has(url.hostname) ||
    port !== 3307 ||
    database !== expectedDatabase
  ) {
    throw new Error(
      `${label} must resolve exactly to mysql://<credentials>@127.0.0.1:3307/${expectedDatabase}; received ${url.protocol}//${url.hostname}:${port}/${database}`,
    );
  }
  return url;
}

export function testDatabaseUrl() {
  const value = process.env.DAY10_DATABASE_URL ?? defaultTestUrl;
  requireSafeLocalUrl(value, expectedTestDatabase, "DAY10_DATABASE_URL");
  return value;
}

export function adminDatabaseUrl() {
  const value = process.env.DAY10_MYSQL_ADMIN_URL ?? defaultAdminUrl;
  requireSafeLocalUrl(value, "mysql", "DAY10_MYSQL_ADMIN_URL");
  return value;
}

export function redactMysqlUrl(value) {
  const url = new URL(value);
  if (url.password) url.password = "***";
  return url.toString();
}

export async function connect(url) {
  return mysql.createConnection(url);
}

export async function recreateExactTestDatabase() {
  const adminUrl = adminDatabaseUrl();
  const connection = await connect(adminUrl);
  try {
    await connection.query(`DROP DATABASE IF EXISTS \`${expectedTestDatabase}\``);
    await connection.query(
      `CREATE DATABASE \`${expectedTestDatabase}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`,
    );
    await connection.query(
      `CREATE USER IF NOT EXISTS 'sunaar'@'127.0.0.1' IDENTIFIED BY 'sunaar_local_only'`,
    );
    await connection.query(
      `CREATE USER IF NOT EXISTS 'sunaar'@'localhost' IDENTIFIED BY 'sunaar_local_only'`,
    );
    await connection.query(
      `GRANT ALL PRIVILEGES ON \`${expectedTestDatabase}\`.* TO 'sunaar'@'127.0.0.1'`,
    );
    await connection.query(
      `GRANT ALL PRIVILEGES ON \`${expectedTestDatabase}\`.* TO 'sunaar'@'localhost'`,
    );
    await connection.query("FLUSH PRIVILEGES");
  } finally {
    await connection.end();
  }
}

const normalizeValue = (value) => {
  if (value instanceof Date) return { $date: value.toISOString() };
  if (Buffer.isBuffer(value)) return { $buffer: value.toString("hex") };
  if (typeof value === "bigint") return { $bigint: value.toString() };
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, normalizeValue(nested)]),
    );
  }
  return value;
};

const digest = (value) => createHash("sha256").update(value).digest("hex");

export async function databaseManifest(url = testDatabaseUrl(), options = {}) {
  const parsed = requireSafeLocalUrl(url, expectedTestDatabase, "manifest database URL");
  const database = decodeURIComponent(parsed.pathname.slice(1));
  const connection = await connect(url);
  try {
    const [versionRows] = await connection.query("SELECT VERSION() AS version");
    const [tableRows] = await connection.query(
      `SELECT TABLE_NAME AS tableName
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'
       ORDER BY TABLE_NAME`,
      [database],
    );
    const tables = {};
    for (const { tableName } of tableRows) {
      const [primaryKeyRows] = await connection.query(
        `SELECT COLUMN_NAME AS columnName
         FROM information_schema.KEY_COLUMN_USAGE
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND CONSTRAINT_NAME = 'PRIMARY'
         ORDER BY ORDINAL_POSITION`,
        [database, tableName],
      );
      const primaryKeys = primaryKeyRows.map(({ columnName }) => columnName);
      const orderSql = primaryKeys.length
        ? ` ORDER BY ${primaryKeys.map((column) => `\`${column}\``).join(", ")}`
        : "";
      const [rows] = await connection.query(
        `SELECT * FROM \`${String(tableName).replaceAll("`", "``")}\`${orderSql}`,
      );
      const normalizedRows = rows.map((row) => {
        const filtered = options.ignoreLifecycleTimestamps
          ? Object.fromEntries(
              Object.entries(row).filter(
                ([column]) => column !== "created_at" && column !== "updated_at",
              ),
            )
          : row;
        return normalizeValue(filtered);
      });
      const canonicalRows = primaryKeys.length
        ? normalizedRows
        : normalizedRows.sort((left, right) =>
            JSON.stringify(left).localeCompare(JSON.stringify(right)),
          );
      tables[tableName] = {
        rowCount: rows.length,
        sha256: digest(JSON.stringify(canonicalRows)),
      };
    }
    const tableSummary = Object.entries(tables).map(([name, detail]) => ({ name, ...detail }));
    return {
      database,
      mysqlVersion: versionRows[0]?.version ?? "unknown",
      tableCount: tableSummary.length,
      tables,
      sha256: digest(JSON.stringify(tableSummary)),
    };
  } finally {
    await connection.end();
  }
}

export async function migrationInventory() {
  const migrationFolder = path.join(repoRoot, "packages", "database", "drizzle");
  const names = (await readdir(migrationFolder))
    .filter((name) => /^\d{4}_.+\.sql$/u.test(name))
    .sort();
  const expected = Array.from({ length: 8 }, (_, index) =>
    String(index).padStart(4, "0"),
  );
  const actual = names.map((name) => name.slice(0, 4));
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `Expected migrations 0000-0007 exactly; found ${names.join(", ") || "none"}`,
    );
  }
  return Promise.all(
    names.map(async (name) => ({
      name,
      sha256: digest(await readFile(path.join(migrationFolder, name))),
    })),
  );
}

export async function writeMysqlEvidence(payload) {
  const folder = path.join(repoRoot, "docs", "evidence", "day10", "mysql");
  await mkdir(folder, { recursive: true });
  const text = `${JSON.stringify(payload, null, 2)}\n`;
  const timestamp = payload.completedAt.replaceAll(":", "-").replaceAll(".", "-");
  const timestampPath = path.join(folder, `${timestamp}.json`);
  const latestPath = path.join(folder, "latest.json");
  await writeFile(timestampPath, text, "utf8");
  await writeFile(latestPath, text, "utf8");
  return { timestampPath, latestPath };
}
