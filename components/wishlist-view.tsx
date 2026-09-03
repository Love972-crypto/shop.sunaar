"use client";

import Link from "next/link";
import { Heart } from "lucide-react";
import type { Product } from "@/lib/catalog-model";
import { getProduct } from "@/lib/catalog";
import { storefrontMediaUrl } from "@/lib/commerce-client";
import { useStore } from "@/lib/store";
import { ProductGrid } from "./product-card";

function metalPresentation(metal: Product["metal"]): Product["metalPresentation"] {
  if (metal === "Rose Gold") return { id: "rose-gold", name: metal, value: "#b98275" };
  if (metal === "Dual-tone Gold") return { id: "dual-tone-gold", name: metal, value: "#c4a66d" };
  return { id: "yellow-gold", name: metal, value: "#c89b3c" };
}

function withoutStaleCommerceState(product: Product): Product {
  const base = { ...product };
  delete base.badge;
  delete base.stoneCarat;
  delete base.variants;
  return base;
}

function optionDefinitions(values: Record<string, string>) {
  return Object.entries(values).map(([name, value]) => ({
    name: name.replaceAll("_", " ").replace(/\b\w/gu, (letter) => letter.toUpperCase()),
    values: [value],
  }));
}

export function WishlistView() {
  const { wishlist, hydrated, error, retry } = useStore();
  if (!hydrated) {
    return (
      <div className="loading-state" role="status" aria-live="polite">
        <span className="sr-only">Loading wishlist</span>
      </div>
    );
  }
  const saved: Product[] = wishlist.items.map((item) => {
    const fixture = getProduct(item.productSlug);
    if (fixture) {
      const fixtureBase = withoutStaleCommerceState(fixture);
      return {
        ...fixtureBase,
        name: item.productName,
        productType: item.specifications.productType,
        metal: item.specifications.metal,
        purity: item.specifications.purity,
        stoneType: item.specifications.stoneType,
        grossWeightGrams: item.specifications.grossWeightGrams,
        netMetalWeightGrams: item.specifications.netMetalWeightGrams,
        ...(item.specifications.stoneCarat === null
          ? {}
          : { stoneCarat: item.specifications.stoneCarat }),
        certificationStatus: item.specifications.certificationStatus,
        specificationStatus: item.specifications.specificationStatus,
        commerceMode: item.commerceMode,
        price: item.pricePaise / 100,
        pricePaise: item.pricePaise,
        image: storefrontMediaUrl(item.imageUrl),
        metalPresentation: metalPresentation(item.specifications.metal),
        options: optionDefinitions(item.optionValues),
        sizes: [item.size],
        inStock: item.inStock,
      };
    }
    return ({
    id: item.variantId,
    slug: item.productSlug,
    name: item.productName,
    category: "saved-edit",
    categoryLabel: "Saved edit",
    collectionSlug: "daily-bling",
    collectionName: "Saved jewellery",
    productType: item.specifications.productType,
    metal: item.specifications.metal,
    purity: item.specifications.purity,
    stoneType: item.specifications.stoneType,
    grossWeightGrams: item.specifications.grossWeightGrams,
    netMetalWeightGrams: item.specifications.netMetalWeightGrams,
    ...(item.specifications.stoneCarat === null
      ? {}
      : { stoneCarat: item.specifications.stoneCarat }),
    certificationStatus: item.specifications.certificationStatus,
    specificationStatus: item.specifications.specificationStatus,
    commerceMode: "demo",
    price: item.pricePaise / 100,
    pricePaise: item.pricePaise,
    image: storefrontMediaUrl(item.imageUrl),
    metalPresentation: metalPresentation(item.specifications.metal),
    options: optionDefinitions(item.optionValues),
    sizes: [item.size],
    occasions: [],
    tags: [],
    careInstructions: "See product details",
    description: `Saved as a synthetic ${item.specifications.metal} demo piece with option ${item.size}.`,
    inStock: item.inStock,
    }) satisfies Product;
  });

  if (error && saved.length === 0) {
    return (
      <div className="empty-state" role="alert">
        <Heart aria-hidden="true" size={32} strokeWidth={1.2} />
        <p className="eyebrow">Wishlist connection</p>
        <h2>Your saved edit could not be loaded.</h2>
        <p>{error}</p>
        <button className="primary-button" type="button" onClick={() => void retry()}>
          Try again
        </button>
      </div>
    );
  }

  if (saved.length === 0) {
    return (
      <div className="empty-state">
        <Heart aria-hidden="true" size={32} strokeWidth={1.2} />
        <p className="eyebrow">Your wishlist</p>
        <h2>Keep the pieces you want to revisit.</h2>
        <Link className="primary-button" href="/shop">
          Explore Sunaar
        </Link>
      </div>
    );
  }

  return <ProductGrid items={saved} />;
}
