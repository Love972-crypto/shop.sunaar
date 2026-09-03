import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowUpRight, Clock3, Mail, MapPin, Phone } from "lucide-react";
import { absoluteUrl, jsonLd } from "@/lib/site";
import { getSunaarStoreDirectory } from "@/lib/sunaar-site-content";
import { phoneHref, storeBySlug, SUNAAR_STORE_DEFINITIONS } from "@/lib/sunaar-store-data";

export const dynamicParams = false;

export function generateStaticParams() {
  return SUNAAR_STORE_DEFINITIONS.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const directory = await getSunaarStoreDirectory();
  const store = storeBySlug(slug, directory.stores);
  if (!store) return { title: "Showroom" };
  return {
    title: store.name,
    description: `${store.address}. Published Sunaar showroom details; call before travelling.`,
    alternates: { canonical: `/stores/${store.slug}` },
  };
}

export default async function StoreDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const directory = await getSunaarStoreDirectory();
  const store = storeBySlug(slug, directory.stores);
  if (!store) notFound();

  const structuredData = {
    "@context": "https://schema.org",
    "@type": "JewelryStore",
    name: store.name,
    url: absoluteUrl(`/stores/${store.slug}`),
    telephone: store.phone,
    email: store.email,
    address: {
      "@type": "PostalAddress",
      streetAddress: store.address,
      addressLocality: store.city,
      postalCode: store.pincode,
      addressCountry: "IN",
    },
  };

  return (
    <div className="inner-page store-detail-page route-page">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(structuredData) }} />
      <Link className="store-detail-back" href="/stores"><ArrowLeft aria-hidden="true" size={14} /> All showrooms</Link>
      <section className="store-detail-stage" data-route-reveal>
        <div className="store-detail-media">
          <img src="/images/sunaar/showrooms-official.webp" alt="Sunaar The Jeweller showroom facade" />
          <span>{store.city} / Sunaar</span>
        </div>
        <div className="store-detail-copy">
          <p className="eyebrow">Showroom / {store.city}</p>
          <h1>{store.name}</h1>
          <p className="store-detail-address"><MapPin aria-hidden="true" size={18} /> {store.address}</p>
          <dl>
            <div><dt>Timing</dt><dd><Clock3 aria-hidden="true" size={16} /> {store.timing}</dd></div>
            <div><dt>Phone</dt><dd><a href={phoneHref(store.phone)}><Phone aria-hidden="true" size={16} /> {store.phone}</a></dd></div>
            {store.email && <div><dt>Email</dt><dd><a href={`mailto:${store.email}`}><Mail aria-hidden="true" size={16} /> {store.email}</a></dd></div>}
          </dl>
          <div className="store-detail-actions">
            <a className="primary-button" href={store.directionsUrl} target="_blank" rel="noreferrer">
              Open directions <ArrowUpRight aria-hidden="true" size={15} />
            </a>
            <a className="text-link" href={directory.whatsappUrl} target="_blank" rel="noreferrer">Ask Sunaar on WhatsApp</a>
          </div>
          <p className="store-detail-note">
            Call before travelling. Catalogue names, prices, weights, purity, options and stock on this site are synthetic demo data; showroom confirmation is required.
          </p>
          {directory.source !== "upstream" && <p className="stores-status" role="status">Showing last verified showroom details while live refresh is unavailable.</p>}
        </div>
      </section>
    </div>
  );
}
