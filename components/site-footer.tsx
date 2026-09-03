import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { sunaarMainSiteUrl, sunaarShopDomain } from "@/lib/brand-links";
import { SunaarBrand } from "./sunaar-brand";

export function SiteFooter() {
  return (
    <footer className="site-footer" data-header-theme="dark">
      <div className="footer-light-line" aria-hidden="true">
        <span />
      </div>
      <div className="footer-brand">
        <Link className="wordmark is-footer" href="/" aria-label="Sunaar home">
          <SunaarBrand alt="" />
        </Link>
        <p className="eyebrow">SUNAAR / Jewellery, crafted to endure</p>
        <h2>Find the piece.<br />Keep the afterglow.</h2>
        <Link className="footer-cta" href="/shop">
          Explore all collections <ArrowUpRight aria-hidden="true" size={18} />
        </Link>
      </div>
      <Link className="footer-campaign" href="/story" aria-label="Discover the Sunaar story">
        <img
          src="/images/sunaar/hero/frame-04-bridal.webp"
          alt="Sunaar bridal jewellery editorial"
          loading="lazy"
          decoding="async"
        />
        <span>
          <small>House story / 01</small>
          The world behind the jewellery
          <ArrowUpRight aria-hidden="true" size={17} />
        </span>
      </Link>
      <div className="footer-links">
        <div>
          <p>Jewellery</p>
          <Link href="/shop">Shop all</Link>
          <Link href="/shop?productType=ring">Rings</Link>
          <Link href="/shop?productType=earring">Earrings</Link>
          <Link href="/shop?productType=necklace">Necklaces</Link>
        </div>
        <div>
          <p>Collections</p>
          <Link href="/collections/bridal-edit">Bridal Edit</Link>
          <Link href="/collections/diamond-love">Diamond Love</Link>
          <Link href="/collections/kundan-glory">Kundan Glory</Link>
          <Link href="/collections/luxe-gents">Luxe Gents</Link>
        </div>
        <div>
          <p>House</p>
          <Link href="/story">Our story</Link>
          <a href={sunaarMainSiteUrl}>
            Sunaar main website
            <ArrowUpRight aria-hidden="true" size={12} strokeWidth={1.5} />
          </a>
          <Link href="/stores">Seven showrooms</Link>
          <Link href="/help#size-guide">Ring & bangle size guide</Link>
          <Link href="/help#shipping">Demo delivery & returns</Link>
          <Link href="/help#care">Jewellery care</Link>
          <Link href="/help#privacy">Data & demo terms</Link>
        </div>
      </div>
      <div className="footer-wordmark" aria-hidden="true">
        SUNAAR
      </div>
      <div className="footer-bottom">
        <span>© 2026 Sunaar The Jeweller</span>
        <span>A STJ Venture · Seven showrooms</span>
        <span>{sunaarShopDomain} · Demo preview · No real payment</span>
      </div>
    </footer>
  );
}
