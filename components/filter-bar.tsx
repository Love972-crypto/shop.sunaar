"use client";

import Link from "next/link";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { CatalogQuery } from "@/lib/catalog-filter";
import { getCatalogState } from "@/lib/catalog-filter";

export function FilterBar({
  query,
  action,
  showCategory = true,
  showSearch = true,
}: {
  query: CatalogQuery;
  action: string;
  showCategory?: boolean;
  showSearch?: boolean;
}) {
  const titleId = useId();
  const sheetId = useId();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLFormElement>(null);
  const state = getCatalogState(query);
  const stateKey = [
    state.q,
    state.collection,
    state.productType,
    state.occasion,
    state.size,
    state.metal,
    state.purity,
    state.stone,
    state.max,
    state.stock,
    state.sort,
  ].join("|");
  const activeFilterCount = [
    state.q,
    state.collection,
    state.productType,
    state.occasion,
    state.size,
    state.metal,
    state.purity,
    state.stone,
    state.max,
    state.stock,
  ].filter(Boolean).length;

  useEffect(() => {
    const media = window.matchMedia("(max-width: 820px)");
    const sync = () => {
      setIsMobile(media.matches);
      if (!media.matches) setMobileOpen(false);
    };
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!mobileOpen || !isMobile) return;
    const sheet = sheetRef.current;
    const opener = triggerRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusableSelector =
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
    const focusable = () =>
      Array.from(sheet?.querySelectorAll<HTMLElement>(focusableSelector) ?? []).filter(
        (element) => element.getClientRects().length > 0,
      );
    window.requestAnimationFrame(() => focusable()[0]?.focus());

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobileOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (items.length === 0) return;
      const current = items.indexOf(document.activeElement as HTMLElement);
      const next = event.shiftKey
        ? current <= 0 ? items.length - 1 : current - 1
        : current < 0 || current === items.length - 1 ? 0 : current + 1;
      event.preventDefault();
      items[next]?.focus();
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
      opener?.focus();
    };
  }, [isMobile, mobileOpen]);

  return (
    <>
      <button
        ref={triggerRef}
        className="catalogue-refine-trigger"
        type="button"
        aria-expanded={mobileOpen}
        aria-controls={sheetId}
        onClick={() => setMobileOpen(true)}
      >
        <span>
          <SlidersHorizontal aria-hidden="true" size={16} strokeWidth={1.5} />
          Refine the edit
        </span>
        <b>{activeFilterCount > 0 ? `${activeFilterCount} active` : "Open"}</b>
      </button>
      {mobileOpen && isMobile && (
        <button
          className="catalogue-refine-backdrop"
          type="button"
          aria-label="Close filters"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <form
        ref={sheetRef}
        id={sheetId}
        key={stateKey}
        className={`filter-bar catalogue-refine ${mobileOpen ? "is-mobile-open" : ""}`}
        action={action}
        method="get"
        noValidate
        aria-label={isMobile ? undefined : "Filter collection"}
        aria-labelledby={isMobile ? titleId : undefined}
        aria-modal={isMobile && mobileOpen ? true : undefined}
        role={isMobile && mobileOpen ? "dialog" : undefined}
        hidden={isMobile && !mobileOpen}
      >
      <div className="filter-heading catalogue-refine__heading">
        <span className="catalogue-refine__title" id={titleId}>
          <SlidersHorizontal aria-hidden="true" size={16} strokeWidth={1.5} />
          Refine the edit
        </span>
        <span className="catalogue-refine__status">
          {activeFilterCount > 0
            ? `${activeFilterCount} ${activeFilterCount === 1 ? "filter" : "filters"} active`
            : "Find your jewellery"}
        </span>
        <button
          className="catalogue-refine__close"
          type="button"
          aria-label="Close filters"
          onClick={() => setMobileOpen(false)}
        >
          <X aria-hidden="true" size={19} strokeWidth={1.4} />
        </button>
      </div>

      {showSearch && (
        <label className="search-field catalogue-refine__search">
          <span className="filter-label">Find a piece</span>
          <span className="catalogue-refine__search-control">
            <Search aria-hidden="true" size={15} strokeWidth={1.5} />
            <input
              type="search"
              name="q"
              defaultValue={state.q}
              placeholder="Diamond ring, bridal necklace"
            />
          </span>
        </label>
      )}
      {!showSearch && state.q && <input type="hidden" name="q" value={state.q} />}

      <div className={`catalogue-refine__fields ${showSearch ? "" : "catalogue-refine__fields--wide"}`}>
        {showCategory && (
          <label className="catalogue-refine__field">
            <span className="filter-label">Collection</span>
            <select name="collection" defaultValue={state.collection}>
              <option value="">All collections</option>
              <option value="turkish-treasure">Turkish Treasure</option>
              <option value="swarna-mohini">Swarna Mohini</option>
              <option value="luxe-gents">Luxe Gents</option>
              <option value="mangalam">Mangalam</option>
              <option value="bridal-edit">Bridal Edit</option>
              <option value="diamond-love">Diamond Love</option>
              <option value="kundan-glory">Kundan Glory</option>
              <option value="daily-bling">Daily Bling</option>
            </select>
          </label>
        )}
        <label className="catalogue-refine__field">
          <span className="filter-label">Product type</span>
          <select name="productType" defaultValue={state.productType}>
            <option value="">All jewellery</option>
            <option value="ring">Rings</option>
            <option value="earring">Earrings &amp; jhumkas</option>
            <option value="bangle">Bangles, kadas &amp; bracelets</option>
            <option value="chain">Chains &amp; pendants</option>
            <option value="necklace">Necklaces</option>
            <option value="set">Sets &amp; styling</option>
          </select>
        </label>
        <label className="catalogue-refine__field">
          <span className="filter-label">Occasion</span>
          <select name="occasion" defaultValue={state.occasion}>
            <option value="">Every occasion</option>
            <option value="everyday">Everyday</option>
            <option value="evening">Evening</option>
            <option value="festive">Festive</option>
            <option value="wedding">Wedding</option>
          </select>
        </label>
        <label className="catalogue-refine__field">
          <span className="filter-label">Size</span>
          <select name="size" defaultValue={state.size}>
            <option value="">Every size</option>
            {["10", "12", "14", "16", "18", "20", "22", "2.2", "2.4", "2.6", "2.8", "6.5 in", "7 in", "7.5 in", "16 in", "18 in", "20 in", "22 in", "One Size"].map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
        <label className="catalogue-refine__field">
          <span className="filter-label">Metal</span>
          <select name="metal" defaultValue={state.metal}>
            <option value="">Every metal</option>
            <option value="yellow-gold">Yellow Gold</option>
            <option value="rose-gold">Rose Gold</option>
            <option value="dual-tone-gold">Dual-tone Gold</option>
          </select>
        </label>
        <label className="catalogue-refine__field">
          <span className="filter-label">Purity</span>
          <select name="purity" defaultValue={state.purity}>
            <option value="">Every purity</option>
            <option value="18k">18K</option>
            <option value="22k">22K</option>
          </select>
        </label>
        <label className="catalogue-refine__field">
          <span className="filter-label">Stone</span>
          <select name="stone" defaultValue={state.stone}>
            <option value="">Every stone</option>
            <option value="diamond">Diamond</option>
            <option value="kundan">Kundan</option>
            <option value="enamel">Enamel</option>
            <option value="navratna">Navratna</option>
            <option value="emerald-tone-stones">Emerald-tone stones</option>
            <option value="ruby-tone-stones">Ruby-tone stones</option>
          </select>
        </label>
        <label className="catalogue-refine__field">
          <span className="filter-label">Demo price ceiling</span>
          <select name="max" defaultValue={state.max}>
            <option value="">Any price</option>
            <option value="200000">Under ₹2,00,000</option>
            <option value="400000">Under ₹4,00,000</option>
            <option value="700000">Under ₹7,00,000</option>
            <option value="1000000">Under ₹10,00,000</option>
            <option value="1200000">Under ₹12,00,000</option>
          </select>
        </label>
        <label className="catalogue-refine__field">
          <span className="filter-label">Demo stock</span>
          <select name="stock" defaultValue={state.stock}>
            <option value="">Any status</option>
            <option value="in-stock">Demo available</option>
          </select>
        </label>
        <label className="catalogue-refine__field catalogue-refine__field--sort">
          <span className="filter-label">Order</span>
          <select name="sort" defaultValue={state.sort}>
            <option value="featured">Featured</option>
            <option value="newest">Newest</option>
            <option value="price-low">Demo price: low to high</option>
            <option value="price-high">Demo price: high to low</option>
          </select>
        </label>
      </div>

      <div className="catalogue-refine__actions">
        <button className="filter-submit" type="submit">
          Apply selection
        </button>
        <Link className="filter-clear" href={action} onClick={() => setMobileOpen(false)}>
          Clear all
        </Link>
      </div>
      </form>
    </>
  );
}
