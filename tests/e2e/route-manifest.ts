import { collections, products } from "../../lib/catalog";
import { SUNAAR_STORE_DEFINITIONS } from "../../lib/sunaar-store-data";

export type RouteEntry = {
  path: string;
  kind: "home" | "catalogue" | "collection" | "product" | "commerce" | "editorial" | "store";
};

export type UtilityRouteEntry = {
  path: string;
  contentType: RegExp;
};

const fixedStorefrontRoutes: RouteEntry[] = [
  { path: "/", kind: "home" },
  { path: "/shop", kind: "catalogue" },
  { path: "/search", kind: "catalogue" },
  { path: "/wishlist", kind: "commerce" },
  { path: "/cart", kind: "commerce" },
  { path: "/checkout", kind: "commerce" },
  { path: "/order/success", kind: "commerce" },
  { path: "/story", kind: "editorial" },
  { path: "/help", kind: "editorial" },
  { path: "/stores", kind: "store" },
];

export const storefrontRoutes: RouteEntry[] = [
  ...fixedStorefrontRoutes,
  ...collections.map((collection) => ({
    path: `/collections/${collection.slug}`,
    kind: "collection" as const,
  })),
  ...products.map((product) => ({
    path: `/product/${product.slug}`,
    kind: "product" as const,
  })),
  ...SUNAAR_STORE_DEFINITIONS.map((store) => ({
    path: `/stores/${store.slug}`,
    kind: "store" as const,
  })),
];

export const adminRoutes = ["/", "/status"] as const;

export const storefrontUtilityRoutes: UtilityRouteEntry[] = [
  { path: "/favicon.ico", contentType: /^image\/(?:x-icon|vnd\.microsoft\.icon)/u },
  { path: "/robots.txt", contentType: /^text\/plain/u },
  { path: "/sitemap.xml", contentType: /^(?:application|text)\/xml/u },
];

export const adminUtilityRoutes: UtilityRouteEntry[] = [
  { path: "/favicon.ico", contentType: /^image\/(?:x-icon|vnd\.microsoft\.icon)/u },
];

export const criticalStorefrontRoutes = [
  "/",
  "/shop?sort=newest",
  "/collections/turkish-treasure",
  "/collections/bridal-edit",
  `/product/${products[0]?.slug ?? "turkish-treasure-01-enamel-drop-earrings"}`,
  "/search?q=earrings",
  "/wishlist",
  "/cart",
  "/checkout",
  "/story",
  "/help",
  "/stores",
  "/stores/chandigarh-sector-22",
] as const;

export const expectedRouteCounts = {
  storefront: 87,
  products: 62,
  collections: 8,
  stores: 8,
  admin: 2,
  storefrontUtilities: 3,
  adminUtilities: 1,
} as const;
