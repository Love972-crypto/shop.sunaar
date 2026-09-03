import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CatalogueResultMeta } from "@/components/catalogue-result-meta";
import { CatalogueUnavailable } from "@/components/catalogue-unavailable";
import { FilterBar } from "@/components/filter-bar";
import { PredictiveSearch } from "@/components/predictive-search";
import { ProductGrid } from "@/components/product-card";
import type { CatalogQuery } from "@/lib/catalog-filter";
import { getCatalogState } from "@/lib/catalog-filter";
import { getProducts, searchProducts } from "@/lib/commerce-api";

export const metadata: Metadata = {
  title: "Search",
  alternates: { canonical: "/search" },
  robots: { index: false, follow: true },
};

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<CatalogQuery>;
}) {
  const query = await searchParams;
  const state = getCatalogState(query);
  let catalogue;
  let complete;
  try {
    [catalogue, complete] = await Promise.all([searchProducts(query), getProducts()]);
  } catch (error) {
    return <CatalogueUnavailable message={error instanceof Error ? error.message : undefined} />;
  }
  const { items } = catalogue;
  return (
    <div className="inner-page search-page catalogue-route catalogue-route--search">
      <header className="catalog-hero catalogue-search-hero">
        <div className="catalogue-search-hero__index" aria-hidden="true">
          <span>Index</span>
          <span>{String(complete.total).padStart(2, "0")}</span>
        </div>
        <div className="catalogue-search-hero__copy">
          <p className="eyebrow">Search Sunaar</p>
          <h1>{state.q ? `Results for “${state.q}”` : "What are you drawn to?"}</h1>
          <p>
            Search by collection, jewellery type, occasion, metal, purity, stone or size.
            Every result is clearly marked as a synthetic demo product.
          </p>
          <PredictiveSearch products={complete.items} initialQuery={state.q} />
        </div>
        <nav className="catalogue-search-hero__suggestions" aria-label="Suggested searches">
          <span>Begin with</span>
          {[
            ["Rings", "/search?productType=ring"],
            ["Bridal Edit", "/search?collection=bridal-edit"],
            ["Diamond Love", "/search?collection=diamond-love"],
            ["Men", "/search?collection=luxe-gents"],
          ].map(([label, href]) => (
            <Link href={href} key={href}>
              {label}
              <ArrowRight aria-hidden="true" size={13} strokeWidth={1.5} />
            </Link>
          ))}
        </nav>
      </header>
      <section className="catalogue-route__collection" aria-labelledby="search-results-title">
        <div className="catalogue-route__introduction catalogue-route__introduction--compact">
          <p className="eyebrow">{state.q ? "Your search edit" : "The jewellery index"}</p>
          <h2 id="search-results-title">
            {state.q ? `${items.length} considered matches` : "Explore all 62 demo pieces"}
          </h2>
        </div>
        <FilterBar
          query={query}
          action="/search"
          showSearch={false}
        />
        <CatalogueResultMeta
          query={query}
          action="/search"
          count={items.length}
          total={complete.total}
        />
        <ProductGrid items={items} />
      </section>
    </div>
  );
}
