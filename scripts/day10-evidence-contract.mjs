import { createHash } from "node:crypto";
import { renameSync } from "node:fs";
import {
  lstat,
  readFile,
  readdir,
  realpath,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

export const CLEAN_ROOM_IMPORT_GATE = "sunaar-day10-clean-room-import";
const evidencePrefix = "docs/evidence/day10";
const importCommitName = "clean-room-import-commit.json";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const toPosix = (value) =>
  process.platform === "win32" ? value.replaceAll("\\", "/") : value;
const comparablePath = (value) =>
  process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);

export function isGeneratedDay10Evidence(relative) {
  const normalized = toPosix(relative);
  return (
    normalized.startsWith(`${evidencePrefix}/runs/`) ||
    normalized === `${evidencePrefix}/verification-latest.json` ||
    normalized.startsWith(`${evidencePrefix}/playwright-artifacts/`) ||
    normalized.startsWith(`${evidencePrefix}/playwright-report/`) ||
    normalized.startsWith(`${evidencePrefix}/mysql/`) ||
    (normalized.startsWith(`${evidencePrefix}/generated/`) &&
      !normalized.endsWith("/.gitkeep")) ||
    (normalized.startsWith(`${evidencePrefix}/screenshots/`) &&
      !normalized.endsWith("/.gitkeep"))
  );
}

export function partitionCandidateFiles(relativePaths) {
  const generatedEvidence = [];
  const source = [];
  for (const relative of [...new Set(relativePaths)].sort()) {
    (isGeneratedDay10Evidence(relative) ? generatedEvidence : source).push(relative);
  }
  return { generatedEvidence, source };
}

export function parseNullDelimitedGitPaths(stdout) {
  if (typeof stdout !== "string") {
    throw new Error("NUL-delimited Git output must be a string");
  }
  return stdout.split("\0").filter((relative) => relative.length > 0);
}

const resolveSafeEvidencePath = (repositoryRoot, relative) => {
  if (
    typeof relative !== "string" ||
    relative.length === 0 ||
    relative.includes("\\") ||
    path.posix.normalize(relative) !== relative ||
    path.posix.isAbsolute(relative) ||
    relative === ".." ||
    relative.startsWith("../")
  ) {
    throw new Error(`Unsafe evidence path ${JSON.stringify(relative)}`);
  }
  const absolute = path.resolve(repositoryRoot, ...relative.split("/"));
  const evidenceRoot = path.resolve(repositoryRoot, ...evidencePrefix.split("/"));
  const candidate = comparablePath(absolute);
  const parent = comparablePath(evidenceRoot);
  if (candidate !== parent && !candidate.startsWith(`${parent}${path.sep}`)) {
    throw new Error(`Evidence path escapes ${evidencePrefix}: ${relative}`);
  }
  return absolute;
};

const isWithin = (candidate, parent) => {
  const comparableCandidate = comparablePath(candidate);
  const comparableParent = comparablePath(parent);
  return (
    comparableCandidate === comparableParent ||
    comparableCandidate.startsWith(`${comparableParent}${path.sep}`)
  );
};

const missingPath = (error) =>
  error && typeof error === "object" && "code" in error && error.code === "ENOENT";

const parseJsonBytes = (label, bytes) => {
  if (!(bytes instanceof Uint8Array)) {
    throw new Error(`${label} bytes are missing`);
  }
  try {
    return JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    throw new Error(`${label} bytes are not valid JSON`);
  }
};

export async function assertSafeEvidencePath(
  repositoryRoot,
  relative,
  { allowMissingLeaf = false } = {},
) {
  const absolute = resolveSafeEvidencePath(repositoryRoot, relative);
  const repositoryReal = await realpath(repositoryRoot);
  const evidenceRoot = path.resolve(repositoryRoot, ...evidencePrefix.split("/"));
  let current = path.resolve(repositoryRoot);
  for (const segment of evidencePrefix.split("/")) {
    current = path.join(current, segment);
    const detail = await lstat(current);
    if (detail.isSymbolicLink()) {
      throw new Error(`Evidence root contains a symbolic link or junction: ${relative}`);
    }
    const currentReal = await realpath(current);
    if (!isWithin(currentReal, repositoryReal)) {
      throw new Error(`Evidence root resolves outside the repository: ${currentReal}`);
    }
  }
  const evidenceReal = await realpath(evidenceRoot);
  if (!isWithin(evidenceReal, repositoryReal)) {
    throw new Error(`Evidence root resolves outside the repository: ${evidenceReal}`);
  }
  const suffix = relative.slice(evidencePrefix.length).replace(/^\//u, "");
  const segments = suffix ? suffix.split("/") : [];
  current = evidenceRoot;
  for (const segment of segments) {
    current = path.join(current, segment);
    let detail;
    try {
      detail = await lstat(current);
    } catch (error) {
      // Once the first missing component is reached, every remaining component
      // is still lexically confined below the last verified real directory.
      if (allowMissingLeaf && missingPath(error)) {
        return absolute;
      }
      throw error;
    }
    if (detail.isSymbolicLink()) {
      throw new Error(`Evidence path contains a symbolic link or junction: ${relative}`);
    }
    const currentReal = await realpath(current);
    if (!isWithin(currentReal, evidenceReal)) {
      throw new Error(`Evidence path resolves outside ${evidencePrefix}: ${relative}`);
    }
  }
  return absolute;
}

const assertEvidencePathMissing = async (repositoryRoot, relative) => {
  const absolute = await assertSafeEvidencePath(repositoryRoot, relative, {
    allowMissingLeaf: true,
  });
  try {
    await lstat(absolute);
  } catch (error) {
    if (missingPath(error)) return absolute;
    throw error;
  }
  throw new Error(`Evidence path already exists: ${relative}`);
};

const runRelativeFromDirectory = (repositoryRoot, runDirectory) => {
  const relative = toPosix(path.relative(repositoryRoot, runDirectory));
  if (!/^docs\/evidence\/day10\/runs\/[a-zA-Z0-9._-]+$/u.test(relative)) {
    throw new Error(`Unexpected clean-room run directory ${JSON.stringify(relative)}`);
  }
  return relative;
};

const assertRunRelative = (runRelative) => {
  if (!/^docs\/evidence\/day10\/runs\/[a-zA-Z0-9._-]+$/u.test(runRelative)) {
    throw new Error(`Unexpected clean-room run path ${JSON.stringify(runRelative)}`);
  }
};

export function expectedCleanRoomSharedRoots(runRelative) {
  assertRunRelative(runRelative);
  return [
    runRelative,
    `${evidencePrefix}/generated`,
    `${evidencePrefix}/mysql`,
    `${evidencePrefix}/playwright-artifacts`,
    `${evidencePrefix}/playwright-report`,
    `${evidencePrefix}/screenshots`,
  ];
}

export function expectedCleanRoomImportRoots(runRelative) {
  assertRunRelative(runRelative);
  const snapshotRoot = `${runRelative}/clean-room-import`;
  return [
    `${snapshotRoot}/verifier-run`,
    `${snapshotRoot}/generated`,
    `${snapshotRoot}/mysql`,
    `${snapshotRoot}/playwright-artifacts`,
    `${snapshotRoot}/playwright-report`,
    `${snapshotRoot}/screenshots`,
  ];
}

export const evidenceManifestSha256 = (artifacts) => sha256(JSON.stringify(artifacts));

export function remapEvidenceArtifacts(artifacts, sourceRoots, destinationRoots) {
  if (
    !Array.isArray(artifacts) ||
    !Array.isArray(sourceRoots) ||
    !Array.isArray(destinationRoots) ||
    sourceRoots.length !== destinationRoots.length
  ) {
    throw new Error("Evidence manifest root mapping is incomplete");
  }
  const mapped = artifacts.map((artifact) => {
    const indexes = sourceRoots
      .map((root, index) => (artifact?.path?.startsWith(`${root}/`) ? index : -1))
      .filter((index) => index >= 0);
    if (indexes.length !== 1) {
      throw new Error(`Evidence artifact has an ambiguous source root: ${artifact?.path}`);
    }
    const index = indexes[0];
    return {
      ...artifact,
      path: `${destinationRoots[index]}${artifact.path.slice(sourceRoots[index].length)}`,
    };
  });
  mapped.sort((left, right) => left.path.localeCompare(right.path));
  return mapped;
}

export async function buildEvidenceManifest(repositoryRoot, requiredImportRoots) {
  const artifacts = [];
  const walk = async (absoluteDirectory, relativeDirectory) => {
    const entries = await readdir(absoluteDirectory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const relative = `${relativeDirectory}/${entry.name}`;
      const absolute = await assertSafeEvidencePath(repositoryRoot, relative);
      if (entry.isDirectory()) {
        await walk(absolute, relative);
      } else if (entry.isFile()) {
        const bytes = await readFile(absolute);
        artifacts.push({ path: relative, bytes: bytes.length, sha256: sha256(bytes) });
      } else {
        throw new Error(`Unsupported evidence entry ${relative}`);
      }
    }
  };

  for (const relativeRoot of requiredImportRoots) {
    const absoluteRoot = await assertSafeEvidencePath(repositoryRoot, relativeRoot);
    await walk(absoluteRoot, relativeRoot);
  }
  artifacts.sort((left, right) => left.path.localeCompare(right.path));
  const paths = artifacts.map((artifact) => artifact.path);
  if (new Set(paths).size !== paths.length) {
    throw new Error("Clean-room evidence manifest contains duplicate paths");
  }
  return { artifacts, artifactManifestSha256: evidenceManifestSha256(artifacts) };
}

export async function verifyEvidenceManifest(
  repositoryRoot,
  requiredImportRoots,
  artifacts,
  expectedManifestSha256,
  { allowAdditionalArtifacts = false } = {},
) {
  try {
    if (!Array.isArray(requiredImportRoots) || !Array.isArray(artifacts)) {
      throw new Error("Clean-room import manifest is not an array");
    }
    if (evidenceManifestSha256(artifacts) !== expectedManifestSha256) {
      throw new Error("Clean-room import manifest hash mismatch");
    }
    const paths = artifacts.map((artifact) => artifact?.path);
    if (
      paths.some((relative) => typeof relative !== "string") ||
      new Set(paths).size !== paths.length ||
      JSON.stringify(paths) !==
        JSON.stringify([...paths].sort((left, right) => left.localeCompare(right)))
    ) {
      throw new Error("Clean-room import artifact paths are missing, duplicate, or unsorted");
    }
    for (const relativeRoot of requiredImportRoots) {
      await assertSafeEvidencePath(repositoryRoot, relativeRoot);
      if (!paths.some((relative) => relative.startsWith(`${relativeRoot}/`))) {
        throw new Error(`Clean-room import root has no committed artifact: ${relativeRoot}`);
      }
    }
    for (const artifact of artifacts) {
      if (
        !Number.isInteger(artifact?.bytes) ||
        artifact.bytes < 0 ||
        !/^[a-f0-9]{64}$/u.test(artifact?.sha256 ?? "") ||
        !requiredImportRoots.some((relativeRoot) =>
          artifact.path.startsWith(`${relativeRoot}/`),
        )
      ) {
        throw new Error(`Invalid clean-room import artifact ${JSON.stringify(artifact)}`);
      }
      const absolute = await assertSafeEvidencePath(repositoryRoot, artifact.path);
      const bytes = await readFile(absolute);
      if (bytes.length !== artifact.bytes || sha256(bytes) !== artifact.sha256) {
        throw new Error(`Clean-room imported artifact drifted: ${artifact.path}`);
      }
    }
    const observed = await buildEvidenceManifest(repositoryRoot, requiredImportRoots);
    if (allowAdditionalArtifacts) {
      const observedByPath = new Map(
        observed.artifacts.map((artifact) => [artifact.path, artifact]),
      );
      for (const artifact of artifacts) {
        if (JSON.stringify(observedByPath.get(artifact.path)) !== JSON.stringify(artifact)) {
          throw new Error(`Clean-room imported artifact drifted: ${artifact.path}`);
        }
      }
    } else if (JSON.stringify(observed.artifacts) !== JSON.stringify(artifacts)) {
      throw new Error("Clean-room imported artifact set drifted");
    }
    return { valid: true, reason: null, artifactCount: artifacts.length };
  } catch (error) {
    return {
      valid: false,
      reason: error instanceof Error ? error.message : String(error),
      artifactCount: Array.isArray(artifacts) ? artifacts.length : null,
    };
  }
}

export async function prepareCleanRoomImportCommit({
  repositoryRoot,
  runDirectory,
  reportBytes,
  terminalCommitBytes,
  latestBytes,
  requiredImportRoots,
  artifacts,
  manifestSha256,
  sourceFreeze,
  wrapperStartedAt,
}) {
  const runRelative = runRelativeFromDirectory(repositoryRoot, runDirectory);
  const expectedRoots = expectedCleanRoomImportRoots(runRelative);
  if (JSON.stringify(requiredImportRoots) !== JSON.stringify(expectedRoots)) {
    throw new Error("Clean-room import roots do not match the frozen artifact contract");
  }
  const manifest = await verifyEvidenceManifest(
    repositoryRoot,
    requiredImportRoots,
    artifacts,
    manifestSha256,
  );
  if (!manifest.valid) throw new Error(manifest.reason);

  const reportPath = `${runRelative}/verification.json`;
  const terminalPath = `${runRelative}/terminal-commit.json`;
  const latestPath = `${evidencePrefix}/verification-latest.json`;
  const actualReportBytes = await readFile(
    await assertSafeEvidencePath(repositoryRoot, reportPath),
  );
  const actualTerminalCommitBytes = await readFile(
    await assertSafeEvidencePath(repositoryRoot, terminalPath),
  );
  const actualLatestBytes = await readFile(
    await assertSafeEvidencePath(repositoryRoot, latestPath),
  );
  if (
    !Buffer.from(actualReportBytes).equals(Buffer.from(reportBytes)) ||
    !Buffer.from(actualTerminalCommitBytes).equals(Buffer.from(terminalCommitBytes)) ||
    !Buffer.from(actualLatestBytes).equals(Buffer.from(latestBytes))
  ) {
    throw new Error("Clean-room verifier/import raw bytes are detached from imported files");
  }
  const report = parseJsonBytes("Clean-room report", reportBytes);
  const terminalCommit = parseJsonBytes(
    "Clean-room terminal commit",
    terminalCommitBytes,
  );
  const reportSha256 = sha256(reportBytes);
  const terminalCommitSha256 = sha256(terminalCommitBytes);
  if (
    report?.schemaVersion !== 1 ||
    report?.gate !== "sunaar-day10" ||
    report?.status !== "passed" ||
    report?.mode !== "full" ||
    report?.cleanup?.status !== "passed" ||
    report?.runEnvironment?.cleanRoom?.verified !== true ||
    report?.evidencePath !== reportPath ||
    terminalCommit?.schemaVersion !== 1 ||
    terminalCommit?.gate !== "sunaar-day10" ||
    terminalCommit?.status !== "committed" ||
    terminalCommit?.report !== "verification.json" ||
    terminalCommit?.reportSha256 !== reportSha256 ||
    terminalCommit?.latestSha256 !== reportSha256 ||
    terminalCommit?.startedAt !== report?.startedAt ||
    terminalCommit?.completedAt !== report?.completedAt ||
    terminalCommit?.repository?.commit !== report?.repository?.commit ||
    terminalCommit?.repository?.sourceFingerprintSha256 !==
      report?.repository?.sourceFingerprint?.sha256 ||
    sha256(latestBytes) !== reportSha256 ||
    sourceFreeze?.commit !== report?.repository?.commit ||
    !Number.isFinite(new Date(wrapperStartedAt).getTime())
  ) {
    throw new Error("Clean-room verifier/import identity is incomplete or inconsistent");
  }

  const commit = {
    schemaVersion: 1,
    gate: CLEAN_ROOM_IMPORT_GATE,
    status: "committed",
    candidate: {
      commit: report.repository.commit,
      sourceFingerprintSha256: report.repository.sourceFingerprint.sha256,
    },
    verification: {
      path: reportPath,
      sha256: reportSha256,
      startedAt: report.startedAt,
      completedAt: report.completedAt,
    },
    verifierTerminalCommit: {
      path: terminalPath,
      sha256: terminalCommitSha256,
    },
    latestSha256AtImport: sha256(latestBytes),
    requiredImportRoots: structuredClone(requiredImportRoots),
    artifactManifestSha256: manifestSha256,
    artifacts: structuredClone(artifacts),
    sourceFreeze: structuredClone(sourceFreeze),
    wrapperStartedAt,
    committedAt: new Date().toISOString(),
  };
  const targetRelative = `${runRelative}/${importCommitName}`;
  const temporaryRelative = `${targetRelative}.${process.pid}.${Date.now()}.tmp`;
  const target = await assertEvidencePathMissing(repositoryRoot, targetRelative);
  const temporary = await assertSafeEvidencePath(repositoryRoot, temporaryRelative, {
    allowMissingLeaf: true,
  });
  const bytes = Buffer.from(`${JSON.stringify(commit, null, 2)}\n`);
  await writeFile(temporary, bytes, { flag: "wx" });
  await assertSafeEvidencePath(repositoryRoot, temporaryRelative);
  const frozenRoots = Object.freeze([...requiredImportRoots]);
  const frozenArtifacts = Object.freeze(
    artifacts.map((artifact) => Object.freeze({ ...artifact })),
  );
  const summary = Object.freeze({
    path: targetRelative,
    sha256: sha256(bytes),
    committedAt: commit.committedAt,
    artifactCount: artifacts.length,
    artifactManifestSha256: manifestSha256,
  });
  const verification = Object.freeze({
    repositoryRoot,
    requiredImportRoots: frozenRoots,
    artifacts: frozenArtifacts,
    manifestSha256,
  });
  return Object.freeze({
    target,
    targetRelative,
    temporary,
    temporaryRelative,
    summary,
    verification,
  });
}

export async function finalizeCleanRoomImportCommit(
  prepared,
  { assertNotInterrupted, publishTerminalSidecar, seal },
) {
  if (
    typeof assertNotInterrupted !== "function" ||
    typeof publishTerminalSidecar !== "function" ||
    typeof seal !== "function"
  ) {
    throw new Error("Clean-room terminal callbacks are incomplete");
  }
  const repositoryRoot = prepared?.verification?.repositoryRoot;
  const requiredImportRoots = [...(prepared?.verification?.requiredImportRoots ?? [])];
  const artifacts = (prepared?.verification?.artifacts ?? []).map((artifact) => ({
    ...artifact,
  }));
  const manifestSha256 = prepared?.verification?.manifestSha256;
  const temporaryRelative = prepared?.temporaryRelative;
  const targetRelative = prepared?.targetRelative;
  const summary = Object.freeze({ ...(prepared?.summary ?? {}) });
  if (
    typeof repositoryRoot !== "string" ||
    typeof temporaryRelative !== "string" ||
    typeof targetRelative !== "string" ||
    summary.path !== targetRelative
  ) {
    throw new Error("Prepared clean-room import state is incomplete");
  }
  assertNotInterrupted();
  const beforeSidecar = await verifyEvidenceManifest(
    repositoryRoot,
    requiredImportRoots,
    artifacts,
    manifestSha256,
  );
  if (!beforeSidecar.valid) throw new Error(beforeSidecar.reason);
  const temporary = await assertSafeEvidencePath(
    repositoryRoot,
    temporaryRelative,
  );
  const target = await assertEvidencePathMissing(repositoryRoot, targetRelative);
  const preparedBytes = await readFile(temporary);
  if (sha256(preparedBytes) !== summary.sha256) {
    throw new Error("Prepared clean-room import commit drifted before publication");
  }
  assertNotInterrupted();
  await publishTerminalSidecar(summary);
  assertNotInterrupted();
  const atSeal = await verifyEvidenceManifest(
    repositoryRoot,
    requiredImportRoots,
    artifacts,
    manifestSha256,
  );
  if (!atSeal.valid) throw new Error(atSeal.reason);
  const sealedTemporary = await assertSafeEvidencePath(repositoryRoot, temporaryRelative);
  const sealedTarget = await assertEvidencePathMissing(repositoryRoot, targetRelative);
  if (
    sealedTemporary !== temporary ||
    sealedTarget !== target ||
    sha256(await readFile(sealedTemporary)) !== summary.sha256
  ) {
    throw new Error("Prepared clean-room import commit drifted at terminal seal");
  }
  assertNotInterrupted();
  // No event-loop turn exists between this synchronous seal and the same-directory
  // atomic rename. A queued signal therefore observes either no seal or a committed file.
  seal();
  renameSync(sealedTemporary, sealedTarget);
  return summary;
}

export async function inspectCleanRoomImportCommit({
  repositoryRoot,
  runDirectory,
  report,
  reportBytes,
  terminalCommit,
}) {
  const runRelative = runRelativeFromDirectory(repositoryRoot, runDirectory);
  const relative = `${runRelative}/${importCommitName}`;
  let parsedReport;
  try {
    parsedReport = parseJsonBytes("Clean-room predecessor report", reportBytes);
  } catch (error) {
    return {
      required: report?.runEnvironment?.cleanRoom?.verified === true,
      valid: false,
      path: relative,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  if (parsedReport?.runEnvironment?.cleanRoom?.verified !== true) {
    return { required: false, valid: null, path: relative, reason: "not-clean-room" };
  }
  if (JSON.stringify(parsedReport) !== JSON.stringify(report)) {
    return {
      required: true,
      valid: false,
      path: relative,
      reason: "clean-room-report-object-bytes-mismatch",
    };
  }
  const reportPath = `${runRelative}/verification.json`;
  const terminalPath = `${runRelative}/terminal-commit.json`;
  let actualReportBytes;
  let actualTerminalBytes;
  let parsedTerminal;
  try {
    actualReportBytes = await readFile(
      await assertSafeEvidencePath(repositoryRoot, reportPath),
    );
    actualTerminalBytes = await readFile(
      await assertSafeEvidencePath(repositoryRoot, terminalPath),
    );
    parsedTerminal = parseJsonBytes("Clean-room predecessor terminal commit", actualTerminalBytes);
  } catch (error) {
    return {
      required: true,
      valid: false,
      path: relative,
      reason: missingPath(error)
        ? "missing-clean-room-predecessor-bytes"
        : error instanceof Error
          ? error.message
          : String(error),
    };
  }
  const reportSha256 = sha256(reportBytes);
  const terminalSha256 = sha256(actualTerminalBytes);
  if (
    !Buffer.from(actualReportBytes).equals(Buffer.from(reportBytes)) ||
    terminalCommit?.required !== true ||
    terminalCommit?.valid !== true ||
    terminalCommit?.sha256 !== terminalSha256 ||
    parsedTerminal?.schemaVersion !== 1 ||
    parsedTerminal?.gate !== "sunaar-day10" ||
    parsedTerminal?.status !== "committed" ||
    parsedTerminal?.report !== "verification.json" ||
    parsedTerminal?.reportSha256 !== reportSha256 ||
    parsedTerminal?.latestSha256 !== reportSha256 ||
    parsedTerminal?.startedAt !== parsedReport?.startedAt ||
    parsedTerminal?.completedAt !== parsedReport?.completedAt ||
    parsedTerminal?.repository?.commit !== parsedReport?.repository?.commit ||
    parsedTerminal?.repository?.sourceFingerprintSha256 !==
      parsedReport?.repository?.sourceFingerprint?.sha256
  ) {
    return {
      required: true,
      valid: false,
      path: relative,
      reason: "clean-room-predecessor-raw-identity-mismatch",
    };
  }
  let bytes;
  try {
    bytes = await readFile(await assertSafeEvidencePath(repositoryRoot, relative));
  } catch (error) {
    return {
      required: true,
      valid: false,
      path: relative,
      reason:
        error && typeof error === "object" && "code" in error && error.code === "ENOENT"
          ? "missing-clean-room-import-commit"
          : error instanceof Error
            ? error.message
            : String(error),
    };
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
      reason: "unreadable-clean-room-import-commit",
    };
  }

  const expectedRoots = expectedCleanRoomImportRoots(runRelative);
  let reason = null;
  if (
    commit?.schemaVersion !== 1 ||
    commit?.gate !== CLEAN_ROOM_IMPORT_GATE ||
    commit?.status !== "committed" ||
    commit?.candidate?.commit !== parsedReport?.repository?.commit ||
    commit?.candidate?.sourceFingerprintSha256 !==
      parsedReport?.repository?.sourceFingerprint?.sha256 ||
    commit?.verification?.path !== reportPath ||
    commit?.verification?.sha256 !== reportSha256 ||
    commit?.verification?.startedAt !== parsedReport?.startedAt ||
    commit?.verification?.completedAt !== parsedReport?.completedAt ||
    commit?.verifierTerminalCommit?.path !== terminalPath ||
    commit?.verifierTerminalCommit?.sha256 !== terminalSha256 ||
    commit?.sourceFreeze?.commit !== parsedReport?.repository?.commit ||
    JSON.stringify(commit?.requiredImportRoots) !== JSON.stringify(expectedRoots)
  ) {
    reason = "clean-room-import-commit-identity-mismatch";
  }
  let manifest = { valid: false, artifactCount: null, reason };
  if (!reason) {
    manifest = await verifyEvidenceManifest(
      repositoryRoot,
      expectedRoots,
      commit.artifacts,
      commit.artifactManifestSha256,
    );
    reason = manifest.reason;
  }
  const valid = !reason && manifest.valid;
  return {
    required: true,
    valid,
    path: relative,
    sha256: sha256(bytes),
    artifactCount: manifest.artifactCount,
    artifactManifestSha256: commit?.artifactManifestSha256 ?? null,
    reason: valid ? null : reason,
  };
}
