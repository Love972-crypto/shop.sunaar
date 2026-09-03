import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const packagePath = path.join(root, "node_modules", "vinext", "package.json");
const runtimePath = path.join(root, "node_modules", "vinext", "dist", "server", "prod-server.js");
const checkOnly = process.argv.includes("--check");
const expectedVersion = "0.2.1";
const expectedPristineSha256 =
  "458e5b37a9db1ff0a37b99428b4e9cd066233ea24834ed3bb93171b37d1356c8";
const expectedPatchedSha256 =
  "2ce53dc3ba31861e57921c404d30c2817d60de7f82667f9cac15f1cb1e96a9f5";
// patch-vinext-video-range.mjs composes two additional guarded pipelines onto
// this runtime. Accept that exact final hash so repeated postinstall runs stay
// idempotent while still rejecting any other node_modules drift.
const expectedComposedSha256 =
  "2d4a82399155cbed982a614da311f8052fa94a6b278bbd5b43ade4dc1960f449";
const marker =
  'err && !(err.code === "ERR_STREAM_PREMATURE_CLOSE" && res.destroyed)';
const videoRangeMarker = "function parseVideoByteRangeRequest(req, size, etag)";
const originalPattern = /if \(err\) \{\n(\s+)console\.warn\(`\[vinext\] Static file stream error for \$\{([^}]+)\}:`, err\.message\);\n\1res\.destroy\(err\);\n\s*\}/gu;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

const packageJson = JSON.parse(await readFile(packagePath, "utf8"));
if (packageJson.version !== expectedVersion) {
  throw new Error(
    `Refusing to patch vinext ${packageJson.version}; closure patch is frozen to ${expectedVersion}`,
  );
}

const sourceBytes = await readFile(runtimePath);
const source = sourceBytes.toString("utf8");
const sourceSha256 = sha256(sourceBytes);
const patchedCount = source.split(marker).length - 1;
const videoRangeCount = source.split(videoRangeMarker).length - 1;
const originalMatches = [...source.matchAll(originalPattern)];

if (
  (patchedCount === 3 || patchedCount === 5) &&
  originalMatches.length === 0 &&
  ((patchedCount === 3 &&
    videoRangeCount === 0 &&
    sourceSha256 === expectedPatchedSha256) ||
    (patchedCount === 5 &&
      videoRangeCount === 1 &&
      sourceSha256 === expectedComposedSha256))
) {
  process.stdout.write(
    `${JSON.stringify({ ok: true, mode: checkOnly ? "check" : "already-patched", version: expectedVersion, guardedPipelines: patchedCount, videoRangesComposed: videoRangeCount === 1, sha256: sourceSha256 })}\n`,
  );
  process.exit(0);
}

if (checkOnly) {
  throw new Error(
    `Vinext static-stream guard is not installed exactly: ` +
      JSON.stringify({
        patchedCount,
        originalCount: originalMatches.length,
        expectedSha256: expectedPatchedSha256,
        receivedSha256: sourceSha256,
      }),
  );
}
if (
  patchedCount !== 0 ||
  originalMatches.length !== 3 ||
  sourceSha256 !== expectedPristineSha256
) {
  throw new Error(
    `Vinext runtime shape drifted; refusing a partial patch: ` +
      JSON.stringify({
        patchedCount,
        originalCount: originalMatches.length,
        expectedSha256: expectedPristineSha256,
        receivedSha256: sourceSha256,
      }),
  );
}

const patched = source.replace(
  originalPattern,
  (_match, indentation, fileExpression) =>
    `if (${marker}) {\n` +
    `${indentation}console.warn(\`[vinext] Static file stream error for \${${fileExpression}}:\`, err.message);\n` +
    `${indentation}res.destroy(err);\n` +
    `\t\t\t}`,
);
const patchedSha256 = sha256(patched);
if (
  patched.split(marker).length - 1 !== 3 ||
  patchedSha256 !== expectedPatchedSha256
) {
  throw new Error(
    `Vinext static-stream patch output drifted: ` +
      JSON.stringify({ expectedSha256: expectedPatchedSha256, receivedSha256: patchedSha256 }),
  );
}

const temporary = `${runtimePath}.${process.pid}.tmp`;
await writeFile(temporary, patched, "utf8");
await rename(temporary, runtimePath);
process.stdout.write(
  `${JSON.stringify({ ok: true, mode: "patched", version: expectedVersion, guardedPipelines: 3, sha256: patchedSha256 })}\n`,
);
