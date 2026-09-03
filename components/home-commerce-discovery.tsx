import Link from "next/link";
import { ArrowRight } from "lucide-react";

const categoryLinks = [
  {
    label: "Rings",
    detail: "Everyday to occasion",
    href: "/shop?productType=ring",
    image: "/images/sunaar/products/sun-055-full.webp",
  },
  {
    label: "Earrings",
    detail: "Studs, drops and jhumkas",
    href: "/shop?productType=earring",
    image: "/images/sunaar/products/sun-001-full.webp",
  },
  {
    label: "Necklaces",
    detail: "Chokers to bridal layers",
    href: "/shop?productType=necklace",
    image: "/images/sunaar/products/sun-032-full.webp",
  },
  {
    label: "Bangles",
    detail: "Kadas and bracelets",
    href: "/shop?productType=bangle",
    image: "/images/sunaar/products/sun-034-full.webp",
  },
  {
    label: "Chains",
    detail: "Fine and statement links",
    href: "/shop?productType=chain",
    image: "/images/sunaar/products/sun-016-full.webp",
  },
  {
    label: "Jewellery sets",
    detail: "Bridal and ceremonial",
    href: "/shop?productType=set",
    image: "/images/sunaar/products/sun-031-full.webp",
  },
] as const;

export function HomeCommerceDiscovery() {
  return (
    <section
      className="shop-home__categories"
      aria-labelledby="shop-categories-heading"
      data-header-theme="light"
    >
      <header className="shop-home__section-heading">
        <div>
          <p className="eyebrow">The House Index</p>
          <h2 id="shop-categories-heading">Shop by category</h2>
        </div>
        <Link href="/shop">
          View all 62 demo pieces <ArrowRight aria-hidden="true" size={15} />
        </Link>
      </header>
      <nav className="shop-home__category-grid" aria-label="Shop jewellery by category">
        {categoryLinks.map((category, index) => (
          <Link className="shop-home__category-card" href={category.href} key={category.label}>
            <span className="shop-home__category-media">
              <img src={category.image} alt="" loading="lazy" decoding="async" />
              <span aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
            </span>
            <span className="shop-home__category-copy">
              <strong>{category.label}</strong>
              <small>{category.detail}</small>
            </span>
          </Link>
        ))}
      </nav>
    </section>
  );
}
