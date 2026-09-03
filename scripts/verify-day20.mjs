import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import process from "node:process";
import { worldClassQualityGate } from "./day20-world-class-contract.mjs";

const root = process.cwd();
const npmCli = process.env.npm_execpath;
if (!npmCli) {
  throw new Error("verify:day20 must be launched through npm so the pinned npm runtime is explicit");
}

const playwrightCli = path.join(root, "node_modules", "@playwright", "test", "cli.js");
const runStartedAt = new Date();
const runId = runStartedAt.toISOString().replaceAll(":", "-").replaceAll(".", "-");
const evidenceRoot = path.join(root, "docs", "evidence", "day20");
const runRoot = path.join(evidenceRoot, "runs", runId);
const logsRoot = path.join(runRoot, "logs");
const results = [];
let activeChild = null;
let candidateCommit = null;
let candidateBuildId = null;

async function availableLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not allocate an isolated browser API port"));
        return;
      }
      server.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
}

const browserApiPort = await availableLoopbackPort();
const browserApiUrl = `http://127.0.0.1:${browserApiPort}`;

await mkdir(logsRoot, { recursive: true });

function sanitizedEnvironment(extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.DAY10_BROWSER_SERVICES_MANAGED;
  env.CI = "1";
  env.DAY20_BROWSER_PREBUILT = "1";
  env.PLAYWRIGHT_ADMIN_PASSWORD = "Day10Browser!123";
  env.PLAYWRIGHT_EVIDENCE_ROOT = "docs/evidence/day20";
  env.PLAYWRIGHT_API_URL = browserApiUrl;
  env.NEXT_PUBLIC_API_URL = `${browserApiUrl}/v1`;
  env.COMMERCE_API_URL = `${browserApiUrl}/v1`;
  env.API_PUBLIC_ORIGIN = browserApiUrl;
  env.STOREFRONT_LAUNCH_READY = "false";
  if (candidateCommit && candidateBuildId) {
    env.RELEASE_COMMIT = candidateCommit;
    env.SUNAAR_BUILD_ID = candidateBuildId;
  }
  return env;
}

async function runProcess(id, command, args, options = {}) {
  const startedAt = Date.now();
  const logPath = path.join(logsRoot, `${id}.log`);
  const chunks = [];
  process.stdout.write(`\n[day20] ${id}\n`);
  const code = await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      env: sanitizedEnvironment(options.env),
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    activeChild = child;
    const forward = (chunk, stream) => {
      chunks.push(Buffer.from(chunk));
      stream.write(chunk);
    };
    child.stdout.on("data", (chunk) => forward(chunk, process.stdout));
    child.stderr.on("data", (chunk) => forward(chunk, process.stderr));
    child.once("error", reject);
    child.once("close", (exitCode) => {
      activeChild = null;
      resolve(exitCode ?? 1);
    });
  });
  const output = Buffer.concat(chunks);
  await writeFile(logPath, output);
  const result = {
    id,
    status: code === 0 ? "passed" : "failed",
    exitCode: code,
    durationMs: Date.now() - startedAt,
    log: path.relative(root, logPath).replaceAll(path.sep, "/"),
  };
  results.push(result);
  if (code !== 0) throw new Error(`${id} failed with exit code ${code}`);
  return { result, output: output.toString("utf8") };
}

async function runNpm(id, args) {
  return runProcess(id, process.execPath, [npmCli, ...args]);
}

function stripAnsi(value) {
  return value.replace(/\u001B\[[0-?]*[ -/]*[@-~]/gu, "");
}

function assertPlaywrightManifest(id, output, projects, expectedTitles) {
  const entries = stripAnsi(output)
    .split(/\r?\n/u)
    .flatMap((line) => {
      const match = line.match(/^\s*\[([^\]]+)\]\s+›\s+(.+)$/u);
      if (!match) return [];
      const title = match[2].split(" › ").at(-1)?.trim();
      return title ? [`${match[1]}\u001f${title}`] : [];
    })
    .sort();
  const expected = projects
    .flatMap((project) => expectedTitles.map((title) => `${project}\u001f${title}`))
    .sort();

  if (JSON.stringify(entries) !== JSON.stringify(expected)) {
    throw new Error(
      `${id} Playwright manifest drifted: expected ${expected.length} exact ` +
        `project/title identities, received ${entries.length}`,
    );
  }
  return expected.length;
}

function assertPlaywrightExecution(id, output, expectedCount) {
  const clean = stripAnsi(output);
  const declaredCount = Number(
    clean.match(/Running\s+(\d+)\s+tests?\s+using/u)?.[1] ?? "-1",
  );
  const passedCounts = [...clean.matchAll(/(?:^|\s)(\d+)\s+passed\b/gmu)].map(
    (match) => Number(match[1]),
  );
  const passedCount = passedCounts.at(-1) ?? -1;

  if (declaredCount !== expectedCount || passedCount !== expectedCount) {
    throw new Error(
      `${id} Playwright execution cardinality drifted: expected ${expectedCount}, ` +
        `runner declared ${declaredCount} and passed ${passedCount}`,
    );
  }
}

function assertPlaywrightQualityExecution(id, output, contract) {
  const clean = stripAnsi(output);
  const declaredCount = Number(
    clean.match(/Running\s+(\d+)\s+tests?\s+using/u)?.[1] ?? "-1",
  );
  const passedCounts = [...clean.matchAll(/(?:^|\s)(\d+)\s+passed\b/gmu)].map(
    (match) => Number(match[1]),
  );
  const skippedCounts = [...clean.matchAll(/(?:^|\s)(\d+)\s+skipped\b/gmu)].map(
    (match) => Number(match[1]),
  );
  const passedCount = passedCounts.at(-1) ?? 0;
  const skippedCount = skippedCounts.at(-1) ?? 0;

  if (
    declaredCount !== contract.expectedTests ||
    passedCount + skippedCount !== contract.expectedTests ||
    skippedCount > contract.maxSkipped
  ) {
    throw new Error(
      `${id} quality cardinality drifted: expected ${contract.expectedTests} declared ` +
        `tests with at most ${contract.maxSkipped} skips; runner declared ${declaredCount}, ` +
        `passed ${passedCount}, and skipped ${skippedCount}`,
    );
  }
}

function assertPlaywrightQualityManifest(id, output, contract) {
  const clean = stripAnsi(output);
  const total = Number(clean.match(/Total:\s+(\d+)\s+tests?\s+in/u)?.[1] ?? "-1");
  const entries = clean
    .split(/\r?\n/u)
    .flatMap((line) => {
      const match = line.match(/^\s*\[([^\]]+)\]\s+›\s+([^:]+\.spec\.ts):/u);
      return match ? [{ project: match[1], file: match[2] }] : [];
    });
  const observedProjects = [...new Set(entries.map((entry) => entry.project))].sort();
  const observedFiles = [...new Set(entries.map((entry) => entry.file))].sort();
  const expectedProjects = [...contract.projects].sort();
  const expectedFiles = contract.files.map((file) => path.basename(file)).sort();

  if (
    total !== contract.expectedTests ||
    JSON.stringify(observedProjects) !== JSON.stringify(expectedProjects) ||
    JSON.stringify(observedFiles) !== JSON.stringify(expectedFiles)
  ) {
    throw new Error(
      `${id} quality manifest drifted: expected ${contract.expectedTests} tests, ` +
        `${JSON.stringify(expectedProjects)} and ${JSON.stringify(expectedFiles)}; observed ` +
        `${total}, ${JSON.stringify(observedProjects)} and ${JSON.stringify(observedFiles)}`,
    );
  }
}

async function runPlaywright(
  id,
  files,
  projects,
  extraArgs = [],
  expectedTitles = null,
  qualityContract = null,
) {
  const args = [playwrightCli, "test", ...files, "--workers=1", "--retries=0", ...extraArgs];
  for (const project of projects) args.push(`--project=${project}`);
  let expectedCount = null;
  if (expectedTitles || qualityContract) {
    const listing = await runProcess(
      `${id}-manifest`,
      process.execPath,
      [...args, "--list"],
    );
    if (expectedTitles) {
      expectedCount = assertPlaywrightManifest(
        id,
        listing.output,
        projects,
        expectedTitles,
      );
    }
    if (qualityContract) {
      assertPlaywrightQualityManifest(id, listing.output, qualityContract);
    }
  }

  const execution = await runProcess(id, process.execPath, args);
  if (expectedCount !== null) {
    assertPlaywrightExecution(id, execution.output, expectedCount);
  }
  if (qualityContract) {
    assertPlaywrightQualityExecution(id, execution.output, qualityContract);
  }
  return execution.result;
}

async function gitOutput(args) {
  const chunks = [];
  const code = await new Promise((resolve, reject) => {
    const child = spawn("git", args, { cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    child.stderr.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    child.once("error", reject);
    child.once("close", (exitCode) => resolve(exitCode ?? 1));
  });
  if (code !== 0) throw new Error(`git ${args.join(" ")} failed: ${Buffer.concat(chunks).toString("utf8")}`);
  return Buffer.concat(chunks).toString("utf8").trim();
}

async function writeSummary(status, error = null) {
  const commit = await gitOutput(["rev-parse", "HEAD"]).catch(() => null);
  const summary = {
    schemaVersion: 1,
    status,
    runId,
    commit,
    buildId: candidateBuildId,
    startedAt: runStartedAt.toISOString(),
    completedAt: new Date().toISOString(),
    node: process.version,
    npmExecPath: npmCli,
    error: error instanceof Error ? error.message : error ? String(error) : null,
    results,
  };
  const serialized = `${JSON.stringify(summary, null, 2)}\n`;
  await writeFile(path.join(runRoot, "summary.json"), serialized, "utf8");
  await writeFile(path.join(evidenceRoot, "latest.json"), serialized, "utf8");
  return summary;
}

function terminateActiveChild(signal) {
  if (activeChild && activeChild.exitCode === null) activeChild.kill(signal);
}
process.once("SIGINT", () => terminateActiveChild("SIGINT"));
process.once("SIGTERM", () => terminateActiveChild("SIGTERM"));

const customerFiles = [
  "tests/e2e/day11-catalogue-api.spec.ts",
  "tests/e2e/day12-guest-commerce.spec.ts",
  "tests/e2e/day13-checkout-order.spec.ts",
];
const adminFoundationFiles = [
  "tests/e2e/day14-admin-auth.spec.ts",
  "tests/e2e/day15-admin-catalogue.spec.ts",
  "tests/e2e/day16-admin-inventory.spec.ts",
];
const adminOperationsFiles = [
  "tests/e2e/day17-admin-orders.spec.ts",
  "tests/e2e/day18-admin-returns.spec.ts",
  "tests/e2e/day19-integrated-hardening.spec.ts",
];
const nonFirefoxDeviceProjects = [
  "chromium-1366x768",
  "edge-1440x900",
  "webkit-1440x900",
  "chromium-1920x1080",
  "chromium-320x568-touch",
  "webkit-390x844-touch",
  "chromium-412x915-touch",
  "chromium-768x1024-tablet",
  "webkit-820x1180-tablet",
  "chromium-844x390-landscape",
  "webkit-390x844-reduced-motion",
];
const storefrontMotionProjects = [
  "chrome-1440x900",
  "firefox-1440x900",
  "webkit-390x844-touch",
  "chromium-844x390-landscape",
  "webkit-390x844-reduced-motion",
  "chromium-320x568-touch",
  "webkit-820x1180-tablet",
];
const storefrontParallaxStandardProjects = storefrontMotionProjects.filter(
  (project) => project !== "webkit-390x844-reduced-motion",
);
const storefrontParallaxReducedMotionProjects = [
  "webkit-390x844-reduced-motion",
];
const storefrontMotionTitles = [
  "Thread 01→05 reaches the complete-garment reveal while scrolling",
  "Fashion Stage 01→06 responds to scroll and keyboard controls",
  "cinematic skip link lands beyond the pinned stage",
];
const storefrontParallaxTitles = [
  "/shop reflows without clipped page chrome",
  "/collections/dresses reflows without clipped page chrome",
];

try {
  const trackedChanges = await gitOutput(["status", "--porcelain", "--untracked-files=no"]);
  if (trackedChanges) {
    throw new Error(`tracked worktree must be clean before Day 20 verification:\n${trackedChanges}`);
  }
  candidateCommit = await gitOutput(["rev-parse", "HEAD"]);
  candidateBuildId = `day20-${candidateCommit.slice(0, 12)}`;
  await runProcess("diff-check", "git", ["diff", "--check", "HEAD"]);
  await runNpm("environment", ["run", "verify:environment"]);
  await runNpm("typecheck", ["run", "typecheck"]);
  await runNpm("lint", ["run", "lint"]);
  await runNpm("build", ["run", "build:all"]);
  await runNpm("contracts", ["run", "test:contracts"]);
  await runNpm("database", ["run", "test:database"]);
  await runNpm("api", ["run", "test:api"]);
  await runNpm("admin-unit", ["test", "--workspace", "@sunaar/admin"]);
  await runNpm("local-origin", ["run", "test:local-origin"]);
  await runNpm("storefront", ["run", "test:storefront"]);
  await runNpm("closure-harness", ["run", "test:closure-harness"]);
  await runNpm("dependency-audit", ["run", "verify:dependencies"]);

  await runPlaywright(
    "browser-customer-canonical",
    [...customerFiles, "tests/e2e/day20-release-identity.spec.ts"],
    ["chrome-1440x900"],
  );
  await runPlaywright("browser-admin-foundation", adminFoundationFiles, ["chrome-1440x900"]);
  await runPlaywright("browser-admin-operations", adminOperationsFiles, ["chrome-1440x900"]);
  await runPlaywright(
    "browser-storefront-motion",
    ["tests/e2e/home-motion.spec.ts"],
    storefrontMotionProjects,
    [],
    storefrontMotionTitles,
  );
  await runPlaywright(
    "browser-storefront-parallax-standard",
    ["tests/e2e/device-matrix.spec.ts"],
    storefrontParallaxStandardProjects,
    ["--grep=(?:/shop|/collections/dresses) reflows without clipped page chrome"],
    storefrontParallaxTitles,
  );
  await runPlaywright(
    "browser-storefront-parallax-reduced-motion",
    ["tests/e2e/device-matrix.spec.ts"],
    storefrontParallaxReducedMotionProjects,
    ["--grep=(?:/shop|/collections/dresses) reflows without clipped page chrome"],
    storefrontParallaxTitles,
  );
  await runPlaywright(
    "browser-day19-device-engines",
    ["tests/e2e/day19-integrated-hardening.spec.ts"],
    nonFirefoxDeviceProjects,
  );
  await runPlaywright(
    "browser-day19-firefox",
    ["tests/e2e/day19-integrated-hardening.spec.ts"],
    ["firefox-1440x900"],
  );
  await runPlaywright(
    worldClassQualityGate.id,
    worldClassQualityGate.files,
    worldClassQualityGate.projects,
    [],
    null,
    worldClassQualityGate,
  );

  const summary = await writeSummary("passed");
  process.stdout.write(`\n[day20] PASS ${summary.commit} — ${results.length} gates\n`);
} catch (error) {
  await writeSummary("failed", error);
  process.stderr.write(`\n[day20] FAIL ${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
}
