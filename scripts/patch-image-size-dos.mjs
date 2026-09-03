import { createHash } from "node:crypto";
import { readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const packageRoot = path.join(root, "node_modules", "image-size");
const packagePath = path.join(packageRoot, "package.json");
const distRoot = path.join(packageRoot, "dist");
const checkOnly = process.argv.includes("--check");
const expectedVersion = "2.0.2";
const expectedBoxGuards = 18;
const expectedIcnsGuards = 12;
const expectedPatchedSha256 =
  "196f2a633a89c14358ca876e5201b905946816844dc8e771872f0faecf7cd78c";
const originalBoxGuard = "if (input.length - offset < boxSize) return;";
const patchedBoxGuard =
  "if (boxSize < 8 || input.length - offset < boxSize) return;";
const originalIcnsPattern = /^(\s*)imageOffset \+= imageHeader\[1\];$/gmu;
const patchedIcnsMarker =
  'if (imageHeader[1] < 8) throw new TypeError("Invalid ICNS entry length");';

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) return sourceFiles(absolute);
      return /\.(?:cjs|mjs)$/u.test(entry.name) ? [absolute] : [];
    }),
  );
  return nested.flat();
}

function occurrenceCount(source, marker) {
  return source.split(marker).length - 1;
}

function aggregateSha256(records) {
  const hash = createHash("sha256");
  for (const record of records) {
    hash.update(path.relative(distRoot, record.file).replaceAll("\\", "/"));
    hash.update("\0");
    hash.update(record.source);
    hash.update("\0");
  }
  return hash.digest("hex");
}

const packageJson = JSON.parse(await readFile(packagePath, "utf8"));
if (packageJson.version !== expectedVersion) {
  throw new Error(
    `Refusing to patch image-size ${packageJson.version}; mitigation is frozen to ${expectedVersion}`,
  );
}

const files = (await sourceFiles(distRoot)).toSorted();
const records = await Promise.all(
  files.map(async (file) => ({ file, source: await readFile(file, "utf8") })),
);
const receivedSha256 = aggregateSha256(records);
const counts = records.reduce(
  (total, record) => ({
    originalBox: total.originalBox + occurrenceCount(record.source, originalBoxGuard),
    patchedBox: total.patchedBox + occurrenceCount(record.source, patchedBoxGuard),
    originalIcns: total.originalIcns + [...record.source.matchAll(originalIcnsPattern)].length,
    patchedIcns: total.patchedIcns + occurrenceCount(record.source, patchedIcnsMarker),
  }),
  { originalBox: 0, patchedBox: 0, originalIcns: 0, patchedIcns: 0 },
);

const alreadyPatched =
  counts.originalBox === 0 &&
  counts.patchedBox === expectedBoxGuards &&
  counts.originalIcns === expectedIcnsGuards &&
  counts.patchedIcns === expectedIcnsGuards &&
  receivedSha256 === expectedPatchedSha256;
if (alreadyPatched) {
  process.stdout.write(
    `${JSON.stringify({ ok: true, mode: checkOnly ? "check" : "already-patched", version: expectedVersion, boxGuards: counts.patchedBox, icnsGuards: counts.patchedIcns, sha256: receivedSha256 })}\n`,
  );
  process.exit(0);
}

if (checkOnly) {
  throw new Error(
    `image-size DoS mitigation is not installed exactly: ` +
      JSON.stringify({ ...counts, expectedPatchedSha256, receivedSha256 }),
  );
}
if (
  counts.originalBox !== expectedBoxGuards ||
  counts.patchedBox !== 0 ||
  counts.originalIcns !== expectedIcnsGuards ||
  counts.patchedIcns !== 0
) {
  throw new Error(`image-size runtime shape drifted; refusing a partial patch: ${JSON.stringify(counts)}`);
}

for (const record of records) {
  const withBoxGuards = record.source.replaceAll(originalBoxGuard, patchedBoxGuard);
  const patched = withBoxGuards.replace(
    originalIcnsPattern,
    (_match, indentation) =>
      `${indentation}${patchedIcnsMarker}\n${indentation}imageOffset += imageHeader[1];`,
  );
  if (patched === record.source) continue;
  const temporary = `${record.file}.${process.pid}.tmp`;
  await writeFile(temporary, patched, "utf8");
  await rename(temporary, record.file);
}

const verified = await Promise.all(
  files.map(async (file) => ({ file, source: await readFile(file, "utf8") })),
);
const finalBoxGuards = verified.reduce(
  (total, record) => total + occurrenceCount(record.source, patchedBoxGuard),
  0,
);
const finalIcnsGuards = verified.reduce(
  (total, record) => total + occurrenceCount(record.source, patchedIcnsMarker),
  0,
);
const finalSha256 = aggregateSha256(verified);
if (
  finalBoxGuards !== expectedBoxGuards ||
  finalIcnsGuards !== expectedIcnsGuards ||
  finalSha256 !== expectedPatchedSha256
) {
  throw new Error(
    `image-size patch output drifted: ` +
      JSON.stringify({ finalBoxGuards, finalIcnsGuards, expectedPatchedSha256, finalSha256 }),
  );
}
process.stdout.write(
  `${JSON.stringify({ ok: true, mode: "patched", version: expectedVersion, boxGuards: finalBoxGuards, icnsGuards: finalIcnsGuards, sha256: finalSha256 })}\n`,
);
