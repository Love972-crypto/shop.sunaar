import { mkdir, readFile, writeFile } from "node:fs/promises";

const buildIdentityUrl = new URL("../dist/build-identity.json", import.meta.url);

const identityValue = (value, fallback, name) => {
  const normalized = (value || fallback).trim();
  if (!/^[\x21-\x7e]{1,256}$/u.test(normalized)) {
    throw new Error(`${name} must be 1-256 printable non-space ASCII characters`);
  }
  return normalized;
};

const identity = {
  schemaVersion: 1,
  releaseCommit: identityValue(process.env.RELEASE_COMMIT, "working-tree", "RELEASE_COMMIT"),
  buildId: identityValue(process.env.SUNAAR_BUILD_ID, "working-tree", "SUNAAR_BUILD_ID"),
};
const serialized = `${JSON.stringify(identity, null, 2)}\n`;

await mkdir(new URL("../dist/", import.meta.url), { recursive: true });
await writeFile(buildIdentityUrl, serialized, { encoding: "utf8" });

const persisted = await readFile(buildIdentityUrl, "utf8");
if (persisted !== serialized) {
  throw new Error("API build identity verification failed after writing the compiled artifact");
}

process.stdout.write(
  `Embedded API build identity ${identity.releaseCommit} / ${identity.buildId}\n`,
);
