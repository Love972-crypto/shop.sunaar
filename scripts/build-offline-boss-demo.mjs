import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const templatePath = path.join(projectRoot, "offline-demo", "template.html");
const catalogPath = path.join(projectRoot, "lib", "catalog.ts");
const outputPath = path.join(projectRoot, "SUNAAR_Boss_Demo.html");

const heroFiles = [
  "frame-01-thread.webp",
  "frame-02-needle.webp",
  "frame-03-stitch.webp",
  "frame-04-drape.webp",
  "frame-05-reveal.webp",
];

const normalizeAssetPath = (value) => value.split("?")[0].replaceAll("\\", "/");

const loadCatalog = async () => {
  const source = await readFile(catalogPath, "utf8");
  const javascript = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`;
  return import(moduleUrl);
};

const toDataUri = async (publicPath) => {
  const normalized = normalizeAssetPath(publicPath);
  const filePath = path.join(projectRoot, "public", normalized.replace(/^\/+/, ""));
  const buffer = await readFile(filePath);
  const extension = path.extname(filePath).slice(1).toLowerCase();
  const mime = extension === "webp" ? "image/webp" : `image/${extension}`;
  return `data:${mime};base64,${buffer.toString("base64")}`;
};

const [template, catalog] = await Promise.all([
  readFile(templatePath, "utf8"),
  loadCatalog(),
]);

const products = catalog.products.map((product) => ({
  id: product.id,
  slug: product.slug,
  name: product.name,
  categorySlug: product.category,
  category: product.categoryLabel,
  price: product.price,
  compareAt: product.compareAt,
  badge: product.badge,
  image: normalizeAssetPath(product.image),
  alternateImage: product.alternateImage
    ? normalizeAssetPath(product.alternateImage)
    : undefined,
  colors: product.colors,
  sizes: product.sizes,
  occasions: product.occasions,
  tags: product.tags,
  fabric: product.fabric,
  fit: product.fit,
  care: product.care,
  description: product.description,
}));

const collections = catalog.collections.map((collection) => ({
  ...collection,
  image: normalizeAssetPath(collection.image),
}));

const hero = heroFiles.map((filename) => ({
  filename,
  src: `/images/hero-v2/${filename}`,
}));

const assetPaths = new Set(hero.map((frame) => frame.src));
for (const product of products) {
  assetPaths.add(product.image);
  if (product.alternateImage) assetPaths.add(product.alternateImage);
}
for (const collection of collections) assetPaths.add(collection.image);

const assets = Object.fromEntries(
  await Promise.all(
    [...assetPaths].map(async (assetPath) => [assetPath, await toDataUri(assetPath)]),
  ),
);

const buildDate = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "long",
  timeZone: "Asia/Kolkata",
}).format(new Date());

const html = template
  .replace("__BUILD_DATE__", buildDate)
  .replace("__ASSET_DATA__", JSON.stringify(assets))
  .replace("__HERO_DATA__", JSON.stringify(hero))
  .replace("__PRODUCT_DATA__", JSON.stringify(products))
  .replace("__COLLECTION_DATA__", JSON.stringify(collections));

await writeFile(outputPath, html, "utf8");

const size = Buffer.byteLength(html);
console.log(`Built ${outputPath}`);
console.log(`Embedded ${Object.keys(assets).length} unique images and ${products.length} products.`);
console.log(`Single-file size: ${(size / 1024 / 1024).toFixed(2)} MB`);
