import { filterCatalog, type CatalogQuery } from "./catalog-filter";
import {
  collections as staticCollections,
  getCollection as getStaticCollection,
  getProduct as getStaticProduct,
  products as staticProducts,
  productsForCollection,
} from "./catalog";
import type { Collection, Product, ProductVariant } from "./catalog-model";
import { isLocalNetworkHostname } from "./local-network-origin";

type ApiEnvelope<T> = {
  ok: boolean;
  data: T;
  requestId?: string;
};

type ApiMedia = {
  id: string;
  type: "image" | "video";
  url: string;
  alt: string;
  width: number;
  height: number;
  position: number;
};

type ApiProductSummary = {
  id: string;
  slug: string;
  name: string;
  categorySlug: string;
  categoryName: string;
  tagline: string | null;
  startingPricePaise: number;
  compareAtPricePaise: number | null;
  badge: "new" | "bestseller" | "limited" | "exclusive" | "low_stock" | null;
  productType: Product["productType"];
  metal: Product["metal"];
  purity: Product["purity"];
  stoneType: string;
  grossWeightGrams: number;
  netMetalWeightGrams: number;
  stoneCarat: number | null;
  certificationStatus: Product["certificationStatus"];
  specificationStatus: Product["specificationStatus"];
  commerceMode: "demo";
  availableOptions: Record<string, string[]>;
  sizes: string[];
  searchTerms: string[];
  primaryMedia: ApiMedia;
  hoverMedia: ApiMedia | null;
  inStock: boolean;
  publishedAt: string | null;
};

type ApiProductDetail = ApiProductSummary & {
  description: string;
  story: string | null;
  careInstructions: string;
  occasions: string[];
  collectionSlugs: string[];
  media: ApiMedia[];
  variants: Array<{
    id: string;
    productId: string;
    sku: string;
    size: string;
    optionValues: Record<string, string>;
    optionSignature: string;
    pricePaise: number;
    compareAtPricePaise: number | null;
    availability: { inStock: boolean; availableQuantity?: number };
    active: boolean;
  }>;
};

type ApiPage<T> = {
  items: T[];
  pageInfo: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
};

type ApiCollection = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  heroMedia?: ApiMedia | null;
  image?: string;
  productCount?: number;
  active: boolean;
};

export type CataloguePage = {
  items: Product[];
  total: number;
};

const apiBase = (
  process.env.COMMERCE_API_URL ??
  process.env.NEXT_PUBLIC_API_URL ??
  "http://127.0.0.1:4200/v1"
).replace(/\/$/u, "");

export class CommerceApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "CommerceApiError";
  }
}

const metalPresentation: Record<Product["metal"], { id: string; name: string; value: string }> = {
  "Yellow Gold": { id: "yellow-gold", name: "Yellow Gold", value: "#C89B3C" },
  "Rose Gold": { id: "rose-gold", name: "Rose Gold", value: "#B98275" },
  "Dual-tone Gold": { id: "dual-tone-gold", name: "Dual-tone Gold", value: "#C4A66D" },
};

function localMediaUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (isLocalNetworkHostname(parsed.hostname)) {
      // Local API media is exposed through the storefront's same-origin media
      // route. Relative URLs keep server-rendered markup usable from LAN hosts.
      return `${parsed.pathname}${parsed.search}`;
    }
  } catch {
    // Contract validation happens at the API boundary. Preserve the URL for a
    // useful broken-media signal if an upstream adapter violates the contract.
  }
  return url;
}

function legacyProductId(mediaUrl: string, slug: string): string {
  const filename = mediaUrl.split("/").pop()?.split("?")[0] ?? "";
  const number = /^(\d{1,3})-/u.exec(filename)?.[1];
  return number ? `sun-${number.padStart(3, "0")}` : `api-${slug}`;
}

function badge(value: ApiProductSummary["badge"]): Product["badge"] {
  if (value === "new") return "New";
  if (value === "bestseller") return "Bestseller";
  if (value === "limited" || value === "exclusive" || value === "low_stock") {
    return "Limited";
  }
  return undefined;
}

function titleCase(value: string): string {
  return value.replaceAll("_", " ").replace(/\b\w/gu, (letter) => letter.toUpperCase());
}

function withoutStaleCommerceState(product: Product): Product {
  const base = { ...product };
  delete base.alternateImage;
  delete base.alternateImageLabel;
  delete base.badge;
  delete base.stoneCarat;
  delete base.variants;
  return base;
}

function mapVariant(value: ApiProductDetail["variants"][number]): ProductVariant {
  const size = value.size || "One Size";
  return {
    id: value.id,
    apiProductId: value.productId,
    sku: value.sku,
    optionValues: value.optionValues,
    optionSignature: value.optionSignature,
    size,
    price: value.pricePaise / 100,
    inStock: value.active && value.availability.inStock,
    ...(value.availability.availableQuantity === undefined
      ? {}
      : { availableQuantity: value.availability.availableQuantity }),
  };
}

function mapSummary(value: ApiProductSummary): Product {
  const fixture = getStaticProduct(value.slug);
  const presentation = metalPresentation[value.metal];
  if (fixture) {
    const fixtureSummary = withoutStaleCommerceState(fixture);
    const collectionSlug = value.searchTerms.find((term) =>
      staticCollections.some((collection) => collection.slug === term)
    ) ?? fixture.collectionSlug;
    return {
      ...fixtureSummary,
      apiProductId: value.id,
      name: value.name,
      productType: value.productType,
      category: value.categorySlug,
      categoryLabel: value.categoryName,
      collectionSlug,
      collectionName: getStaticCollection(collectionSlug)?.name ?? "Sunaar Jewellery",
      metal: value.metal,
      purity: value.purity,
      stoneType: value.stoneType,
      grossWeightGrams: value.grossWeightGrams,
      netMetalWeightGrams: value.netMetalWeightGrams,
      ...(value.stoneCarat === null ? {} : { stoneCarat: value.stoneCarat }),
      certificationStatus: value.certificationStatus,
      specificationStatus: value.specificationStatus,
      commerceMode: value.commerceMode,
      price: value.startingPricePaise / 100,
      pricePaise: value.startingPricePaise,
      ...(badge(value.badge) ? { badge: badge(value.badge) } : {}),
      image: localMediaUrl(value.primaryMedia.url),
      ...(value.hoverMedia
        ? { alternateImage: localMediaUrl(value.hoverMedia.url), alternateImageLabel: "Detail crop" as const }
        : {}),
      metalPresentation: presentation,
      options: Object.entries(value.availableOptions).map(([name, values]) => ({
        name: titleCase(name),
        values,
      })),
      sizes: value.sizes,
      description: fixture.description,
      inStock: value.inStock,
    };
  }

  return {
    id: legacyProductId(value.primaryMedia.url, value.slug),
    apiProductId: value.id,
    slug: value.slug,
    name: value.name,
    category: value.categorySlug,
    categoryLabel: value.categoryName,
    price: value.startingPricePaise / 100,
    collectionSlug: value.searchTerms.find((term) => staticCollections.some((collection) => collection.slug === term)) ?? "daily-bling",
    collectionName: "Sunaar Jewellery",
    productType: value.productType,
    metal: value.metal,
    purity: value.purity,
    stoneType: value.stoneType,
    grossWeightGrams: value.grossWeightGrams,
    netMetalWeightGrams: value.netMetalWeightGrams,
    ...(value.stoneCarat === null ? {} : { stoneCarat: value.stoneCarat }),
    certificationStatus: value.certificationStatus,
    specificationStatus: value.specificationStatus,
    commerceMode: value.commerceMode,
    pricePaise: value.startingPricePaise,
    ...(badge(value.badge) ? { badge: badge(value.badge) } : {}),
    image: localMediaUrl(value.primaryMedia.url),
    ...(value.hoverMedia ? { alternateImage: localMediaUrl(value.hoverMedia.url) } : {}),
    metalPresentation: presentation,
    options: Object.entries(value.availableOptions).map(([name, values]) => ({
      name: titleCase(name),
      values,
    })),
    sizes: value.sizes,
    occasions: [],
    tags: value.searchTerms,
    careInstructions: "Store separately and keep dry.",
    description: value.tagline ?? "A synthetic Sunaar demo catalogue piece.",
    inStock: value.inStock,
  };
}

function mapDetail(value: ApiProductDetail): Product {
  const media = [...value.media].sort((a, b) => a.position - b.position);
  return {
    ...mapSummary(value),
    description: value.story || value.description,
    occasions: value.occasions.map(titleCase),
    tags: value.collectionSlugs,
    image: localMediaUrl(media[0]?.url ?? value.primaryMedia.url),
    ...(media[1]
      ? { alternateImage: localMediaUrl(media[1].url) }
      : value.hoverMedia
        ? { alternateImage: localMediaUrl(value.hoverMedia.url) }
        : {}),
    careInstructions: value.careInstructions,
    variants: value.variants.map(mapVariant),
  };
}

function mapCollection(value: ApiCollection): Collection {
  const fixture = getStaticCollection(value.slug);
  if (fixture) {
    return {
      ...fixture,
      id: value.id,
      description: value.description ?? fixture.description,
      productCount: value.productCount ?? fixture.productCount,
      active: value.active,
    };
  }
  return {
    id: value.id,
    slug: value.slug,
    name: value.name,
    eyebrow: `SUNAAR / ${value.name}`,
    description: value.description ?? "A considered Sunaar jewellery edit.",
    image: localMediaUrl(value.heroMedia?.url ?? value.image ?? ""),
    productCount: value.productCount ?? 0,
    active: value.active,
  };
}

async function request<T>(path: string, signal?: AbortSignal): Promise<T> {
  if (process.env.VERCEL === "1" && !process.env.COMMERCE_API_URL && !process.env.NEXT_PUBLIC_API_URL) {
    // Use the published catalogue snapshot until a hosted commerce API is configured.
    throw new CommerceApiError("Hosted commerce is not configured for this catalogue preview.", 503);
  }
  let response: Response;
  try {
    response = await fetch(`${apiBase}${path}`, {
      cache: "no-store",
      headers: { accept: "application/json" },
      signal,
    });
  } catch {
    throw new CommerceApiError("The Sunaar demo catalogue is temporarily unavailable.", 503);
  }

  let payload: ApiEnvelope<T> | undefined;
  try {
    payload = (await response.json()) as ApiEnvelope<T>;
  } catch {
    throw new CommerceApiError("The catalogue returned an unreadable response.", response.status);
  }
  if (!response.ok || !payload.ok || payload.data === undefined) {
    throw new CommerceApiError(
      response.status === 404 ? "That Sunaar jewellery edit could not be found." : "The catalogue request failed.",
      response.status,
      payload.requestId,
    );
  }
  return payload.data;
}

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function queryString(query: CatalogQuery, collection?: string, pageSize = 100): string {
  const params = new URLSearchParams({ page: "1", pageSize: String(pageSize) });
  const metal = first(query.metal || query.color);
  const metalValue = metal === "yellow-gold"
    ? "Yellow Gold"
    : metal === "rose-gold"
      ? "Rose Gold"
      : metal === "dual-tone-gold"
        ? "Dual-tone Gold"
        : metal;
  const values = {
    q: first(query.q).trim(),
    productType: first(query.productType || query.category),
    collection: collection ?? first(query.collection),
    occasion: first(query.occasion).toLocaleLowerCase("en").replaceAll(" ", "_"),
    size: first(query.size),
    metal: metalValue,
    purity: first(query.purity).toUpperCase(),
    stone: first(query.stone).replaceAll("-", " "),
  };
  Object.entries(values).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });
  const maximum = Number(first(query.max));
  if (Number.isFinite(maximum) && maximum > 0) {
    params.set("maxPricePaise", String(Math.round(maximum * 100)));
  }
  if (first(query.stock) === "in-stock") params.set("inStock", "true");
  const sort = first(query.sort);
  params.set(
    "sort",
    sort === "price-low"
      ? "price_asc"
      : sort === "price-high"
        ? "price_desc"
        : sort === "newest"
          ? "newest"
          : "featured",
  );
  return params.toString();
}

export async function getProducts(query: CatalogQuery = {}): Promise<CataloguePage> {
  try {
    const result = await request<ApiPage<ApiProductSummary>>(`/products?${queryString(query)}`);
    return { items: result.items.map(mapSummary), total: result.pageInfo.totalItems };
  } catch {
    const items = filterCatalog(query, staticProducts);
    return { items, total: items.length };
  }
}

export async function getPublishedProductSlugs(
  signal?: AbortSignal,
  allowStaticFallback = true,
): Promise<string[]> {
  const slugs = new Set<string>();
  const pageSize = 100;
  let page = 1;
  let totalPages = 1;

  do {
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(pageSize),
      sort: "featured",
    });
    let result: ApiPage<ApiProductSummary>;
    try {
      result = await request<ApiPage<ApiProductSummary>>(`/products?${params}`, signal);
    } catch (error) {
      if (!allowStaticFallback) throw error;
      return staticProducts.map((product) => product.slug).toSorted();
    }
    result.items.forEach((product) => slugs.add(product.slug));

    const declaredTotalPages = result.pageInfo.totalPages;
    if (!Number.isSafeInteger(declaredTotalPages) || declaredTotalPages < 1 || declaredTotalPages > 1_000) {
      throw new CommerceApiError("The catalogue returned invalid sitemap pagination.", 502);
    }
    totalPages = declaredTotalPages;
    page += 1;
  } while (page <= totalPages);

  return [...slugs].sort((left, right) => left.localeCompare(right, "en"));
}

export async function searchProducts(query: CatalogQuery): Promise<CataloguePage> {
  return getProducts(query);
}

export async function getProduct(slug: string): Promise<Product | null> {
  try {
    return mapDetail(await request<ApiProductDetail>(`/products/${encodeURIComponent(slug)}`));
  } catch {
    return getStaticProduct(slug) ?? null;
  }
}

export async function getRelatedProducts(product: Product): Promise<Product[]> {
  const result = await getProducts({ collection: product.collectionSlug });
  return result.items.filter((item) => item.slug !== product.slug).slice(0, 4);
}

export async function getCollections(
  signal?: AbortSignal,
  allowStaticFallback = true,
): Promise<Collection[]> {
  try {
    const result = await request<ApiCollection[]>("/collections", signal);
    return result.filter((collection) => collection.active).map(mapCollection);
  } catch (error) {
    if (!allowStaticFallback) throw error;
    return staticCollections;
  }
}

export async function getCollectionProducts(
  slug: string,
  query: CatalogQuery = {},
): Promise<{ collection: Collection; items: Product[]; total: number } | null> {
  try {
    const result = await request<{
      collection: ApiCollection;
      products: ApiPage<ApiProductSummary>;
    }>(`/collections/${encodeURIComponent(slug)}?${queryString(query, undefined)}`);
    return {
      collection: mapCollection(result.collection),
      items: result.products.items.map(mapSummary),
      total: result.products.pageInfo.totalItems,
    };
  } catch {
    const collection = getStaticCollection(slug);
    if (!collection) return null;
    const items = filterCatalog(query, productsForCollection(slug), slug);
    return { collection, items, total: items.length };
  }
}
