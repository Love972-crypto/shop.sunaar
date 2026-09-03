import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export type CatalogProductType = "ring" | "earring" | "bangle" | "chain" | "necklace" | "set";
export type CatalogMetal = "Yellow Gold" | "Rose Gold" | "Dual-tone Gold";
export type CatalogPurity = "18K" | "22K";

export type CatalogVariant = {
  id: string;
  sku: string;
  optionValues: Record<string, string>;
  optionSignature: string;
  size: string;
  price: number;
  inStock: boolean;
  availableQuantity?: number;
};

export type CatalogProduct = {
  id: string;
  slug: string;
  name: string;
  category: string;
  categoryLabel: string;
  collectionSlug: string;
  collectionName: string;
  productType: CatalogProductType;
  metal: CatalogMetal;
  purity: CatalogPurity;
  stoneType: string;
  grossWeightGrams: number;
  netMetalWeightGrams: number;
  stoneCarat?: number;
  certificationStatus: "showroom_confirmation_required";
  specificationStatus: "synthetic";
  commerceMode: "demo";
  price: number;
  pricePaise: number;
  badge?: "New" | "Bestseller" | "Limited";
  image: string;
  alternateImage?: string;
  sizes: string[];
  options: Array<{ name: string; values: string[] }>;
  variants: CatalogVariant[];
  occasions: string[];
  tags: string[];
  careInstructions: string;
  description: string;
};

export type CatalogCollection = {
  slug: string;
  name: string;
  eyebrow: string;
  description: string;
  image: string;
};

export type CatalogFixture = { products: CatalogProduct[]; collections: CatalogCollection[] };

const defaultCatalogPath = fileURLToPath(new URL("../../../lib/catalog.ts", import.meta.url));

const signatureFor = (values: Record<string, string>) => Object.entries(values)
  .map(([key, value]) => [key.trim().toLowerCase(), value.trim()] as const)
  .sort(([left], [right]) => left.localeCompare(right, "en"))
  .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
  .join("&");

function validateFixture(value: unknown): CatalogFixture {
  if (!value || typeof value !== "object") throw new Error("Catalogue fixture must be an object");
  const fixture = value as Partial<CatalogFixture>;
  if (!Array.isArray(fixture.products) || !Array.isArray(fixture.collections)) {
    throw new Error("Catalogue fixture must export products and collections arrays");
  }
  if (fixture.collections.length !== 8) throw new Error(`Sunaar fixture requires exactly 8 collections; received ${fixture.collections.length}`);
  if (fixture.products.length !== 62) throw new Error(`Sunaar fixture requires exactly 62 products; received ${fixture.products.length}`);

  const collectionSlugs = new Set<string>();
  for (const collection of fixture.collections) {
    if (!collection.slug || !collection.name || collectionSlugs.has(collection.slug)) {
      throw new Error(`Invalid or duplicate collection: ${collection.slug}`);
    }
    collectionSlugs.add(collection.slug);
  }

  const productIds = new Set<string>();
  const productSlugs = new Set<string>();
  const sourceImages = new Set<string>();
  const skus = new Set<string>();
  for (const product of fixture.products) {
    if (!product.id || !product.slug || !product.name) throw new Error("Every catalogue product needs an id, slug, and name");
    if (productIds.has(product.id) || productSlugs.has(product.slug)) throw new Error(`Duplicate catalogue product detected: ${product.id}/${product.slug}`);
    if (!collectionSlugs.has(product.collectionSlug)) throw new Error(`Product ${product.id} references unknown collection ${product.collectionSlug}`);
    if (sourceImages.has(product.image)) throw new Error(`Duplicate primary source image: ${product.image}`);
    if (!Number.isSafeInteger(product.pricePaise) || product.pricePaise <= 0 || product.pricePaise !== product.price * 100) throw new Error(`Product ${product.id} has an invalid paise price`);
    if (product.specificationStatus !== "synthetic" || product.certificationStatus !== "showroom_confirmation_required" || product.commerceMode !== "demo") throw new Error(`Product ${product.id} is missing mandatory demo safety status`);
    if (!(product.netMetalWeightGrams > 0) || product.netMetalWeightGrams > product.grossWeightGrams) throw new Error(`Product ${product.id} has invalid deterministic weights`);
    if (!Array.isArray(product.variants) || product.variants.length < 1) throw new Error(`Product ${product.id} needs at least one variant`);
    const signatures = new Set<string>();
    for (const variant of product.variants) {
      if (skus.has(variant.sku)) throw new Error(`Duplicate catalogue SKU ${variant.sku}`);
      if (signatures.has(variant.optionSignature)) throw new Error(`Duplicate option signature for ${product.id}`);
      if (variant.optionSignature !== signatureFor(variant.optionValues)) throw new Error(`Invalid option signature for ${variant.sku}`);
      if (variant.price !== product.price) throw new Error(`Variant ${variant.sku} changed the authoritative demo price`);
      if (!variant.inStock && (variant.availableQuantity ?? 0) !== 0) throw new Error(`Unavailable variant ${variant.sku} has positive demo stock`);
      skus.add(variant.sku);
      signatures.add(variant.optionSignature);
    }
    productIds.add(product.id);
    productSlugs.add(product.slug);
    sourceImages.add(product.image);
  }
  if (sourceImages.size !== 62) throw new Error("Sunaar fixture requires 62 unique primary source images");
  return fixture as CatalogFixture;
}

async function loadTypeScriptCatalogue(path: string): Promise<CatalogFixture> {
  const source = await readFile(path, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022, sourceMap: false, inlineSourceMap: false },
    fileName: path,
  }).outputText;
  const encoded = Buffer.from(transpiled, "utf8").toString("base64");
  const loadedModule = (await import(`data:text/javascript;base64,${encoded}`)) as Partial<CatalogFixture>;
  return validateFixture({ products: loadedModule.products, collections: loadedModule.collections });
}

export async function loadCatalogFixture(inputPath?: string): Promise<CatalogFixture> {
  const path = inputPath ? resolve(process.cwd(), inputPath) : defaultCatalogPath;
  if (extname(path).toLowerCase() === ".json") return validateFixture(JSON.parse(await readFile(path, "utf8")));
  if ([".ts", ".mts"].includes(extname(path).toLowerCase())) return loadTypeScriptCatalogue(path);
  throw new Error("The catalogue fixture must be a .json, .ts, or .mts file");
}
