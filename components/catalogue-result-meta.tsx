import Link from "next/link";
import { X } from "lucide-react";
import type { CatalogQuery } from "@/lib/catalog-filter";
import { getCatalogState } from "@/lib/catalog-filter";

const collectionLabels: Record<string, string> = {
  "turkish-treasure": "Turkish Treasure",
  "swarna-mohini": "Swarna Mohini",
  "luxe-gents": "Luxe Gents",
  mangalam: "Mangalam",
  "bridal-edit": "Bridal Edit",
  "diamond-love": "Diamond Love",
  "kundan-glory": "Kundan Glory",
  "daily-bling": "Daily Bling",
};

const productTypeLabels: Record<string, string> = {
  ring: "Rings",
  earring: "Earrings & jhumkas",
  bangle: "Bangles, kadas & bracelets",
  chain: "Chains & pendants",
  necklace: "Necklaces",
  set: "Sets & styling",
};

const sortLabels: Record<string, string> = {
  featured: "Editorial order",
  newest: "Newest first",
  "price-low": "Demo price · low to high",
  "price-high": "Demo price · high to low",
};

function hrefWithout(query: CatalogQuery, action: string, keyToRemove: string) {
  const params = new URLSearchParams();

  Object.entries(query).forEach(([key, value]) => {
    if (key === keyToRemove || value === undefined) return;
    if (Array.isArray(value)) {
      value.forEach((entry) => params.append(key, entry));
      return;
    }
    params.set(key, value);
  });

  const queryString = params.toString();
  return queryString ? `${action}?${queryString}` : action;
}

export function CatalogueResultMeta({
  query,
  action,
  count,
  total,
}: {
  query: CatalogQuery;
  action: string;
  count: number;
  total: number;
}) {
  const state = getCatalogState(query);
  const activeFilters = [
    state.q && { key: "q", label: `Search · “${state.q}”` },
    state.collection && {
      key: "collection",
      label: collectionLabels[state.collection] ?? state.collection,
    },
    state.productType && {
      key: query.productType !== undefined ? "productType" : "category",
      label: productTypeLabels[state.productType] ?? state.productType,
    },
    state.occasion && { key: "occasion", label: state.occasion },
    state.size && { key: "size", label: `Size ${state.size}` },
    state.metal && { key: query.metal !== undefined ? "metal" : "color", label: state.metal.replaceAll("-", " ") },
    state.purity && { key: "purity", label: state.purity.toUpperCase() },
    state.stone && { key: "stone", label: state.stone.replaceAll("-", " ") },
    state.stock && { key: "stock", label: "Demo available" },
    state.max && {
      key: "max",
      label: `Demo price under ₹${Number(state.max).toLocaleString("en-IN")}`,
    },
  ].filter((filter): filter is { key: string; label: string } => Boolean(filter));
  const hasCustomSort = state.sort !== "featured";

  return (
    <section className="catalog-result-row catalogue-result-meta" aria-label="Catalogue results">
      <div className="catalogue-result-meta__count" aria-live="polite" aria-atomic="true">
        <strong>{String(count).padStart(2, "0")}</strong>
        <p>
          {count === 1 ? "piece" : "pieces"} found
          <span> / {String(total).padStart(2, "0")} in the edit</span>
        </p>
      </div>

      <div className="catalogue-result-meta__filters" aria-label="Active filters">
        {activeFilters.length > 0 ? (
          activeFilters.map((filter) => (
            <Link
              className="catalogue-filter-chip"
              href={hrefWithout(query, action, filter.key)}
              key={filter.key}
              aria-label={`Remove ${filter.label} filter`}
            >
              <span>{filter.label}</span>
              <X aria-hidden="true" size={12} strokeWidth={1.5} />
            </Link>
          ))
        ) : (
          <p className="catalogue-result-meta__curation">Curated in Sunaar editorial order</p>
        )}
      </div>

      <div className="catalogue-result-meta__sort">
        <span>Viewing</span>
        <strong>{sortLabels[state.sort] ?? "Editorial order"}</strong>
        {(activeFilters.length > 0 || hasCustomSort) && <Link href={action}>Reset edit</Link>}
      </div>
    </section>
  );
}
