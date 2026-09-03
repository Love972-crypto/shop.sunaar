import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CinematicFashionStage } from "@/components/cinematic-fashion-stage";
import { HomeCommerceDiscovery } from "@/components/home-commerce-discovery";
import { HomeMotion } from "@/components/home-motion";
import { ThreadRevealHero } from "@/components/thread-reveal-hero";
import { StyleQuizTeaserButton } from "@/components/style-quiz-teaser-button";
import { products } from "@/lib/catalog";
import { formatINR } from "@/lib/catalog-model";

export const metadata: Metadata = { alternates: { canonical: "/" } };

export default function Home() {
  const runway = products.filter((product) =>
    ["sun-001", "sun-009", "sun-014", "sun-040", "sun-046", "sun-055"].includes(product.id),
  );

  return (
    <>
      <ThreadRevealHero />
      <CinematicFashionStage />
      <HomeCommerceDiscovery />

      <HomeMotion>
        <section className="v2-statement" data-home-section="statement">
          <i className="statement-orbit statement-orbit-one" aria-hidden="true" />
          <i className="statement-orbit statement-orbit-two" aria-hidden="true" />
          <div className="v2-statement-primary" data-home-reveal>
            <p className="eyebrow">SUNAAR / Eight collections</p>
            <h2 className="v2-statement-title">
              <span data-statement-line>Heritage, without stillness.</span>
              <span data-statement-line>Brilliance, without excess.</span>
            </h2>
          </div>
          <div className="v2-statement-note" data-home-reveal data-statement-note>
            <span>One house</span>
            <span>{products.length} demo pieces</span>
            <p>
              We do not separate heritage from now. We shape both with the same eye:
              considered, luminous, and made to endure.
            </p>
          </div>
        </section>

        <section className="style-quiz-teaser" data-home-section="style-code" data-header-theme="dark">
          <div className="style-quiz-teaser__light" aria-hidden="true" />
          <div className="style-quiz-teaser__index" aria-hidden="true">
            <span>04</span><i /><span>YOU</span>
          </div>
          <div className="style-quiz-teaser__copy" data-home-reveal>
            <p className="eyebrow">Find your Sunaar</p>
            <h2>Your jewellery has a light signature.</h2>
            <p>
              Answer four easy questions. We will find the Sunaar jewellery edit that best
              matches your style, occasion and preferred finish.
            </p>
            <StyleQuizTeaserButton />
          </div>
          <div className="style-quiz-teaser__codes" aria-hidden="true" data-home-reveal>
            <span>Quiet Gold</span><span>Wedding Radiance</span>
            <span>Diamond After Dark</span><span>Everyday Light</span>
          </div>
        </section>

        <section className="making-section" data-home-section="making">
          <div className="making-image" data-making-frame data-header-theme="dark">
            <img
              src="/images/sunaar/hero/frame-03-craft.webp"
              sizes="(max-width: 820px) 100vw, 64vw"
              alt="Editorial scene of fine jewellery craftsmanship in warm gold light"
              data-home-image data-making-media loading="lazy"
            />
            <i className="making-thread" aria-hidden="true" />
            <p aria-hidden="true" data-making-ghost>THE ACT OF MAKING</p>
          </div>
          <div className="making-copy" data-home-reveal data-making-copy>
            <p className="eyebrow">Workshop / Sunaar</p>
            <h2>The hand is not heritage theatre. It is precision.</h2>
            <p>
              A setting checked slowly. A clasp finished exactly. Stone held against warm gold.
              Every piece keeps evidence of the hands that shaped it—and waits for the person who
              makes it their own.
            </p>
            <Link className="text-link" href="/story">
              Inside Sunaar <ArrowRight aria-hidden="true" size={15} />
            </Link>
          </div>
        </section>

        <section className="wardrobe-section" aria-labelledby="wardrobe-heading">
          <header data-home-reveal>
            <p className="eyebrow">Eight jewellery worlds</p>
            <h2 id="wardrobe-heading">Every celebration enters differently.</h2>
          </header>
          <div className="wardrobe-grid" data-wardrobe-grid>
            <Link className="wardrobe-tile wardrobe-tile-tall" href="/collections/bridal-edit" data-motion-card data-wardrobe-card>
              <img className="model-full-frame" src="/images/sunaar/products/sun-031-full.webp" alt="Bridal Edit jewellery curation" data-home-image loading="lazy" />
              <i className="motion-card-light" aria-hidden="true" />
              <div><span>01 / The wedding curation</span><h3>Bridal Edit</h3></div>
            </Link>
            <Link className="wardrobe-tile" href="/collections/diamond-love" data-motion-card data-wardrobe-card>
              <img className="model-full-frame" src="/images/sunaar/products/sun-038-full.webp" alt="Diamond Love jewellery curation" data-home-image loading="lazy" />
              <i className="motion-card-light" aria-hidden="true" />
              <div><span>02 / Light, considered</span><h3>Diamond Love</h3></div>
            </Link>
            <Link className="wardrobe-tile" href="/collections/kundan-glory" data-motion-card data-wardrobe-card>
              <img className="model-full-frame" src="/images/sunaar/products/sun-046-full.webp" alt="Kundan Glory jewellery curation" data-home-image loading="lazy" />
              <i className="motion-card-light" aria-hidden="true" />
              <div><span>03 / Heritage, illuminated</span><h3>Kundan Glory</h3></div>
            </Link>
            <Link className="wardrobe-tile" href="/collections/luxe-gents" data-motion-card data-wardrobe-card>
              <img className="model-full-frame" src="/images/sunaar/products/sun-016-full.webp" alt="Luxe Gents jewellery curation" data-home-image loading="lazy" />
              <i className="motion-card-light" aria-hidden="true" />
              <div><span>04 / Made for him</span><h3>Luxe Gents</h3></div>
            </Link>
          </div>
        </section>

        <section className="kinetic-quote" data-header-theme="dark" aria-label="Sunaar point of view">
          <p aria-hidden="true" data-kinetic-marquee>EIGHT WORLDS · ONE HOUSE ·</p>
          <i className="kinetic-orbit kinetic-orbit-one" aria-hidden="true" />
          <i className="kinetic-orbit kinetic-orbit-two" aria-hidden="true" />
          <div data-home-reveal data-kinetic-copy>
            <span>Purity is a promise.</span><h2>So is being unforgettable.</h2>
          </div>
        </section>

        <section className="runway-edit" aria-labelledby="runway-heading">
          <div className="runway-heading" data-home-reveal>
            <p className="eyebrow">The Jewellery Edit / Piece 01–06</p>
            <h2 id="runway-heading">The collection comes into focus here.</h2>
            <Link className="text-link" href="/shop?sort=newest">
              Explore all demo pieces <ArrowRight aria-hidden="true" size={15} />
            </Link>
          </div>
          <div className="runway-grid">
            {runway.map((product, index) => (
              <Link className="runway-look" href={`/product/${product.slug}`} key={product.id} data-motion-card data-runway-card>
                <figure><div>
                  <img className="model-full-frame" src={product.image} alt={`${product.name} from ${product.collectionName}`} data-home-image loading="lazy" />
                  <i className="motion-card-light" aria-hidden="true" /><span>0{index + 1}</span>
                </div><figcaption><h3>{product.name}</h3><p>Demo · {formatINR(product.price)}</p></figcaption></figure>
              </Link>
            ))}
          </div>
        </section>

        <section className="final-campaign" data-home-section="final" data-header-theme="dark">
          <img className="final-campaign-backdrop" src="/images/sunaar/hero/frame-05-reveal.webp" sizes="100vw" alt="" aria-hidden="true" data-final-backdrop loading="lazy" decoding="async" />
          <img className="final-campaign-model" src="/images/sunaar/hero/frame-05-reveal.webp" sizes="100vw" alt="Sunaar necklace presented in warm gold light" data-final-model loading="lazy" decoding="async" />
          <i className="final-campaign-beam" aria-hidden="true" />
          <i className="final-campaign-orbit" aria-hidden="true" />
          <div className="final-campaign-positioner"><div className="final-campaign-copy" data-home-reveal data-final-copy>
            <p className="eyebrow">SUNAAR / Crafted to endure</p>
            <h2>Make the moment.<br />Let it endure.</h2>
            <Link className="light-button" href="/shop">Discover Sunaar <ArrowRight aria-hidden="true" size={15} /></Link>
          </div></div>
        </section>

        <section className="trust-strip" data-header-theme="dark" aria-label="Sunaar demo storefront notes">
          <div className="trust-strip-track">
            {[false, true].map((duplicate) => (
              <div className="trust-strip-group" aria-hidden={duplicate || undefined} key={String(duplicate)}>
                <span>Authentic Sunaar collection imagery</span>
                <span>62 synthetic demo products</span>
                <span>Complimentary demo delivery</span>
                <span>No real payment or order</span>
              </div>
            ))}
          </div>
        </section>
      </HomeMotion>
    </>
  );
}
