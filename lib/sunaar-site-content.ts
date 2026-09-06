import {
  directionsForAddress,
  type StoreDirectoryResult,
  type SunaarStore,
  type SunaarStoreKey,
  SUNAAR_STORE_DEFINITIONS,
  SUNAAR_V7_FALLBACK_STORES,
  SUNAAR_WHATSAPP_URL,
} from "@/lib/sunaar-store-data";

export const SUNAAR_STORE_REFRESH_MS = 15 * 60 * 1_000;
export const SUNAAR_STORE_FAILURE_BACKOFF_MS = 60 * 1_000;
const DEFAULT_TIMEOUT_MS = 4_000;

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

type StoreCache = {
  current: StoreDirectoryResult;
  lastKnownGood: StoreDirectoryResult | null;
  expiresAt: number;
  retryAt: number;
  inFlight: Promise<StoreDirectoryResult> | null;
};

type UpstreamStore = {
  key: string;
  name: string;
  city: string;
  address: string;
  phone: string;
  timing: string;
  pincode?: string | null;
  displayOrder?: number;
  isVisible?: boolean;
  email?: string | null;
  directionsUrl?: string | null;
};

const fallbackResult = (): StoreDirectoryResult => ({
  stores: SUNAAR_V7_FALLBACK_STORES.map((store) => ({ ...store })),
  whatsappUrl: SUNAAR_WHATSAPP_URL,
  source: "fallback",
  version: 7,
  publishedAt: "2026-08-24T10:50:44.285Z",
  refreshedAt: null,
});

const cacheHost = globalThis as typeof globalThis & { __sunaarStoreDirectoryCache?: StoreCache };

function cacheState() {
  cacheHost.__sunaarStoreDirectoryCache ??= {
    current: fallbackResult(),
    lastKnownGood: null,
    expiresAt: 0,
    retryAt: 0,
    inFlight: null,
  };
  return cacheHost.__sunaarStoreDirectoryCache;
}

function textField(value: unknown, max = 500) {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= max
    ? value.trim()
    : null;
}

function safeDirections(value: unknown, address: string) {
  if (typeof value === "string") {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || url.protocol === "http:") return url.toString();
    } catch {
      // Fall through to a safe generated URL.
    }
  }
  return directionsForAddress(address);
}

function parseSnapshot(payload: unknown, refreshedAt: string): StoreDirectoryResult | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const snapshot = (payload as { snapshot?: unknown }).snapshot;
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return null;
  const record = snapshot as Record<string, unknown>;
  if (record.schemaVersion !== 1 || !Number.isInteger(record.version) || Number(record.version) < 1) return null;
  const publishedAt = textField(record.publishedAt, 80);
  if (!publishedAt || Number.isNaN(Date.parse(publishedAt))) return null;
  if (!Array.isArray(record.stores) || record.stores.length !== SUNAAR_STORE_DEFINITIONS.length) return null;

  const expected = new Map(SUNAAR_STORE_DEFINITIONS.map((definition) => [definition.key, definition]));
  const seen = new Set<string>();
  const parsed: SunaarStore[] = [];

  for (const candidate of record.stores) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
    const row = candidate as Record<string, unknown>;
    const key = textField(row.key, 40) as SunaarStoreKey | null;
    if (!key || seen.has(key) || row.isVisible === false) return null;
    const definition = expected.get(key);
    if (!definition) return null;
    const name = textField(row.name, 160);
    const city = textField(row.city, 120);
    const address = textField(row.address, 500);
    const phone = textField(row.phone, 40);
    const timing = textField(row.timing, 120);
    const pincode = textField(row.pincode, 12);
    if (!name || !city || !address || !phone || !timing || !pincode || !/^[1-9][0-9]{5}$/u.test(pincode)) return null;
    const upstream = row as unknown as UpstreamStore;
    const email = textField(upstream.email, 180);
    seen.add(key);
    parsed.push({
      key,
      slug: definition.slug,
      name,
      city,
      address,
      phone,
      timing,
      pincode,
      displayOrder: Number.isInteger(upstream.displayOrder)
        ? Number(upstream.displayOrder)
        : SUNAAR_STORE_DEFINITIONS.findIndex((item) => item.key === key),
      ...(email ? { email } : {}),
      directionsUrl: safeDirections(upstream.directionsUrl, address),
    });
  }

  if (seen.size !== SUNAAR_STORE_DEFINITIONS.length) return null;
  parsed.sort((left, right) => left.displayOrder - right.displayOrder || left.name.localeCompare(right.name));

  return {
    stores: parsed,
    whatsappUrl: SUNAAR_WHATSAPP_URL,
    source: "upstream",
    version: Number(record.version),
    publishedAt,
    refreshedAt,
  };
}

export type StoreDirectoryReadOptions = {
  now?: number;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
};

export async function getSunaarStoreDirectory(options: StoreDirectoryReadOptions = {}) {
  const now = options.now ?? Date.now();
  const state = cacheState();
  if (process.env.VERCEL === "1" && !process.env.SUNAAR_BOT_API_URL && !options.fetchImpl) {
    return state.current;
  }
  if (now < state.expiresAt || now < state.retryAt) return state.current;
  if (state.inFlight) return state.inFlight;

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const baseUrl = (process.env.SUNAAR_BOT_API_URL ?? "http://127.0.0.1:4000").replace(/\/+$/u, "");

  state.inFlight = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`${baseUrl}/api/public/site-content`, {
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
        headers: { accept: "application/json" },
      });
      if (!response.ok) throw new Error(`Store refresh failed with ${response.status}`);
      const parsed = parseSnapshot(await response.json(), new Date(now).toISOString());
      if (!parsed) throw new Error("Store refresh returned an invalid snapshot");
      state.current = parsed;
      state.lastKnownGood = parsed;
      state.expiresAt = now + SUNAAR_STORE_REFRESH_MS;
      state.retryAt = 0;
      return parsed;
    } catch {
      const previous = state.lastKnownGood;
      state.current = previous
        ? { ...previous, source: "last-known-good" }
        : fallbackResult();
      state.expiresAt = 0;
      state.retryAt = now + SUNAAR_STORE_FAILURE_BACKOFF_MS;
      return state.current;
    } finally {
      clearTimeout(timeout);
      state.inFlight = null;
    }
  })();

  return state.inFlight;
}

export function resetSunaarStoreDirectoryCacheForTests() {
  delete cacheHost.__sunaarStoreDirectoryCache;
}
