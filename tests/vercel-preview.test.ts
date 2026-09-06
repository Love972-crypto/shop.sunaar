import assert from "node:assert/strict";
import test from "node:test";
import { resolveLocalApiBase } from "../lib/local-network-origin";
import { GET, POST } from "../app/v1/[...path]/route";

test("hosted browsers use same-origin preview handling, not local API ports", () => {
  assert.equal(resolveLocalApiBase("", { hostname: "shop-sunaar.vercel.app", protocol: "https:" }), "/v1");
  assert.equal(resolveLocalApiBase("", { hostname: "192.168.1.8", protocol: "http:" }), "http://192.168.1.8:4200/v1");
  assert.equal(resolveLocalApiBase("https://commerce.example.com/v1", { hostname: "shop-sunaar.vercel.app", protocol: "https:" }), "https://commerce.example.com/v1");
});

test("unconnected preview commerce fails explicitly without accepting orders", async () => {
  for (const handler of [GET, POST]) {
    const response = handler();
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const body = await response.json();
    assert.equal(body.ok, false);
    assert.equal(body.error.code, "CATALOGUE_PREVIEW_ONLY");
    assert.match(body.error.message, /not connected yet/);
  }
});
