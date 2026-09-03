import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Our Story",
  description: "The purity, pricing integrity, partnership and goldsmith craft behind Sunaar The Jeweller, an STJ venture.",
  alternates: { canonical: "/story" },
};

export default function StoryPage() {
  return (
    <div className="story-page story-page--maison">
      <section className="story-hero story-hero--maison" data-header-theme="dark" data-site-parallax>
        <img src="/images/sunaar/hero/frame-03-craft.webp" alt="" fetchPriority="high" />
        <div className="story-hero__copy" data-site-hero-copy>
          <p className="eyebrow">Our story / Sunaar by STJ</p>
          <h1>Purity and purpose, from the beginning.</h1>
          <p>
            Sunaar emerged in July 2022 as an STJ venture shaped around jewellery purity,
            pricing integrity and a lasting partnership with every guest.
          </p>
        </div>
        <p className="story-hero__index" aria-hidden="true">SUNAAR / 01</p>
      </section>

      <section className="story-intro story-intro--manifesto" aria-labelledby="story-manifesto">
        <div>
          <p className="eyebrow">Sunaar The Jeweller · July 2022</p>
          <h2 id="story-manifesto">Purity is our promise. Value is our discipline. Partnership is the point.</h2>
        </div>
        <div className="story-intro__note">
          <span>Jewellery, crafted to endure.</span>
          <p>
            Sunaar The Jeweller brings the STJ Group’s jewellery experience into a house
            designed to make purity, value and selection easier to understand. The aim is
            not simply to present ornament, but to build confidence around every choice.
          </p>
          <p>
            Across gold, diamond, bridal, kundan, men’s and everyday jewellery, proportion,
            finish and wearing comfort are considered together. The wearer completes the piece.
          </p>
          <p>
            This local storefront uses authentic imagery from Sunaar’s published v7 gallery.
            Product names, prices, weights, purity, stones, options and stock are synthetic demo
            data and require showroom confirmation.
          </p>
        </div>
      </section>

      <section className="story-principles" aria-label="Sunaar house principles">
        <article><span>01</span><p className="eyebrow">Purity</p><h3>Know what gives the piece its value.</h3><p>Material, weight and workmanship should be discussed clearly and confirmed at the showroom.</p></article>
        <article><span>02</span><p className="eyebrow">Integrity</p><h3>The quote should withstand a closer look.</h3><p>Value is strongest when the details are easy to ask about, compare and understand.</p></article>
        <article><span>03</span><p className="eyebrow">Partnership</p><h3>Care continues after selection.</h3><p>The relationship extends through fit, wearing guidance, inspection and ongoing jewellery care.</p></article>
      </section>

      <section className="story-quote" aria-label="Sunaar point of view">
        <p className="eyebrow">House note / Sunaar by STJ</p>
        <blockquote>Value is more than a number. It is the confidence to ask, compare, and understand.</blockquote>
        <span>Purity / Integrity / Partnership</span>
      </section>

      <section className="story-craft story-craft--zari">
        <img src="/images/sunaar/hero/frame-01-gold.webp" alt="Gold jewellery components arranged in warm burgundy light" loading="lazy" decoding="async" />
        <div className="story-craft__copy">
          <p className="eyebrow">Craft, considered</p>
          <h2>Precision is quiet work.</h2>
          <p>
            A goldsmith studies proportion before ornament, then form, setting, links,
            clasps and finish. Inspection is part of the making: each junction, surface
            and stone seat must support how the jewellery will be worn.
          </p>
          <Link className="text-link" href="/collections/turkish-treasure">Explore the collections</Link>
        </div>
      </section>

      <section className="story-process" aria-labelledby="story-process-title">
        <header><p className="eyebrow">From fire to finish</p><h2 id="story-process-title">Four acts. One considered piece.</h2></header>
        <ol>
          <li><span>01</span><div><h3>Observe</h3><p>Read the motif, intended movement and proportion before metal takes form.</p></div></li>
          <li><span>02</span><div><h3>Form</h3><p>Shape the gold, links and structural parts around balance and wearing comfort.</p></div></li>
          <li><span>03</span><div><h3>Set</h3><p>Place stones and details with attention to security, light and the composition as a whole.</p></div></li>
          <li><span>04</span><div><h3>Inspect</h3><p>Review surfaces, clasps, articulation and finish before showroom confirmation.</p></div></li>
        </ol>
      </section>

      <section className="story-closing" data-header-theme="dark">
        <img className="story-closing-backdrop" src="/images/sunaar/hero/frame-05-reveal.webp" alt="" aria-hidden="true" loading="lazy" decoding="async" />
        <img className="story-closing-model" src="/images/sunaar/hero/frame-05-reveal.webp" alt="Sunaar necklace presented in warm gold light" loading="lazy" decoding="async" />
        <div>
          <p className="eyebrow">Eight collections / One house</p>
          <h2>Rooted in craft. Chosen for you.</h2>
          <p>Discover Sunaar’s published worlds of gold, diamond, bridal, kundan, men’s and everyday jewellery.</p>
          <Link className="light-button" href="/shop?sort=newest">Enter the jewellery edit</Link>
        </div>
      </section>
    </div>
  );
}
