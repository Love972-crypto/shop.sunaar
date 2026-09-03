import assert from "node:assert/strict";
import test from "node:test";

import { POST } from "../app/api/sunaar/chat/route";
import {
  getSunaarStoreDirectory,
  resetSunaarStoreDirectoryCacheForTests,
  SUNAAR_STORE_FAILURE_BACKOFF_MS,
  SUNAAR_STORE_REFRESH_MS,
} from "../lib/sunaar-site-content";
import {
  SUNAAR_STORE_DEFINITIONS,
  SUNAAR_V7_FALLBACK_STORES,
} from "../lib/sunaar-store-data";

const originalFetch = globalThis.fetch;

test.afterEach(() => {
  globalThis.fetch = originalFetch;
  resetSunaarStoreDirectoryCacheForTests();
});

function chatRequest(body: unknown, contentType = "application/json") {
  return new Request("http://localhost:3200/api/sunaar/chat", {
    method: "POST",
    headers: { "content-type": contentType },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

test("assistant proxy forwards only approved chat state and validates the upstream response", async () => {
  let forwarded: Record<string, unknown> | null = null;
  globalThis.fetch = async (_input, init) => {
    forwarded = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({
      answer: "Visit the Chandigarh showroom for a final size confirmation.",
      sessionId: "session-demo-001",
      sessionToken: "token-demo-001",
      whatsapp_handoff_available: true,
    });
  };

  const response = await POST(chatRequest({
    message: "  Which showroom should I visit?  ",
    callbackPhone: "+919999999999",
    lead: true,
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(forwarded, { message: "Which showroom should I visit?" });
  assert.deepEqual((await response.json()).data, {
    answer: "Visit the Chandigarh showroom for a final size confirmation.",
    sessionId: "session-demo-001",
    sessionToken: "token-demo-001",
    whatsappHandoffAvailable: true,
  });
  assert.equal(response.headers.get("cache-control"), "no-store, max-age=0");
});

test("assistant proxy distinguishes busy, timeout and offline recovery states", async () => {
  globalThis.fetch = async () => new Response(null, { status: 429 });
  const busy = await POST(chatRequest({ message: "Show me bridal jewellery" }));
  assert.equal(busy.status, 429);
  assert.equal((await busy.json()).error.code, "ASSISTANT_BUSY");

  globalThis.fetch = async () => {
    const error = new Error("timed out");
    error.name = "AbortError";
    throw error;
  };
  const timeout = await POST(chatRequest({ message: "Where is the showroom?" }));
  assert.equal(timeout.status, 504);
  assert.equal((await timeout.json()).error.code, "ASSISTANT_TIMEOUT");

  globalThis.fetch = async () => {
    throw new Error("offline");
  };
  const offline = await POST(chatRequest({ message: "Help me choose a ring" }));
  assert.equal(offline.status, 503);
  assert.equal((await offline.json()).error.code, "ASSISTANT_OFFLINE");
});

test("assistant proxy rejects malformed input before contacting the bot", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return Response.json({});
  };
  assert.equal((await POST(chatRequest({}, "text/plain"))).status, 415);
  assert.equal((await POST(chatRequest("{bad-json"))).status, 400);
  assert.equal((await POST(chatRequest({ message: "" }))).status, 400);
  assert.equal((await POST(chatRequest({ message: "Hi", sessionId: "only-one" }))).status, 400);
  assert.equal(calls, 0);
});

function upstreamSnapshot() {
  return {
    snapshot: {
      schemaVersion: 1,
      version: 8,
      publishedAt: "2026-08-27T08:00:00.000Z",
      stores: SUNAAR_V7_FALLBACK_STORES.map((store, index) => ({
        key: store.key,
        name: `${store.name} · refreshed`,
        city: store.city,
        address: store.address,
        phone: store.phone,
        timing: store.timing,
        pincode: store.pincode,
        displayOrder: index,
        isVisible: true,
        directionsUrl: store.directionsUrl,
      })),
    },
  };
}

test("showroom directory refreshes every 15 minutes and keeps last-known-good during failure", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) return Response.json(upstreamSnapshot());
    throw new Error("bot unavailable");
  };

  const first = await getSunaarStoreDirectory({ now: 1_000, fetchImpl });
  assert.equal(first.source, "upstream");
  assert.equal(first.stores.length, SUNAAR_STORE_DEFINITIONS.length);
  assert.match(first.stores[0]?.name ?? "", /refreshed/u);

  const cached = await getSunaarStoreDirectory({
    now: 1_000 + SUNAAR_STORE_REFRESH_MS - 1,
    fetchImpl,
  });
  assert.equal(cached.source, "upstream");
  assert.equal(calls, 1);

  const recovered = await getSunaarStoreDirectory({
    now: 1_000 + SUNAAR_STORE_REFRESH_MS,
    fetchImpl,
  });
  assert.equal(recovered.source, "last-known-good");
  assert.deepEqual(recovered.stores, first.stores);
  assert.equal(calls, 2);

  const backedOff = await getSunaarStoreDirectory({
    now: 1_000 + SUNAAR_STORE_REFRESH_MS + SUNAAR_STORE_FAILURE_BACKOFF_MS - 1,
    fetchImpl,
  });
  assert.equal(backedOff.source, "last-known-good");
  assert.equal(calls, 2);
});

test("showroom directory falls back to the complete published-v7 snapshot", async () => {
  const result = await getSunaarStoreDirectory({
    now: 5_000,
    fetchImpl: async () => new Response("unavailable", { status: 503 }),
  });
  assert.equal(result.source, "fallback");
  assert.equal(result.version, 7);
  assert.equal(result.stores.length, 7);
  assert.deepEqual(
    result.stores.map((store) => store.slug),
    SUNAAR_STORE_DEFINITIONS.map((store) => store.slug),
  );
});
