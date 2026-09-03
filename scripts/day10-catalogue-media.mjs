import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import ts from "typescript";

const projectRoot = process.cwd();
const publicRoot = path.join(projectRoot, "public");
const outputRoot = path.join(projectRoot, "docs", "evidence", "day10", "generated");
const sourcePath = path.join(projectRoot, "lib", "catalog.ts");

const invariant = (condition, message) => {
  if (!condition) throw new Error(message);
};

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

const xml = (value) => String(value)
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&apos;");

async function loadCatalogue() {
  const source = await readFile(sourcePath, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      isolatedModules: true,
    },
    fileName: sourcePath,
  }).outputText;
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`;
  return { source, catalogue: await import(moduleUrl) };
}

async function readAsset(webPath) {
  invariant(webPath.startsWith("/"), `Media path must be root-relative: ${webPath}`);
  const pathname = decodeURIComponent(new URL(webPath, "http://sunaar.local").pathname);
  const absolute = path.resolve(publicRoot, `.${pathname}`);
  invariant(
    absolute.startsWith(`${path.resolve(publicRoot)}${path.sep}`),
    `Media path escapes public/: ${webPath}`,
  );
  const bytes = await readFile(absolute);
  const metadata = await sharp(bytes).metadata();
  invariant(metadata.width && metadata.height, `Unreadable image dimensions: ${webPath}`);
  invariant(metadata.width >= 600 && metadata.height >= 600, `Image below 600px gate: ${webPath}`);
  return {
    webPath,
    absolute,
    bytes,
    width: metadata.width,
    height: metadata.height,
    format: metadata.format,
    sha256: sha256(bytes),
  };
}

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(absolute));
    else if (/\.(?:css|ts|tsx)$/u.test(entry.name)) files.push(absolute);
  }
  return files;
}

async function referencedSourceMedia() {
  const files = (
    await Promise.all(["app", "components", "lib"].map((folder) => sourceFiles(path.join(projectRoot, folder))))
  ).flat();
  const references = new Map();
  for (const file of files) {
    const source = await readFile(file, "utf8");
    for (const match of source.matchAll(/\/images\/[^"'`\s)]+/gu)) {
      const webPath = match[0].replace(/[;,}]$/u, "");
      const locations = references.get(webPath) ?? [];
      locations.push(path.relative(projectRoot, file).replaceAll(path.sep, "/"));
      references.set(webPath, locations);
    }
  }
  return references;
}

function labelSvg(width, height, lines, index) {
  return Buffer.from(`
    <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="#21171D"/>
      <text x="18" y="25" fill="#B9975B" font-family="Arial" font-size="11" letter-spacing="2">${xml(index)}</text>
      <text x="18" y="49" fill="#F7F2E9" font-family="Arial" font-size="15">${xml(lines[0])}</text>
      <text x="18" y="68" fill="#D0A0A8" font-family="Arial" font-size="10" letter-spacing="1">${xml(lines[1])}</text>
    </svg>
  `);
}

async function cardTileFor(product, index) {
  const width = 320;
  const imageHeight = 400;
  const labelHeight = 82;
  const imagePath = decodeURIComponent(new URL(product.image, "http://sunaar.local").pathname);
  const image = await sharp(path.join(publicRoot, `.${imagePath}`))
    .resize(width, imageHeight, {
      // Product cards and collection heroes use the same complete-model
      // framing contract as the live storefront. Cropped contact sheets can
      // hide missing heads/feet instead of detecting them.
      fit: "contain",
      position: "centre",
      background: { r: 16, g: 11, b: 15, alpha: 1 },
    })
    .toBuffer();
  const label = labelSvg(
    width,
    labelHeight,
    [product.name, `${product.categoryLabel} / ₹${product.price.toLocaleString("en-IN")}`],
    String(index + 1).padStart(2, "0"),
  );
  return sharp({
    create: { width, height: imageHeight + labelHeight, channels: 3, background: "#100B0F" },
  }).composite([
    { input: image, left: 0, top: 0 },
    { input: label, left: 0, top: imageHeight },
  ]).webp({ quality: 88 }).toBuffer();
}

function galleryStateLabel(width, state, source) {
  return Buffer.from(`
    <svg width="${width}" height="28" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="#21171D"/>
      <text x="9" y="18" fill="#F7F2E9" font-family="Arial" font-size="9" letter-spacing="1.3">${xml(state)}</text>
      <text x="${width - 9}" y="18" text-anchor="end" fill="#B9975B" font-family="Arial" font-size="8" letter-spacing="1">${xml(source)}</text>
    </svg>
  `);
}

function unavailableAlternate(width, height) {
  return Buffer.from(`
    <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <pattern id="line" width="18" height="18" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="18" stroke="#4B3542" stroke-width="1"/>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="#171015"/>
      <rect width="100%" height="100%" fill="url(#line)" opacity="0.6"/>
      <text x="50%" y="48%" text-anchor="middle" fill="#D0A0A8" font-family="Arial" font-size="10" letter-spacing="1.5">NO ALTERNATE</text>
      <text x="50%" y="54%" text-anchor="middle" fill="#8D747E" font-family="Arial" font-size="8">Not mapped in catalogue</text>
    </svg>
  `);
}

async function galleryPanel(webPath, state, source, { detail = false, unavailable = false } = {}) {
  const width = 206;
  const imageHeight = 310;
  const labelHeight = 28;
  let image;
  if (unavailable) {
    image = unavailableAlternate(width, imageHeight);
  } else {
    const imagePath = decodeURIComponent(new URL(webPath, "http://sunaar.local").pathname);
    const input = path.join(publicRoot, `.${imagePath}`);
    if (detail) {
      // Mirror the PDP's 1.35x garment-detail treatment: cover the panel,
      // enlarge it, then crop around the upper-middle garment construction.
      const scaledWidth = Math.ceil(width * 1.35);
      const scaledHeight = Math.ceil(imageHeight * 1.35);
      const top = Math.round((scaledHeight - imageHeight) * 0.34);
      image = await sharp(input)
        .resize(scaledWidth, scaledHeight, { fit: "cover", position: "centre" })
        .extract({
          left: Math.floor((scaledWidth - width) / 2),
          top,
          width,
          height: imageHeight,
        })
        .toBuffer();
    } else {
      image = await sharp(input)
        .resize(width, imageHeight, {
          fit: "contain",
          position: "centre",
          background: { r: 16, g: 11, b: 15, alpha: 1 },
        })
        .toBuffer();
    }
  }
  return sharp({
    create: { width, height: imageHeight + labelHeight, channels: 3, background: "#100B0F" },
  }).composite([
    { input: image, left: 0, top: 0 },
    { input: galleryStateLabel(width, state, source), left: 0, top: imageHeight },
  ]).webp({ quality: 88 }).toBuffer();
}

async function productDetailTileFor(product, index) {
  const width = 658;
  const panelWidth = 206;
  const panelHeight = 338;
  const panelGap = 8;
  const padding = 12;
  const labelHeight = 82;
  const labelTop = padding + panelHeight;
  const full = await galleryPanel(product.image, "FULL", "PRIMARY");
  const detail = await galleryPanel(product.image, "DETAIL", "1.35X CROP", { detail: true });
  const alternate = product.alternateImage
    ? await galleryPanel(product.alternateImage, "ALTERNATE", "MAPPED")
    : await galleryPanel(product.image, "ALTERNATE", "UNMAPPED", { unavailable: true });
  const label = labelSvg(
    width,
    labelHeight,
    [
      product.name,
      `${product.categoryLabel} / Full + Detail / ${product.alternateImage ? "Alternate mapped" : "No alternate mapped"}`,
    ],
    String(index + 1).padStart(2, "0"),
  );
  return sharp({
    create: { width, height: 432, channels: 3, background: "#080608" },
  }).composite([
    { input: full, left: padding, top: padding },
    { input: detail, left: padding + panelWidth + panelGap, top: padding },
    { input: alternate, left: padding + (panelWidth + panelGap) * 2, top: padding },
    { input: label, left: 0, top: labelTop },
  ]).webp({ quality: 88 }).toBuffer();
}

async function contactSheet(items, name, {
  columns = 4,
  tileWidth = 320,
  tileHeight = 482,
  renderTile = cardTileFor,
} = {}) {
  const gap = 8;
  const rows = Math.ceil(items.length / columns);
  const width = columns * tileWidth + (columns + 1) * gap;
  const height = rows * tileHeight + (rows + 1) * gap;
  const composites = [];
  for (let index = 0; index < items.length; index += 1) {
    composites.push({
      input: await renderTile(items[index], index),
      left: gap + (index % columns) * (tileWidth + gap),
      top: gap + Math.floor(index / columns) * (tileHeight + gap),
    });
  }
  const destination = path.join(outputRoot, name);
  const bytes = await sharp({
    create: { width, height, channels: 3, background: "#080608" },
  }).composite(composites).webp({ quality: 88 }).toBuffer();
  await writeFile(destination, bytes);
  return {
    path: path.relative(projectRoot, destination).replaceAll(path.sep, "/"),
    width,
    height,
    columns,
    tileCount: items.length,
    sha256: sha256(bytes),
  };
}

async function main() {
  await mkdir(outputRoot, { recursive: true });
  const { source, catalogue } = await loadCatalogue();
  const { products, collections, productsForCollection } = catalogue;

  invariant(Array.isArray(products) && products.length === 48, "Catalogue must contain exactly 48 products");
  invariant(Array.isArray(collections) && collections.length === 11, "Catalogue must contain exactly 11 collections");
  invariant(new Set(products.map((item) => item.id)).size === products.length, "Duplicate product IDs");
  invariant(new Set(products.map((item) => item.slug)).size === products.length, "Duplicate product slugs");
  invariant(new Set(collections.map((item) => item.slug)).size === collections.length, "Duplicate collection slugs");

  const collectionSlugs = new Set(collections.map((item) => item.slug));
  for (const product of products) {
    invariant(/^lum-\d{3}$/u.test(product.id), `Unstable product ID: ${product.id}`);
    invariant(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(product.slug), `Invalid product slug: ${product.slug}`);
    invariant(Number.isSafeInteger(product.price) && product.price > 0, `Unsafe price: ${product.slug}`);
    invariant(product.price >= 2_490 && product.price <= 24_900, `Price outside v1 range: ${product.slug}`);
    invariant(product.sizes.length > 0 && new Set(product.sizes).size === product.sizes.length, `Invalid sizes: ${product.slug}`);
    invariant(product.colors.length > 0 && new Set(product.colors.map((colour) => colour.id)).size === product.colors.length, `Invalid colours: ${product.slug}`);
    invariant(collectionSlugs.has(product.category), `Missing category collection: ${product.slug}`);
    invariant(product.name.trim().length >= 4, `Unusable media alt source: ${product.slug}`);
  }

  for (const collection of collections) {
    invariant(productsForCollection(collection.slug).length > 0, `Empty collection: ${collection.slug}`);
  }

  const references = products.flatMap((product) => [
    { productId: product.id, role: "primary", webPath: product.image },
    ...(product.alternateImage
      ? [{ productId: product.id, role: "alternate", webPath: product.alternateImage }]
      : []),
  ]);
  const uniqueAssets = [...new Set(references.map((reference) => reference.webPath))];
  const assets = [];
  for (const webPath of uniqueAssets) assets.push(await readAsset(webPath));
  const sourceMedia = await referencedSourceMedia();
  const sourceAssets = [];
  for (const [webPath, locations] of sourceMedia) {
    sourceAssets.push({ ...(await readAsset(webPath)), locations });
  }
  await readAsset("/og.png");

  const assetByPath = new Map(assets.map((asset) => [asset.webPath, asset]));
  const mappings = references.map((reference) => ({
    ...reference,
    width: assetByPath.get(reference.webPath).width,
    height: assetByPath.get(reference.webPath).height,
    sha256: assetByPath.get(reference.webPath).sha256,
  }));

  const collectionHeroProducts = collections.map((collection) => productsForCollection(collection.slug)[0]);
  const contactSheets = {
    productCards: await contactSheet(products, "product-card-contact-sheet.webp"),
    productDetails: await contactSheet(products, "product-detail-contact-sheet.webp", {
      columns: 4,
      tileWidth: 658,
      tileHeight: 432,
      renderTile: productDetailTileFor,
    }),
    collectionHeroes: await contactSheet(collectionHeroProducts, "collection-hero-contact-sheet.webp", {
      columns: 3,
    }),
  };
  invariant(
    contactSheets.productCards.sha256 !== contactSheets.productDetails.sha256,
    "Product-detail contact sheet must be visually distinct from the product-card sheet",
  );
  const galleryStates = {
    full: products.length,
    detail: products.length,
    alternate: products.filter((product) => product.alternateImage).length,
    unavailableAlternate: products.filter((product) => !product.alternateImage).length,
  };
  const outputs = Object.fromEntries(
    Object.entries(contactSheets).map(([key, sheet]) => [key, sheet.path]),
  );

  const report = {
    generatedAt: new Date().toISOString(),
    catalogueSource: "lib/catalog.ts",
    catalogueSourceSha256: sha256(source.replace(/\r\n/gu, "\n")),
    counts: {
      products: products.length,
      collections: collections.length,
      mediaReferences: references.length,
      uniqueAssets: uniqueAssets.length,
      alternateViews: products.filter((product) => product.alternateImage).length,
      sourceMediaPaths: sourceAssets.length,
    },
    outputs,
    contactSheets,
    galleryStates,
    mappings,
    sourceMedia: sourceAssets.map((asset) => ({
      webPath: asset.webPath,
      width: asset.width,
      height: asset.height,
      format: asset.format,
      sha256: asset.sha256,
      locations: asset.locations,
    })),
  };
  const reportPath = path.join(outputRoot, "catalogue-media-report.json");
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  process.stdout.write(
    `${JSON.stringify({ ok: true, ...report.counts, outputs, contactSheets, galleryStates }, null, 2)}\n`,
  );
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    process.exitCode = 1;
  });
}

export { cardTileFor, productDetailTileFor };
