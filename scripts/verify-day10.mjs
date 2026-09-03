import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createConnection } from "node:net";
import { createWriteStream } from "node:fs";
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  statfs,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import {
  inspectCleanRoomImportCommit,
  isGeneratedDay10Evidence as isGeneratedEvidence,
  partitionCandidateFiles,
} from "./day10-evidence-contract.mjs";

const root = path.resolve(import.meta.dirname, "..");
const requestedMode = process.env.DAY10_VERIFY_MODE;
const requestedModeIsValid =
  requestedMode === undefined || requestedMode === "" || new Set(["full", "quick"]).has(requestedMode);
// Invalid invocation values are recorded as a fail-closed full attempt. The
// actual validation error is raised only after the attempt report exists.
const mode = requestedModeIsValid
  ? requestedMode === undefined || requestedMode === ""
    ? "full"
    : requestedMode
  : "full";
const invocationValidationErrors = [];
if (!requestedModeIsValid) {
  invocationValidationErrors.push(
    `DAY10_VERIFY_MODE must be "full" or the explicitly requested "quick"; received ${JSON.stringify(requestedMode)}`,
  );
}

const isFull = mode === "full";
const cleanRoomValue = process.env.DAY10_CLEAN_ROOM;
if (cleanRoomValue !== undefined && !new Set(["0", "1"]).has(cleanRoomValue)) {
  invocationValidationErrors.push(
    `DAY10_CLEAN_ROOM must be "0" or "1"; received ${JSON.stringify(cleanRoomValue)}`,
  );
}
const cleanRoomRequested = cleanRoomValue === "1";
if (cleanRoomRequested && !isFull) {
  invocationValidationErrors.push(
    "DAY10_CLEAN_ROOM=1 is valid only for the complete full verification mode",
  );
}
if (process.env.DAY10_PREDECESSOR_REPORT !== undefined) {
  invocationValidationErrors.push(
    "DAY10_PREDECESSOR_REPORT is no longer accepted; the verifier selects the latest chronological full report so intervening failures cannot be bypassed",
  );
}
const startedAt = new Date();
const timestamp = startedAt.toISOString().replaceAll(":", "-").replaceAll(".", "-");
const npmCli = process.env.npm_execpath;
if (!npmCli) {
  invocationValidationErrors.push(
    "npm_execpath is unavailable. Run the canonical gate with `npm run verify:day10`.",
  );
}

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const normaliseLog = (value) => value.replaceAll("\r\n", "\n");
const safeId = (value) => value.replaceAll(/[^a-z0-9-]+/giu, "-").replaceAll(/^-|-$/gu, "");
const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const childHasExited = (child) =>
  !child || child.exitCode !== null || child.signalCode !== null;
const withTimeout = (promise, milliseconds, message) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), milliseconds);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

const captured = [];
const services = [];
const activeCommandChildren = new Set();
let runRoot;
let logsRoot;
let reportPath;
let latestPath;
let terminalCommitPath;
let interruptedSignal = null;
let infrastructure = null;
let mysqlAdminUrlForGate = null;
let mysqlVersionForGate = null;
let mysqlVersionCommentForGate = null;
let browserReleaseCommit = null;
let browserBuildId = null;
let successfulResult = null;
let automatedTwoRunQualified = false;
let receivedSignalCount = 0;
let terminalPublicationComplete = false;
const runtimeSpoofReleaseCommit = "runtime-spoof-release-must-not-win";
const runtimeSpoofBuildId = "runtime-spoof-build-must-not-win";
const closureShutdownSecret = randomBytes(32).toString("base64url");

const expectedTapTotals = Object.freeze({
  contracts: 13,
  database: 6,
  api: 63,
  storefront: 9,
  "mail-capture-harness": 5,
  "closure-harness": 18,
  mysql: 9,
  mailpit: 1,
  "compiled-processes": 2,
});

const expectedPlaywrightProjects = Object.freeze([
  "chromium-1366x768",
  "chrome-1440x900",
  "edge-1440x900",
  "firefox-1440x900",
  "webkit-1440x900",
  "chromium-1920x1080",
  "chromium-320x568-touch",
  "webkit-390x844-touch",
  "chromium-412x915-touch",
  "chromium-768x1024-tablet",
  "webkit-820x1180-tablet",
  "chromium-844x390-landscape",
  "webkit-390x844-reduced-motion",
]);
const expectedPlaywrightTestsPerProject = 113;
// SHA-256 of the sorted `<file>\u001f<title>\u001f<Playwright spec id>` tuples.
// Update only when the declared closure matrix intentionally changes.
const expectedPlaywrightTestManifestSha256 =
  "7f752c4446a65d22c73a8f23f6f6446086d2876a5416760e79a82b2e69cae483";
const expectedPlaywrightSkips = new Set([
  ...[
    "chromium-1366x768",
    "chrome-1440x900",
    "edge-1440x900",
    "firefox-1440x900",
    "webkit-1440x900",
    "chromium-1920x1080",
  ].map((project) => `${project}\u001fmobile navigation traps focus and returns it to the opener`),
  ...[
    "chromium-320x568-touch",
    "webkit-390x844-touch",
    "chromium-412x915-touch",
    "chromium-768x1024-tablet",
    "webkit-820x1180-tablet",
    "chromium-844x390-landscape",
    "webkit-390x844-reduced-motion",
  ].map((project) => `${project}\u001f200% equivalent reflow has no horizontal page overflow`),
]);

const expectedVisualCaptures = Object.freeze([
  ["storefront-desktop", "http://127.0.0.1:3000/", 1440, 900],
  ["thread-03-desktop", "http://127.0.0.1:3000/", 1440, 900],
  ["thread-05-desktop", "http://127.0.0.1:3000/", 1440, 900],
  ["fashion-stage-06-desktop", "http://127.0.0.1:3000/", 1440, 900],
  ["storefront-mobile", "http://127.0.0.1:3000/", 390, 844],
  ["thread-05-mobile", "http://127.0.0.1:3000/", 390, 844],
  ["fashion-stage-06-mobile", "http://127.0.0.1:3000/", 390, 844],
  ["storefront-tablet", "http://127.0.0.1:3000/", 820, 1180],
  ["storefront-short-landscape", "http://127.0.0.1:3000/", 844, 390],
  ["shop-desktop", "http://127.0.0.1:3000/shop?sort=newest", 1440, 900],
  ["shop-mobile", "http://127.0.0.1:3000/shop?sort=newest", 390, 844],
  ["wishlist-mobile", "http://127.0.0.1:3000/wishlist", 390, 844],
  ["bag-mobile", "http://127.0.0.1:3000/cart", 390, 844],
  ["checkout-desktop", "http://127.0.0.1:3000/checkout", 1366, 768],
  ["admin-overview", "http://127.0.0.1:3001/", 1120, 800],
  ["admin-status", "http://127.0.0.1:3001/status", 1120, 800],
].map(([id, url, width, height]) => ({
  id,
  url,
  viewport: { width, height },
  file: `docs/evidence/day10/screenshots/${id}.jpg`,
})));

const expectedPerformanceContract = Object.freeze({
  schemaVersion: 2,
  profile: "390x844, touch, 4x CPU, emulated slow 4G",
  thresholds: Object.freeze({ lcp: 2_500, cls: 0.1, inp: 200 }),
  runsPerRoute: 3,
  methodology: Object.freeze({
    context: "fresh isolated browser context for every route/run",
    lcp: "LargestContentfulPaint buffered observer before first interaction",
    cls: "cumulative layout shifts excluding recent-input shifts",
    inp: "maximum PerformanceEventTiming duration from declared route interaction (lab proxy)",
  }),
  routes: Object.freeze([
    Object.freeze({
      id: "home",
      path: "/",
      target: "http://127.0.0.1:3100/",
      interaction: "open/close mobile navigation, then enter the fashion-stage chapter",
    }),
    Object.freeze({
      id: "shop-newest",
      path: "/shop?sort=newest",
      target: "http://127.0.0.1:3100/shop?sort=newest",
      interaction: "reveal the next 16 catalogue pieces",
    }),
    Object.freeze({
      id: "search",
      path: "/search",
      target: "http://127.0.0.1:3100/search",
      interaction: "type a predictive search, keyboard-select a suggestion, then dismiss it",
    }),
    Object.freeze({
      id: "product-noor",
      path: "/product/noor-zari-straight-suit",
      target: "http://127.0.0.1:3100/product/noor-zari-straight-suit",
      interaction: "advance Full look to Garment detail and select a size",
    }),
  ]),
});

const expectedCatalogueContactSheets = Object.freeze({
  productCards: Object.freeze({
    path: "docs/evidence/day10/generated/product-card-contact-sheet.webp",
    width: 1_320,
    height: 5_888,
    columns: 4,
    tileCount: 48,
  }),
  productDetails: Object.freeze({
    path: "docs/evidence/day10/generated/product-detail-contact-sheet.webp",
    width: 2_672,
    height: 5_288,
    columns: 4,
    tileCount: 48,
  }),
  collectionHeroes: Object.freeze({
    path: "docs/evidence/day10/generated/collection-hero-contact-sheet.webp",
    width: 992,
    height: 1_968,
    columns: 3,
    tileCount: 11,
  }),
});

const expectedGalleryStates = Object.freeze({
  full: 48,
  detail: 48,
  alternate: 6,
  unavailableAlternate: 42,
});

const commandText = (args) => `npm ${args.join(" ")}`;
const highConfidenceSecretPatterns = [
  { name: "private-key", expression: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/u },
  { name: "aws-access-key", expression: /AKIA[0-9A-Z]{16}/u },
  { name: "github-token", expression: /gh[psuro]_[A-Za-z0-9_]{36,}/u },
  { name: "stripe-live-secret", expression: /sk_live_[A-Za-z0-9]{16,}/u },
  { name: "razorpay-live-key", expression: /rzp_live_[A-Za-z0-9]{8,}/u },
];

const childEnvironment = (overrides = {}) => {
  const environment = { ...process.env, ...overrides };
  // Playwright enables FORCE_COLOR for workers. Removing the inherited
  // NO_COLOR flag avoids Node's contradictory-colour warning in closure logs.
  delete environment.NO_COLOR;
  return environment;
};

async function runProcess(executable, args, options = {}) {
  const output = [];
  const errors = [];
  const child = spawn(executable, args, {
    cwd: options.cwd ?? root,
    env: childEnvironment(options.env),
    windowsHide: true,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  activeCommandChildren.add(child);
  child.stdout.on("data", (chunk) => {
    const text = chunk.toString();
    output.push(text);
    if (options.echo !== false) process.stdout.write(text);
    options.log?.write(text);
  });
  child.stderr.on("data", (chunk) => {
    const text = chunk.toString();
    errors.push(text);
    if (options.echo !== false) process.stderr.write(text);
    options.log?.write(text);
  });
  let result;
  try {
    result = await new Promise((resolve, reject) => {
      child.once("error", reject);
      // `close` fires only after stdout/stderr have closed; parsers and gate-log
      // finalization must never race buffered terminal output.
      child.once("close", (code, signal) => resolve({ code, signal }));
    });
  } finally {
    activeCommandChildren.delete(child);
  }
  return {
    ...result,
    stdout: normaliseLog(output.join("")),
    stderr: normaliseLog(errors.join("")),
  };
}

const runNpmProcess = (args, options = {}) =>
  runProcess(process.execPath, [npmCli, ...args], options);

async function git(args, { optional = false } = {}) {
  const result = await runProcess("git", args, { echo: false });
  if (result.code !== 0 && !optional) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
  }
  return result.stdout.trim();
}

function parseVersion(value) {
  const match = String(value).trim().match(/^(\d+)\.(\d+)\.(\d+)/u);
  if (!match) throw new Error(`Invalid semantic version: ${value}`);
  return match.slice(1).map(Number);
}

function atLeast(actual, minimum) {
  for (let index = 0; index < 3; index += 1) {
    if (actual[index] > minimum[index]) return true;
    if (actual[index] < minimum[index]) return false;
  }
  return true;
}

async function preflight() {
  const nodeVersion = parseVersion(process.versions.node);
  if (nodeVersion[0] !== 22 || !atLeast(nodeVersion, [22, 23, 1])) {
    throw new Error(`Node >=22.23.1 <23 is required; running ${process.version}`);
  }
  const minimumVerifierFreeBytes = 1536n * 1024n * 1024n;
  const filesystem = await statfs(root, { bigint: true });
  const availableBytes = filesystem.bavail * filesystem.bsize;
  if (availableBytes < minimumVerifierFreeBytes) {
    throw new Error(
      `Day-10 storage preflight requires at least ${minimumVerifierFreeBytes} free bytes ` +
      `at ${root}; received ${availableBytes}`,
    );
  }
  const npmResult = await runNpmProcess(["--version"], { echo: false });
  if (npmResult.code !== 0) throw new Error(`Unable to read npm version: ${npmResult.stderr}`);
  const npmVersion = parseVersion(npmResult.stdout);
  if (npmVersion[0] !== 10 || !atLeast(npmVersion, [10, 9, 8])) {
    throw new Error(`npm >=10.9.8 <11 is required; running ${npmResult.stdout.trim()}`);
  }
  return {
    node: process.versions.node,
    npm: npmResult.stdout.trim(),
    storage: {
      path: root,
      availableBytes: availableBytes.toString(),
      minimumBytes: minimumVerifierFreeBytes.toString(),
      passed: true,
    },
  };
}

function tapCounts(output, gateId) {
  const matches = [...output.matchAll(/^# tests\s+(\d+)\s*$/gmu)];
  if (matches.length === 0) throw new Error(`${gateId} passed but emitted no exact TAP test count`);
  const take = (label) => {
    const values = [...output.matchAll(new RegExp(`^# ${label}\\s+(\\d+)\\s*$`, "gmu"))];
    return values.length > 0 ? Number(values.at(-1)[1]) : 0;
  };
  const counts = {
    total: Number(matches.at(-1)[1]),
    passed: take("pass"),
    failed: take("fail"),
    skipped: take("skipped"),
    todo: take("todo"),
  };
  if (
    counts.failed !== 0 ||
    counts.skipped !== 0 ||
    counts.todo !== 0 ||
    counts.passed !== counts.total
  ) {
    throw new Error(`${gateId} emitted a non-closure TAP summary: ${JSON.stringify(counts)}`);
  }
  const expectedTotal = expectedTapTotals[gateId];
  if (!Number.isInteger(expectedTotal)) {
    throw new Error(`${gateId} has no frozen expected TAP cardinality`);
  }
  if (counts.total !== expectedTotal) {
    throw new Error(
      `${gateId} TAP cardinality drifted: expected ${expectedTotal}, received ${counts.total}`,
    );
  }
  return counts;
}

function playwrightCounts(report) {
  const counts = {
    total: 0,
    passed: 0,
    failed: 0,
    skipped: 0,
    flaky: 0,
    skippedTests: [],
    byProject: {},
    testManifestByProject: {},
  };
  const visit = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const project = test.projectName;
        if (typeof project !== "string" || project.length === 0) {
          throw new Error(`Playwright result has no project name for ${JSON.stringify(spec.title)}`);
        }
        const projectCounts = counts.byProject[project] ?? {
          total: 0,
          passed: 0,
          failed: 0,
          skipped: 0,
          flaky: 0,
        };
        counts.byProject[project] = projectCounts;
        if (
          typeof spec.file !== "string" ||
          typeof spec.title !== "string" ||
          typeof spec.id !== "string" ||
          spec.id.length === 0
        ) {
          throw new Error(`Playwright result has an incomplete test identity: ${JSON.stringify(spec)}`);
        }
        const manifest = counts.testManifestByProject[project] ?? [];
        counts.testManifestByProject[project] = manifest;
        manifest.push(`${spec.file}\u001f${spec.title}\u001f${spec.id}`);
        counts.total += 1;
        projectCounts.total += 1;
        const status = test.status ?? test.outcome;
        const expectedStatus = test.expectedStatus ?? null;
        if (
          (status === "expected" || status === "passed") &&
          expectedStatus === "passed"
        ) {
          counts.passed += 1;
          projectCounts.passed += 1;
        } else if (status === "skipped" && expectedStatus === "skipped") {
          const annotationTypes = (test.annotations ?? []).map((annotation) => annotation.type);
          if (
            !annotationTypes.includes("skip") ||
            annotationTypes.includes("fixme") ||
            annotationTypes.includes("fail")
          ) {
            throw new Error(
              `Playwright has a non-approved skip annotation for ${project}/${spec.title}: ` +
              JSON.stringify(annotationTypes),
            );
          }
          counts.skipped += 1;
          projectCounts.skipped += 1;
          counts.skippedTests.push({ project, title: spec.title, annotationTypes });
        } else if (status === "flaky") {
          counts.flaky += 1;
          projectCounts.flaky += 1;
        } else {
          counts.failed += 1;
          projectCounts.failed += 1;
        }
      }
    }
    for (const child of suite.suites ?? []) visit(child);
  };
  for (const suite of report.suites ?? []) visit(suite);
  return counts;
}

async function verifyBrowserEngineLaunches(log) {
  const { chromium, firefox, webkit } = await import("playwright");
  const results = [];
  for (const [name, launcher] of [
    ["chromium", chromium],
    ["firefox", firefox],
    ["webkit", webkit],
  ]) {
    let browser;
    try {
      browser = await launcher.launch({ headless: true });
      await browser.close();
      browser = null;
      results.push({ name, status: "passed", executablePath: launcher.executablePath() });
    } catch (error) {
      await browser?.close().catch(() => undefined);
      results.push({
        name,
        status: "failed",
        executablePath: launcher.executablePath(),
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const summary = { platform: process.platform, engines: results };
  const serialized = `${JSON.stringify(summary, null, 2)}\n`;
  log.write(serialized);
  const failures = results.filter((entry) => entry.status !== "passed");
  if (failures.length > 0) {
    throw new Error(
      `Required Playwright engines cannot launch: ${failures
        .map((entry) => `${entry.name}: ${entry.error}`)
        .join(" | ")}. Do not substitute a different engine; on managed Windows inspect ` +
      "Code Integrity event IDs 3033/3077 or run the same frozen candidate on an approved Linux runner.",
    );
  }
  return { code: 0, stdout: serialized, stderr: "", summary };
}

function assertPlaywrightCoverage(counts) {
  const requiredProjects = isFull
    ? expectedPlaywrightProjects
    : ["chromium-1366x768"];
  const actualProjects = Object.keys(counts.byProject).sort();
  const expectedProjects = [...requiredProjects].sort();
  if (JSON.stringify(actualProjects) !== JSON.stringify(expectedProjects)) {
    throw new Error(
      `Playwright project coverage drifted: expected ${JSON.stringify(expectedProjects)}, ` +
      `received ${JSON.stringify(actualProjects)}`,
    );
  }
  for (const project of requiredProjects) {
    const projectCounts = counts.byProject[project];
    if (projectCounts.total !== expectedPlaywrightTestsPerProject) {
      throw new Error(
        `${project} Playwright cardinality drifted: expected ` +
        `${expectedPlaywrightTestsPerProject}, received ${projectCounts.total}`,
      );
    }
    const tuples = counts.testManifestByProject[project] ?? [];
    if (new Set(tuples).size !== tuples.length) {
      throw new Error(`${project} Playwright test manifest contains duplicate identities`);
    }
    const manifestSha256 = sha256([...tuples].sort().join("\n"));
    if (manifestSha256 !== expectedPlaywrightTestManifestSha256) {
      throw new Error(
        `${project} Playwright test manifest drifted: expected ` +
        `${expectedPlaywrightTestManifestSha256}, received ${manifestSha256}`,
      );
    }
    projectCounts.testManifestSha256 = manifestSha256;
  }

  const actualSkips = new Set(
    counts.skippedTests.map(({ project, title }) => `${project}\u001f${title}`),
  );
  const requiredSkips = new Set(
    [...expectedPlaywrightSkips].filter((entry) =>
      requiredProjects.some((project) => entry.startsWith(`${project}\u001f`)),
    ),
  );
  const unexpected = [...actualSkips].filter((entry) => !requiredSkips.has(entry));
  const missing = [...requiredSkips].filter((entry) => !actualSkips.has(entry));
  if (unexpected.length > 0 || missing.length > 0 || actualSkips.size !== counts.skipped) {
    const details = {
      unexpected,
      missing,
      reported: counts.skipped,
      unique: actualSkips.size,
    };
    throw new Error(
      `Playwright skip matrix drifted: ${JSON.stringify(details)}`,
    );
  }
  return {
    requiredProjects,
    testsPerProject: expectedPlaywrightTestsPerProject,
    expectedTotal: requiredProjects.length * expectedPlaywrightTestsPerProject,
    expectedSkips: requiredSkips.size,
  };
}

async function runGate(definition) {
  if (interruptedSignal) throw new Error(`Verification interrupted by ${interruptedSignal}`);
  const gateStarted = new Date();
  const id = definition.id;
  const logPath = path.join(logsRoot, `${safeId(id)}.log`);
  const log = createWriteStream(logPath, { encoding: "utf8" });
  const logErrors = [];
  log.on("error", (error) => logErrors.push(error));
  const finishLog = () =>
    new Promise((resolve) => {
      if (log.destroyed || log.writableFinished) {
        resolve();
        return;
      }
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      log.once("finish", settle);
      log.once("close", settle);
      log.once("error", settle);
      log.end();
    });
  const gate = {
    id,
    label: definition.label,
    command: definition.display ?? commandText(definition.args),
    startedAt: gateStarted.toISOString(),
    status: "running",
    log: path.relative(root, logPath).replaceAll(path.sep, "/"),
  };
  captured.push(gate);
  process.stdout.write(`\n[Day10] ${id}: ${definition.label}\n`);
  try {
    const result = definition.custom
      ? await definition.custom(log)
      : await runNpmProcess(definition.args, { env: definition.env, log });
    if (result.code !== 0) {
      throw new Error(`${gate.command} failed (${result.signal ?? `exit ${result.code}`})`);
    }
    if (definition.after) gate.summary = await definition.after(result, gate);
    await finishLog();
    if (logErrors.length > 0) {
      const first = logErrors[0];
      throw new Error(
        `Gate ${id} log write failed: ${first instanceof Error ? first.message : String(first)}`,
      );
    }
    gate.status = "passed";
    gate.exitCode = 0;
    return gate;
  } catch (error) {
    gate.status = "failed";
    gate.exitCode = 1;
    gate.error = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    gate.completedAt = new Date().toISOString();
    gate.durationMs = new Date(gate.completedAt).getTime() - gateStarted.getTime();
    await finishLog();
  }
}

async function tcpReachable(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const finish = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(800);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

async function httpReachable(url, timeoutMs = 1_500) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

const day10RuntimeRoot = path.resolve(
  process.env.DAY10_RUNTIME_ROOT ?? path.join(root, "..", "sunaar-day10-runtime"),
);
const expectedNativeMailpitDatabases = new Set([
  "/data/mailpit.db",
  path.join(day10RuntimeRoot, "mailpit.db").replaceAll("\\", "/").toLowerCase(),
]);

async function mailCaptureInfo({ restartDurabilityProven = false } = {}) {
  try {
    const response = await fetch("http://127.0.0.1:8025/api/v1/info", {
      signal: AbortSignal.timeout(1_500),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const body = await response.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    const fallback = body.Name === "Sunaar local mail capture";
    const version = body.Version ?? body.version ?? null;
    const runtime = body.Runtime ?? body.runtime ?? null;
    const compatibility = body.Compatibility ?? body.compatibility ?? null;
    const persistenceConfigured = body.PersistenceConfigured ?? body.persistenceConfigured ?? null;
    const persistent = body.Persistent ?? body.persistent ?? null;
    const reportedDatabase = typeof body.Database === "string"
      ? body.Database.trim().replaceAll("\\", "/").toLowerCase()
      : "";
    const nativePersistenceConfigured = expectedNativeMailpitDatabases.has(reportedDatabase);
    const nativeMailpit =
      !fallback &&
      /^v?1\.30\.6(?:[-+].*)?$/u.test(String(version)) &&
      nativePersistenceConfigured &&
      Number.isInteger(body.DatabaseSize) &&
      body.DatabaseSize >= 0 &&
      Number.isInteger(body.Messages) &&
      Number.isInteger(body.Unread) &&
      body.RuntimeStats &&
      typeof body.RuntimeStats === "object" &&
      Number.isInteger(body.RuntimeStats.Uptime) &&
      Number.isInteger(body.RuntimeStats.SMTPAccepted) &&
      body.Tags &&
      typeof body.Tags === "object";
    const fallbackHealthy =
      runtime === "node" &&
      compatibility === "Mailpit API v1 subset" &&
      persistenceConfigured === true &&
      persistent === true;
    const valid = fallback ? fallbackHealthy : nativeMailpit;
    return {
      valid,
      providerKind: fallback
        ? "node-mailpit-api-compatible"
        : nativeMailpit
          ? "mailpit-v1.30.6"
          : "unknown-compatible-provider",
      engine: fallback ? "node-fallback" : nativeMailpit ? "mailpit-v1.30.6" : "unknown",
      implementation: fallback ? body.Name : nativeMailpit ? "Mailpit" : "unreported-local-provider",
      version,
      runtime,
      compatibility: fallback ? compatibility : nativeMailpit ? "Mailpit API v1 (validated)" : null,
      persistenceConfigured: fallback ? persistenceConfigured : nativeMailpit ? nativePersistenceConfigured : null,
      persistent: fallback
        ? fallbackHealthy && restartDurabilityProven
        : nativeMailpit
          ? restartDurabilityProven
          : null,
      currentWritesDurable: fallback ? persistent === true : nativeMailpit ? nativePersistenceConfigured : null,
      restartDurabilityProven,
      database: fallback ? null : nativeMailpit ? body.Database : null,
    };
  } catch {
    return null;
  }
}

async function waitForMailCapture(expectedReady, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  do {
    const info = await mailCaptureInfo();
    const smtpReady = await tcpReachable(1025);
    const httpReady = await httpReachable("http://127.0.0.1:8025/api/v1/info");
    const ready =
      smtpReady && httpReady && info?.valid === true;
    if ((expectedReady && ready) || (!expectedReady && !smtpReady && !httpReady)) return info;
    await wait(150);
  } while (Date.now() < deadline);
  throw new Error(`Mail capture did not become ${expectedReady ? "ready" : "stopped"} in time`);
}

async function listMailCaptureMessages() {
  const response = await fetch("http://127.0.0.1:8025/api/v1/messages", {
    signal: AbortSignal.timeout(2_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Mail capture list returned ${response.status}`);
  }
  const body = await response.json();
  if (!body || typeof body !== "object" || !Array.isArray(body.messages)) {
    throw new Error("Mail capture list returned an invalid envelope");
  }
  return body.messages;
}

async function waitForMailCaptureMessage(predicate, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  do {
    const match = (await listMailCaptureMessages()).find(predicate);
    if (match) return match;
    await wait(100);
  } while (Date.now() < deadline);
  throw new Error("Mail capture persistence probe was not observable through the API");
}

async function proveMailCaptureRestartPersistence(provider, log) {
  const nonce = `${Date.now()}-${process.pid}`;
  const recipient = `day10-restart-${nonce}@example.test`;
  const subject = `Sunaar mail persistence ${nonce}`;
  const { default: nodemailer } = await import("nodemailer");
  const transport = nodemailer.createTransport({
    host: "127.0.0.1",
    port: 1025,
    secure: false,
    connectionTimeout: 3_000,
  });
  try {
    await transport.sendMail({
      from: "Sunaar Verification <verification@sunaar.local>",
      to: recipient,
      subject,
      text: "This local-only message proves Mailpit-compatible restart durability.",
    });
  } finally {
    transport.close();
  }
  const beforeRestart = await waitForMailCaptureMessage((message) =>
    message?.Subject === subject &&
    message.To?.some((address) => address?.Address === recipient),
  );
  if (typeof beforeRestart.ID !== "string" || beforeRestart.ID.length === 0) {
    throw new Error("Mail capture persistence probe has no stable message ID");
  }

  let restartMechanism;
  if (process.platform === "win32") {
    const serviceScript = path.join(root, "scripts", "day10-native-services.ps1");
    if (provider.providerKind === "node-mailpit-api-compatible") {
      const token = (await readFile(path.join(day10RuntimeRoot, "mailpit.shutdown-token"), "utf8")).trim();
      if (!token) throw new Error("Owned local mail-capture shutdown token is unavailable");
      const shutdown = await fetch("http://127.0.0.1:8025/api/v1/shutdown", {
        method: "POST",
        headers: { "x-day10-shutdown-token": token },
        signal: AbortSignal.timeout(3_000),
      });
      if (shutdown.status !== 202) {
        await shutdown.body?.cancel();
        throw new Error(`Owned local mail-capture shutdown returned ${shutdown.status}`);
      }
      await shutdown.body?.cancel();
      await waitForMailCapture(false);
      restartMechanism = "authenticated-fallback-restart";
    } else if (provider.providerKind === "mailpit-v1.30.6") {
      const stopped = await runProcess(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", serviceScript, "StopMailCapture"],
        { log },
      );
      if (stopped.code !== 0) throw new Error("Tracked native Mailpit shutdown failed");
      await waitForMailCapture(false);
      restartMechanism = "tracked-native-restart";
    } else {
      throw new Error(`Unsupported Windows mail-capture provider ${provider.providerKind}`);
    }
    const started = await runProcess(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", serviceScript, "Start"],
      { log, env: { DAY10_NODE_EXECUTABLE: process.execPath } },
    );
    if (started.code !== 0) throw new Error("Mail capture restart failed");
  } else {
    const composeState = await runProcess(
      "docker",
      ["compose", "ps", "--status", "running", "--services"],
      { echo: false, log },
    );
    if (composeState.code !== 0 || !composeState.stdout.split(/\r?\n/u).includes("mailpit")) {
      throw new Error("The validated Mailpit provider is not the owned Compose service");
    }
    const restarted = await runProcess("docker", ["compose", "restart", "mailpit"], { log });
    if (restarted.code !== 0) throw new Error("Compose Mailpit restart failed");
    restartMechanism = "compose-volume-restart";
  }

  const restartedProvider = await waitForMailCapture(true);
  if (restartedProvider?.providerKind !== provider.providerKind) {
    throw new Error(
      `Mail capture provider changed across restart (${provider.providerKind} -> ${restartedProvider?.providerKind ?? "unknown"})`,
    );
  }
  await waitForMailCaptureMessage((message) => message?.ID === beforeRestart.ID);
  return {
    messageId: beforeRestart.ID,
    providerKind: provider.providerKind,
    restartMechanism,
    survivedRestart: true,
  };
}

async function resolveLocalMysqlAdminUrl() {
  if (process.env.DAY10_MYSQL_ADMIN_URL) {
    const explicit = new URL(process.env.DAY10_MYSQL_ADMIN_URL);
    if (
      explicit.protocol !== "mysql:" ||
      !new Set(["127.0.0.1", "localhost", "::1", "[::1]"]).has(explicit.hostname) ||
      Number(explicit.port || 3306) !== 3307 ||
      decodeURIComponent(explicit.pathname) !== "/mysql"
    ) {
      throw new Error("DAY10_MYSQL_ADMIN_URL must target only loopback:3307/mysql");
    }
  }
  const candidates = [
    process.env.DAY10_MYSQL_ADMIN_URL,
    "mysql://root@127.0.0.1:3307/mysql",
    "mysql://root:sunaar_root_local_only@127.0.0.1:3307/mysql",
  ].filter((value, index, values) => value && values.indexOf(value) === index);
  const mysql = await import("mysql2/promise");
  for (const candidate of candidates) {
    let connection;
    try {
      const parsed = new URL(candidate);
      if (
        parsed.protocol !== "mysql:" ||
        !new Set(["127.0.0.1", "localhost", "::1", "[::1]"]).has(parsed.hostname) ||
        Number(parsed.port || 3306) !== 3307 ||
        decodeURIComponent(parsed.pathname) !== "/mysql"
      ) {
        throw new Error("DAY10_MYSQL_ADMIN_URL must target only loopback:3307/mysql");
      }
      connection = await mysql.default.createConnection({
        host: parsed.hostname,
        port: Number(parsed.port),
        user: decodeURIComponent(parsed.username),
        password: decodeURIComponent(parsed.password),
        database: "mysql",
        connectTimeout: 1_500,
      });
      const [rows] = await connection.query(
        "SELECT VERSION() AS version, @@version_comment AS versionComment",
      );
      const first = Array.isArray(rows) ? rows[0] : null;
      const version = typeof first?.version === "string" ? first.version.trim() : "";
      const versionComment = typeof first?.versionComment === "string"
        ? first.versionComment.trim()
        : "";
      const vendorIdentity = `${version} ${versionComment}`;
      if (
        !/^8\.4\.\d+(?:[-+].*)?$/u.test(version) ||
        !/mysql/iu.test(versionComment) ||
        /mariadb|percona/iu.test(vendorIdentity)
      ) {
        throw new Error(
          `INCOMPATIBLE_MYSQL: expected Oracle MySQL 8.4.x, received ` +
          `${JSON.stringify({ version, versionComment })}`,
        );
      }
      mysqlVersionForGate = version;
      mysqlVersionCommentForGate = versionComment;
      return candidate;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("INCOMPATIBLE_MYSQL:")) {
        throw error;
      }
      // The next guarded local credential profile may be the selected runtime.
    } finally {
      await connection?.end().catch(() => undefined);
    }
  }
  return null;
}

async function ensureInfrastructure(log) {
  const before = {
    mysql: await tcpReachable(3307),
    mailpitSmtp: await tcpReachable(1025),
    mailpitHttp: await httpReachable("http://127.0.0.1:8025/api/v1/info"),
    mailCapture: await mailCaptureInfo(),
  };
  const ready = (state) =>
    state.mysql && state.mailpitSmtp && state.mailpitHttp && state.mailCapture?.valid === true;
  let bootstrap = "not-needed";
  if (!ready(before)) {
    if (process.platform === "win32") {
      bootstrap = "native-windows-fallback";
      const result = await runProcess(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "scripts", "day10-native-services.ps1"), "Start"],
        { log, env: { DAY10_NODE_EXECUTABLE: process.execPath } },
      );
      if (result.code !== 0) throw new Error("Native MySQL/Mailpit bootstrap failed");
    } else {
      bootstrap = "docker-compose";
      const result = await runProcess("docker", ["compose", "up", "-d", "mysql", "mailpit"], { log });
      if (result.code !== 0) throw new Error("Docker MySQL/Mailpit bootstrap failed");
    }
  }
  const deadline = Date.now() + 45_000;
  let after;
  do {
    if (interruptedSignal) throw new Error(`Verification interrupted by ${interruptedSignal}`);
    mysqlAdminUrlForGate = await resolveLocalMysqlAdminUrl();
    after = {
      mysql: Boolean(mysqlAdminUrlForGate) && await tcpReachable(3307),
      mailpitSmtp: await tcpReachable(1025),
      mailpitHttp: await httpReachable("http://127.0.0.1:8025/api/v1/info"),
      mailCapture: await mailCaptureInfo(),
    };
    if (ready(after)) break;
    await wait(350);
  } while (Date.now() < deadline);
  if (!ready(after)) {
    throw new Error(`Local infrastructure is not ready: ${JSON.stringify(after)}`);
  }
  const mailCapturePersistence = await proveMailCaptureRestartPersistence(after.mailCapture, log);
  mysqlAdminUrlForGate = await resolveLocalMysqlAdminUrl();
  after = {
    mysql: Boolean(mysqlAdminUrlForGate) && await tcpReachable(3307),
    mailpitSmtp: await tcpReachable(1025),
    mailpitHttp: await httpReachable("http://127.0.0.1:8025/api/v1/info"),
    mailCapture: await mailCaptureInfo({ restartDurabilityProven: true }),
  };
  if (!ready(after) || after.mailCapture?.persistent !== true) {
    throw new Error(`Local infrastructure lost persistence/readiness after restart: ${JSON.stringify(after)}`);
  }
  infrastructure = {
    before,
    after,
    bootstrap,
    mailCapturePersistence,
    lifecycle: "persistent local dependency; verifier never stops a service it did not exclusively own",
    mysqlAdminAuthentication: mysqlAdminUrlForGate ? "verified-and-redacted" : "unavailable",
    mysqlServer: {
      version: mysqlVersionForGate,
      versionComment: mysqlVersionCommentForGate,
      required: "Oracle MySQL 8.4.x",
    },
  };
  return { code: 0, stdout: JSON.stringify(infrastructure), stderr: "" };
}

const browserBackendEnvironment = Object.freeze({
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "4000",
  WORKER_HEALTH_PORT: "4001",
  STORE_DRIVER: "memory",
  CORS_ORIGINS: "http://127.0.0.1:3000,http://127.0.0.1:3001",
  MEDIA_ORIGIN: "http://127.0.0.1:3000",
  COOKIE_SECRET: "day10-browser-cookie-secret-32-characters",
  ADMIN_DATA_ENCRYPTION_KEY: "day10-browser-encryption-key-32-characters",
  INTERNAL_JOB_SECRET: "day10-browser-internal-secret-32-characters",
  ADMIN_BOOTSTRAP_PASSWORD: "Day10Browser!123",
  PAYMENT_DRIVER: "mock",
  SHIPPING_DRIVER: "mock",
  EMAIL_DRIVER: "memory",
  SHIPMENT_CREATION_ENABLED: "false",
  LOG_LEVEL: "info",
  SUNAAR_CLOSURE_SHUTDOWN_SECRET: closureShutdownSecret,
});

const browserServiceDefinitions = [
  {
    id: "storefront",
    url: "http://127.0.0.1:3000/",
    port: 3000,
    args: ["run", "start", "--", "-p", "3000", "-H", "127.0.0.1"],
  },
  {
    id: "admin",
    url: "http://127.0.0.1:3001/",
    port: 3001,
    args: ["run", "start", "--workspace", "@sunaar/admin", "--", "-H", "127.0.0.1"],
    env: { NEXT_PUBLIC_API_URL: "http://127.0.0.1:4000/v1" },
  },
  {
    id: "api",
    url: "http://127.0.0.1:4000/v1/health",
    port: 4000,
    args: ["run", "start", "--workspace", "@sunaar/api"],
    env: browserBackendEnvironment,
    identityUrl: "http://127.0.0.1:4000/v1/ready",
    identityKind: "json",
    shutdownUrl: "http://127.0.0.1:4000/__sunaar/closure/shutdown",
    gracefulShutdownRequired: true,
    requiredCompletionEvent: "api.shutdown.completed",
  },
  {
    id: "worker",
    url: "http://127.0.0.1:4001/ready",
    port: 4001,
    args: ["run", "worker", "--workspace", "@sunaar/api"],
    env: browserBackendEnvironment,
    identityUrl: "http://127.0.0.1:4001/ready",
    identityKind: "json",
    shutdownUrl: "http://127.0.0.1:4001/__sunaar/closure/shutdown",
    gracefulShutdownRequired: true,
    requiredCompletionEvent: "worker.shutdown.completed",
  },
];

async function startBrowserServices(log) {
  for (const definition of browserServiceDefinitions) {
    if (await tcpReachable(definition.port)) {
      throw new Error(
        `${definition.id} browser-test port ${definition.port} is already occupied; ` +
        "refusing to test an unowned or stale service",
      );
    }
  }
  for (const definition of browserServiceDefinitions) {
    const serviceLogPath = path.join(logsRoot, `service-${definition.id}.log`);
    const serviceLog = createWriteStream(serviceLogPath, { encoding: "utf8" });
    let serviceLogError = null;
    serviceLog.on("error", (error) => {
      serviceLogError = error;
    });
    const child = spawn(process.execPath, [npmCli, ...definition.args], {
      cwd: root,
      env: childEnvironment({
        ...(definition.env ?? {}),
        RELEASE_COMMIT: runtimeSpoofReleaseCommit,
        SUNAAR_BUILD_ID: runtimeSpoofBuildId,
        SUNAAR_EMBEDDED_RELEASE_COMMIT: runtimeSpoofReleaseCommit,
        SUNAAR_EMBEDDED_BUILD_ID: runtimeSpoofBuildId,
      }),
      windowsHide: true,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.pipe(serviceLog, { end: false });
    child.stderr.pipe(serviceLog, { end: false });
    const processClosePromise = new Promise((resolve) => {
      child.once("close", (code, signal) => resolve({ code, signal }));
    });
    const record = {
      id: definition.id,
      url: definition.url,
      port: definition.port,
      ownership: "verifier",
      status: "running",
      pid: child.pid,
      process: child,
      logStream: serviceLog,
      logError: () => serviceLogError,
      processClosePromise,
      log: path.relative(root, serviceLogPath).replaceAll(path.sep, "/"),
      shutdownUrl: definition.shutdownUrl ?? null,
      gracefulShutdownRequired: definition.gracefulShutdownRequired === true,
      requiredCompletionEvent: definition.requiredCompletionEvent ?? null,
    };
    services.push(record);
    child.once("exit", (code, signal) => {
      record.exitCode = code;
      record.exitSignal = signal;
      if (record.status === "running") record.status = "exited";
    });
    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline) {
      if (interruptedSignal) throw new Error(`Verification interrupted by ${interruptedSignal}`);
      if (childHasExited(child)) {
        throw new Error(
          `${definition.id} exited before readiness ` +
          `(exit ${child.exitCode ?? "null"}, signal ${child.signalCode ?? "null"})`,
        );
      }
      if (await httpReachable(definition.url, 2_000)) break;
      await wait(500);
    }
    if (!(await httpReachable(definition.url, 2_000))) {
      throw new Error(`${definition.id} did not become ready at ${definition.url}`);
    }
    const identityUrl = definition.identityUrl ?? `${definition.url}favicon.ico`;
    const identityResponse = await fetch(identityUrl, { signal: AbortSignal.timeout(10_000) });
    if (!identityResponse.ok) {
      throw new Error(`${definition.id} identity probe returned HTTP ${identityResponse.status}`);
    }
    const identity = definition.identityKind === "json"
      ? (await identityResponse.json())?.data
      : {
          releaseCommit: identityResponse.headers.get("x-sunaar-release-commit"),
          buildId: identityResponse.headers.get("x-sunaar-build-id"),
        };
    if (definition.identityKind !== "json") await identityResponse.arrayBuffer();
    const observedReleaseCommit = identity?.releaseCommit ?? null;
    const observedBuildId = identity?.buildId ?? null;
    if (
      !browserReleaseCommit ||
      !browserBuildId ||
      observedReleaseCommit !== browserReleaseCommit ||
      observedBuildId !== browserBuildId
    ) {
      throw new Error(
        `${definition.id} identity mismatch; expected commit/build ` +
        `${browserReleaseCommit}/${browserBuildId}, received ` +
        `${observedReleaseCommit}/${observedBuildId}`,
      );
    }
    record.releaseCommit = observedReleaseCommit;
    record.buildId = observedBuildId;
    record.runtimeIdentitySpoofRejected = true;
    log.write(
      `${definition.id} ready at ${definition.url} (pid ${child.pid}); ` +
      `commit ${observedReleaseCommit}; build ${observedBuildId}\n`,
    );
  }
  return {
    code: 0,
    stdout: JSON.stringify(
      services.map(({ id, url, ownership, pid, releaseCommit, buildId }) => ({
        id,
        url,
        ownership,
        pid: pid ?? null,
        releaseCommit: releaseCommit ?? null,
        buildId: buildId ?? null,
      })),
    ),
    stderr: "",
  };
}

async function probeRunningServiceIdentities(log, expectedIds) {
  const selected = services.filter(
    (service) => service.status === "running" && expectedIds.includes(service.id),
  );
  if (selected.length !== expectedIds.length) {
    throw new Error(
      `Identity postflight expected ${expectedIds.join(", ")}, found ` +
      selected.map((service) => service.id).join(", "),
    );
  }
  const verified = [];
  for (const service of selected) {
    const backendIdentity = service.id === "api" || service.id === "worker";
    const identityUrl = service.id === "api"
      ? "http://127.0.0.1:4000/v1/ready"
      : service.id === "worker"
        ? "http://127.0.0.1:4001/ready"
        : `${service.url}favicon.ico`;
    const response = await fetch(identityUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`${service.id} postflight returned HTTP ${response.status}`);
    const identity = backendIdentity
      ? (await response.json())?.data
      : {
          releaseCommit: response.headers.get("x-sunaar-release-commit"),
          buildId: response.headers.get("x-sunaar-build-id"),
        };
    if (!backendIdentity) await response.arrayBuffer();
    if (
      identity?.releaseCommit !== browserReleaseCommit ||
      identity?.buildId !== browserBuildId
    ) {
      throw new Error(
        `${service.id} postflight identity mismatch: ` +
        `${identity?.releaseCommit ?? null}/${identity?.buildId ?? null}`,
      );
    }
    verified.push({
      id: service.id,
      releaseCommit: identity.releaseCommit,
      buildId: identity.buildId,
    });
  }
  log.write(`${JSON.stringify({ verified }, null, 2)}\n`);
  return { code: 0, stdout: JSON.stringify({ verified }), stderr: "", summary: { verified } };
}

async function startProductionStorefront(log) {
  const definition = {
    id: "storefront-production",
    url: "http://127.0.0.1:3100/",
    port: 3100,
    args: ["run", "start", "--", "-p", "3100", "-H", "127.0.0.1"],
  };
  if (await tcpReachable(definition.port)) {
    throw new Error(
      "Production performance port 3100 is already occupied; refusing to benchmark an unowned or stale build",
    );
  }
  const serviceLogPath = path.join(logsRoot, "service-storefront-production.log");
  const serviceLog = createWriteStream(serviceLogPath, { encoding: "utf8" });
  let serviceLogError = null;
  serviceLog.on("error", (error) => {
    serviceLogError = error;
  });
  const child = spawn(process.execPath, [npmCli, ...definition.args], {
    cwd: root,
    env: childEnvironment({
      RELEASE_COMMIT: runtimeSpoofReleaseCommit,
      SUNAAR_BUILD_ID: runtimeSpoofBuildId,
      SUNAAR_EMBEDDED_RELEASE_COMMIT: runtimeSpoofReleaseCommit,
      SUNAAR_EMBEDDED_BUILD_ID: runtimeSpoofBuildId,
    }),
    windowsHide: true,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.pipe(serviceLog, { end: false });
  child.stderr.pipe(serviceLog, { end: false });
  const processClosePromise = new Promise((resolve) => {
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  const record = {
    id: definition.id,
    url: definition.url,
    port: definition.port,
    ownership: "verifier",
    status: "running",
    pid: child.pid,
    process: child,
    logStream: serviceLog,
    logError: () => serviceLogError,
    processClosePromise,
    log: path.relative(root, serviceLogPath).replaceAll(path.sep, "/"),
    profile: "production-build-performance",
  };
  services.push(record);
  child.once("exit", (code, signal) => {
    record.exitCode = code;
    record.exitSignal = signal;
    if (record.status === "running") record.status = "exited";
  });
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (interruptedSignal) throw new Error(`Verification interrupted by ${interruptedSignal}`);
    if (childHasExited(child)) {
      throw new Error(
        `Production storefront exited before readiness ` +
        `(exit ${child.exitCode ?? "null"}, signal ${child.signalCode ?? "null"})`,
      );
    }
    if (await httpReachable(definition.url, 2_000)) break;
    await wait(400);
  }
  if (!(await httpReachable(definition.url, 2_000))) {
    throw new Error(`Production storefront did not become ready at ${definition.url}`);
  }
  const identityResponse = await fetch(`${definition.url}favicon.ico`, {
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!identityResponse.ok) {
    throw new Error(`Production storefront identity probe returned HTTP ${identityResponse.status}`);
  }
  const observedReleaseCommit = identityResponse.headers.get("x-sunaar-release-commit");
  const observedBuildId = identityResponse.headers.get("x-sunaar-build-id");
  await identityResponse.arrayBuffer();
  if (
    !browserReleaseCommit ||
    !browserBuildId ||
    observedReleaseCommit !== browserReleaseCommit ||
    observedBuildId !== browserBuildId
  ) {
    throw new Error(
      "Production storefront identity mismatch; expected commit/build " +
      `${browserReleaseCommit}/${browserBuildId}, received ` +
      `${observedReleaseCommit}/${observedBuildId}`,
    );
  }
  record.releaseCommit = observedReleaseCommit;
  record.buildId = observedBuildId;
  record.runtimeIdentitySpoofRejected = true;
  const shellResponse = await fetch(definition.url, { signal: AbortSignal.timeout(10_000) });
  if (!shellResponse.ok) {
    throw new Error(`Production storefront shell returned HTTP ${shellResponse.status}`);
  }
  const shell = await shellResponse.text();
  const assetPaths = [
    ...new Set(
      [...shell.matchAll(/\b(?:src|href)=["']([^"']*(?:\/assets\/|\/_next\/static\/)[^"']+)["']/giu)].map(
        (match) => match[1],
      ),
    ),
  ];
  if (assetPaths.length === 0) {
    throw new Error("Production storefront shell referenced zero compiled assets");
  }
  for (const assetPath of assetPaths) {
    const assetUrl = new URL(assetPath, definition.url);
    const assetResponse = await fetch(assetUrl, { signal: AbortSignal.timeout(10_000) });
    if (!assetResponse.ok) {
      throw new Error(`Production asset probe failed: ${assetUrl.href} returned HTTP ${assetResponse.status}`);
    }
    // Drain each response so the production server completes its stream and
    // does not report a false "Premature close" error in closure evidence.
    await assetResponse.arrayBuffer();
  }
  log.write(
    `Owned production storefront ready at ${definition.url} (pid ${child.pid}); ` +
    `commit ${observedReleaseCommit}; build ${observedBuildId}; ` +
    `${assetPaths.length} compiled assets returned HTTP 2xx\n`,
  );
  return {
    code: 0,
    stdout: JSON.stringify({ id: definition.id, url: definition.url, pid: child.pid, assetCount: assetPaths.length }),
    stderr: "",
    summary: {
      id: definition.id,
      url: definition.url,
      pid: child.pid,
      ownership: "verifier",
      releaseCommit: observedReleaseCommit,
      buildId: observedBuildId,
      assetCount: assetPaths.length,
    },
  };
}

async function stopProcessTree(child) {
  if (childHasExited(child) || !child?.pid) {
    return {
      attempted: false,
      code: child?.exitCode ?? null,
      signal: child?.signalCode ?? null,
    };
  }
  if (process.platform === "win32") {
    const result = await runProcess("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
      echo: false,
    });
    return { attempted: true, code: result.code, signal: result.signal ?? null };
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
    return { attempted: true, code: 0, signal: "SIGTERM" };
  }
}

async function forceStopProcessTree(child) {
  if (!child?.pid) return { attempted: false, code: null, signal: null };
  if (process.platform === "win32") {
    const result = await runProcess("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
      echo: false,
    });
    return {
      attempted: true,
      code: result.code,
      signal: result.signal ?? null,
      method: "taskkill-tree-force",
    };
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === "ESRCH")) {
      try {
        child.kill("SIGKILL");
      } catch (fallbackError) {
        if (
          !(
            fallbackError &&
            typeof fallbackError === "object" &&
            "code" in fallbackError &&
            fallbackError.code === "ESRCH"
          )
        ) {
          throw fallbackError;
        }
      }
    }
  }
  return { attempted: true, code: 0, signal: "SIGKILL", method: "process-group-force" };
}

async function finishServiceLogStream(stream, serviceId, milliseconds) {
  if (stream.writableEnded || stream.destroyed) return;
  await new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      stream.off("finish", onFinish);
      stream.off("error", onError);
    };
    const onFinish = () => {
      cleanup();
      resolve();
    };
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`${serviceId} log stream did not flush within ${milliseconds} ms`));
    }, milliseconds);
    stream.once("finish", onFinish);
    stream.once("error", onError);
    stream.end();
  });
}

async function closeServiceLog(service) {
  if (!service.logStream) return;
  const stream = service.logStream;
  try {
    if (service.processClosePromise) {
      await withTimeout(
        service.processClosePromise,
        5_000,
        `${service.id} process stdio did not close within 5 seconds`,
      );
    }
    const priorError = service.logError?.();
    if (priorError) throw priorError;
    service.process?.stdout?.unpipe(stream);
    service.process?.stderr?.unpipe(stream);
    await finishServiceLogStream(stream, service.id, 5_000);
    const terminalError = service.logError?.();
    if (terminalError) throw terminalError;
  } catch (error) {
    service.process?.stdout?.unpipe(stream);
    service.process?.stderr?.unpipe(stream);
    // A descendant may keep inherited stdio handles open even after the npm
    // wrapper exits. Destroy the readable sources on this failed path so the
    // verifier cannot hang after recording the cleanup failure.
    service.process?.stdout?.destroy();
    service.process?.stderr?.destroy();
    let fallbackError = null;
    try {
      await finishServiceLogStream(stream, service.id, 1_000);
    } catch (drainError) {
      fallbackError = drainError;
    }
    if (!stream.destroyed) stream.destroy();
    if (fallbackError) {
      throw new AggregateError(
        [error, fallbackError],
        `${service.id} log stream could not be closed safely`,
      );
    }
    throw error;
  } finally {
    service.logStream = null;
  }
}

async function abandonConflictedServiceLog(service) {
  if (!service.logStream) return;
  const stream = service.logStream;
  service.logStream = null;
  service.process?.stdout?.unpipe(stream);
  service.process?.stderr?.unpipe(stream);
  service.process?.stdout?.destroy();
  service.process?.stderr?.destroy();
  if (!stream.writableEnded && !stream.destroyed) {
    stream.end();
    await Promise.race([new Promise((resolve) => stream.once("finish", resolve)), wait(1_000)]);
  }
  if (!stream.destroyed) stream.destroy();
}

async function requestGracefulServiceShutdown(service) {
  if (!service.gracefulShutdownRequired) return null;
  if (!service.shutdownUrl) {
    throw new Error(`${service.id} has no guarded graceful-shutdown control URL`);
  }
  const requestedAt = new Date().toISOString();
  const response = await fetch(service.shutdownUrl, {
    method: "POST",
    headers: { "x-sunaar-closure-secret": closureShutdownSecret },
    signal: AbortSignal.timeout(5_000),
  });
  const body = await response.text();
  if (response.status !== 202) {
    throw new Error(
      `${service.id} graceful shutdown returned HTTP ${response.status}: ${body.slice(0, 300)}`,
    );
  }
  return {
    requestedAt,
    method: "authenticated-loopback-control",
    status: response.status,
  };
}

async function stopOwnedServices({ includeProduction }) {
  const stopped = [];
  const conflicts = [];
  const gracefulFailures = [];
  const unexpectedExitFailures = [];
  for (const service of services.toReversed()) {
    if (
      service.ownership !== "verifier" ||
      (!includeProduction && service.id === "storefront-production") ||
      service.status === "stopped"
    ) {
      continue;
    }
    let graceful = null;
    let termination = {
      attempted: false,
      code: service.process?.exitCode ?? null,
      signal: service.process?.signalCode ?? null,
    };
    if (service.gracefulShutdownRequired) {
      try {
        graceful = await requestGracefulServiceShutdown(service);
      } catch (error) {
        gracefulFailures.push({
          id: service.id,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    } else {
      // Give browser clients time to close sockets and complete static streams
      // before an owned frontend process is terminated on Windows.
      await wait(1_500);
      if (childHasExited(service.process)) {
        unexpectedExitFailures.push({
          id: service.id,
          message:
            `owned frontend exited before verifier termination ` +
            `(exit ${service.process?.exitCode ?? "null"}, ` +
            `signal ${service.process?.signalCode ?? "null"})`,
        });
      } else {
        termination = await stopProcessTree(service.process);
        if (!termination.attempted) {
          unexpectedExitFailures.push({
            id: service.id,
            message: "owned frontend was not terminated by the verifier",
          });
        }
      }
    }
    const deadline = Date.now() + 15_000;
    let portOpen = service.port ? await tcpReachable(service.port) : false;
    let processRunning = !childHasExited(service.process);
    while ((portOpen || processRunning) && Date.now() < deadline) {
      await wait(200);
      portOpen = service.port ? await tcpReachable(service.port) : false;
      processRunning = !childHasExited(service.process);
    }
    if (portOpen || processRunning) {
      const priorTermination = termination;
      const emergencyTermination = await forceStopProcessTree(service.process);
      termination = {
        ...emergencyTermination,
        emergency: true,
        prior: priorTermination,
      };
      const emergencyFailure = {
        id: service.id,
        message:
          `${service.gracefulShutdownRequired ? "graceful shutdown" : "frontend termination"} ` +
          "exceeded 15 seconds; emergency tree termination was required",
      };
      if (service.gracefulShutdownRequired) gracefulFailures.push(emergencyFailure);
      else unexpectedExitFailures.push(emergencyFailure);
      const forcedDeadline = Date.now() + 10_000;
      while ((portOpen || processRunning) && Date.now() < forcedDeadline) {
        await wait(200);
        portOpen = service.port ? await tcpReachable(service.port) : false;
        processRunning = !childHasExited(service.process);
      }
    }
    if (portOpen || processRunning) {
      await abandonConflictedServiceLog(service);
      conflicts.push({
        id: service.id,
        port: service.port,
        pid: service.pid,
        termination,
        portOpen,
        processRunning,
      });
      continue;
    }
    await closeServiceLog(service);
    if (
      service.gracefulShutdownRequired &&
      (service.process?.exitCode !== 0 || service.process?.signalCode !== null)
    ) {
      gracefulFailures.push({
        id: service.id,
        message:
          `graceful process exit was ${service.process?.exitCode ?? "unknown"} ` +
          `(signal ${service.process?.signalCode ?? "none"}), expected exit 0 without a signal`,
      });
    }
    service.status = "stopped";
    service.stoppedAt = new Date().toISOString();
    service.gracefulShutdownPassed = service.gracefulShutdownRequired
      ? graceful !== null && service.process?.exitCode === 0 && !termination.attempted
      : null;
    stopped.push({
      id: service.id,
      port: service.port,
      pid: service.pid,
      termination,
      processExitCode: service.process?.exitCode ?? null,
      processExitSignal: service.process?.signalCode ?? null,
      portReleased: true,
      graceful,
      gracefulShutdownRequired: service.gracefulShutdownRequired,
      gracefulShutdownPassed: service.gracefulShutdownPassed,
    });
  }
  if (conflicts.length > 0) {
    throw new Error(`Verifier service cleanup failed: ${JSON.stringify(conflicts)}`);
  }
  if (gracefulFailures.length > 0) {
    throw new Error(
      `Verifier graceful-shutdown proof failed after emergency cleanup: ` +
      JSON.stringify(gracefulFailures),
    );
  }
  if (unexpectedExitFailures.length > 0) {
    throw new Error(
      `Verifier-owned frontend exit provenance failed: ${JSON.stringify(unexpectedExitFailures)}`,
    );
  }
  return stopped;
}

async function stopOwnedBrowserTestServices(log) {
  const stopped = await stopOwnedServices({ includeProduction: false });
  log.write(`${JSON.stringify({ stopped }, null, 2)}\n`);
  return { code: 0, stdout: JSON.stringify({ stopped }), stderr: "", summary: { stopped } };
}

async function stopOwnedBrowserServices() {
  return { stopped: await stopOwnedServices({ includeProduction: true }) };
}

async function secretScan() {
  const candidateFiles = await candidateSourceFiles();
  const findings = [];
  let scannedFiles = 0;
  for (const relative of candidateFiles) {
    const absolute = path.join(root, relative);
    let detail;
    try {
      detail = await stat(absolute);
    } catch {
      continue;
    }
    if (!detail.isFile() || detail.size > 2_000_000) continue;
    let source;
    try {
      source = await readFile(absolute, "utf8");
    } catch {
      continue;
    }
    if (source.includes("\u0000")) continue;
    scannedFiles += 1;
    for (const pattern of highConfidenceSecretPatterns) {
      if (pattern.expression.test(source)) findings.push({ file: relative.replaceAll(path.sep, "/"), type: pattern.name });
    }
  }
  if (findings.length > 0) throw new Error(`High-confidence secret scan findings: ${JSON.stringify(findings)}`);
  return {
    scannedFiles,
    findingCount: 0,
    patterns: highConfidenceSecretPatterns.map(({ name }) => name),
  };
}

async function listEvidenceFiles(absoluteDirectory) {
  const files = [];
  const visit = async (directory) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(absolute);
      else if (entry.isFile()) files.push(absolute);
    }
  };
  await visit(absoluteDirectory);
  return files;
}

async function evidenceSecretScan({ pendingReport = null } = {}) {
  const files = await listEvidenceFiles(runRoot);
  const findings = [];
  let scannedFiles = 0;
  let scannedBytes = 0;
  let binaryFiles = 0;
  for (const absolute of files) {
    const detail = await stat(absolute);
    if (detail.size > 50_000_000) {
      throw new Error(
        `Runtime evidence file exceeds the auditable 50 MB ceiling: ` +
        path.relative(root, absolute).replaceAll(path.sep, "/"),
      );
    }
    const bytes = await readFile(absolute);
    if (bytes.includes(0)) {
      binaryFiles += 1;
      continue;
    }
    const source = bytes.toString("utf8");
    scannedFiles += 1;
    scannedBytes += bytes.length;
    for (const pattern of highConfidenceSecretPatterns) {
      if (pattern.expression.test(source)) {
        findings.push({
          file: path.relative(root, absolute).replaceAll(path.sep, "/"),
          type: pattern.name,
        });
      }
    }
  }
  if (pendingReport !== null) {
    if (typeof pendingReport !== "string") {
      throw new Error("Pending terminal report must be serialized text before secret scanning");
    }
    scannedFiles += 1;
    scannedBytes += Buffer.byteLength(pendingReport);
    for (const pattern of highConfidenceSecretPatterns) {
      if (pattern.expression.test(pendingReport)) {
        findings.push({ file: "<pending-terminal-verification.json>", type: pattern.name });
      }
    }
  }
  if (findings.length > 0) {
    throw new Error(`High-confidence runtime-evidence secret findings: ${JSON.stringify(findings)}`);
  }
  return {
    scannedFiles,
    scannedBytes,
    binaryFiles,
    pendingTerminalReportScanned: pendingReport !== null,
    findingCount: 0,
    patterns: highConfidenceSecretPatterns.map(({ name }) => name),
  };
}

async function scanClosedServiceLogs() {
  const findings = [];
  const verified = [];
  for (const service of services) {
    if (service.logStream) {
      throw new Error(`${service.id} log stream was still open during terminal validation`);
    }
    if (!service.log) throw new Error(`${service.id} has no retained service log`);
    const absolute = path.join(root, service.log);
    const bytes = await readFile(absolute);
    const text = bytes.toString("utf8");
    if (service.requiredCompletionEvent && !text.includes(service.requiredCompletionEvent)) {
      findings.push({
        service: service.id,
        log: service.log,
        line: null,
        excerpt: `missing required completion event ${service.requiredCompletionEvent}`,
      });
    }
    for (const [index, line] of normaliseLog(text).split("\n").entries()) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let parsed = null;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        // Non-JSON output from Next/Vinext is checked by the text patterns below.
      }
      const structuredError =
        parsed &&
        typeof parsed === "object" &&
        (parsed.level === "error" ||
          parsed.level === "fatal" ||
          (Number.isFinite(parsed.level) && Number(parsed.level) >= 50));
      const textError =
        /(?:\b(?:uncaught|unhandled|fatal)\b|\bpremature close\b|static file stream error|^\s*error\b|\berror:|\b(?:type|reference|range|syntax|uri|aggregate|eval)error\s*:|\bexception\s*:|\bERR_[A-Z0-9_]+\b)/iu.test(
          trimmed,
        );
      if (structuredError || textError) {
        findings.push({
          service: service.id,
          log: service.log,
          line: index + 1,
          excerpt: trimmed.slice(0, 500),
        });
      }
    }
    verified.push({
      service: service.id,
      log: service.log,
      bytes: bytes.length,
      sha256: sha256(bytes),
    });
  }
  if (findings.length > 0) {
    throw new Error(`Unexpected service-log errors: ${JSON.stringify(findings.slice(0, 20))}`);
  }
  return { verified, findingCount: 0 };
}

async function candidateSourceFingerprint() {
  const files = await candidateSourceFiles();
  const hash = createHash("sha256");
  for (const relative of files) {
    const absolute = path.join(root, relative);
    let detail;
    try {
      detail = await stat(absolute);
    } catch {
      continue;
    }
    if (!detail.isFile()) continue;
    hash.update(relative.replaceAll(path.sep, "/"));
    hash.update("\0");
    hash.update(sha256(await readFile(absolute)));
    hash.update("\0");
  }
  return { fileCount: files.length, sha256: hash.digest("hex") };
}

async function candidateSourceFiles() {
  const listed = await runProcess(
    "git",
    ["ls-files", "-co", "--exclude-standard", "-z"],
    { echo: false },
  );
  if (listed.code !== 0) throw new Error("Unable to enumerate candidate source files");
  return [
    ...new Set(
      listed.stdout
        .split("\0")
        .filter(Boolean)
        .filter((relative) => !isGeneratedEvidence(relative)),
    ),
  ].sort();
}

async function sourceWhitespaceCheck() {
  const diff = await runProcess("git", ["diff", "--check", "HEAD", "--"], { echo: false });
  if (diff.code !== 0) {
    throw new Error(`Tracked/staged candidate whitespace check failed:\n${diff.stdout}${diff.stderr}`);
  }
  const files = await candidateSourceFiles();
  const violations = [];
  let scannedFiles = 0;
  for (const relative of files) {
    const absolute = path.join(root, relative);
    let detail;
    try {
      detail = await stat(absolute);
    } catch {
      continue;
    }
    if (!detail.isFile() || detail.size > 2_000_000) continue;
    const bytes = await readFile(absolute);
    if (bytes.includes(0)) continue;
    const source = bytes.toString("utf8");
    scannedFiles += 1;
    for (const [index, rawLine] of source.split("\n").entries()) {
      const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
      if (/[ \t]+$/u.test(line)) {
        violations.push({ file: relative.replaceAll(path.sep, "/"), line: index + 1, type: "trailing-whitespace" });
      }
      if (/^ +\t/u.test(line)) {
        violations.push({ file: relative.replaceAll(path.sep, "/"), line: index + 1, type: "space-before-tab" });
      }
      if (/^(?:<{7}|={7}|>{7})(?: |$)/u.test(line)) {
        violations.push({ file: relative.replaceAll(path.sep, "/"), line: index + 1, type: "conflict-marker" });
      }
    }
  }
  if (violations.length > 0) {
    throw new Error(`Candidate source integrity violations: ${JSON.stringify(violations.slice(0, 50))}`);
  }
  return { scannedFiles, violationCount: 0, trackedAndStagedDiffChecked: true };
}

async function collectGitState() {
  const commit = await git(["rev-parse", "HEAD"]);
  const branch = await git(["branch", "--show-current"], { optional: true });
  const worktreeStatus = await git(["status", "--porcelain=v1", "--untracked-files=all"]);
  const trackedStatus = await git(["status", "--porcelain=v1", "--untracked-files=no"]);
  const diff = await git(["diff", "--binary", "HEAD"], { optional: true });
  const untrackedRaw = await runProcess(
    "git",
    ["ls-files", "--others", "--exclude-standard", "-z"],
    { echo: false },
  );
  if (untrackedRaw.code !== 0) throw new Error("Unable to enumerate untracked files");
  const untrackedFiles = untrackedRaw.stdout.split("\0").filter(Boolean).sort();
  const partitioned = partitionCandidateFiles(untrackedFiles);
  const digestFiles = async (files) => {
    const digest = createHash("sha256");
    for (const relative of files) {
      const bytes = await readFile(path.join(root, relative));
      digest.update(relative.replaceAll(path.sep, "/"));
      digest.update("\0");
      digest.update(sha256(bytes));
      digest.update("\0");
    }
    return digest.digest("hex");
  };
  const sourceStatus = [
    trackedStatus,
    ...partitioned.source.map((relative) => `?? ${relative.replaceAll(path.sep, "/")}`),
  ]
    .filter(Boolean)
    .join("\n");
  const sourceFingerprint = await candidateSourceFingerprint();
  return {
    commit,
    shortCommit: commit.slice(0, 12),
    branch: branch || "detached",
    dirty: sourceStatus.length > 0,
    worktreeDirty: worktreeStatus.length > 0,
    changedPathCount: sourceStatus ? sourceStatus.split(/\r?\n/u).length : 0,
    worktreeChangedPathCount: worktreeStatus
      ? worktreeStatus.split(/\r?\n/u).length
      : 0,
    statusSha256: sha256(sourceStatus),
    worktreeStatusSha256: sha256(worktreeStatus),
    trackedDiffSha256: sha256(diff),
    untrackedFileCount: untrackedFiles.length,
    untrackedSourceFileCount: partitioned.source.length,
    generatedEvidenceFileCount: partitioned.generatedEvidence.length,
    untrackedContentSha256: await digestFiles(partitioned.source),
    generatedEvidenceContentSha256: await digestFiles(partitioned.generatedEvidence),
    sourceFingerprint,
  };
}

async function readFreshJson(relative, gate) {
  const absolute = path.join(root, relative);
  const detail = await stat(absolute);
  const gateStartedMs = new Date(gate.startedAt).getTime();
  if (detail.mtimeMs < gateStartedMs) {
    throw new Error(
      `${relative} is stale: modified ${new Date(detail.mtimeMs).toISOString()} ` +
      `before gate ${gate.startedAt}`,
    );
  }
  const bytes = await readFile(absolute);
  return {
    data: JSON.parse(bytes.toString("utf8")),
    artifact: {
      path: relative,
      modifiedAt: new Date(detail.mtimeMs).toISOString(),
      sha256: sha256(bytes),
    },
  };
}

async function assertVisualEvidence(manifest, gate) {
  if (
    manifest.issueCount !== 0 ||
    !Array.isArray(manifest.issues) ||
    manifest.issues.length !== 0 ||
    !Array.isArray(manifest.captures)
  ) {
    throw new Error("Screenshot manifest does not declare an exact zero-issue capture set");
  }
  if (manifest.captures.length !== expectedVisualCaptures.length) {
    throw new Error(
      `Screenshot capture cardinality drifted: expected ${expectedVisualCaptures.length}, ` +
      `received ${manifest.captures.length}`,
    );
  }
  const actualById = new Map();
  for (const capture of manifest.captures) {
    if (typeof capture?.id !== "string" || actualById.has(capture.id)) {
      throw new Error(`Screenshot manifest contains a missing/duplicate capture id: ${capture?.id}`);
    }
    actualById.set(capture.id, capture);
  }
  const { default: sharp } = await import("sharp");
  const gateStartedMs = new Date(gate.startedAt).getTime();
  const verified = [];
  for (const expected of expectedVisualCaptures) {
    const actual = actualById.get(expected.id);
    if (!actual) throw new Error(`Screenshot manifest is missing ${expected.id}`);
    if (
      actual.url !== expected.url ||
      actual.file !== expected.file ||
      JSON.stringify(actual.viewport) !== JSON.stringify(expected.viewport) ||
      !Array.isArray(actual.issues) ||
      actual.issues.length !== 0
    ) {
      throw new Error(
        `Screenshot contract drifted for ${expected.id}: ${JSON.stringify(actual)}`,
      );
    }
    const absolute = path.join(root, expected.file);
    const detail = await stat(absolute);
    if (!detail.isFile() || detail.size === 0 || detail.mtimeMs < gateStartedMs) {
      throw new Error(`${expected.file} is missing, empty, or stale`);
    }
    const bytes = await readFile(absolute);
    const metadata = await sharp(bytes).metadata();
    if (
      metadata.format !== "jpeg" ||
      metadata.width !== expected.viewport.width ||
      metadata.height !== expected.viewport.height
    ) {
      throw new Error(
        `${expected.file} dimensions/format drifted: ${JSON.stringify({
          format: metadata.format,
          width: metadata.width,
          height: metadata.height,
        })}`,
      );
    }
    verified.push({
      id: expected.id,
      file: expected.file,
      width: metadata.width,
      height: metadata.height,
      sha256: sha256(bytes),
    });
  }
  if (actualById.size !== expectedVisualCaptures.length) {
    throw new Error("Screenshot manifest contains an unexpected capture id");
  }
  return verified;
}

function assertPerformanceEvidence(performance) {
  if (
    performance.schemaVersion !== expectedPerformanceContract.schemaVersion ||
    performance.profile !== expectedPerformanceContract.profile ||
    JSON.stringify(performance.thresholds) !==
      JSON.stringify(expectedPerformanceContract.thresholds) ||
    performance.runsPerRoute !== expectedPerformanceContract.runsPerRoute ||
    JSON.stringify(performance.methodology) !==
      JSON.stringify(expectedPerformanceContract.methodology) ||
    !Array.isArray(performance.routes) ||
    performance.routes.length !== expectedPerformanceContract.routes.length
  ) {
    throw new Error(`Performance contract drifted: ${JSON.stringify(performance)}`);
  }
  const median = (values) => {
    const ordered = [...values].sort((left, right) => left - right);
    return ordered[Math.floor(ordered.length / 2)];
  };
  const verifiedRoutes = [];
  for (const [routeIndex, expectedRoute] of expectedPerformanceContract.routes.entries()) {
    const route = performance.routes[routeIndex];
    if (
      route?.id !== expectedRoute.id ||
      route.path !== expectedRoute.path ||
      route.target !== expectedRoute.target ||
      route.interaction !== expectedRoute.interaction ||
      !Array.isArray(route.runs) ||
      route.runs.length !== expectedPerformanceContract.runsPerRoute
    ) {
      throw new Error(
        `Performance route contract drifted for ${expectedRoute.id}: ${JSON.stringify(route)}`,
      );
    }
    for (const [runIndex, run] of route.runs.entries()) {
      const valid =
        run?.run === runIndex + 1 &&
        Number.isFinite(run.lcp) && run.lcp > 0 &&
        Number.isFinite(run.cls) && run.cls >= 0 &&
        Number.isFinite(run.inp) && run.inp >= 0 &&
        Number.isFinite(run.interactions) && run.interactions > 0 &&
        Number.isFinite(run.elapsedMs) && run.elapsedMs > 0 &&
        run.observerError === null;
      if (!valid) {
        throw new Error(
          `Performance route ${expectedRoute.id} run ${runIndex + 1} is incomplete: ${JSON.stringify(run)}`,
        );
      }
    }
    const medians = {
      lcp: median(route.runs.map((run) => run.lcp)),
      cls: median(route.runs.map((run) => run.cls)),
      inp: median(route.runs.map((run) => run.inp)),
    };
    const gates = {
      lcp: medians.lcp <= expectedPerformanceContract.thresholds.lcp,
      cls: medians.cls <= expectedPerformanceContract.thresholds.cls,
      inp: medians.inp <= expectedPerformanceContract.thresholds.inp,
    };
    if (
      JSON.stringify(route.medians) !== JSON.stringify(medians) ||
      JSON.stringify(route.gates) !== JSON.stringify(gates) ||
      route.passed !== Object.values(gates).every(Boolean) ||
      !route.passed
    ) {
      throw new Error(
        `Performance route ${expectedRoute.id} failed independent recomputation: ${JSON.stringify({ medians, gates })}`,
      );
    }
    verifiedRoutes.push({ id: route.id, medians, gates });
  }
  const expectedSummary = {
    routes: expectedPerformanceContract.routes.length,
    totalRuns:
      expectedPerformanceContract.routes.length * expectedPerformanceContract.runsPerRoute,
    passedRoutes: expectedPerformanceContract.routes.length,
  };
  if (
    JSON.stringify(performance.summary) !== JSON.stringify(expectedSummary) ||
    performance.passed !== true
  ) {
    throw new Error(
      `Performance matrix summary failed independent recomputation: ${JSON.stringify(expectedSummary)}`,
    );
  }
  return {
    routes: verifiedRoutes,
    runsPerRoute: expectedPerformanceContract.runsPerRoute,
    totalRuns: expectedSummary.totalRuns,
    thresholds: expectedPerformanceContract.thresholds,
  };
}

async function assertCatalogueMediaEvidence(evidence, gate) {
  if (
    JSON.stringify(evidence.galleryStates) !== JSON.stringify(expectedGalleryStates) ||
    !evidence.contactSheets ||
    !evidence.outputs
  ) {
    throw new Error(`Catalogue gallery-state contract drifted: ${JSON.stringify(evidence)}`);
  }
  const { default: sharp } = await import("sharp");
  const gateStartedMs = new Date(gate.startedAt).getTime();
  const verified = {};
  for (const [key, expected] of Object.entries(expectedCatalogueContactSheets)) {
    const actual = evidence.contactSheets[key];
    if (
      !actual ||
      evidence.outputs[key] !== expected.path ||
      actual.path !== expected.path ||
      actual.width !== expected.width ||
      actual.height !== expected.height ||
      actual.columns !== expected.columns ||
      actual.tileCount !== expected.tileCount ||
      !/^[a-f0-9]{64}$/u.test(actual.sha256)
    ) {
      throw new Error(`Catalogue contact-sheet contract drifted for ${key}: ${JSON.stringify(actual)}`);
    }
    const absolute = path.join(root, expected.path);
    const detail = await stat(absolute);
    if (!detail.isFile() || detail.size === 0 || detail.mtimeMs < gateStartedMs) {
      throw new Error(`${expected.path} is missing, empty, or stale`);
    }
    const bytes = await readFile(absolute);
    const metadata = await sharp(bytes).metadata();
    if (
      metadata.format !== "webp" ||
      metadata.width !== expected.width ||
      metadata.height !== expected.height ||
      sha256(bytes) !== actual.sha256
    ) {
      throw new Error(
        `Catalogue contact-sheet bytes drifted for ${key}: ${JSON.stringify({
          format: metadata.format,
          width: metadata.width,
          height: metadata.height,
          sha256: sha256(bytes),
        })}`,
      );
    }
    verified[key] = actual;
  }
  if (verified.productCards.sha256 === verified.productDetails.sha256) {
    throw new Error("Product-detail and product-card contact sheets must be byte-distinct");
  }
  return { contactSheets: verified, galleryStates: expectedGalleryStates };
}

async function assertNoUncontrolledEnvFiles() {
  const bases = ["", "apps/admin", "apps/api", "packages/database"];
  const names = [
    ".env",
    ".env.local",
    ".env.development",
    ".env.development.local",
    ".env.test",
    ".env.test.local",
    ".env.production",
    ".env.production.local",
  ];
  const found = [];
  for (const base of bases) {
    for (const name of names) {
      const relative = base ? `${base}/${name}` : name;
      try {
        if ((await stat(path.join(root, relative))).isFile()) found.push(relative);
      } catch (error) {
        if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) {
          throw error;
        }
      }
    }
  }
  if (found.length > 0) {
    throw new Error(
      `Uncontrolled ignored environment files would alter the candidate build: ${found.join(", ")}`,
    );
  }
  return { checkedPaths: bases.length * names.length, found: [] };
}

async function cleanRoomInstallProof(gitState) {
  if (!cleanRoomRequested) return { requested: false, verified: false };
  if (gitState.dirty) {
    throw new Error(
      "DAY10_CLEAN_ROOM=1 requires no tracked or untracked source changes; " +
        "verifier-owned generated evidence is recorded separately",
    );
  }
  const provenanceVariable = process.env.DAY10_CLEAN_ROOM_PROVENANCE;
  if (!provenanceVariable) {
    throw new Error(
      "DAY10_CLEAN_ROOM=1 requires verifier-owned provenance from `npm run verify:day10:clean-room`",
    );
  }
  const provenancePath = path.resolve(provenanceVariable);
  const provenanceBytes = await readFile(provenancePath);
  const provenance = JSON.parse(provenanceBytes.toString("utf8"));
  if (provenance?.schemaVersion !== 1 || provenance?.preparedBy !== "scripts/run-day10-clean-room.mjs") {
    throw new Error("Clean-room provenance has an unsupported schema or producer");
  }
  const comparablePath = (value) => {
    const resolved = path.resolve(String(value));
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  if (comparablePath(provenance.cloneRoot) !== comparablePath(root)) {
    throw new Error("Clean-room provenance cloneRoot does not identify the running repository");
  }
  if (comparablePath(provenance.sourceRoot) === comparablePath(root)) {
    throw new Error("Clean-room provenance must identify a separate clone directory");
  }
  if (provenance.commit !== gitState.commit) {
    throw new Error("Clean-room provenance commit does not match the running candidate");
  }
  const origin = await git(["remote", "get-url", "origin"]);
  if (comparablePath(origin) !== comparablePath(provenance.sourceRoot)) {
    throw new Error("Clean-room clone origin does not match the recorded source repository");
  }
  const gitMetadata = await stat(path.join(root, ".git"));
  if (!gitMetadata.isDirectory() && !gitMetadata.isFile()) {
    throw new Error("Clean-room repository has no usable Git metadata");
  }

  const validatePreparationStep = async (name, expectedCommand) => {
    const step = provenance[name];
    if (
      !step ||
      step.command !== expectedCommand ||
      step.exitCode !== 0 ||
      !step.startedAt ||
      !step.completedAt ||
      !step.logPath ||
      !step.logSha256
    ) {
      throw new Error(`Clean-room provenance has no successful ${name} record`);
    }
    const stepStarted = new Date(step.startedAt).getTime();
    const stepCompleted = new Date(step.completedAt).getTime();
    if (
      !Number.isFinite(stepStarted) ||
      !Number.isFinite(stepCompleted) ||
      stepCompleted < stepStarted ||
      stepCompleted > startedAt.getTime()
    ) {
      throw new Error(`Clean-room ${name} timestamps are invalid or newer than verification`);
    }
    const logPath = path.resolve(step.logPath);
    const logBytes = await readFile(logPath);
    if (sha256(logBytes) !== step.logSha256) {
      throw new Error(`Clean-room ${name} log hash does not match provenance`);
    }
    return { step, logPath };
  };
  const cloneProof = await validatePreparationStep(
    "clone",
    "git clone --no-hardlinks --no-checkout <source> <clone>",
  );
  const checkoutProof = await validatePreparationStep(
    "checkout",
    "git checkout --detach <commit>",
  );
  if (
    new Date(checkoutProof.step.startedAt).getTime() <
    new Date(cloneProof.step.completedAt).getTime()
  ) {
    throw new Error("Clean-room checkout began before the clone completed");
  }

  const lockPath = path.join(root, "package-lock.json");
  const installedLockPath = path.join(root, "node_modules", ".package-lock.json");
  const [lockBytes, installedLockBytes, lockStat, installedLockStat] = await Promise.all([
    readFile(lockPath),
    readFile(installedLockPath),
    stat(lockPath),
    stat(installedLockPath),
  ]);
  if (sha256(lockBytes) !== provenance.packageLockSha256) {
    throw new Error("Clean-room package-lock hash does not match provenance");
  }
  const npmCi = provenance.npmCi;
  if (
    !npmCi ||
    npmCi.command !== "npm ci" ||
    npmCi.exitCode !== 0 ||
    !npmCi.startedAt ||
    !npmCi.completedAt ||
    !npmCi.logPath ||
    !npmCi.logSha256
  ) {
    throw new Error("Clean-room provenance does not contain a successful npm ci record");
  }
  const npmCiStarted = new Date(npmCi.startedAt).getTime();
  const npmCiCompleted = new Date(npmCi.completedAt).getTime();
  if (
    !Number.isFinite(npmCiStarted) ||
    !Number.isFinite(npmCiCompleted) ||
    npmCiCompleted < npmCiStarted ||
    npmCiCompleted > startedAt.getTime()
  ) {
    throw new Error("Clean-room npm ci timestamps are invalid or newer than verification");
  }
  if (npmCiStarted < new Date(checkoutProof.step.completedAt).getTime()) {
    throw new Error("Clean-room npm ci began before checkout completed");
  }
  if (installedLockStat.mtimeMs < npmCiStarted || installedLockStat.mtimeMs < lockStat.mtimeMs) {
    throw new Error("Clean-room installed lock predates checkout or recorded npm ci");
  }
  const npmCiLogPath = path.resolve(npmCi.logPath);
  const npmCiLogBytes = await readFile(npmCiLogPath);
  if (sha256(npmCiLogBytes) !== npmCi.logSha256) {
    throw new Error("Clean-room npm ci log hash does not match provenance");
  }

  const proof = {
    requested: true,
    verified: true,
    method: "verifier-owned-separate-clone-and-npm-ci",
    gitCleanAtStart: true,
    cloneRoot: path.resolve(provenance.cloneRoot),
    sourceRoot: path.resolve(provenance.sourceRoot),
    checkoutCommit: provenance.commit,
    packageLockSha256: sha256(lockBytes),
    installedLockSha256: sha256(installedLockBytes),
    installedAfterCheckoutLock: true,
    npmCi: {
      command: npmCi.command,
      startedAt: npmCi.startedAt,
      completedAt: npmCi.completedAt,
      exitCode: npmCi.exitCode,
      logSha256: npmCi.logSha256,
    },
    preparation: {
      clone: {
        command: cloneProof.step.command,
        startedAt: cloneProof.step.startedAt,
        completedAt: cloneProof.step.completedAt,
        logSha256: cloneProof.step.logSha256,
      },
      checkout: {
        command: checkoutProof.step.command,
        startedAt: checkoutProof.step.startedAt,
        completedAt: checkoutProof.step.completedAt,
        logSha256: checkoutProof.step.logSha256,
      },
    },
  };
  Object.defineProperty(proof, "sourceEvidence", {
    enumerable: false,
    value: {
      provenancePath,
      cloneLogPath: cloneProof.logPath,
      checkoutLogPath: checkoutProof.logPath,
      npmCiLogPath,
    },
  });
  return proof;
}

async function materializeCleanRoomEvidence(cleanRoom) {
  if (!cleanRoom.verified || !cleanRoom.sourceEvidence) return;
  const sources = [
    [cleanRoom.sourceEvidence.provenancePath, "clean-room-provenance.json"],
    [cleanRoom.sourceEvidence.cloneLogPath, "clean-room-clone.log"],
    [cleanRoom.sourceEvidence.checkoutLogPath, "clean-room-checkout.log"],
    [cleanRoom.sourceEvidence.npmCiLogPath, "clean-room-npm-ci.log"],
  ];
  const evidence = [];
  for (const [source, name] of sources) {
    const destination = path.join(runRoot, name);
    await copyFile(source, destination);
    const bytes = await readFile(destination);
    evidence.push({
      path: path.relative(root, destination).replaceAll(path.sep, "/"),
      sha256: sha256(bytes),
    });
  }
  cleanRoom.evidence = evidence;
}

async function inspectTerminalCommit(directory, reportBytes, report) {
  const absolute = path.join(directory, "terminal-commit.json");
  const relative = path.relative(root, absolute).replaceAll(path.sep, "/");
  if (report.status !== "passed") {
    return { required: false, valid: null, path: relative, reason: "report-not-passed" };
  }
  let bytes;
  try {
    bytes = await readFile(absolute);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return { required: true, valid: false, path: relative, reason: "missing-terminal-commit" };
    }
    throw error;
  }
  let commit;
  try {
    commit = JSON.parse(bytes.toString("utf8"));
  } catch {
    return {
      required: true,
      valid: false,
      path: relative,
      sha256: sha256(bytes),
      reason: "unreadable-terminal-commit",
    };
  }
  const expectedReportSha256 = sha256(reportBytes);
  const valid =
    commit?.schemaVersion === 1 &&
    commit?.gate === "sunaar-day10" &&
    commit?.status === "committed" &&
    commit?.report === "verification.json" &&
    commit?.reportSha256 === expectedReportSha256 &&
    commit?.startedAt === report.startedAt &&
    commit?.completedAt === report.completedAt;
  return {
    required: true,
    valid,
    path: relative,
    sha256: sha256(bytes),
    reportSha256: expectedReportSha256,
    reason: valid ? null : "terminal-commit-mismatch",
  };
}

async function latestFullPredecessor() {
  const runsDirectory = path.join(root, "docs", "evidence", "day10", "runs");
  let entries;
  try {
    entries = await readdir(runsDirectory, { withFileTypes: true });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
  const candidates = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const directory = path.join(runsDirectory, entry.name);
    const absolute = path.join(runsDirectory, entry.name, "verification.json");
    let bytes;
    try {
      bytes = await readFile(absolute);
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        const detail = await stat(directory);
        if (detail.mtimeMs < startedAt.getTime()) {
          candidates.push({
            absolute,
            report: {
              mode: "full",
              status: "malformed",
              startedAt: new Date(detail.mtimeMs).toISOString(),
              completedAt: null,
              malformedReason: "missing-verification-report",
            },
            startedAtMs: detail.mtimeMs,
            sha256: null,
          });
        }
        continue;
      }
      throw error;
    }
    let report;
    try {
      report = JSON.parse(bytes.toString("utf8"));
    } catch {
      const detail = await stat(absolute);
      if (detail.mtimeMs < startedAt.getTime()) {
        candidates.push({
          absolute,
          report: {
            mode: "full",
            status: "malformed",
            startedAt: new Date(detail.mtimeMs).toISOString(),
            completedAt: null,
            malformedReason: "unreadable-verification-report",
          },
          startedAtMs: detail.mtimeMs,
          sha256: sha256(bytes),
        });
      }
      continue;
    }
    const startedAtMs = new Date(report.startedAt).getTime();
    if (!Number.isFinite(startedAtMs)) {
      const detail = await stat(absolute);
      if (detail.mtimeMs < startedAt.getTime()) {
        candidates.push({
          absolute,
          report: {
            mode: "full",
            status: "malformed",
            startedAt: new Date(detail.mtimeMs).toISOString(),
            completedAt: null,
            malformedReason: "invalid-start-time",
          },
          startedAtMs: detail.mtimeMs,
          sha256: sha256(bytes),
        });
      }
    } else if (report.mode === "full" && startedAtMs < startedAt.getTime()) {
      const terminalCommit = await inspectTerminalCommit(directory, bytes, report);
      const cleanRoomImportCommit = await inspectCleanRoomImportCommit({
        repositoryRoot: root,
        runDirectory: directory,
        report,
        reportBytes: bytes,
        terminalCommit,
      });
      candidates.push({
        absolute,
        report,
        startedAtMs,
        sha256: sha256(bytes),
        terminalCommit,
        cleanRoomImportCommit,
      });
    }
  }
  // Select the latest attempt, not merely the latest completed pass. A failed,
  // interrupted, or abruptly terminated full attempt therefore resets the
  // sequence instead of letting an older green report bypass it.
  candidates.sort((left, right) => right.startedAtMs - left.startedAtMs);
  return candidates[0] ?? null;
}

async function writeReport(report) {
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  const atomicWrite = async (destination) => {
    await mkdir(path.dirname(destination), { recursive: true });
    const temporary = `${destination}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(temporary, serialized, "utf8");
    await rename(temporary, destination);
  };
  if (terminalCommitPath) {
    await unlink(terminalCommitPath).catch((error) => {
      if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) {
        throw error;
      }
    });
  }
  await atomicWrite(reportPath);
  await atomicWrite(latestPath);
}

async function commitTerminalReport() {
  if (!reportPath || !latestPath || !terminalCommitPath) {
    throw new Error("Terminal report paths are unavailable");
  }
  if (interruptedSignal || !successfulResult) {
    throw new Error("Terminal commit is forbidden for an interrupted or unsuccessful run");
  }
  const [reportBytes, latestBytes, terminalRepositoryState] = await Promise.all([
    readFile(reportPath),
    readFile(latestPath),
    collectGitState(),
  ]);
  if (sha256(reportBytes) !== sha256(latestBytes)) {
    throw new Error("Per-run and latest verification reports differ at terminal commit");
  }
  const report = JSON.parse(reportBytes.toString("utf8"));
  if (report.status !== "passed" || report.cleanup?.status !== "passed") {
    throw new Error("Only a terminal passed report with passed cleanup can be committed");
  }
  const terminalCandidateStable =
    terminalRepositoryState.commit === report.repository?.commit &&
    terminalRepositoryState.sourceFingerprint?.sha256 ===
      report.repository?.sourceFingerprint?.sha256;
  if (!terminalCandidateStable) {
    throw new Error("Candidate source changed before the terminal commit sentinel was published");
  }
  const commit = {
    schemaVersion: 1,
    gate: "sunaar-day10",
    status: "committed",
    report: "verification.json",
    reportSha256: sha256(reportBytes),
    latestSha256: sha256(latestBytes),
    startedAt: report.startedAt,
    completedAt: report.completedAt,
    committedAt: new Date().toISOString(),
    repository: {
      commit: terminalRepositoryState.commit,
      sourceFingerprintSha256: terminalRepositoryState.sourceFingerprint.sha256,
    },
  };
  const temporary = `${terminalCommitPath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(commit, null, 2)}\n`, "utf8");
  await rename(temporary, terminalCommitPath);
  return {
    path: path.relative(root, terminalCommitPath).replaceAll(path.sep, "/"),
    reportSha256: commit.reportSha256,
    committedAt: commit.committedAt,
  };
}

async function main() {
  runRoot = path.join(root, "docs", "evidence", "day10", "runs", `${timestamp}-attempt`);
  logsRoot = path.join(runRoot, "logs");
  reportPath = path.join(runRoot, "verification.json");
  latestPath = path.join(root, "docs", "evidence", "day10", "verification-latest.json");
  terminalCommitPath = path.join(runRoot, "terminal-commit.json");
  await mkdir(logsRoot, { recursive: true });
  // Persist the attempt before any tool/env/Git preflight. A failed or killed
  // preflight therefore resets the two-pass sequence instead of disappearing.
  await writeReport({
    schemaVersion: 1,
    gate: "sunaar-day10",
    mode,
    requestedMode: requestedMode ?? null,
    invocationValidationErrors,
    status: "starting",
    automatedTwoRunQualified: false,
    automatedCandidatePassed: false,
    finalClosureEligible: false,
    startedAt: startedAt.toISOString(),
    evidencePath: path.relative(root, reportPath).replaceAll(path.sep, "/"),
  });
  // Scan only after the current attempt is durably present. Its identical
  // startedAt timestamp excludes it, while any earlier malformed attempt
  // remains a fail-closed predecessor candidate.
  const predecessorRecord = await latestFullPredecessor();
  if (invocationValidationErrors.length > 0) {
    throw new Error(`Invalid Day-10 verifier invocation: ${invocationValidationErrors.join("; ")}`);
  }
  const tools = await preflight();
  const environmentFileProof = await assertNoUncontrolledEnvFiles();
  const gitState = await collectGitState();
  const cleanRoom = await cleanRoomInstallProof(gitState);
  browserReleaseCommit = gitState.commit;
  browserBuildId = gitState.sourceFingerprint.sha256;
  const predecessorPath = predecessorRecord?.absolute ?? null;
  const predecessor = predecessorRecord?.report ?? null;
  const predecessorWasCleanRoom =
    predecessor?.runEnvironment?.cleanRoom?.verified === true;
  const predecessorImportQualified =
    !predecessorWasCleanRoom ||
    predecessorRecord?.cleanRoomImportCommit?.valid === true;
  const predecessorQualified = Boolean(
    isFull &&
    predecessor?.mode === "full" &&
    predecessor?.status === "passed" &&
    predecessor?.cleanup?.status === "passed" &&
    predecessorRecord?.terminalCommit?.valid === true &&
    predecessorImportQualified &&
    predecessor?.repository?.commit === gitState.commit &&
    predecessor?.repository?.sourceFingerprint?.sha256 === gitState.sourceFingerprint.sha256 &&
    new Date(predecessor.completedAt).getTime() < startedAt.getTime(),
  );
  const cleanRoomCovered = Boolean(
    cleanRoom.verified ||
      (predecessorWasCleanRoom &&
        predecessorRecord?.cleanRoomImportCommit?.valid === true),
  );
  automatedTwoRunQualified = isFull && predecessorQualified && cleanRoomCovered;
  await materializeCleanRoomEvidence(cleanRoom);

  const report = {
    schemaVersion: 1,
    gate: "sunaar-day10",
    mode,
    requestedMode: requestedMode ?? null,
    invocationValidationErrors,
    status: "running",
    automatedTwoRunQualified: false,
    automatedCandidatePassed: false,
    finalClosureEligible: false,
    physicalIphoneProof: {
      required: true,
      verifiedByThisCommand: false,
      status: "manual-user-acceptance-required",
      note: "Playwright WebKit is automation coverage, not physical iPhone Safari proof.",
    },
    startedAt: startedAt.toISOString(),
    repository: gitState,
    runEnvironment: {
      cleanRoom,
      uncontrolledEnvironmentFiles: environmentFileProof,
    },
    consecutiveFullRuns: {
      required: 2,
      currentRunOrdinal: predecessorQualified ? 2 : 1,
      predecessorQualified,
      selection: "latest-chronological-full-attempt",
      latestAttemptEvidence: predecessorRecord
        ? {
            path: predecessorPath,
            reportSha256: predecessorRecord.sha256,
            terminalCommit: predecessorRecord.terminalCommit ?? null,
            cleanRoomImportCommit: predecessorRecord.cleanRoomImportCommit ?? null,
            status: predecessor.status,
            startedAt: predecessor.startedAt,
            completedAt: predecessor.completedAt ?? null,
          }
        : null,
      predecessorEvidence: predecessorQualified
        ? {
            path: predecessorPath,
            reportSha256: predecessorRecord.sha256,
            terminalCommit: predecessorRecord.terminalCommit,
            cleanRoomImportCommit: predecessorRecord.cleanRoomImportCommit,
            completedAt: predecessor.completedAt,
            commit: predecessor.repository.commit,
            buildId: predecessor.repository.sourceFingerprint.sha256,
            cleanRoom: predecessor.runEnvironment?.cleanRoom?.verified === true,
          }
        : null,
      cleanRoomCovered,
      satisfiedPendingCurrentRun: automatedTwoRunQualified,
    },
    tools: {
      ...tools,
      platform: process.platform,
      architecture: process.arch,
      osRelease: os.release(),
      cpuCount: os.cpus().length,
    },
    infrastructure: null,
    browserServices: [],
    gates: captured,
    totals: null,
    evidencePath: path.relative(root, reportPath).replaceAll(path.sep, "/"),
  };
  await writeReport(report);

  const tapAfter = (id) => async (result) => tapCounts(`${result.stdout}\n${result.stderr}`, id);
  const staticGates = [
    { id: "environment", label: "canonical environment contract", args: ["run", "verify:environment"] },
    {
      id: "vinext-runtime",
      label: "pinned production static-stream disconnect guard",
      args: ["run", "verify:vinext-runtime"],
    },
    {
      id: "diff-check",
      label: "tracked, staged and untracked candidate source integrity",
      display: "git diff HEAD --check plus binary-safe candidate scan",
      custom: async (log) => {
        const summary = await sourceWhitespaceCheck();
        log.write(`${JSON.stringify(summary, null, 2)}\n`);
        return { code: 0, stdout: JSON.stringify(summary), stderr: "", summary };
      },
      after: async (result) => result.summary,
    },
    {
      id: "secret-scan",
      label: "candidate-source high-confidence secret scan",
      display: "internal tracked and untracked candidate-file secret scan",
      custom: async (log) => {
        const summary = await secretScan();
        log.write(`${JSON.stringify(summary, null, 2)}\n`);
        return { code: 0, stdout: JSON.stringify(summary), stderr: "", summary };
      },
      after: async (result) => result.summary,
    },
    { id: "lint", label: "zero-warning lint", args: ["run", "lint"] },
    {
      id: "build",
      label: "contracts, database, storefront, admin and API builds",
      args: ["run", "build:all"],
      env: {
        RELEASE_COMMIT: browserReleaseCommit,
        SUNAAR_BUILD_ID: browserBuildId,
        NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:3000",
        NEXT_PUBLIC_API_URL: "http://127.0.0.1:4000/v1",
      },
    },
    { id: "typecheck", label: "all TypeScript projects", args: ["run", "typecheck"] },
    { id: "contracts", label: "contract/OpenAPI/RBAC tests", args: ["run", "test:contracts"], after: tapAfter("contracts") },
    { id: "database", label: "database schema and seed-plan tests", args: ["run", "test:database"], after: tapAfter("database") },
    { id: "api", label: "API domain/security/provider/worker tests", args: ["run", "test:api"], after: tapAfter("api") },
    {
      id: "compiled-processes",
      label: "compiled API and worker readiness, build identity and graceful shutdown",
      args: ["run", "test:compiled-processes", "--workspace", "@sunaar/api"],
      after: tapAfter("compiled-processes"),
    },
    {
      id: "storefront",
      label: "rendered storefront route tests",
      args: ["run", "test:storefront"],
      env: {
        RELEASE_COMMIT: browserReleaseCommit,
        SUNAAR_BUILD_ID: browserBuildId,
        NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:3000",
      },
      after: tapAfter("storefront"),
    },
    {
      id: "mail-capture-harness",
      label: "policy-safe local SMTP capture persistence and Mailpit API compatibility",
      args: ["run", "test:mail-capture"],
      after: tapAfter("mail-capture-harness"),
    },
    {
      id: "closure-harness",
      label: "generated-evidence partition and clean-room import-commit regressions",
      args: ["run", "test:closure-harness"],
      after: tapAfter("closure-harness"),
    },
    {
      id: "catalogue-media",
      label: "catalogue, media mapping and contact sheets",
      args: ["run", "evidence:catalogue"],
      after: async (_result, gate) => {
        const { data: evidence, artifact } = await readFreshJson(
          "docs/evidence/day10/generated/catalogue-media-report.json",
          gate,
        );
        const catalogueEvidence = await assertCatalogueMediaEvidence(evidence, gate);
        return {
          counts: evidence.counts,
          catalogueSourceSha256: evidence.catalogueSourceSha256,
          ...catalogueEvidence,
          artifact,
        };
      },
    },
    {
      id: "dependency-audit",
      label: "complete npm dependency audit",
      args: ["audit", "--audit-level=low", "--json"],
      after: async (result) => {
        const audit = JSON.parse(result.stdout);
        const vulnerabilities = audit.metadata?.vulnerabilities ?? {};
        if (Object.values(vulnerabilities).some((count) => Number(count) > 0)) {
          throw new Error(`npm audit reported vulnerabilities: ${JSON.stringify(vulnerabilities)}`);
        }
        return { vulnerabilities, dependencies: audit.metadata?.dependencies ?? null };
      },
    },
  ];

  if (isFull) {
    staticGates.unshift({
      id: "browser-engine-preflight",
      label: "required Chromium, Firefox and WebKit executable launch proof",
      display: "launch and close every required Playwright engine",
      custom: verifyBrowserEngineLaunches,
      after: async (result) => result.summary,
    });
  }

  for (const gate of staticGates) {
    await runGate(gate);
    await writeReport(report);
  }

  if (isFull) {
    await runGate({
      id: "local-infrastructure",
      label: "guarded MySQL 8.4 and disclosed Mailpit-compatible inbox readiness",
      display: "guarded local infrastructure readiness",
      custom: ensureInfrastructure,
      after: async () => infrastructure,
    });
    report.infrastructure = infrastructure;
    await writeReport(report);

    await runGate({
      id: "mysql",
      label: "clean/repeat migration, double seed, repository races and backup/restore",
      args: ["run", "verify:mysql"],
      env: { DAY10_MYSQL_ADMIN_URL: mysqlAdminUrlForGate },
      after: tapAfter("mysql"),
    });
    await writeReport(report);
    await runGate({
      id: "mailpit",
      label: "real local SMTP notification rendering through the active capture provider",
      args: ["run", "test:mailpit"],
      after: tapAfter("mailpit"),
    });
    await writeReport(report);
  }

  await runGate({
    id: "browser-services",
    label: "storefront, admin, compiled API and compiled worker readiness",
    display: "managed browser-test service readiness",
    custom: startBrowserServices,
    after: async () => ({ services: browserServiceSnapshot() }),
  });
  report.browserServices = browserServiceSnapshot();
  await writeReport(report);

  const playwrightArgs = isFull
    ? ["run", "test:e2e:day10"]
    : ["run", "test:e2e:day10:smoke"];
  await runGate({
    id: isFull ? "browser-matrix" : "browser-smoke",
    label: isFull ? "complete Playwright browser/device matrix" : "explicit quick-mode Chromium smoke",
    args: playwrightArgs,
    env: {
      DAY10_BROWSER_SERVICES_MANAGED: "1",
      PLAYWRIGHT_STOREFRONT_URL: "http://127.0.0.1:3000",
      PLAYWRIGHT_ADMIN_URL: "http://127.0.0.1:3001",
      PLAYWRIGHT_API_URL: "http://127.0.0.1:4000",
    },
    after: async (_result, gate) => {
      const { data: browserReport, artifact } = await readFreshJson(
        "docs/evidence/day10/playwright-report/results.json",
        gate,
      );
      const counts = playwrightCounts(browserReport);
      if (counts.total === 0) throw new Error("Playwright emitted zero test results");
      if (counts.failed > 0 || counts.flaky > 0) {
        throw new Error(`Playwright result is not stable: ${JSON.stringify(counts)}`);
      }
      if (counts.total !== counts.passed + counts.failed + counts.skipped + counts.flaky) {
        throw new Error(`Playwright totals are inconsistent: ${JSON.stringify(counts)}`);
      }
      const coverage = assertPlaywrightCoverage(counts);
      delete counts.testManifestByProject;
      return { ...counts, coverage, artifact };
    },
  });
  await writeReport(report);

  if (!isFull) {
    await runGate({
      id: "browser-services-postflight",
      label: "browser-test services remain live on the exact candidate after smoke",
      display: "storefront/admin/API/worker identity postflight",
      custom: (log) => probeRunningServiceIdentities(log, ["storefront", "admin", "api", "worker"]),
      after: async (result) => result.summary,
    });
    report.browserServices = browserServiceSnapshot();
    await writeReport(report);
  }

  if (isFull) {
    await runGate({
      id: "visual-evidence",
      label: "desktop/mobile/tablet/admin screenshot evidence",
      args: ["run", "evidence:capture"],
      env: {
        PLAYWRIGHT_STOREFRONT_URL: "http://127.0.0.1:3000",
        PLAYWRIGHT_ADMIN_URL: "http://127.0.0.1:3001",
      },
      after: async (_result, gate) => {
        const { data: manifest, artifact } = await readFreshJson(
          "docs/evidence/day10/screenshots/manifest.json",
          gate,
        );
        const verified = await assertVisualEvidence(manifest, gate);
        return {
          captures: verified.length,
          issueCount: 0,
          verified,
          artifact,
        };
      },
    });
    await writeReport(report);
    await runGate({
      id: "browser-services-postflight",
      label: "browser-test services remain live on the exact candidate after matrix and capture",
      display: "storefront/admin/API/worker identity postflight",
      custom: (log) => probeRunningServiceIdentities(log, ["storefront", "admin", "api", "worker"]),
      after: async (result) => result.summary,
    });
    report.browserServices = browserServiceSnapshot();
    await writeReport(report);
    await runGate({
      id: "browser-services-shutdown",
      label: "verifier-owned browser services stopped before production benchmarking",
      display: "managed browser service shutdown and port release",
      custom: stopOwnedBrowserTestServices,
      after: async (result) => result.summary,
    });
    report.browserServices = browserServiceSnapshot();
    await writeReport(report);
    await runGate({
      id: "production-fresh-build",
      label: "fresh storefront production build after browser-service shutdown",
      args: ["run", "build"],
      env: {
        RELEASE_COMMIT: browserReleaseCommit,
        SUNAAR_BUILD_ID: browserBuildId,
        NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:3100",
      },
    });
    await writeReport(report);
    await runGate({
      id: "production-performance-service",
      label: "owned production-build storefront for performance",
      display: "npm run start -- -p 3100 -H 127.0.0.1",
      custom: startProductionStorefront,
      after: async (result) => result.summary,
    });
    report.browserServices = browserServiceSnapshot();
    await writeReport(report);
    await runGate({
      id: "performance",
      label: "production-build four-route median-of-three mobile LCP/CLS/INP gate",
      args: ["run", "evidence:performance"],
      env: { PLAYWRIGHT_STOREFRONT_URL: "http://127.0.0.1:3100" },
      after: async (_result, gate) => {
        const { data: performance, artifact } = await readFreshJson(
          "docs/evidence/day10/generated/mobile-performance.json",
          gate,
        );
        const independentlyVerified = assertPerformanceEvidence(performance);
        return {
          profile: performance.profile,
          routes: independentlyVerified.routes,
          runsPerRoute: independentlyVerified.runsPerRoute,
          totalRuns: independentlyVerified.totalRuns,
          thresholds: independentlyVerified.thresholds,
          artifact,
        };
      },
    });
    await writeReport(report);
    await runGate({
      id: "production-service-postflight",
      label: "performance storefront remains live on the exact candidate after measurement",
      display: "production storefront identity postflight",
      custom: (log) => probeRunningServiceIdentities(log, ["storefront-production"]),
      after: async (result) => result.summary,
    });
    report.browserServices = browserServiceSnapshot();
    await writeReport(report);
  }

  await runGate({
    id: "evidence-secret-scan",
    label: "generated run logs and evidence contain no high-confidence secrets",
    display: "internal current-run evidence secret scan",
    custom: async (log) => {
      const summary = await evidenceSecretScan();
      log.write(`${JSON.stringify(summary, null, 2)}\n`);
      return { code: 0, stdout: JSON.stringify(summary), stderr: "", summary };
    },
    after: async (result) => result.summary,
  });
  await writeReport(report);

  await runGate({
    id: "candidate-stability",
    label: "candidate source remained unchanged during verification",
    display: "Git commit and candidate source fingerprint stability",
    custom: async (log) => {
      const completedState = await collectGitState();
      report.repositoryAtCompletion = completedState;
      const stable =
        completedState.commit === report.repository.commit &&
        completedState.sourceFingerprint.sha256 === report.repository.sourceFingerprint.sha256;
      const summary = {
        stable,
        commit: completedState.commit,
        sourceFingerprint: completedState.sourceFingerprint,
      };
      log.write(`${JSON.stringify(summary, null, 2)}\n`);
      if (!stable) {
        throw new Error("Candidate source changed while Day-10 verification was running; rerun from a frozen candidate");
      }
      return { code: 0, stdout: JSON.stringify(summary), stderr: "", summary };
    },
    after: async (result) => result.summary,
  });
  await writeReport(report);

  const testSummaries = captured
    .filter((gate) => gate.summary && Number.isInteger(gate.summary.total))
    .map((gate) => ({ gate: gate.id, ...gate.summary }));
  const testTotals = testSummaries.reduce(
    (sum, item) => ({
      total: sum.total + item.total,
      passed: sum.passed + item.passed,
      failed: sum.failed + item.failed,
      skipped: sum.skipped + item.skipped,
      flaky: sum.flaky + (item.flaky ?? 0),
      todo: sum.todo + (item.todo ?? 0),
    }),
    { total: 0, passed: 0, failed: 0, skipped: 0, flaky: 0, todo: 0 },
  );
  report.status = "awaiting-cleanup";
  report.automatedCandidatePassed = false;
  report.finalClosureEligible = false;
  report.totals = {
    gates: { total: captured.length, passed: captured.filter((gate) => gate.status === "passed").length, failed: 0 },
    tests: testTotals,
    byTestGate: testSummaries,
    note: isFull
      ? automatedTwoRunQualified
        ? "This is the second consecutive full pass and clean-room coverage is present. Physical iPhone acceptance remains manual."
        : "This full run passed, but two consecutive full passes with clean-room coverage are still required. Physical iPhone acceptance remains manual."
      : "Explicit quick mode passed; MySQL/Mailpit/full browser/evidence/performance closure gates were not run.",
  };
  await writeReport(report);
  if (interruptedSignal) throw new Error(`Verification interrupted by ${interruptedSignal}`);
  successfulResult = {
    ok: true,
    mode,
    automatedTwoRunQualified,
    automatedCandidatePassed: false,
    finalClosureEligible: false,
    gates: report.totals.gates,
    tests: report.totals.tests,
    evidence: report.evidencePath,
    physicalIphoneProof: "manual-user-acceptance-required",
  };
}

function browserServiceSnapshot() {
  return services.map(({
    id,
    url,
    port,
    ownership,
    pid,
    log,
    profile,
    status,
    stoppedAt,
    releaseCommit,
    buildId,
    runtimeIdentitySpoofRejected,
    gracefulShutdownRequired,
    gracefulShutdownPassed,
    exitCode,
    exitSignal,
  }) => ({
    id,
    url,
    port: port ?? null,
    ownership,
    pid: pid ?? null,
    log: log ?? null,
    profile: profile ?? null,
    status: status ?? null,
    stoppedAt: stoppedAt ?? null,
    releaseCommit: releaseCommit ?? null,
    buildId: buildId ?? null,
    runtimeIdentitySpoofRejected: runtimeIdentitySpoofRejected ?? null,
    gracefulShutdownRequired: gracefulShutdownRequired ?? false,
    gracefulShutdownPassed: gracefulShutdownPassed ?? null,
    exitCode: exitCode ?? null,
    exitSignal: exitSignal ?? null,
  }));
}

async function handleFailure(error) {
  if (!reportPath) throw error;
  const existing = JSON.parse(await readFile(reportPath, "utf8"));
  existing.status = interruptedSignal ? "interrupted" : "failed";
  existing.automatedCandidatePassed = false;
  existing.finalClosureEligible = false;
  existing.completedAt = new Date().toISOString();
  existing.durationMs = new Date(existing.completedAt).getTime() - startedAt.getTime();
  existing.infrastructure = infrastructure;
  existing.browserServices = browserServiceSnapshot();
  existing.repositoryAtFailure = await collectGitState().catch((stateError) => ({
    unavailable: true,
    message: stateError instanceof Error ? stateError.message : String(stateError),
  }));
  existing.failure = {
    signal: interruptedSignal,
    message: error instanceof Error ? error.message : String(error),
  };
  existing.gates = captured;
  existing.totals = {
    gates: {
      total: captured.length,
      passed: captured.filter((gate) => gate.status === "passed").length,
      failed: captured.filter((gate) => gate.status === "failed").length,
    },
  };
  await writeReport(existing);
}

async function persistCleanupEvidence(cleanup, error = null) {
  if (!reportPath) return;
  const existing = JSON.parse(await readFile(reportPath, "utf8"));
  existing.browserServices = browserServiceSnapshot();
  if (error) {
    existing.cleanup = {
      status: "failed",
      message: error instanceof Error ? error.message : String(error),
    };
    existing.status = "failed";
    existing.automatedTwoRunQualified = false;
    existing.automatedCandidatePassed = false;
    existing.finalClosureEligible = false;
    existing.cleanupFailure = error instanceof Error ? error.message : String(error);
    existing.completedAt = new Date().toISOString();
    existing.durationMs = new Date(existing.completedAt).getTime() - startedAt.getTime();
  } else if (interruptedSignal) {
    existing.cleanup = { status: "passed", ...cleanup };
    existing.status = "interrupted";
    existing.automatedTwoRunQualified = false;
    existing.automatedCandidatePassed = false;
    existing.finalClosureEligible = false;
    existing.interruption = { signal: interruptedSignal, signalCount: receivedSignalCount };
    existing.completedAt = new Date().toISOString();
    existing.durationMs = new Date(existing.completedAt).getTime() - startedAt.getTime();
  } else if (successfulResult) {
    const serviceLogValidation = await scanClosedServiceLogs();
    existing.cleanup = {
      status: "passed",
      ...cleanup,
      serviceLogValidation,
    };
    existing.status = "passed";
    existing.automatedTwoRunQualified = automatedTwoRunQualified;
    existing.automatedCandidatePassed = false;
    existing.consecutiveFullRuns.currentRunPassed = isFull;
    existing.consecutiveFullRuns.satisfied = automatedTwoRunQualified;
    existing.completedAt = new Date().toISOString();
    existing.durationMs = new Date(existing.completedAt).getTime() - startedAt.getTime();
    const pendingTerminalReport = `${JSON.stringify(existing, null, 2)}\n`;
    existing.cleanup.terminalEvidenceSecretScan = await evidenceSecretScan({
      pendingReport: pendingTerminalReport,
    });
    const terminalRepositoryState = await collectGitState();
    const terminalCandidateStable =
      terminalRepositoryState.commit === existing.repository?.commit &&
      terminalRepositoryState.sourceFingerprint?.sha256 ===
        existing.repository?.sourceFingerprint?.sha256;
    existing.cleanup.terminalCandidateStability = {
      stable: terminalCandidateStable,
      commit: terminalRepositoryState.commit,
      sourceFingerprint: terminalRepositoryState.sourceFingerprint,
      checkedAt: new Date().toISOString(),
    };
    if (!terminalCandidateStable) {
      throw new Error(
        "Candidate source changed after the main stability gate or during cleanup; " +
        "terminal pass publication is forbidden",
      );
    }
  } else {
    existing.cleanup = { status: "passed", ...cleanup };
  }
  await writeReport(existing);
}

const verifierSignalHandlers = new Map();
const restoreDefaultVerifierSignalHandling = () => {
  for (const [signal, handler] of verifierSignalHandlers) process.off(signal, handler);
};

for (const signal of ["SIGINT", "SIGTERM"]) {
  const handler = () => {
    if (terminalPublicationComplete) return;
    receivedSignalCount += 1;
    interruptedSignal = signal;
    successfulResult = null;
    process.exitCode = 1;
    process.stderr.write(
      `Verification received ${signal} (signal ${receivedSignalCount}); cleaning owned processes\n`,
    );
    for (const child of [...activeCommandChildren]) {
      const stop = receivedSignalCount > 1 ? forceStopProcessTree : stopProcessTree;
      void stop(child).catch((error) => {
        process.stderr.write(
          `Unable to stop interrupted command tree ${child.pid ?? "unknown"}: ` +
          `${error instanceof Error ? error.message : String(error)}\n`,
        );
      });
    }
  };
  verifierSignalHandlers.set(signal, handler);
  process.on(signal, handler);
}

try {
  await main();
} catch (error) {
  await handleFailure(error).catch((reportError) => {
    process.stderr.write(`Unable to write failure evidence: ${reportError instanceof Error ? reportError.stack : String(reportError)}\n`);
  });
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
} finally {
  try {
    const cleanup = await stopOwnedBrowserServices();
    await persistCleanupEvidence(cleanup);
    // Give an already-queued signal one event-loop turn to revoke success
    // before the final commit sentinel is created.
    await new Promise((resolve) => setImmediate(resolve));
    if (interruptedSignal) {
      // A signal may arrive after main's last gate or while evidence is being
      // persisted. Re-write the terminal state after cleanup so it can never
      // publish a green report or success summary.
      successfulResult = null;
      await persistCleanupEvidence(cleanup);
      restoreDefaultVerifierSignalHandling();
      process.stderr.write(`Verification interrupted by ${interruptedSignal}\n`);
      process.exitCode = 1;
    } else if (successfulResult) {
      const terminalCommit = await commitTerminalReport();
      successfulResult.terminalCommit = terminalCommit;
      // Signals through this turn still invalidate the report and remove the
      // sentinel via writeReport(). After the synchronous boundary below,
      // terminal publication is complete and late signals are ignored.
      await new Promise((resolve) => setImmediate(resolve));
      if (interruptedSignal) {
        successfulResult = null;
        await persistCleanupEvidence(cleanup);
        restoreDefaultVerifierSignalHandling();
        process.stderr.write(`Verification interrupted by ${interruptedSignal}\n`);
        process.exitCode = 1;
      } else {
        terminalPublicationComplete = true;
        process.stdout.write(`\n${JSON.stringify(successfulResult, null, 2)}\n`);
      }
    } else {
      restoreDefaultVerifierSignalHandling();
    }
  } catch (cleanupError) {
    successfulResult = null;
    await persistCleanupEvidence(null, cleanupError).catch((reportError) => {
      process.stderr.write(
        `Unable to write cleanup failure evidence: ${reportError instanceof Error ? reportError.stack : String(reportError)}\n`,
      );
    });
    process.stderr.write(
      `${cleanupError instanceof Error ? cleanupError.stack : String(cleanupError)}\n`,
    );
    process.exitCode = 1;
    restoreDefaultVerifierSignalHandling();
  }
}
