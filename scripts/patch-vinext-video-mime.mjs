import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const packagePath = path.join(root, "node_modules", "vinext", "package.json");
const runtimePath = path.join(
  root,
  "node_modules",
  "vinext",
  "dist",
  "server",
  "static-file-cache.js",
);
const checkOnly = process.argv.includes("--check");
const expectedVersion = "0.2.1";
const expectedPristineSha256 =
  "b30e28a75d4d6f2fc28b9ac955107e6f515b3e9d9366995b1a1b6c71f9808a22";
const expectedPatchedSha256 =
  "499228538608109b0730a2828a4563c578081b3991e23302c8e0aa87910c0721";
const insertionPoint = '\t".webp": "image/webp",';
const mp4Marker = '\t".mp4": "video/mp4",';
const webmMarker = '\t".webm": "video/webm",';
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

const packageJson = JSON.parse(await readFile(packagePath, "utf8"));
if (packageJson.version !== expectedVersion) {
  throw new Error(
    `Refusing to patch vinext ${packageJson.version}; video MIME patch is frozen to ${expectedVersion}`,
  );
}

const sourceBytes = await readFile(runtimePath);
const source = sourceBytes.toString("utf8");
const sourceSha256 = sha256(sourceBytes);
const mp4Count = source.split(mp4Marker).length - 1;
const webmCount = source.split(webmMarker).length - 1;

if (
  mp4Count === 1 &&
  webmCount === 1 &&
  sourceSha256 === expectedPatchedSha256
) {
  process.stdout.write(
    `${JSON.stringify({ ok: true, mode: checkOnly ? "check" : "already-patched", version: expectedVersion, videoMimeTypes: ["video/mp4", "video/webm"], sha256: sourceSha256 })}\n`,
  );
  process.exit(0);
}

const insertionCount = source.split(insertionPoint).length - 1;
if (checkOnly) {
  throw new Error(
    `Vinext video MIME patch is not installed exactly: ${JSON.stringify({ insertionCount, mp4Count, webmCount, expectedSha256: expectedPatchedSha256, receivedSha256: sourceSha256 })}`,
  );
}
if (
  insertionCount !== 1 ||
  mp4Count !== 0 ||
  webmCount !== 0 ||
  sourceSha256 !== expectedPristineSha256
) {
  throw new Error(
    `Vinext static MIME table drifted; refusing a partial patch: ${JSON.stringify({ insertionCount, mp4Count, webmCount, expectedSha256: expectedPristineSha256, receivedSha256: sourceSha256 })}`,
  );
}

const patched = source.replace(
  insertionPoint,
  `${insertionPoint}\n${mp4Marker}\n${webmMarker}`,
);
const patchedSha256 = sha256(patched);
if (patchedSha256 !== expectedPatchedSha256) {
  throw new Error(
    `Vinext video MIME patch output drifted: ${JSON.stringify({ expectedSha256: expectedPatchedSha256, receivedSha256: patchedSha256 })}`,
  );
}

const temporary = `${runtimePath}.${process.pid}.tmp`;
await writeFile(temporary, patched, "utf8");
await rename(temporary, runtimePath);
process.stdout.write(
  `${JSON.stringify({ ok: true, mode: "patched", version: expectedVersion, videoMimeTypes: ["video/mp4", "video/webm"], sha256: patchedSha256 })}\n`,
);
