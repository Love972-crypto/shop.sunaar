import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { CatalogueCategoryIndex } from "@/components/catalogue-category-index";
import { CatalogueCinematicReveal } from "@/components/catalogue-cinematic-reveal";
import { CatalogueResultMeta } from "@/components/catalogue-result-meta";
import { CatalogueUnavailable } from "@/components/catalogue-unavailable";
import { FilterBar } from "@/components/filter-bar";
import { ProductGrid } from "@/components/product-card";
import type { CatalogQuery } from "@/lib/catalog-filter";
import { getCatalogState } from "@/lib/catalog-filter";
import { getCollectionProducts, getCollections, getProduct } from "@/lib/commerce-api";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const result = await getCollectionProducts(slug).catch(() => null);
  return {
    title: result?.collection.name ?? "Collection",
    description: result?.collection.description,
    alternates: { canonical: `/collections/${slug}` },
    openGraph: result ? {
      title: result.collection.name,
      description: result.collection.description,
      images: [{ url: result.collection.image, alt: `${result.collection.name} campaign` }],
    } : undefined,
  };
}

export default async function CollectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<CatalogQuery>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const state = getCatalogState(query);
  const focusedCatalogue = Boolean(
    state.q || state.productType || state.occasion || state.size || state.metal || state.purity || state.stone || state.max || state.stock || state.sort !== "featured",
  );
  let result;
  let collections;
  try {
    [result, collections] = await Promise.all([
      getCollectionProducts(slug, query),
      getCollections(),
    ]);
  } catch (error) {
    return <CatalogueUnavailable message={error instanceof Error ? error.message : undefined} />;
  }
  if (!result) notFound();
  const { collection, items, total: collectionTotal } = result;
  const collectionNumber = collections.findIndex((item) => item.slug === slug) + 1;
  const featuredProduct = items[0] ? await getProduct(items[0].slug) : null;
  return (
    <div className={`inner-page catalogue-route catalogue-route--collection ${focusedCatalogue ? "catalogue-route--focused" : ""}`}>
      {!focusedCatalogue ? (
        <>
          <header
            className="collection-hero catalogue-editorial-hero catalogue-editorial-hero--collection"
            data-site-parallax
          >
        <div
          className="catalogue-editorial-hero__copy"
          data-header-theme="light"
          data-site-hero-copy
        >
          <Link className="catalogue-editorial-hero__back" href="/shop">
            <ArrowLeft aria-hidden="true" size={14} strokeWidth={1.5} />
            All jewellery
          </Link>
          <div className="catalogue-editorial-hero__edition" aria-label="Collection edition">
            <span>Collection {String(collectionNumber).padStart(2, "0")}</span>
            <span>{String(collectionTotal).padStart(2, "0")} pieces</span>
          </div>
          <p className="eyebrow">{collection.eyebrow}</p>
          <h1>{collection.name}</h1>
          <p className="catalogue-editorial-hero__lede">{collection.description}</p>
          <div className="catalogue-editorial-hero__actions">
            <Link className="primary-button" href="#collection-index">
              Explore demo pieces
            </Link>
          </div>
          <dl className="catalogue-editorial-hero__facts">
            <div>
              <dt>Specifications</dt>
              <dd>Synthetic demo data</dd>
            </div>
            <div>
              <dt>Certification</dt>
              <dd>Showroom confirmation</dd>
            </div>
          </dl>
        </div>
        <div
          className="collection-hero-media catalogue-editorial-hero__media"
          data-header-theme="dark"
        >
          <img
            className="collection-hero-backdrop"
            src={collection.image}
            alt=""
            aria-hidden="true"
          />
          <img
            className="collection-hero-model model-full-frame"
            src={collection.image}
            alt={`${collection.name} campaign`}
          />
          <div className="catalogue-editorial-hero__halo" aria-hidden="true" />
          <p className="catalogue-editorial-hero__caption">
            SUNAAR / {String(collectionNumber).padStart(2, "0")}
          </p>
        </div>
          </header>
          {featuredProduct && (
            <CatalogueCinematicReveal
              product={featuredProduct}
              collectionName={collection.name}
              collectionNumber={collectionNumber}
              related={items}
            />
          )}
          <CatalogueCategoryIndex currentSlug={slug} collections={collections} />
        </>
      ) : (
        <header className="catalogue-focus-hero">
          <div>
            <p className="eyebrow">{collection.name} / Refined edit</p>
            <h1>{items.length} pieces, brought forward.</h1>
            <p>Your filters are active, so the collection opens directly at the jewellery edit.</p>
          </div>
          <Link href={`/collections/${slug}`}>Return to the campaign</Link>
        </header>
      )}
      <section
        id="collection-index"
        className="catalogue-route__collection"
        aria-labelledby={`${slug}-collection-title`}
      >
        <div className="catalogue-route__introduction catalogue-route__introduction--compact">
          <p className="eyebrow">Curated jewellery</p>
          <h2 id={`${slug}-collection-title`}>Explore {collection.name}</h2>
          <p>Refine by type, occasion, metal, purity, stone, size, price or demo stock.</p>
        </div>
        <FilterBar
          query={query}
          action={`/collections/${slug}`}
          showCategory={false}
        />
        <CatalogueResultMeta
          query={query}
          action={`/collections/${slug}`}
          count={items.length}
          total={collection.productCount}
        />
        <ProductGrid items={items} />
      </section>
    </div>
  );
}
