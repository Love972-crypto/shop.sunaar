import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, existsSync } from "node:fs";
import { resolveLocalApiBase } from "../lib/local-network-origin";
import { GET, POST } from "../app/v1/[...path]/route";

test("source-media exclusions cannot also remove public videos or API media routes", () => {
  const rules = readFileSync(new URL("../.vercelignore", import.meta.url), "utf8").split(/\r?\n/);
  for (const directory of ["media", "videos"]) {
    assert.ok(rules.includes(`/${directory}/`));
    assert.ok(!rules.includes(`${directory}/`));
  }
  for (const asset of [
    "public/videos/sunaar-brand-prelude-v2/sunaar-jewellery-logo-reveal-v2.mp4",
    "public/videos/sunaar-hero-v5/hero-cinema-studio-sharp-profile-v2.mp4",
    "public/videos/sunaar-hero-v3/hero-autoplay-mobile-preview-v3.mp4",
    "public/images/sunaar/sunaar-brand-lockup.png",
    "public/images/sunaar/flow-hero-inputs-v1/sunaar-talwarsons-first-frame-sharp-profile-v2.png",
  ]) {
    assert.ok(existsSync(new URL(`../${asset}`, import.meta.url)), asset);
  }
});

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
