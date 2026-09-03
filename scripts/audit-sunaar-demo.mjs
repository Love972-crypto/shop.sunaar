import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const root = process.cwd();
const sourceRoots = ["app", "components", "lib", "apps/admin", "packages/contracts/src"];
const sourceExtensions = new Set([".ts", ".tsx", ".mjs"]);
const ignoredDirectories = new Set([".next", "dist", "node_modules"]);
const apparelPattern = /lumi[eè]re|\bdress(?:es)?\b|\bdenim\b|\bsaree\b|suit set|\bapparel\b|\bfabric\b|\bcolorId\b|\bcolourId\b|woven in light/iu;

async function collectFiles(relativeDirectory) {
  const absoluteDirectory = path.join(root, relativeDirectory);
  const entries = await readdir(absoluteDirectory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (ignoredDirectories.has(entry.name)) continue;
    const relative = path.join(relativeDirectory, entry.name);
    if (entry.isDirectory()) files.push(...await collectFiles(relative));
    else if (sourceExtensions.has(path.extname(entry.name))) files.push(relative);
  }
  return files;
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

const sourceFiles = (await Promise.all(sourceRoots.map(collectFiles))).flat();
const sources = await Promise.all(sourceFiles.map(async (file) => ({
  file,
  content: await readFile(path.join(root, file), "utf8"),
})));

const apparelHits = sources.filter(({ content }) => apparelPattern.test(content));
if (apparelHits.length > 0) {
  throw new Error(`Apparel residue found in active runtime source: ${apparelHits.map(({ file }) => file).join(", ")}`);
}

const joinedSource = sources.map(({ content }) => content).join("\n");
if (/checkout\.razorpay\.com|new\s+Razorpay\s*\(/iu.test(joinedSource)) {
  throw new Error("Live Razorpay Checkout code is present in the demo runtime.");
}
if (/["']@type["']\s*:\s*["']Offer["']/u.test(joinedSource)) {
  throw new Error("Merchant Offer structured data is present in the demo runtime.");
}

const logoPath = path.join(root, "public/images/sunaar/sunaar-brand-lockup.png");
const logo = await readFile(logoPath);
const expectedLogoHash = "5b0e4873e63ff3ce9cf9a7f700839f93a7dcc02d83c53ca969da9f0de5a65466";
if (sha256(logo) !== expectedLogoHash) throw new Error("Official Sunaar brand lockup hash changed.");

const lockupReferences = joinedSource.match(/sunaar-brand-lockup\.png/gu)?.length ?? 0;
const brandComponentUses = joinedSource.match(/<SunaarBrand\b/gu)?.length ?? 0;
if (lockupReferences < 3 || brandComponentUses < 4) {
  throw new Error(`Official lockup coverage is incomplete (${lockupReferences} paths, ${brandComponentUses} component uses).`);
}

const socialCard = await sharp(path.join(root, "public/og.png")).metadata();
if (socialCard.width !== 1200 || socialCard.height !== 630 || socialCard.format !== "png") {
  throw new Error(`Unexpected social card geometry: ${socialCard.width}×${socialCard.height} ${socialCard.format}`);
}

const manifest = JSON.parse(await readFile(path.join(root, "premium-ui.json"), "utf8"));
if (
  manifest.project?.name !== "Sunaar The Jeweller" ||
  manifest.project?.launchReady !== false ||
  manifest.catalogue?.collections !== 8 ||
  manifest.catalogue?.products !== 62 ||
  manifest.catalogue?.variants !== 201
) {
  throw new Error("premium-ui.json does not match the frozen Sunaar demo contract.");
}

console.log(`Sunaar demo audit passed: ${sourceFiles.length} runtime files, exact official logo, 1200×630 social card, no apparel/live-payment/Offer residue.`);
