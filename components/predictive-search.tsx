"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Search, X } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { formatINR, type Product } from "@/lib/catalog-model";
import { trackCommerceEvent } from "@/lib/commerce-events";

function normaliseSearchText(value: string) {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("en")
    .replace(/[^a-z0-9]+/gu, " ")
    .trim();
}

export function PredictiveSearch({
  products,
  initialQuery = "",
}: {
  products: Product[];
  initialQuery?: string;
}) {
  const router = useRouter();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(initialQuery);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [dismissed, setDismissed] = useState(false);
  const normalisedQuery = normaliseSearchText(query);
  const results = useMemo(() => {
    if (normalisedQuery.length < 2) return [];
    const searchTokens = normalisedQuery.split(/\s+/u).filter(Boolean);
    return products
      .filter((product) => {
        const searchable = normaliseSearchText([
          product.name,
          product.categoryLabel,
          product.collectionName,
          product.productType,
          product.metal,
          product.purity,
          product.stoneType,
          ...product.sizes,
          ...product.occasions,
          ...product.tags,
        ].join(" "));
        return searchTokens.every((token) => searchable.includes(token));
      })
      .slice(0, 5);
  }, [normalisedQuery, products]);
  const expanded = normalisedQuery.length >= 2 && !dismissed;
  const hasSuggestions = expanded && results.length > 0;

  useEffect(() => {
    if (activeIndex < 0) return;
    document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, listId]);

  const search = (event?: FormEvent) => {
    event?.preventDefault();
    if (!query.trim()) return;
    trackCommerceEvent("search", { query: query.trim(), result_count: results.length });
    router.push(`/search?q=${encodeURIComponent(query.trim())}`);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (!expanded) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => Math.min(index + 1, results.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(index - 1, -1));
    } else if (event.key === "Escape") {
      event.preventDefault();
      setDismissed(true);
      setActiveIndex(-1);
    } else if (event.key === "Enter" && activeIndex >= 0 && results[activeIndex]) {
      event.preventDefault();
      const product = results[activeIndex];
      trackCommerceEvent("select_item", { item_id: product.id, item_name: product.name });
      router.push(`/product/${product.slug}`);
    }
  };

  return (
    <div className="predictive-search">
      <form className="predictive-search__form" action="/search" role="search" onSubmit={search}>
        <Search aria-hidden="true" size={20} strokeWidth={1.4} />
        <label className="sr-only" htmlFor={`${listId}-input`}>Search Sunaar jewellery</label>
        <input
          ref={inputRef}
          id={`${listId}-input`}
          name="q"
          type="search"
          value={query}
          placeholder="Try ‘diamond ring’ or ‘bridal necklace’"
          autoComplete="off"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={expanded ? listId : undefined}
          aria-activedescendant={hasSuggestions && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(-1);
            setDismissed(false);
          }}
          onFocus={() => setDismissed(false)}
          onKeyDown={handleKeyDown}
        />
        {query && (
          <button
            className="predictive-search__clear"
            type="button"
            aria-label="Clear jewellery search"
            onClick={() => {
              setQuery("");
              setActiveIndex(-1);
              setDismissed(false);
              inputRef.current?.focus();
            }}
          >
            <X aria-hidden="true" size={15} />
          </button>
        )}
        <button type="submit" aria-label="Search">
          Search <ArrowRight aria-hidden="true" size={15} />
        </button>
      </form>

      {hasSuggestions && (
        <div className="predictive-search__results" id={listId} role="listbox" aria-label="Search suggestions">
          {results.map((product, index) => (
            <Link
              id={`${listId}-${index}`}
              role="option"
              aria-selected={activeIndex === index}
              className={activeIndex === index ? "is-active" : ""}
              href={`/product/${product.slug}`}
              key={product.id}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => trackCommerceEvent("select_item", {
                item_id: product.id,
                item_name: product.name,
              })}
            >
              <img src={product.image} alt="" loading="lazy" decoding="async" />
              <span>
                <small>{product.categoryLabel}</small>
                <strong>{product.name}</strong>
              </span>
              <b>Demo {formatINR(product.price)}</b>
            </Link>
          ))}
        </div>
      )}
      {expanded && !hasSuggestions && (
        <div className="predictive-search__results predictive-search__empty" id={listId} role="status">
          <span role="status" aria-live="polite">No exact suggestion yet.</span>
          <button type="button" onClick={() => search()}>Search the complete jewellery edit</button>
        </div>
      )}
    </div>
  );
}
