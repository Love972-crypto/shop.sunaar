import { buildSeedPlan, loadCatalogFixture } from "@sunaar/database";

import type { Collection, Product, ProductStatus, ProductVariant } from "./domain.js";

const MEDIA_ORIGIN = process.env.MEDIA_ORIGIN || "http://localhost:3200";

const required = <T>(value: T | null | undefined, message: string): T => {
  if (value === null || value === undefined || value === "") {
    throw new Error(message);
  }
  return value;
};

const normalizeMediaUrl = (value: string): string =>
  new URL(value, `${MEDIA_ORIGIN}/`).toString();

const toIsoDateTime = (value: Date | null | undefined): string =>
  (value ?? new Date("2026-07-01T00:00:00.000Z")).toISOString();

const asProductStatus = (value: string | null | undefined): ProductStatus => {
  if (value === "draft" || value === "active" || value === "archived") {
    return value;
  }
  throw new Error(`Unsupported catalogue product status: ${String(value)}`);
};

const catalogFixture = await loadCatalogFixture();
const seedPlan = buildSeedPlan(catalogFixture);

const fixtureProductByReference = new Map(
  catalogFixture.products.map((product) => [product.id, product] as const),
);

const mediaByProductId = new Map<
  string,
  { primary?: string; detail?: string }
>();
for (const media of seedPlan.media) {
  const entry = mediaByProductId.get(media.productId) ?? {};
  if (media.role === "primary" || media.role === "detail") {
    entry[media.role] = normalizeMediaUrl(media.url);
  }
  mediaByProductId.set(media.productId, entry);
}

const variantsByProductId = new Map<string, ProductVariant[]>();
for (const variant of seedPlan.variants) {
  const mapped: ProductVariant = {
    id: variant.id,
    productId: variant.productId,
    sku: variant.sku,
    size: variant.size,
    optionValues: variant.optionValues ?? { size: variant.size },
    optionSignature: required(
      variant.optionSignature,
      `Catalogue variant ${variant.id} is missing an option signature`,
    ),
    pricePaise: variant.pricePaise,
    compareAtPaise: variant.compareAtPricePaise ?? null,
    active: variant.status === "active",
  };
  const variants = variantsByProductId.get(variant.productId) ?? [];
  variants.push(mapped);
  variantsByProductId.set(variant.productId, variants);
}

const collectionSlugById = new Map(
  seedPlan.collections.map((collection) => [collection.id, collection.slug] as const),
);
const collectionSlugsByProductId = new Map<string, string[]>();
for (const membership of seedPlan.collectionProducts) {
  const slug = required(
    collectionSlugById.get(membership.collectionId),
    `Unknown collection ${membership.collectionId} in catalogue seed plan`,
  );
  const slugs = collectionSlugsByProductId.get(membership.productId) ?? [];
  slugs.push(slug);
  collectionSlugsByProductId.set(membership.productId, slugs);
}

export const seedCatalogProducts: Product[] = seedPlan.products.map((product) => {
  const source = required(
    product.externalReference
      ? fixtureProductByReference.get(product.externalReference)
      : undefined,
    `Missing catalogue fixture product for ${product.id}`,
  );
  const media = required(
    mediaByProductId.get(product.id),
    `Missing catalogue media for ${product.id}`,
  );
  const variants = required(
    variantsByProductId.get(product.id),
    `Missing catalogue variants for ${product.id}`,
  );
  const timestamp = toIsoDateTime(product.publishedAt);

  return {
    id: product.id,
    slug: product.slug,
    name: product.name,
    category: source.category,
    categoryLabel: source.categoryLabel,
    description: product.description,
    specifications: {
      productType: source.productType,
      metal: source.metal,
      purity: source.purity,
      stoneType: source.stoneType,
      grossWeightGrams: source.grossWeightGrams,
      netMetalWeightGrams: source.netMetalWeightGrams,
      stoneCarat: source.stoneCarat ?? null,
      certificationStatus: source.certificationStatus,
      specificationStatus: source.specificationStatus,
    },
    commerceMode: source.commerceMode,
    careInstructions: source.careInstructions,
    image: required(media.primary, `Missing primary catalogue image for ${product.id}`),
    alternateImage: media.detail ?? null,
    badge: source.badge ?? null,
    occasions: [...source.occasions],
    tags: [...source.tags],
    collectionSlugs: [...(collectionSlugsByProductId.get(product.id) ?? [])],
    status: asProductStatus(product.status),
    variants,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
});

export const seedCatalogCollections: Collection[] = seedPlan.collections.map(
  (collection) => ({
    id: collection.id,
    slug: collection.slug,
    name: collection.name,
    description: collection.description ?? "",
    image: normalizeMediaUrl(
      required(
        collection.heroMediaUrl,
        `Missing hero image for catalogue collection ${collection.slug}`,
      ),
    ),
    active: collection.status === "active",
  }),
);

export const seedCatalogStock: Record<string, number> = Object.fromEntries(
  seedPlan.inventory.map((record) => [
    record.variantId,
    required(record.onHand, `Missing opening stock for variant ${record.variantId}`),
  ]),
);
