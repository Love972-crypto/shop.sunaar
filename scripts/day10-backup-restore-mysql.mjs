import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { access, mkdir, rm } from "node:fs/promises";
import path from "node:path";

import {
  databaseManifest,
  migrationInventory,
  recreateExactTestDatabase,
  redactMysqlUrl,
  repoRoot,
  testDatabaseUrl,
  writeMysqlEvidence,
} from "./day10-mysql-safety.mjs";

const databaseUrl = testDatabaseUrl();
const parsed = new URL(databaseUrl);
const runtimeRoot = path.resolve(
  process.env.DAY10_RUNTIME_ROOT ?? path.join(path.dirname(repoRoot), "sunaar-day10-runtime"),
);
const toolBin = path.join(
  path.resolve(
    process.env.DAY10_TOOLCHAIN_ROOT ?? path.join(path.dirname(repoRoot), "sunaar-day10-toolchains"),
  ),
  "mysql-8.4.9-winx64",
  "bin",
);
const mysqldump = process.env.DAY10_MYSQLDUMP_PATH ?? path.join(toolBin, "mysqldump.exe");
const mysqlCli = process.env.DAY10_MYSQL_CLI_PATH ?? path.join(toolBin, "mysql.exe");
const dumpPath = path.join(runtimeRoot, "sunaar_test-day10.sql");

await Promise.all([access(mysqldump), access(mysqlCli)]);
await mkdir(runtimeRoot, { recursive: true });
await rm(dumpPath, { force: true });

const run = (executable, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      env: { ...process.env, MYSQL_PWD: decodeURIComponent(parsed.password) },
      windowsHide: true,
      stdio: options.stdin ? ["pipe", "inherit", "inherit"] : "inherit",
    });
    if (options.stdin) {
      const input = createReadStream(options.stdin);
      input.once("error", reject);
      input.pipe(child.stdin);
    }
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(
        new Error(`${path.basename(executable)} failed (${signal ?? `exit ${code}`})`),
      );
    });
  });

const before = await databaseManifest(databaseUrl);
await run(mysqldump, [
  `--host=${parsed.hostname}`,
  `--port=${parsed.port}`,
  `--user=${decodeURIComponent(parsed.username)}`,
  "--protocol=tcp",
  "--single-transaction",
  "--quick",
  "--routines",
  "--triggers",
  "--no-tablespaces",
  "--set-gtid-purged=OFF",
  "--default-character-set=utf8mb4",
  `--result-file=${dumpPath}`,
  "sunaar_test",
]);

// This is the only destructive restore target. recreateExactTestDatabase revalidates
// loopback:3307 and the exact database name before issuing DROP DATABASE.
await recreateExactTestDatabase();
await run(mysqlCli, [
  `--host=${parsed.hostname}`,
  `--port=${parsed.port}`,
  `--user=${decodeURIComponent(parsed.username)}`,
  "--protocol=tcp",
  "--binary-mode",
  "--default-character-set=utf8mb4",
  "--database=sunaar_test",
], { stdin: dumpPath });

const after = await databaseManifest(databaseUrl);
if (before.sha256 !== after.sha256 || JSON.stringify(before.tables) !== JSON.stringify(after.tables)) {
  throw new Error(
    `Backup/restore mismatch: before ${before.sha256}, after ${after.sha256}`,
  );
}

const completedAt = new Date().toISOString();
const evidence = {
  gate: "day3-mysql-backup-restore",
  status: "passed",
  completedAt,
  database: redactMysqlUrl(databaseUrl),
  dumpPath,
  destructiveTargetGuard: "127.0.0.1:3307/sunaar_test only",
  migrations: await migrationInventory(),
  before,
  after,
};
const paths = await writeMysqlEvidence(evidence);
process.stdout.write(
  `${JSON.stringify({ ok: true, checksum: after.sha256, evidence: paths }, null, 2)}\n`,
);
