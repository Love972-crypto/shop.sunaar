import { readFile } from "node:fs/promises";
import { basename, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";

export type BuildIdentity = {
  releaseCommit: string;
  buildId: string;
};

type BuildIdentityFile = BuildIdentity & {
  schemaVersion: 1;
};

type LoadBuildIdentityOptions = {
  artifactUrl?: URL;
  environment?: NodeJS.ProcessEnv;
  requireArtifact?: boolean;
};

const identityValue = (value: unknown, name: string): string => {
  if (typeof value !== "string") {
    throw new Error(`API build identity artifact ${name} must be a string`);
  }
  const normalized = value.trim();
  if (!/^[\x21-\x7e]{1,256}$/u.test(normalized)) {
    throw new Error(
      `API build identity artifact ${name} must be 1-256 printable non-space ASCII characters`,
    );
  }
  return normalized;
};

const parseBuildIdentity = (source: string): BuildIdentity => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    throw new Error("API build identity artifact must contain valid JSON", { cause: error });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("API build identity artifact must contain an object");
  }
  const candidate = parsed as Partial<BuildIdentityFile>;
  if (candidate.schemaVersion !== 1) {
    throw new Error("API build identity artifact schemaVersion must be 1");
  }
  return {
    releaseCommit: identityValue(candidate.releaseCommit, "releaseCommit"),
    buildId: identityValue(candidate.buildId, "buildId"),
  };
};

const isCompiledModule = (): boolean => {
  const modulePath = fileURLToPath(import.meta.url);
  return extname(modulePath) === ".js" && basename(dirname(modulePath)).toLowerCase() === "dist";
};

const environmentIdentity = (environment: NodeJS.ProcessEnv): BuildIdentity => ({
  releaseCommit: identityValue(environment.RELEASE_COMMIT || "working-tree", "releaseCommit"),
  buildId: identityValue(environment.SUNAAR_BUILD_ID || "working-tree", "buildId"),
});

export const loadBuildIdentity = async (
  options: LoadBuildIdentityOptions = {},
): Promise<BuildIdentity> => {
  const artifactUrl = options.artifactUrl ?? new URL("./build-identity.json", import.meta.url);
  const requireArtifact = options.requireArtifact ?? isCompiledModule();
  try {
    return parseBuildIdentity(await readFile(artifactUrl, "utf8"));
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? (error as NodeJS.ErrnoException).code
        : undefined;
    if (code === "ENOENT" && !requireArtifact) {
      return environmentIdentity(options.environment ?? process.env);
    }
    if (code === "ENOENT") {
      throw new Error(`Required API build identity artifact is missing at ${artifactUrl.href}`, {
        cause: error,
      });
    }
    throw error;
  }
};
