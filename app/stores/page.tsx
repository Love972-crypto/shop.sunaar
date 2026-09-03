import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Clock3, MapPin, Phone } from "lucide-react";
import { getSunaarStoreDirectory } from "@/lib/sunaar-site-content";
import { phoneHref } from "@/lib/sunaar-store-data";

export const metadata: Metadata = {
  title: "Showrooms",
  description: "Find all seven published Sunaar The Jeweller showrooms. Call before travelling while live details refresh from Sunaar's published site content.",
  alternates: { canonical: "/stores" },
};

export default async function StoresPage() {
  const directory = await getSunaarStoreDirectory();

  return (
    <div className="inner-page stores-page route-page">
      <header className="catalog-hero stores-hero" data-route-reveal>
        <div>
          <p className="eyebrow">Seven showrooms / Sunaar The Jeweller</p>
          <h1>Meet the jewellery in person.</h1>
          <p>
            Explore the current published showroom directory, then call before travelling.
            Product specifications, certification and final prices require showroom confirmation.
          </p>
        </div>
        <img src="/images/sunaar/showrooms-official.webp" alt="Sunaar The Jeweller showroom facade" />
      </header>

      {directory.source !== "upstream" && (
        <p className="stores-status" role="status">
          Showing the last verified showroom details while live refresh is unavailable. Please call before travelling.
        </p>
      )}

      <section className="stores-directory route-section" aria-labelledby="showroom-directory-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Published v{directory.version ?? 7} directory</p>
            <h2 id="showroom-directory-title">Choose your showroom.</h2>
          </div>
          <a className="text-link" href={directory.whatsappUrl} target="_blank" rel="noreferrer">
            Ask on WhatsApp <ArrowUpRight aria-hidden="true" size={14} />
          </a>
        </div>

        <div className="stores-grid">
          {directory.stores.map((store, index) => (
            <article className="store-card" key={store.key} data-site-reveal="">
              <header>
                <span>{String(index + 1).padStart(2, "0")}</span>
                <p>{store.city}</p>
                <h3>{store.name}</h3>
              </header>
              <p><MapPin aria-hidden="true" size={16} /> {store.address}</p>
              <p><Clock3 aria-hidden="true" size={16} /> {store.timing}</p>
              <a href={phoneHref(store.phone)}><Phone aria-hidden="true" size={16} /> {store.phone}</a>
              <footer>
                <Link href={`/stores/${store.slug}`}>View showroom</Link>
                <a href={store.directionsUrl} target="_blank" rel="noreferrer">
                  Directions <ArrowUpRight aria-hidden="true" size={13} />
                </a>
              </footer>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
