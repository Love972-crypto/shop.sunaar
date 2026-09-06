import type { NextConfig } from "next";

const embeddedReleaseCommit = process.env.RELEASE_COMMIT?.trim() || "working-tree";
const embeddedBuildId = process.env.SUNAAR_BUILD_ID?.trim() || "working-tree";

const nextConfig: NextConfig = {
  typescript: {
    tsconfigPath: process.env.VERCEL === "1" ? "tsconfig.vercel.json" : "tsconfig.json",
  },
  // These derived names are compiled into the artifact by Next/vinext. Runtime
  // RELEASE_COMMIT/SUNAAR_BUILD_ID values therefore cannot make a stale build
  // report the identity of a newer candidate.
  env: {
    SUNAAR_EMBEDDED_RELEASE_COMMIT: embeddedReleaseCommit,
    SUNAAR_EMBEDDED_BUILD_ID: embeddedBuildId,
  },
};

export default nextConfig;
