import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CatalogueUnavailable } from "@/components/catalogue-unavailable";
import { ProductDetailView } from "@/components/product-detail-view";
import { ProductGrid } from "@/components/product-card";
import { getProduct, getRelatedProducts } from "@/lib/commerce-api";
import { absoluteUrl, jsonLd } from "@/lib/site";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const product = await getProduct(slug).catch(() => null);
  return {
    title: product?.name ?? "Product",
    description: product?.description,
    alternates: { canonical: `/product/${slug}` },
    openGraph: product ? {
      title: product.name,
      description: product.description,
      type: "website",
      url: absoluteUrl(`/product/${product.slug}`),
      images: [
        { url: absoluteUrl(product.image), alt: `${product.name} from ${product.collectionName}` },
        ...(product.alternateImage
          ? [{ url: absoluteUrl(product.alternateImage), alt: `${product.name}, same-source detail crop` }]
          : []),
      ],
    } : undefined,
    twitter: product ? {
      card: "summary_large_image",
      title: product.name,
      description: product.description,
      images: [absoluteUrl(product.image)],
    } : undefined,
  };
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  let product;
  try {
    product = await getProduct(slug);
  } catch (error) {
    return <CatalogueUnavailable message={error instanceof Error ? error.message : undefined} />;
  }
  if (!product) notFound();
  const related = await getRelatedProducts(product);
  const structuredData = {
    "@context": "https://schema.org",
    "@type": "Product",
    "@id": `${absoluteUrl(`/product/${product.slug}`)}#product`,
    name: product.name,
    description: product.description,
    url: absoluteUrl(`/product/${product.slug}`),
    image: [product.image, product.alternateImage]
      .filter((image): image is string => Boolean(image))
      .map(absoluteUrl),
    sku: product.id,
    category: product.categoryLabel,
    material: `${product.purity} ${product.metal}`,
    size: product.sizes.join(", "),
    brand: {
      "@type": "Brand",
      name: "Sunaar",
    },
    additionalProperty: [
      { "@type": "PropertyValue", name: "Specification status", value: "Synthetic demo" },
      { "@type": "PropertyValue", name: "Certification", value: "Showroom confirmation required" },
    ],
  };

  return (
    <div className="inner-page product-page route-page">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd(structuredData) }}
      />
      <div className="product-breadcrumb-row" data-route-reveal>
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link href="/">Home</Link>
          <span>/</span>
          <Link href={`/collections/${product.collectionSlug}`}>{product.collectionName}</Link>
          <span>/</span>
          <span aria-current="page">{product.name}</span>
        </nav>
        <p>Demo catalogue · No real payment</p>
      </div>
      <ProductDetailView key={product.id} product={product} />
      <section className="product-service-story" aria-label="The Sunaar promise">
        <div>
          <p className="eyebrow">Demo catalogue · Sunaar The Jeweller</p>
          <h2>Authentic collection imagery, clearly synthetic commerce data.</h2>
        </div>
        <div className="product-service-grid">
          <article>
            <span>01</span>
            <h3>Deterministic specifications</h3>
            <p>Demo names, prices, weights, purity, options and stock remain stable and are never presented as showroom facts.</p>
          </article>
          <article>
            <span>02</span>
            <h3>Authentic source imagery</h3>
            <p>The full piece comes from Sunaar’s published v7 gallery; the closer view is a same-source crop.</p>
          </article>
          <article>
            <span>03</span>
            <h3>No live fulfilment</h3>
            <p>The Bag, checkout, order and return flows are local simulations. No payment, shipment or delivery is created.</p>
          </article>
        </div>
      </section>
      {related.length > 0 && (
        <section className="related-products route-section" aria-labelledby="related-heading">
          <div className="section-heading">
            <div>
              <p className="eyebrow">The next frame</p>
              <h2 id="related-heading">Stay in this light.</h2>
            </div>
            <Link className="text-link" href={`/collections/${product.collectionSlug}`}>
              Explore {product.collectionName}
            </Link>
          </div>
          <ProductGrid items={related} />
        </section>
      )}
    </div>
  );
}
