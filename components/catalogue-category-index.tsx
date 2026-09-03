import Link from "next/link";
import type { Collection } from "@/lib/catalog-model";

export function CatalogueCategoryIndex({
  currentSlug,
  collections,
}: {
  currentSlug?: string;
  collections: Collection[];
}) {
  return (
    <nav
      className="shop-category-strip catalogue-category-index"
      aria-label="Browse Sunaar collections"
    >
      <Link
        href="/shop"
        aria-current={!currentSlug ? "page" : undefined}
      >
        <span>00</span>
        All jewellery
        <i aria-hidden="true" />
      </Link>
      {collections.map((collection, index) => (
        <Link
          href={`/collections/${collection.slug}`}
          key={collection.id}
          aria-current={currentSlug === collection.slug ? "page" : undefined}
        >
          <span>{String(index + 1).padStart(2, "0")}</span>
          {collection.name}
          <i aria-hidden="true" />
        </Link>
      ))}
    </nav>
  );
}
