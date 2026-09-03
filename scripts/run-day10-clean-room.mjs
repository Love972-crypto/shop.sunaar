import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  statfs,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import {
  assertSafeEvidencePath,
  buildEvidenceManifest,
  evidenceManifestSha256,
  expectedCleanRoomImportRoots,
  expectedCleanRoomSharedRoots,
  finalizeCleanRoomImportCommit,
  isGeneratedDay10Evidence as isGeneratedEvidence,
  parseNullDelimitedGitPaths,
  prepareCleanRoomImportCommit,
  remapEvidenceArtifacts,
  verifyEvidenceManifest,
} from "./day10-evidence-contract.mjs";

const sourceRoot = path.resolve(import.meta.dirname, "..");
const npmCli = process.env.npm_execpath;
const runtimeBase = path.resolve(
  process.env.DAY10_CLEAN_ROOM_ROOT ?? path.join(sourceRoot, "..", "sunaar-day10-clean-room"),
);
const toolchainRoot = path.resolve(
  process.env.DAY10_TOOLCHAIN_ROOT ?? path.join(sourceRoot, "..", "sunaar-day10-toolchains"),
);
const sharedRuntimeRoot = path.resolve(
  process.env.DAY10_RUNTIME_ROOT ?? path.join(sourceRoot, "..", "sunaar-day10-runtime"),
);
const minimumCleanRoomFreeBytes = 3n * 1024n * 1024n * 1024n;
const wrapperStartedAt = new Date().toISOString();
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const comparablePath = (value) =>
  process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);

let cloneRoot;
let evidenceRoot;
let terminalEvidencePath;
let activeChild;
let finalPayload;
let terminalError;
let terminalComplete = false;
let pendingImportCommit;

const lifecycle = {
  phase: "initializing",
  interrupted: false,
  firstSignal: null,
  signals: [],
  childCleanup: [],
  asynchronousErrors: [],
  storagePreflight: null,
};

class InterruptedError extends Error {
  constructor() {
    super(`Clean-room verification interrupted by ${lifecycle.firstSignal ?? "signal"}`);
    this.name = "InterruptedError";
    this.code = "DAY10_CLEAN_ROOM_INTERRUPTED";
  }
}

const assertNotInterrupted = () => {
  if (lifecycle.interrupted) throw new InterruptedError();
};

const delay = (milliseconds) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, milliseconds);
    timer.unref?.();
  });

const forceKillTree = async (context, reason) => {
  if (!context || context.exited || !context.child.pid) return;
  if (context.forcePromise) return context.forcePromise;

  context.forcePromise = (async () => {
    const record = {
      command: context.command,
      pid: context.child.pid,
      reason,
      requestedAt: new Date().toISOString(),
      method: process.platform === "win32" ? "taskkill /PID /T /F" : "SIGKILL process group",
      ok: false,
    };
    try {
      if (process.platform === "win32") {
        const stdout = [];
        const stderr = [];
        const killer = spawn(
          "taskkill.exe",
          ["/PID", String(context.child.pid), "/T", "/F"],
          {
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"],
          },
        );
        killer.stdout.on("data", (chunk) => stdout.push(chunk.toString()));
        killer.stderr.on("data", (chunk) => stderr.push(chunk.toString()));
        const result = await new Promise((resolve, reject) => {
          killer.once("error", reject);
          killer.once("close", (code, signal) => resolve({ code, signal }));
        });
        record.exitCode = result.code;
        record.signal = result.signal;
        record.output = `${stdout.join("")}\n${stderr.join("")}`.trim().slice(0, 2_000);
        record.ok = result.code === 0 || context.exited;
      } else {
        try {
          process.kill(-context.child.pid, "SIGKILL");
          record.ok = true;
        } catch (error) {
          if (error && typeof error === "object" && "code" in error && error.code === "ESRCH") {
            record.ok = true;
          } else {
            throw error;
          }
        }
      }
    } catch (error) {
      record.error = error instanceof Error ? error.message : String(error);
      lifecycle.asynchronousErrors.push({
        at: new Date().toISOString(),
        source: "force-kill",
        message: record.error,
      });
    } finally {
      record.completedAt = new Date().toISOString();
      lifecycle.childCleanup.push(record);
      context.forcePromise = null;
    }
  })();

  return context.forcePromise;
};

const scheduleBoundedForceKill = (context) => {
  if (!context || context.exited || context.forceTimer) return;
  context.forceTimer = setTimeout(() => {
    context.forceTimer = null;
    void forceKillTree(context, "30-second graceful-signal deadline expired");
  }, 30_000);
  context.forceTimer.unref?.();
};

const forwardFirstSignal = (context, signal) => {
  if (!context || context.exited || !context.child.pid) return;
  const record = {
    command: context.command,
    pid: context.child.pid,
    reason: `first ${signal}`,
    requestedAt: new Date().toISOString(),
    ok: false,
  };
  try {
    if (process.platform === "win32") {
      // Console Ctrl+C is delivered to the verifier and wrapper together. Killing only
      // the direct process here could orphan its service children, so allow its cleanup
      // handler to run before the exact PID tree is force-terminated at the deadline.
      record.method = "shared Windows console signal; 30-second grace period";
      record.ok = true;
    } else {
      record.method = `${signal} process group`;
      process.kill(-context.child.pid, signal);
      record.ok = true;
    }
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ESRCH") {
      record.ok = true;
    } else {
      record.error = error instanceof Error ? error.message : String(error);
      lifecycle.asynchronousErrors.push({
        at: new Date().toISOString(),
        source: "signal-forward",
        message: record.error,
      });
    }
  } finally {
    record.completedAt = new Date().toISOString();
    lifecycle.childCleanup.push(record);
    scheduleBoundedForceKill(context);
  }
};

const handleSignal = (signal) => {
  if (terminalComplete) return;
  lifecycle.interrupted = true;
  lifecycle.firstSignal ??= signal;
  lifecycle.signals.push({ signal, at: new Date().toISOString() });
  process.exitCode = lifecycle.firstSignal === "SIGINT" ? 130 : 143;

  const context = activeChild;
  if (!context || context.exited) return;
  if (lifecycle.signals.length === 1) {
    forwardFirstSignal(context, signal);
    return;
  }
  void forceKillTree(context, `repeated ${signal}`);
};

process.on("SIGINT", handleSignal);
process.on("SIGTERM", handleSignal);

const run = async (executable, args, options = {}) => {
  assertNotInterrupted();
  if (activeChild && !activeChild.exited) {
    throw new Error(`Cannot spawn ${executable}; another managed child is still active`);
  }

  const startedAt = new Date();
  const stdout = [];
  const stderr = [];
  const child = spawn(executable, args, {
    cwd: options.cwd ?? sourceRoot,
    env: options.env ?? process.env,
    windowsHide: true,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const context = {
    child,
    command: [executable, ...args].join(" "),
    exited: false,
    forceTimer: null,
    forcePromise: null,
  };
  activeChild = context;

  child.stdout.on("data", (chunk) => {
    const value = chunk.toString();
    stdout.push(value);
    if (options.echo !== false) process.stdout.write(value);
  });
  child.stderr.on("data", (chunk) => {
    const value = chunk.toString();
    stderr.push(value);
    if (options.echo !== false) process.stderr.write(value);
  });

  let result;
  try {
    result = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code, signal) => resolve({ code, signal }));
    });
  } finally {
    context.exited = true;
    if (context.forceTimer) clearTimeout(context.forceTimer);
    if (activeChild === context) activeChild = undefined;
  }

  const completedAt = new Date();
  const output = `${stdout.join("")}\n${stderr.join("")}`.replaceAll("\r\n", "\n");
  if (options.logPath) await writeFile(options.logPath, output, "utf8");
  assertNotInterrupted();
  return {
    ...result,
    stdout: stdout.join(""),
    stderr: stderr.join(""),
    output,
    startedAt: startedAt.toISOString(),
    completedAt: completedAt.toISOString(),
  };
};

const gitRawOutput = async (args, cwd = sourceRoot) => {
  const result = await run("git", args, { cwd, echo: false });
  if (result.code !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
  }
  return result.stdout;
};

const gitOutput = async (args, cwd = sourceRoot) =>
  (await gitRawOutput(args, cwd)).trim();

const assertSourceStillFrozen = async (expectedCommit, phase) => {
  const observedCommit = await gitOutput(["rev-parse", "HEAD"]);
  const trackedDiff = await run("git", ["diff", "--quiet", "HEAD", "--"], { echo: false });
  const untracked = parseNullDelimitedGitPaths(
    await gitRawOutput(["ls-files", "--others", "--exclude-standard", "-z"]),
  );
  const uncommittedSource = untracked.filter((relative) => !isGeneratedEvidence(relative));
  if (
    observedCommit !== expectedCommit ||
    trackedDiff.code !== 0 ||
    uncommittedSource.length > 0
  ) {
    throw new Error(
      `Source candidate changed during clean-room verification (${phase}): ` +
      JSON.stringify({
        expectedCommit,
        observedCommit,
        trackedDiffExitCode: trackedDiff.code,
        uncommittedSource,
      }),
    );
  }
  return {
    phase,
    verifiedAt: new Date().toISOString(),
    commit: observedCommit,
    generatedEvidenceFileCount: untracked.length - uncommittedSource.length,
  };
};

const atomicWriteJson = async (target, value) => {
  const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(temporary, target);
};

const errorDetails = (error) => ({
  name: error instanceof Error ? error.name : "Error",
  message: error instanceof Error ? error.message : String(error),
  code:
    error && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code
      : null,
});

const writeTerminalEvidence = async (status, error = null) => {
  if (!evidenceRoot || !terminalEvidencePath) return null;
  await atomicWriteJson(terminalEvidencePath, {
    schemaVersion: 1,
    preparedBy: "scripts/run-day10-clean-room.mjs",
    status,
    exitCode:
      status === "passed"
        ? 0
        : status === "prepared"
          ? null
        : lifecycle.firstSignal === "SIGINT"
          ? 130
          : lifecycle.firstSignal === "SIGTERM"
            ? 143
            : 1,
    startedAt: wrapperStartedAt,
    completedAt: new Date().toISOString(),
    pid: process.pid,
    sourceRoot,
    runtimeBase,
    cloneRoot: cloneRoot ?? null,
    evidenceRoot,
    phase: lifecycle.phase,
    interrupted: lifecycle.interrupted,
    firstSignal: lifecycle.firstSignal,
    signals: lifecycle.signals,
    childCleanup: lifecycle.childCleanup,
    asynchronousErrors: lifecycle.asynchronousErrors,
    storagePreflight: lifecycle.storagePreflight,
    importCommit: finalPayload?.cleanRoomImportCommit ?? null,
    error: error ? errorDetails(error) : null,
  });
  return terminalEvidencePath;
};

const cleanupActiveChild = async () => {
  const context = activeChild;
  if (!context || context.exited) return;
  if (context.forceTimer) {
    clearTimeout(context.forceTimer);
    context.forceTimer = null;
  }
  await forceKillTree(context, "wrapper finally cleanup");
  const deadline = Date.now() + 5_000;
  while (!context.exited && Date.now() < deadline) await delay(50);
  if (!context.exited) {
    lifecycle.asynchronousErrors.push({
      at: new Date().toISOString(),
      source: "finally-cleanup",
      message: `Managed child PID ${context.child.pid} did not report exit after forced tree cleanup`,
    });
  }
};

const execute = async () => {
  const sourcePrefix = `${comparablePath(sourceRoot)}${path.sep}`;
  for (const [name, target] of [
    ["DAY10_CLEAN_ROOM_ROOT", runtimeBase],
    ["DAY10_TOOLCHAIN_ROOT", toolchainRoot],
    ["DAY10_RUNTIME_ROOT", sharedRuntimeRoot],
  ]) {
    if (
      comparablePath(target) === comparablePath(sourceRoot) ||
      comparablePath(target).startsWith(sourcePrefix)
    ) {
      throw new Error(`${name} must be outside the source repository`);
    }
  }

  await mkdir(runtimeBase, { recursive: true });
  const filesystem = await statfs(runtimeBase, { bigint: true });
  const availableBytes = filesystem.bavail * filesystem.bsize;
  lifecycle.storagePreflight = {
    path: runtimeBase,
    availableBytes: availableBytes.toString(),
    minimumBytes: minimumCleanRoomFreeBytes.toString(),
    passed: availableBytes >= minimumCleanRoomFreeBytes,
    checkedAt: new Date().toISOString(),
  };
  if (!lifecycle.storagePreflight.passed) {
    throw new Error(
      `Clean-room storage preflight requires at least ${minimumCleanRoomFreeBytes} free bytes ` +
      `at ${runtimeBase}; received ${availableBytes}`,
    );
  }
  cloneRoot = await mkdtemp(path.join(runtimeBase, "candidate-"));
  evidenceRoot = path.join(runtimeBase, "provenance", path.basename(cloneRoot));
  await mkdir(evidenceRoot, { recursive: true });
  terminalEvidencePath = path.join(evidenceRoot, "clean-room-terminal.json");

  if (!npmCli) {
    throw new Error("Run the clean-room harness with `npm run verify:day10:clean-room`");
  }
  if (process.env.DAY10_VERIFY_MODE === "quick") {
    throw new Error("The clean-room harness always runs the complete full Day-10 gate");
  }
  assertNotInterrupted();

  lifecycle.phase = "source-freeze-check";
  const commit = await gitOutput(["rev-parse", "HEAD"]);
  const initialSourceFreeze = await assertSourceStillFrozen(commit, "initial-clone-boundary");

  lifecycle.phase = "clone";
  const cloneLogPath = path.join(evidenceRoot, "clone.log");
  const cloneStartedAt = new Date().toISOString();
  const cloneResult = await run(
    "git",
    ["clone", "--no-hardlinks", "--no-checkout", sourceRoot, cloneRoot],
    { logPath: cloneLogPath },
  );
  if (cloneResult.code !== 0) {
    throw new Error(`Fresh clone failed; evidence retained at ${cloneLogPath}`);
  }

  lifecycle.phase = "checkout";
  const checkoutLogPath = path.join(evidenceRoot, "checkout.log");
  const checkoutResult = await run("git", ["checkout", "--detach", commit], {
    cwd: cloneRoot,
    logPath: checkoutLogPath,
  });
  if (checkoutResult.code !== 0) {
    throw new Error(`Clean-room checkout failed in ${cloneRoot}`);
  }
  const cloneCompletedAt = new Date().toISOString();
  if ((await gitOutput(["status", "--porcelain=v1"], cloneRoot)) !== "") {
    throw new Error("Fresh clone is unexpectedly dirty before npm ci");
  }

  lifecycle.phase = "npm-ci";
  const npmCiLogPath = path.join(evidenceRoot, "npm-ci.log");
  const npmCi = await run(process.execPath, [npmCli, "ci"], {
    cwd: cloneRoot,
    logPath: npmCiLogPath,
    env: {
      ...process.env,
      PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ""}`,
    },
  });
  if (npmCi.code !== 0) {
    throw new Error(`npm ci failed; evidence retained at ${npmCiLogPath}`);
  }

  lifecycle.phase = "provenance";
  const packageLockBytes = await readFile(path.join(cloneRoot, "package-lock.json"));
  const cloneLogBytes = await readFile(cloneLogPath);
  const checkoutLogBytes = await readFile(checkoutLogPath);
  const npmCiLogBytes = await readFile(npmCiLogPath);
  const provenancePath = path.join(evidenceRoot, "clean-room-provenance.json");
  const provenance = {
    schemaVersion: 1,
    preparedBy: "scripts/run-day10-clean-room.mjs",
    sourceRoot,
    cloneRoot,
    commit,
    packageLockSha256: sha256(packageLockBytes),
    clone: {
      command: "git clone --no-hardlinks --no-checkout <source> <clone>",
      startedAt: cloneResult.startedAt,
      completedAt: cloneResult.completedAt,
      exitCode: 0,
      logPath: cloneLogPath,
      logSha256: sha256(cloneLogBytes),
    },
    checkout: {
      command: "git checkout --detach <commit>",
      startedAt: checkoutResult.startedAt,
      completedAt: checkoutResult.completedAt,
      exitCode: 0,
      logPath: checkoutLogPath,
      logSha256: sha256(checkoutLogBytes),
      sequenceStartedAt: cloneStartedAt,
      sequenceCompletedAt: cloneCompletedAt,
    },
    npmCi: {
      command: "npm ci",
      startedAt: npmCi.startedAt,
      completedAt: npmCi.completedAt,
      exitCode: 0,
      logPath: npmCiLogPath,
      logSha256: sha256(npmCiLogBytes),
    },
    sourceFreeze: initialSourceFreeze,
  };
  await atomicWriteJson(provenancePath, provenance);
  assertNotInterrupted();

  lifecycle.phase = "verify-day10";
  const verifyLogPath = path.join(evidenceRoot, "verify-day10.log");
  const verification = await run(process.execPath, [npmCli, "run", "verify:day10"], {
    cwd: cloneRoot,
    logPath: verifyLogPath,
    env: {
      ...process.env,
      PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ""}`,
      DAY10_VERIFY_MODE: "full",
      DAY10_CLEAN_ROOM: "1",
      DAY10_CLEAN_ROOM_PROVENANCE: provenancePath,
      DAY10_CLEAN_ROOM_ROOT: runtimeBase,
      DAY10_TOOLCHAIN_ROOT: toolchainRoot,
      DAY10_RUNTIME_ROOT: sharedRuntimeRoot,
    },
  });
  if (verification.code !== 0) {
    throw new Error(
      `Clean-room Day-10 verification failed; clone and logs retained at ${cloneRoot} and ${evidenceRoot}`,
    );
  }

  lifecycle.phase = "validate-report";
  const latestRelative = "docs/evidence/day10/verification-latest.json";
  const latestSource = path.join(cloneRoot, latestRelative);
  const latestBytes = await readFile(latestSource);
  const latest = JSON.parse(latestBytes.toString("utf8"));
  if (latest.status !== "passed" || latest.mode !== "full" || latest.cleanup?.status !== "passed") {
    throw new Error("Clean-room command exited zero without a terminal full-pass report");
  }
  if (latest.repository?.commit !== commit || latest.runEnvironment?.cleanRoom?.verified !== true) {
    throw new Error("Clean-room report identity or provenance flag does not match the requested candidate");
  }

  if (
    typeof latest.evidencePath !== "string" ||
    !/^docs\/evidence\/day10\/runs\/[a-zA-Z0-9._-]+\/verification\.json$/u.test(
      latest.evidencePath,
    )
  ) {
    throw new Error("Clean-room report has an unsafe or unexpected evidence path");
  }
  const verifierReportSource = path.join(cloneRoot, latest.evidencePath);
  const verifierReportBytes = await readFile(verifierReportSource);
  if (sha256(verifierReportBytes) !== sha256(latestBytes)) {
    throw new Error("Clean-room per-run report and latest report are not identical");
  }
  const verifierTerminalCommitPath = path.join(
    path.dirname(verifierReportSource),
    "terminal-commit.json",
  );
  const verifierTerminalCommitBytes = await readFile(verifierTerminalCommitPath);
  const verifierTerminalCommit = JSON.parse(verifierTerminalCommitBytes.toString("utf8"));
  if (
    verifierTerminalCommit?.schemaVersion !== 1 ||
    verifierTerminalCommit?.gate !== "sunaar-day10" ||
    verifierTerminalCommit?.status !== "committed" ||
    verifierTerminalCommit?.report !== "verification.json" ||
    verifierTerminalCommit?.reportSha256 !== sha256(verifierReportBytes) ||
    verifierTerminalCommit?.latestSha256 !== sha256(latestBytes) ||
    verifierTerminalCommit?.startedAt !== latest.startedAt ||
    verifierTerminalCommit?.completedAt !== latest.completedAt
  ) {
    throw new Error("Clean-room verifier report lacks a valid terminal commit sentinel");
  }

  lifecycle.phase = "pre-import-source-freeze";
  const preImportSourceFreeze = await assertSourceStillFrozen(
    commit,
    "pre-evidence-import-boundary",
  );

  const copyEvidence = async (sourceRelative, destinationRelative = sourceRelative) => {
    assertNotInterrupted();
    let source;
    try {
      source = await assertSafeEvidencePath(cloneRoot, sourceRelative);
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        return false;
      }
      throw error;
    }
    const destination = await assertSafeEvidencePath(sourceRoot, destinationRelative, {
      allowMissingLeaf: true,
    });
    const destinationParentRelative = path.posix.dirname(destinationRelative);
    await assertSafeEvidencePath(sourceRoot, destinationParentRelative, {
      allowMissingLeaf: true,
    });
    await mkdir(path.dirname(destination), { recursive: true });
    await assertSafeEvidencePath(sourceRoot, destinationParentRelative);
    await cp(source, destination, { recursive: true, force: true });
    await assertSafeEvidencePath(sourceRoot, destinationRelative);
    assertNotInterrupted();
    return true;
  };

  lifecycle.phase = "import-evidence";
  const runDirectory = path.dirname(latest.evidencePath);
  const sharedRoots = expectedCleanRoomSharedRoots(runDirectory);
  const requiredImportRoots = expectedCleanRoomImportRoots(runDirectory);
  const sharedManifest = await buildEvidenceManifest(cloneRoot, sharedRoots);
  const cloneManifestProof = await verifyEvidenceManifest(
    cloneRoot,
    sharedRoots,
    sharedManifest.artifacts,
    sharedManifest.artifactManifestSha256,
  );
  if (!cloneManifestProof.valid) {
    throw new Error(`Clean-room verifier evidence is incomplete: ${cloneManifestProof.reason}`);
  }
  const imported = [];
  for (const relative of sharedRoots) {
    if (!(await copyEvidence(relative))) {
      throw new Error(`Clean-room verifier did not produce required evidence ${relative}`);
    }
    imported.push({ source: relative, destination: relative, kind: "shared" });
  }
  if (!(await copyEvidence(latestRelative))) {
    throw new Error(`Clean-room verifier did not produce required evidence ${latestRelative}`);
  }
  imported.push({ source: latestRelative, destination: latestRelative, kind: "latest" });

  const sharedImportProof = await verifyEvidenceManifest(
    sourceRoot,
    sharedRoots,
    sharedManifest.artifacts,
    sharedManifest.artifactManifestSha256,
    { allowAdditionalArtifacts: true },
  );
  if (!sharedImportProof.valid) {
    throw new Error(`Clean-room shared evidence import is incomplete: ${sharedImportProof.reason}`);
  }

  for (const [index, sourceRelative] of sharedRoots.entries()) {
    const destinationRelative = requiredImportRoots[index];
    if (!(await copyEvidence(sourceRelative, destinationRelative))) {
      throw new Error(`Clean-room snapshot source disappeared: ${sourceRelative}`);
    }
    imported.push({ source: sourceRelative, destination: destinationRelative, kind: "snapshot" });
  }

  const expectedSnapshotArtifacts = remapEvidenceArtifacts(
    sharedManifest.artifacts,
    sharedRoots,
    requiredImportRoots,
  );
  const expectedSnapshotSha256 = evidenceManifestSha256(expectedSnapshotArtifacts);
  const importManifest = await buildEvidenceManifest(sourceRoot, requiredImportRoots);
  if (
    JSON.stringify(importManifest.artifacts) !== JSON.stringify(expectedSnapshotArtifacts) ||
    importManifest.artifactManifestSha256 !== expectedSnapshotSha256
  ) {
    throw new Error("Clean-room immutable snapshot differs from the verifier evidence manifest");
  }
  const importedManifestProof = await verifyEvidenceManifest(
    sourceRoot,
    requiredImportRoots,
    importManifest.artifacts,
    importManifest.artifactManifestSha256,
  );
  if (!importedManifestProof.valid) {
    throw new Error(`Clean-room evidence snapshot is incomplete: ${importedManifestProof.reason}`);
  }

  const importedReport = path.join(sourceRoot, latest.evidencePath);
  const importedReportSha256 = sha256(await readFile(importedReport));
  pendingImportCommit = {
    repositoryRoot: sourceRoot,
    runDirectory: path.join(sourceRoot, runDirectory),
    reportBytes: await readFile(importedReport),
    terminalCommitBytes: await readFile(
      path.join(sourceRoot, runDirectory, "terminal-commit.json"),
    ),
    latestBytes: await readFile(path.join(sourceRoot, latestRelative)),
    requiredImportRoots,
    artifacts: importManifest.artifacts,
    manifestSha256: importManifest.artifactManifestSha256,
    wrapperStartedAt,
  };
  assertNotInterrupted();
  lifecycle.phase = "complete";
  return {
    commandPassed: true,
    automatedTwoRunQualified: latest.automatedTwoRunQualified === true,
    automatedCandidatePassed: latest.automatedCandidatePassed === true,
    finalClosureEligible: latest.finalClosureEligible === true,
    consecutiveFullRuns: latest.consecutiveFullRuns ?? null,
    physicalIphoneProof: latest.physicalIphoneProof ?? null,
    commit,
    cloneRoot,
    provenancePath,
    verifyLogPath,
    terminalEvidencePath,
    importedReport,
    importedReportSha256,
    importedArtifactManifest: {
      count: importManifest.artifacts.length,
      sha256: importManifest.artifactManifestSha256,
      verified: importedManifestProof.valid,
      immutableSnapshot: true,
      roots: requiredImportRoots,
      sharedArtifactCount: sharedManifest.artifacts.length,
      sharedSha256: sharedManifest.artifactManifestSha256,
    },
    verifierTerminalCommit: {
      path: verifierTerminalCommitPath,
      sha256: sha256(verifierTerminalCommitBytes),
      reportSha256: verifierTerminalCommit.reportSha256,
      committedAt: verifierTerminalCommit.committedAt,
    },
    sourceFreeze: {
      initial: initialSourceFreeze,
      preImport: preImportSourceFreeze,
      terminal: null,
    },
    storagePreflight: lifecycle.storagePreflight,
    imported,
    note:
      "Clean-room automation passed and the clone is retained for audit. " +
      "This is not final closure until the report's two-run and physical-iPhone gates are accepted.",
  };
};

try {
  finalPayload = await execute();
  assertNotInterrupted();
} catch (error) {
  terminalError = error;
} finally {
  try {
    await cleanupActiveChild();
  } catch (error) {
    lifecycle.asynchronousErrors.push({
      at: new Date().toISOString(),
      source: "finally-cleanup",
      message: error instanceof Error ? error.message : String(error),
    });
    terminalError ??= error;
  }
}

if (lifecycle.interrupted && !terminalError) terminalError = new InterruptedError();
if (lifecycle.asynchronousErrors.length > 0 && !terminalError) {
  terminalError = new Error("Clean-room wrapper cleanup reported asynchronous errors");
}

try {
  if (terminalError) {
    await writeTerminalEvidence("failed", terminalError);
  } else {
    // Publish a non-green prepared state first. Only the final atomic rename
    // below exposes "passed", and the synchronous terminalComplete boundary
    // prevents a later signal from contradicting that committed artifact.
    await writeTerminalEvidence("prepared");
    await new Promise((resolve) => setImmediate(resolve));
    if (lifecycle.interrupted) {
      terminalError = new InterruptedError();
      await writeTerminalEvidence("failed", terminalError);
    } else {
      try {
        lifecycle.phase = "terminal-source-freeze";
        finalPayload.sourceFreeze.terminal = await assertSourceStillFrozen(
          finalPayload.commit,
          "terminal-publication-boundary",
        );
      } catch (error) {
        terminalError = error;
      }
      if (terminalError || lifecycle.interrupted) {
        terminalError ??= new InterruptedError();
        await writeTerminalEvidence("failed", terminalError);
      } else {
        try {
          lifecycle.phase = "import-commit-prepare";
          const preparedImportCommit = await prepareCleanRoomImportCommit({
            ...pendingImportCommit,
            sourceFreeze: finalPayload.sourceFreeze.terminal,
          });
          assertNotInterrupted();
          lifecycle.phase = "import-commit-terminal-publication";
          const committedImport = await finalizeCleanRoomImportCommit(
            preparedImportCommit,
            {
              assertNotInterrupted,
              publishTerminalSidecar: async (summary) => {
                finalPayload.cleanRoomImportCommit = summary;
                await writeTerminalEvidence("passed");
              },
              seal: () => {
                // finalizeCleanRoomImportCommit performs a synchronous same-directory
                // rename immediately after this callback, with no event-loop turn.
                terminalComplete = true;
                lifecycle.phase = "import-commit-sealed";
              },
            },
          );
          finalPayload.cleanRoomImportCommit = committedImport;
          lifecycle.phase = "complete";
        } catch (error) {
          terminalError = error;
          // If the atomic boundary was not sealed, contradict any prepared/passed
          // sidecar. After sealing, sentinel absence is authoritative on rename failure.
          if (!terminalComplete) await writeTerminalEvidence("failed", terminalError);
        }
      }
    }
  }
} catch (error) {
  terminalError ??= error;
}

if (terminalError) {
  process.off("SIGINT", handleSignal);
  process.off("SIGTERM", handleSignal);
  if (!process.exitCode) process.exitCode = 1;
  process.stderr.write(
    `${JSON.stringify({
      ok: false,
      error: errorDetails(terminalError),
      interrupted: lifecycle.interrupted,
      terminalEvidencePath: terminalEvidencePath ?? null,
      cloneRoot: cloneRoot ?? null,
      evidenceRoot: evidenceRoot ?? null,
    }, null, 2)}\n`,
  );
} else {
  terminalComplete = true;
  process.stdout.write(`${JSON.stringify(finalPayload, null, 2)}\n`);
}
