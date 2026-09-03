import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CatalogueCategoryIndex } from "@/components/catalogue-category-index";
import { CatalogueCinematicReveal } from "@/components/catalogue-cinematic-reveal";
import { CatalogueResultMeta } from "@/components/catalogue-result-meta";
import { CatalogueUnavailable } from "@/components/catalogue-unavailable";
import { FilterBar } from "@/components/filter-bar";
import { ProductGrid } from "@/components/product-card";
import type { CatalogQuery } from "@/lib/catalog-filter";
import { getCatalogState } from "@/lib/catalog-filter";
import { getCollections, getProducts } from "@/lib/commerce-api";

export const metadata: Metadata = {
  title: "Shop",
  description:
    "Explore 62 synthetic demo jewellery pieces across eight published Sunaar collections.",
  alternates: { canonical: "/shop" },
};

export default async function ShopPage({
  searchParams,
}: {
  searchParams: Promise<CatalogQuery>;
}) {
  const query = await searchParams;
  const state = getCatalogState(query);
  const focusedCatalogue = Boolean(
    state.q ||
    state.collection ||
    state.productType ||
    state.occasion ||
    state.size ||
    state.metal ||
    state.purity ||
    state.stone ||
    state.max ||
    state.stock ||
    state.sort !== "featured",
  );
  let catalogue;
  let complete;
  let collections;
  try {
    [catalogue, complete, collections] = await Promise.all([
      getProducts(query),
      getProducts(),
      getCollections(),
    ]);
  } catch (error) {
    return <CatalogueUnavailable message={error instanceof Error ? error.message : undefined} />;
  }
  const { items } = catalogue;
  const featuredProduct =
    complete.items.find((product) => product.id === "sun-046") ?? complete.items[0];
  const featureCompanions = complete.items.filter((product) =>
    ["sun-001", "sun-009", "sun-014", "sun-040", "sun-046", "sun-055"].includes(product.id),
  );
  return (
    <div className={`inner-page catalogue-route catalogue-route--shop ${focusedCatalogue ? "catalogue-route--focused" : ""}`}>
      {!focusedCatalogue ? (
        <>
          <header
            className="shop-campaign catalogue-editorial-hero catalogue-editorial-hero--shop"
            data-header-theme="dark"
            data-site-parallax
          >
        <div
          className="shop-campaign-copy catalogue-editorial-hero__copy"
          data-site-hero-copy
        >
          <div className="catalogue-editorial-hero__edition" aria-label="Current edition">
            <span>Edition 01</span>
            <span>Jewellery, crafted to endure</span>
          </div>
          <p className="eyebrow">The complete jewellery edit / {complete.total} demo pieces</p>
          <h1>Eight worlds. One house of light.</h1>
          <p className="catalogue-editorial-hero__lede">
            Authentic Sunaar collection imagery meets deterministic demo specifications,
            options, prices and availability.
          </p>
          <div className="catalogue-editorial-hero__actions">
            <Link className="light-button" href="#shop-index">
              Explore all {complete.total} demo pieces <ArrowRight aria-hidden="true" size={15} />
            </Link>
            <Link className="catalogue-editorial-hero__secondary" href="/collections/bridal-edit">
              Enter the Bridal Edit
            </Link>
          </div>
          <dl className="catalogue-editorial-hero__facts">
            <div>
              <dt>Collections</dt>
              <dd>08 jewellery worlds</dd>
            </div>
            <div>
              <dt>Made for</dt>
              <dd>Every day to weddings</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>Synthetic demo specifications</dd>
            </div>
          </dl>
        </div>
        <div className="shop-campaign-image catalogue-editorial-hero__media">
          <img
            className="shop-campaign-backdrop"
            src="/images/sunaar/products/bridal-edit-collection.webp"
            alt=""
            aria-hidden="true"
          />
          <img
            className="shop-campaign-model model-full-frame"
            src="/images/sunaar/products/bridal-edit-collection.webp"
            alt="Sunaar Bridal Edit jewellery campaign"
          />
          <div className="catalogue-editorial-hero__halo" aria-hidden="true" />
          <span>Campaign 02 / Bridal light</span>
        </div>
          </header>
          {featuredProduct && (
            <CatalogueCinematicReveal
              product={featuredProduct}
              collectionName="The complete jewellery edit"
              collectionNumber={1}
              related={featureCompanions}
            />
          )}
          <CatalogueCategoryIndex collections={collections} />
        </>
      ) : (
        <header className="catalogue-focus-hero">
          <div>
            <p className="eyebrow">Sunaar jewellery / Demo edit</p>
            <h1>Your selection, without the detour.</h1>
            <p>Filters applied. Campaign layers are stepped aside so the jewellery arrives first.</p>
          </div>
          <Link href="/shop">Return to the full campaign</Link>
        </header>
      )}
      <section id="shop-index" className="catalogue-route__collection" aria-labelledby="complete-edit-title">
        <div className="catalogue-route__introduction">
          <p className="eyebrow">The Sunaar jewellery index</p>
          <h2 id="complete-edit-title">The complete edit</h2>
          <p>
            Every published collection in one considered demo catalogue, from daily rings
            to bridal necklaces and kundan sets.
          </p>
        </div>
        <FilterBar query={query} action="/shop" />
        <CatalogueResultMeta
          query={query}
          action="/shop"
          count={items.length}
          total={complete.total}
        />
        <ProductGrid items={items} />
      </section>
    </div>
  );
}
