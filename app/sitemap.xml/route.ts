import { collections, products } from "@/lib/catalog";
import { getCollections, getPublishedProductSlugs } from "@/lib/commerce-api";
import { absoluteUrl } from "@/lib/site";
import { SUNAAR_STORE_DEFINITIONS } from "@/lib/sunaar-store-data";

const staticPages = [
  { path: "/", priority: "1.0", changeFrequency: "weekly" },
  { path: "/shop", priority: "0.9", changeFrequency: "weekly" },
  { path: "/story", priority: "0.7", changeFrequency: "monthly" },
  { path: "/help", priority: "0.7", changeFrequency: "monthly" },
  { path: "/stores", priority: "0.8", changeFrequency: "weekly" },
];

function xmlEscape(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function urlEntry(url: string, changeFrequency: string, priority: string) {
  return `<url><loc>${xmlEscape(url)}</loc><changefreq>${changeFrequency}</changefreq><priority>${priority}</priority></url>`;
}

function sortedUnique(values: string[]) {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right, "en"));
}

export async function GET() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2_500);
  const [productResult, collectionResult] = await Promise.allSettled([
    getPublishedProductSlugs(controller.signal, false),
    getCollections(controller.signal, false),
  ]).finally(() => clearTimeout(timeout));
  const productSlugs = productResult.status === "fulfilled"
    ? productResult.value
    : products.map((product) => product.slug);
  const collectionSlugs = collectionResult.status === "fulfilled"
    ? collectionResult.value.map((collection) => collection.slug)
    : collections.map((collection) => collection.slug);
  const source = productResult.status === "fulfilled" && collectionResult.status === "fulfilled"
    ? "api"
    : productResult.status === "rejected" && collectionResult.status === "rejected"
      ? "static-fallback"
      : "hybrid-fallback";

  const entries = [
    ...staticPages.map((page) => urlEntry(absoluteUrl(page.path), page.changeFrequency, page.priority)),
    ...SUNAAR_STORE_DEFINITIONS.map(({ slug }) =>
      urlEntry(absoluteUrl(`/stores/${encodeURIComponent(slug)}`), "weekly", "0.7"),
    ),
    ...sortedUnique(collectionSlugs).map((slug) =>
      urlEntry(absoluteUrl(`/collections/${encodeURIComponent(slug)}`), "weekly", "0.8"),
    ),
    ...sortedUnique(productSlugs).map((slug) =>
      urlEntry(absoluteUrl(`/product/${encodeURIComponent(slug)}`), "weekly", "0.75"),
    ),
  ].join("");
  const body = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}</urlset>`;

  return new Response(body, {
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": source === "api"
        ? "public, max-age=0, s-maxage=900, stale-while-revalidate=86400"
        : "public, max-age=0, s-maxage=60, stale-while-revalidate=900",
      "x-sunaar-sitemap-source": source,
    },
  });
}
