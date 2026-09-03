import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { cardTileFor, productDetailTileFor } from "../scripts/day10-catalogue-media.mjs";
import test from "node:test";
import {
  buildEvidenceManifest,
  evidenceManifestSha256,
  expectedCleanRoomImportRoots,
  finalizeCleanRoomImportCommit,
  inspectCleanRoomImportCommit,
  isGeneratedDay10Evidence,
  parseNullDelimitedGitPaths,
  partitionCandidateFiles,
  prepareCleanRoomImportCommit,
  remapEvidenceArtifacts,
} from "../scripts/day10-evidence-contract.mjs";
import {
  performanceRoutes,
  runsPerRoute,
  summarizeRoute,
  thresholds as performanceThresholds,
} from "../scripts/day10-performance.mjs";
import { worldClassQualityGate } from "../scripts/day20-world-class-contract.mjs";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

test("Day 20 freezes a zero-retry world-class browser quality gate", async () => {
  assert.deepEqual(worldClassQualityGate, {
    id: "browser-world-class-quality",
    files: [
      "tests/e2e/route-integrity.spec.ts",
      "tests/e2e/accessibility.spec.ts",
      "tests/e2e/world-class-commerce.spec.ts",
    ],
    projects: ["chrome-1440x900", "webkit-390x844-touch"],
    expectedTests: 196,
    maxSkipped: 2,
  });

  const verifierSource = await readFile(
    path.resolve(import.meta.dirname, "../scripts/verify-day20.mjs"),
    "utf8",
  );
  assert.match(verifierSource, /"--workers=1", "--retries=0"/u);
  assert.match(
    verifierSource,
    /await runPlaywright\(\s*worldClassQualityGate\.id,\s*worldClassQualityGate\.files,\s*worldClassQualityGate\.projects,[\s\S]*?worldClassQualityGate,\s*\);/u,
  );
  assert.match(verifierSource, /assertPlaywrightQualityManifest/u);
  assert.match(verifierSource, /assertPlaywrightQualityExecution/u);
  assert.match(verifierSource, /env\.STOREFRONT_LAUNCH_READY = "false"/u);
});

test("performance evidence freezes four route-specific median-of-three interactions", () => {
  assert.equal(runsPerRoute, 3);
  assert.deepEqual(performanceThresholds, { lcp: 2_500, cls: 0.1, inp: 200 });
  assert.deepEqual(
    performanceRoutes.map(({ id, path, interaction }) => ({ id, path, interaction })),
    [
      {
        id: "home",
        path: "/",
        interaction: "open/close mobile navigation, then enter the fashion-stage chapter",
      },
      {
        id: "shop-newest",
        path: "/shop?sort=newest",
        interaction: "reveal the next 16 catalogue pieces",
      },
      {
        id: "search",
        path: "/search",
        interaction: "type a predictive search, keyboard-select a suggestion, then dismiss it",
      },
      {
        id: "product-noor",
        path: "/product/noor-zari-straight-suit",
        interaction: "advance Full look to Garment detail and select a size",
      },
    ],
  );
  const summary = summarizeRoute(performanceRoutes[0], [
    { run: 1, lcp: 2_490, cls: 0.09, inp: 199 },
    { run: 2, lcp: 2_100, cls: 0.04, inp: 120 },
    { run: 3, lcp: 2_300, cls: 0.07, inp: 160 },
  ]);
  assert.deepEqual(summary.medians, { lcp: 2_300, cls: 0.07, inp: 160 });
  assert.deepEqual(summary.gates, { lcp: true, cls: true, inp: true });
  assert.equal(summary.passed, true);
});

test("PDP contact tile represents distinct Full, Detail and Alternate gallery states", async () => {
  const product = {
    name: "Noor Zari Straight Suit",
    categoryLabel: "Suit Sets",
    price: 8_990,
    image: "/images/products/01-noor-straight-suit.webp",
    alternateImage: "/images/products/alt-01-noor-straight-suit.webp",
  };
  const [card, detailTile] = await Promise.all([
    cardTileFor(product, 0),
    productDetailTileFor(product, 0),
  ]);
  const cardMetadata = await sharp(card).metadata();
  const detailMetadata = await sharp(detailTile).metadata();
  assert.deepEqual(
    { width: cardMetadata.width, height: cardMetadata.height },
    { width: 320, height: 482 },
  );
  assert.deepEqual(
    { width: detailMetadata.width, height: detailMetadata.height },
    { width: 658, height: 432 },
  );
  assert.notEqual(sha256(card), sha256(detailTile));

  const statePixels = await Promise.all(
    [12, 226, 440].map((left) =>
      sharp(detailTile).extract({ left, top: 12, width: 206, height: 310 }).raw().toBuffer(),
    ),
  );
  assert.notEqual(sha256(statePixels[0]), sha256(statePixels[1]), "Detail must crop Full");
  assert.notEqual(sha256(statePixels[0]), sha256(statePixels[2]), "Alternate must differ from Full");
  assert.notEqual(sha256(statePixels[1]), sha256(statePixels[2]), "Alternate must differ from Detail");

  const unmappedTile = await productDetailTileFor({ ...product, alternateImage: undefined }, 1);
  const unmappedPixels = await sharp(unmappedTile)
    .extract({ left: 440, top: 12, width: 206, height: 310 })
    .raw()
    .toBuffer();
  assert.notEqual(
    sha256(statePixels[0]),
    sha256(unmappedPixels),
    "Missing alternates must render an explicit unmapped state instead of duplicating Full",
  );
});

async function fixture(t) {
  const repositoryRoot = await mkdtemp(path.join(os.tmpdir(), "sunaar-evidence-contract-"));
  t.after(async () => {
    await rm(repositoryRoot, { recursive: true, force: true });
  });
  const runRelative = "docs/evidence/day10/runs/clean-room-fixture";
  const runDirectory = path.join(repositoryRoot, ...runRelative.split("/"));
  const requiredImportRoots = expectedCleanRoomImportRoots(runRelative);
  for (const relativeRoot of requiredImportRoots) {
    const absoluteRoot = path.join(repositoryRoot, ...relativeRoot.split("/"));
    await mkdir(absoluteRoot, { recursive: true });
    if (relativeRoot !== runRelative) {
      await writeFile(path.join(absoluteRoot, "proof.txt"), `proof:${relativeRoot}`, "utf8");
    }
  }

  const candidateCommit = "a".repeat(40);
  const buildId = "b".repeat(64);
  const startedAt = "2026-08-04T00:00:00.000Z";
  const completedAt = "2026-08-04T00:10:00.000Z";
  const report = {
    schemaVersion: 1,
    gate: "sunaar-day10",
    mode: "full",
    status: "passed",
    startedAt,
    completedAt,
    evidencePath: `${runRelative}/verification.json`,
    cleanup: { status: "passed" },
    repository: {
      commit: candidateCommit,
      sourceFingerprint: { sha256: buildId },
    },
    runEnvironment: { cleanRoom: { verified: true } },
  };
  const reportBytes = Buffer.from(`${JSON.stringify(report, null, 2)}\n`);
  await writeFile(path.join(runDirectory, "verification.json"), reportBytes);
  const terminalCommit = {
    schemaVersion: 1,
    gate: "sunaar-day10",
    status: "committed",
    report: "verification.json",
    reportSha256: sha256(reportBytes),
    latestSha256: sha256(reportBytes),
    startedAt,
    completedAt,
    committedAt: "2026-08-04T00:10:01.000Z",
    repository: {
      commit: candidateCommit,
      sourceFingerprintSha256: buildId,
    },
  };
  const terminalCommitBytes = Buffer.from(`${JSON.stringify(terminalCommit, null, 2)}\n`);
  await writeFile(path.join(runDirectory, "terminal-commit.json"), terminalCommitBytes);
  await writeFile(
    path.join(repositoryRoot, "docs", "evidence", "day10", "verification-latest.json"),
    reportBytes,
  );
  const manifest = await buildEvidenceManifest(repositoryRoot, requiredImportRoots);
  const sourceFreeze = { phase: "terminal-publication-boundary", commit: candidateCommit };
  return {
    repositoryRoot,
    runRelative,
    runDirectory,
    requiredImportRoots,
    report,
    reportBytes,
    terminalCommit,
    terminalCommitBytes,
    manifest,
    sourceFreeze,
    terminalSummary: {
      required: true,
      valid: true,
      sha256: sha256(terminalCommitBytes),
    },
  };
}

const prepareFixture = (data, overrides = {}) =>
  prepareCleanRoomImportCommit({
    repositoryRoot: data.repositoryRoot,
    runDirectory: data.runDirectory,
    reportBytes: data.reportBytes,
    terminalCommitBytes: data.terminalCommitBytes,
    latestBytes: data.reportBytes,
    requiredImportRoots: data.requiredImportRoots,
    artifacts: data.manifest.artifacts,
    manifestSha256: data.manifest.artifactManifestSha256,
    sourceFreeze: data.sourceFreeze,
    wrapperStartedAt: "2026-08-03T23:59:00.000Z",
    ...overrides,
  });

const finalizeFixture = (prepared, overrides = {}) => {
  let sealed = false;
  return {
    get sealed() {
      return sealed;
    },
    promise: finalizeCleanRoomImportCommit(prepared, {
      assertNotInterrupted: () => {},
      publishTerminalSidecar: async () => {},
      seal: () => {
        sealed = true;
      },
      ...overrides,
    }),
  };
};

test("generated evidence is excluded without hiding untracked source", () => {
  assert.equal(
    isGeneratedDay10Evidence(
      "docs/evidence/day10/runs/attempt/verification.json",
    ),
    true,
  );
  assert.equal(isGeneratedDay10Evidence("docs/evidence/day10/generated/report.json"), true);
  assert.equal(isGeneratedDay10Evidence("docs/evidence/day10/generated/.gitkeep"), false);
  assert.equal(
    isGeneratedDay10Evidence("docs\\evidence\\day10\\generated\\report.json"),
    process.platform === "win32",
  );
  assert.equal(isGeneratedDay10Evidence("scripts/verify-day10.mjs"), false);
  assert.deepEqual(
    partitionCandidateFiles([
      "scripts/verify-day10.mjs",
      "docs/evidence/day10/runs/attempt/verification.json",
    ]),
    {
      generatedEvidence: ["docs/evidence/day10/runs/attempt/verification.json"],
      source: ["scripts/verify-day10.mjs"],
    },
  );
});

test("NUL-delimited Git paths preserve whitespace-only untracked names", () => {
  assert.deepEqual(parseNullDelimitedGitPaths("\u00a0\0 \0\t\0"), ["\u00a0", " ", "\t"]);
});

test("cold workspace lifecycle and verifier order build contracts before typecheck", async () => {
  const repositoryRoot = path.resolve(import.meta.dirname, "..");
  const databasePackage = JSON.parse(
    await readFile(path.join(repositoryRoot, "packages", "database", "package.json"), "utf8"),
  );
  const rootPackage = JSON.parse(
    await readFile(path.join(repositoryRoot, "package.json"), "utf8"),
  );
  const verifierSource = await readFile(
    path.join(repositoryRoot, "scripts", "verify-day10.mjs"),
    "utf8",
  );
  for (const lifecycle of ["preinstall", "install", "postinstall", "prepare"]) {
    assert.equal(
      databasePackage.scripts?.[lifecycle],
      undefined,
      `database must not compile during npm ci via ${lifecycle}`,
    );
  }
  assert.equal(
    rootPackage.scripts?.["build:backend-deps"],
    "npm run build:contracts && npm run build:database",
  );
  assert.match(rootPackage.scripts?.["build:all"] ?? "", /^npm run build:backend-deps &&/u);
  for (const command of [
    "dev:api",
    "dev:worker",
    "db:migrate",
    "db:seed",
    "test:api",
    "test:mysql",
    "test:mailpit",
    "typecheck",
  ]) {
    assert.match(
      rootPackage.scripts?.[command] ?? "",
      /^npm run build:backend-deps &&/u,
      `${command} must bootstrap generated backend workspace exports`,
    );
  }
  const buildGateIndex = verifierSource.indexOf('id: "build"');
  const typecheckGateIndex = verifierSource.indexOf('id: "typecheck"');
  assert.ok(buildGateIndex >= 0, "Day-10 verifier must declare the build gate");
  assert.ok(typecheckGateIndex >= 0, "Day-10 verifier must declare the typecheck gate");
  assert.ok(
    buildGateIndex < typecheckGateIndex,
    "clean verifier must build generated workspace declarations before typecheck",
  );
});

test("clean-room verification pins shared toolchain and runtime roots outside the clone", async () => {
  const repositoryRoot = path.resolve(import.meta.dirname, "..");
  const wrapperSource = await readFile(
    path.join(repositoryRoot, "scripts", "run-day10-clean-room.mjs"),
    "utf8",
  );
  const verifierSource = await readFile(
    path.join(repositoryRoot, "scripts", "verify-day10.mjs"),
    "utf8",
  );
  const backupSource = await readFile(
    path.join(repositoryRoot, "scripts", "day10-backup-restore-mysql.mjs"),
    "utf8",
  );
  const nativeServicesSource = await readFile(
    path.join(repositoryRoot, "scripts", "day10-native-services.ps1"),
    "utf8",
  );

  for (const variable of ["DAY10_TOOLCHAIN_ROOT", "DAY10_RUNTIME_ROOT"]) {
    assert.match(wrapperSource, new RegExp(`${variable}:`, "u"));
    assert.match(nativeServicesSource, new RegExp(`\\$env:${variable}`, "u"));
  }
  assert.match(verifierSource, /process\.env\.DAY10_RUNTIME_ROOT/u);
  assert.match(backupSource, /process\.env\.DAY10_TOOLCHAIN_ROOT/u);
  assert.match(backupSource, /process\.env\.DAY10_RUNTIME_ROOT/u);
  assert.doesNotMatch(
    nativeServicesSource,
    /\$toolRoot = Join-Path \$workRoot "sunaar-day10-toolchains"/u,
  );
});

test("storage exhaustion fails before cloning and gate-log errors stay inside verifier cleanup", async () => {
  const repositoryRoot = path.resolve(import.meta.dirname, "..");
  const wrapperSource = await readFile(
    path.join(repositoryRoot, "scripts", "run-day10-clean-room.mjs"),
    "utf8",
  );
  const verifierSource = await readFile(
    path.join(repositoryRoot, "scripts", "verify-day10.mjs"),
    "utf8",
  );
  const storageCheck = wrapperSource.indexOf("await statfs(runtimeBase");
  const cloneCreation = wrapperSource.indexOf("cloneRoot = await mkdtemp");
  assert.ok(storageCheck >= 0, "clean-room wrapper must inspect free storage");
  assert.ok(cloneCreation > storageCheck, "storage preflight must run before clone creation");
  assert.match(wrapperSource, /minimumCleanRoomFreeBytes = 3n \* 1024n \* 1024n \* 1024n/u);
  assert.match(verifierSource, /minimumVerifierFreeBytes = 1536n \* 1024n \* 1024n/u);
  assert.match(verifierSource, /log\.on\("error", \(error\) => logErrors\.push\(error\)\)/u);
  assert.match(verifierSource, /await finishLog\(\);/u);
});

test("full verification fails before services when any required browser engine cannot launch", async () => {
  const repositoryRoot = path.resolve(import.meta.dirname, "..");
  const verifierSource = await readFile(
    path.join(repositoryRoot, "scripts", "verify-day10.mjs"),
    "utf8",
  );
  assert.match(verifierSource, /async function verifyBrowserEngineLaunches\(log\)/u);
  for (const engine of ["chromium", "firefox", "webkit"]) {
    assert.match(verifierSource, new RegExp(`\\["${engine}", ${engine}\\]`, "u"));
  }
  assert.match(verifierSource, /Required Playwright engines cannot launch/u);
  assert.match(verifierSource, /Do not substitute a different engine/u);
  const preflightGate = verifierSource.indexOf('id: "browser-engine-preflight"');
  const browserServicesGate = verifierSource.indexOf('id: "browser-services"', preflightGate);
  assert.ok(preflightGate >= 0, "full verifier must declare the engine preflight gate");
  assert.ok(
    browserServicesGate > preflightGate,
    "engine launch proof must precede verifier-owned browser services",
  );
});

test("a partial clean-room copy without wrapper import commit is rejected", async (t) => {
  const data = await fixture(t);
  const inspected = await inspectCleanRoomImportCommit({
    repositoryRoot: data.repositoryRoot,
    runDirectory: data.runDirectory,
    report: data.report,
    reportBytes: data.reportBytes,
    terminalCommit: data.terminalSummary,
  });
  assert.equal(inspected.required, true);
  assert.equal(inspected.valid, false);
  assert.equal(inspected.reason, "missing-clean-room-import-commit");
});

test("wrapper commit binds every imported artifact and rejects later drift", async (t) => {
  const data = await fixture(t);
  const prepared = await prepareFixture(data);
  const finalization = finalizeFixture(prepared);
  const published = await finalization.promise;
  assert.match(published.sha256, /^[a-f0-9]{64}$/u);
  assert.equal(finalization.sealed, true);

  const valid = await inspectCleanRoomImportCommit({
    repositoryRoot: data.repositoryRoot,
    runDirectory: data.runDirectory,
    report: data.report,
    reportBytes: data.reportBytes,
    terminalCommit: data.terminalSummary,
  });
  assert.equal(valid.valid, true);

  const screenshotProof = path.join(
    data.repositoryRoot,
    ...data.requiredImportRoots.find((relative) => relative.endsWith("/screenshots")).split("/"),
    "proof.txt",
  );
  await writeFile(screenshotProof, "tampered", "utf8");
  const drifted = await inspectCleanRoomImportCommit({
    repositoryRoot: data.repositoryRoot,
    runDirectory: data.runDirectory,
    report: data.report,
    reportBytes: await readFile(path.join(data.runDirectory, "verification.json")),
    terminalCommit: data.terminalSummary,
  });
  assert.equal(drifted.valid, false);
  assert.match(drifted.reason, /artifact(?: set)? drifted/u);
});

test("later shared-output changes do not invalidate the immutable Run-1 snapshot", async (t) => {
  const data = await fixture(t);
  const prepared = await prepareFixture(data);
  await finalizeFixture(prepared).promise;
  const sharedGenerated = path.join(
    data.repositoryRoot,
    "docs",
    "evidence",
    "day10",
    "generated",
  );
  await mkdir(sharedGenerated, { recursive: true });
  await writeFile(path.join(sharedGenerated, "later-run.json"), "later run", "utf8");

  const inspected = await inspectCleanRoomImportCommit({
    repositoryRoot: data.repositoryRoot,
    runDirectory: data.runDirectory,
    report: data.report,
    reportBytes: data.reportBytes,
    terminalCommit: data.terminalSummary,
  });
  assert.equal(inspected.valid, true);
});

test("terminal-sidecar failure cannot publish the import sentinel", async (t) => {
  const data = await fixture(t);
  const prepared = await prepareFixture(data);
  const finalization = finalizeFixture(prepared, {
    publishTerminalSidecar: async () => {
      throw new Error("injected sidecar failure");
    },
  });
  await assert.rejects(finalization.promise, /injected sidecar failure/u);
  assert.equal(finalization.sealed, false);

  const inspected = await inspectCleanRoomImportCommit({
    repositoryRoot: data.repositoryRoot,
    runDirectory: data.runDirectory,
    report: data.report,
    reportBytes: data.reportBytes,
    terminalCommit: data.terminalSummary,
  });
  assert.equal(inspected.reason, "missing-clean-room-import-commit");
});

test("interruption after the sidecar cannot publish the import sentinel", async (t) => {
  const data = await fixture(t);
  const prepared = await prepareFixture(data);
  let interrupted = false;
  let sealed = false;
  await assert.rejects(
    finalizeCleanRoomImportCommit(prepared, {
      assertNotInterrupted: () => {
        if (interrupted) throw new Error("injected interrupt");
      },
      publishTerminalSidecar: async () => {
        interrupted = true;
      },
      seal: () => {
        sealed = true;
      },
    }),
    /injected interrupt/u,
  );
  assert.equal(sealed, false);

  const inspected = await inspectCleanRoomImportCommit({
    repositoryRoot: data.repositoryRoot,
    runDirectory: data.runDirectory,
    report: data.report,
    reportBytes: data.reportBytes,
    terminalCommit: data.terminalSummary,
  });
  assert.equal(inspected.reason, "missing-clean-room-import-commit");
});

test("an existing sentinel prevents terminal sidecar publication", async (t) => {
  const data = await fixture(t);
  const prepared = await prepareFixture(data);
  await writeFile(prepared.target, "stale sentinel", "utf8");
  let sidecarPublished = false;
  const finalization = finalizeFixture(prepared, {
    publishTerminalSidecar: async () => {
      sidecarPublished = true;
    },
  });
  await assert.rejects(finalization.promise, /evidence path already exists/iu);
  assert.equal(sidecarPublished, false);
  assert.equal(finalization.sealed, false);
});

test("caller-mutated absolute paths cannot escape the validated evidence tree", async (t) => {
  const data = await fixture(t);
  const prepared = await prepareFixture(data);
  const escaped = path.join(data.repositoryRoot, "escaped-outside-evidence.json");
  const callerMutated = {
    ...prepared,
    target: escaped,
    temporary: `${escaped}.tmp`,
  };
  await finalizeFixture(callerMutated).promise;
  assert.equal(existsSync(escaped), false);
  assert.equal(existsSync(prepared.target), true);
});

test("terminal seal and atomic rename expose no asynchronous signal window", async (t) => {
  const data = await fixture(t);
  const prepared = await prepareFixture(data);
  let sealed = false;
  let queuedSignalObservedSentinel = null;
  await finalizeCleanRoomImportCommit(prepared, {
    assertNotInterrupted: () => {},
    publishTerminalSidecar: async () => {},
    seal: () => {
      sealed = true;
      queueMicrotask(() => {
        queuedSignalObservedSentinel = existsSync(prepared.target);
      });
    },
  });
  await Promise.resolve();
  assert.equal(sealed, true);
  assert.equal(queuedSignalObservedSentinel, true);
});

test("raw report bytes cannot be detached from the parsed report object", async (t) => {
  const data = await fixture(t);
  const detachedReport = structuredClone(data.report);
  detachedReport.repository.commit = "c".repeat(40);
  const inspected = await inspectCleanRoomImportCommit({
    repositoryRoot: data.repositoryRoot,
    runDirectory: data.runDirectory,
    report: detachedReport,
    reportBytes: data.reportBytes,
    terminalCommit: data.terminalSummary,
  });
  assert.equal(inspected.valid, false);
  assert.equal(inspected.reason, "clean-room-report-object-bytes-mismatch");

  const detachedBytes = Buffer.from(
    `${JSON.stringify({ ...data.report, status: "failed" }, null, 2)}\n`,
  );
  await assert.rejects(
    prepareFixture(data, { reportBytes: detachedBytes, latestBytes: detachedBytes }),
    /raw bytes are detached/u,
  );
});

test("snapshot manifest includes nested files named like the outer sentinel", async (t) => {
  const data = await fixture(t);
  const screenshotRoot = data.requiredImportRoots.find((relative) =>
    relative.endsWith("/screenshots"),
  );
  const nestedSentinel = path.join(
    data.repositoryRoot,
    ...screenshotRoot.split("/"),
    "clean-room-import-commit.json",
  );
  await writeFile(nestedSentinel, "nested proof", "utf8");
  const manifest = await buildEvidenceManifest(data.repositoryRoot, data.requiredImportRoots);
  assert.ok(
    manifest.artifacts.some((artifact) =>
      artifact.path.endsWith("/screenshots/clean-room-import-commit.json"),
    ),
  );
});

test("symbolic-link or junction traversal is rejected", async (t) => {
  const data = await fixture(t);
  const outside = path.join(data.repositoryRoot, "outside-evidence");
  await mkdir(outside, { recursive: true });
  await writeFile(path.join(outside, "escape.txt"), "escape", "utf8");
  const screenshotRoot = data.requiredImportRoots.find((relative) =>
    relative.endsWith("/screenshots"),
  );
  const link = path.join(data.repositoryRoot, ...screenshotRoot.split("/"), "escape-link");
  try {
    await symlink(outside, link, process.platform === "win32" ? "junction" : "dir");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "EPERM") {
      t.skip("Host policy does not allow creating a test junction");
      return;
    }
    throw error;
  }
  await assert.rejects(
    buildEvidenceManifest(data.repositoryRoot, data.requiredImportRoots),
    /symbolic link|junction|unsupported evidence entry/iu,
  );
});

test("shared verifier artifacts remap one-to-one into immutable snapshot roots", async (t) => {
  const data = await fixture(t);
  const sharedRoots = data.requiredImportRoots.map((root) =>
    root.replace("/clean-room-import/", "/shared-import/"),
  );
  const sharedArtifacts = data.manifest.artifacts.map((artifact, index) => ({
    ...artifact,
    path: artifact.path.replace(data.requiredImportRoots[index % 6], sharedRoots[index % 6]),
  }));
  // Use one artifact from every root to make ambiguity and omission observable.
  const representativeArtifacts = data.requiredImportRoots.map((root, index) => {
    const artifact = data.manifest.artifacts.find((candidate) =>
      candidate.path.startsWith(`${root}/`),
    );
    return {
      ...artifact,
      path: artifact.path.replace(root, sharedRoots[index]),
    };
  });
  const remapped = remapEvidenceArtifacts(
    representativeArtifacts,
    sharedRoots,
    data.requiredImportRoots,
  );
  assert.deepEqual(
    remapped.map((artifact) => artifact.path),
    data.manifest.artifacts.map((artifact) => artifact.path),
  );
  assert.match(evidenceManifestSha256(remapped), /^[a-f0-9]{64}$/u);
  assert.ok(sharedArtifacts.length > 0);
});
