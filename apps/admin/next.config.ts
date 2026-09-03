import type { NextConfig } from "next";

const embeddedReleaseCommit = process.env.RELEASE_COMMIT?.trim() || "working-tree";
const embeddedBuildId = process.env.SUNAAR_BUILD_ID?.trim() || "working-tree";

const nextConfig: NextConfig = {
  // Next treats localhost and its numeric loopback alias as different dev origins.
  // Keep both local entry points hydrated without admitting arbitrary network origins.
  allowedDevOrigins: ["localhost", "127.0.0.1"],
  poweredByHeader: false,
  env: {
    SUNAAR_EMBEDDED_RELEASE_COMMIT: embeddedReleaseCommit,
    SUNAAR_EMBEDDED_BUILD_ID: embeddedBuildId,
  },
};

export default nextConfig;
