import { timingSafeEqual } from "node:crypto";

export const CLOSURE_SHUTDOWN_PATH = "/__sunaar/closure/shutdown";
export const CLOSURE_SHUTDOWN_HEADER = "x-sunaar-closure-secret";

export const isLoopbackAddress = (address: string | undefined): boolean => {
  if (!address) return false;
  const normalized = address.trim().toLowerCase();
  return (
    normalized === "127.0.0.1" ||
    normalized === "::1" ||
    normalized === "::ffff:127.0.0.1"
  );
};

export const closureSecretMatches = (
  provided: string | string[] | undefined,
  expected: string,
): boolean => {
  if (typeof provided !== "string") return false;
  const left = Buffer.from(provided, "utf8");
  const right = Buffer.from(expected, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
};
