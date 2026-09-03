import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = await readFile(path.join(projectRoot, "SUNAAR_Boss_Demo.html"), "utf8");
const inlineScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
  (match) => match[1],
);

for (const source of inlineScripts) {
  // Compile without executing to catch syntax errors while keeping validation headless.
  new Function(source);
}

const checks = {
  doctype: html.startsWith("<!doctype html>"),
  closed: html.trimEnd().endsWith("</html>"),
  unresolvedPlaceholders: /__(?:ASSET|HERO|PRODUCT|COLLECTION|BUILD)/.test(html),
  embeddedWebpImages: (html.match(/data:image\/webp;base64,/g) ?? []).length,
  externalHttpReferences: (html.match(/https?:\/\//g) ?? []).length,
  absoluteAssetReferences: (html.match(/(?:src|href)=["']\//g) ?? []).length,
  embeddedProducts: (html.match(/"id":"lum-/g) ?? []).length,
  embeddedCollections: (html.match(/"eyebrow":/g) ?? []).length,
  storeRoutes: [
    "#/shop",
    "#/collections/",
    "#/product/",
    "#/search",
    "#/wishlist",
    "#/cart",
    "#/checkout",
    "#/order/success",
    "#/story",
    "#/help",
  ].every((route) => html.includes(route)),
  storageParity:
    html.includes("sunaar:cart:v1") &&
    html.includes("sunaar:wishlist:v1") &&
    html.includes("sunaar:order:v1"),
  checkoutEnabled:
    html.includes("Complete demo order") && !html.includes("Checkout is disabled offline"),
  inlineScripts: inlineScripts.length,
  bytes: Buffer.byteLength(html),
};

const valid =
  checks.doctype &&
  checks.closed &&
  !checks.unresolvedPlaceholders &&
  checks.embeddedWebpImages === 53 &&
  checks.embeddedProducts === 38 &&
  checks.embeddedCollections === 10 &&
  checks.storeRoutes &&
  checks.storageParity &&
  checks.checkoutEnabled &&
  checks.externalHttpReferences === 0 &&
  checks.absoluteAssetReferences === 0 &&
  checks.inlineScripts === 1;

console.log(JSON.stringify(checks, null, 2));
if (!valid) process.exitCode = 1;
