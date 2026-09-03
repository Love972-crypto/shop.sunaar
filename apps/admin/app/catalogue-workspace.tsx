"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  AdminApiError,
  type AdminProduct,
  type AdminProductStatus,
  adminMediaUrl,
  adminStorefrontProductUrl,
  listAdminProducts,
  publishAdminProduct,
  updateAdminProduct,
} from "../lib/admin-api";
import ProductCreationWorkspace, {
  type CreatedProductSummary,
  type NewProductInput,
  type ProductCreationSubmitHandler,
  type ProductImageSlot,
  type ProductImageUpload,
  type ProductImageUploadHandler,
} from "./product-creation-workspace";

type CatalogueWorkspaceProps = {
  onBack: () => void;
  onSessionExpired: () => void;
  onCreateProduct?: ProductCreationSubmitHandler;
  onUploadProductImage?: ProductImageUploadHandler;
};

type EditorDraft = {
  name: string;
  description: string;
  status: AdminProductStatus;
  productType: AdminProduct["specifications"]["productType"];
  metal: AdminProduct["specifications"]["metal"];
  purity: AdminProduct["specifications"]["purity"];
  stoneType: string;
  grossWeightGrams: string;
  netMetalWeightGrams: string;
  stoneCarat: string;
  careInstructions: string;
  badge: "" | "new" | "bestseller" | "limited";
  collectionSlugs: string;
  occasions: string;
};

const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

function price(paise: number): string {
  return currency.format(paise / 100);
}

function editorDraft(product: AdminProduct): EditorDraft {
  return {
    name: product.name,
    description: product.description,
    status: product.status,
    productType: product.specifications.productType,
    metal: product.specifications.metal,
    purity: product.specifications.purity,
    stoneType: product.specifications.stoneType,
    grossWeightGrams: String(product.specifications.grossWeightGrams),
    netMetalWeightGrams: String(product.specifications.netMetalWeightGrams),
    stoneCarat: product.specifications.stoneCarat === null
      ? ""
      : String(product.specifications.stoneCarat),
    careInstructions: product.careInstructions,
    badge: (product.badge?.toLowerCase() ?? "") as EditorDraft["badge"],
    collectionSlugs: product.collectionSlugs.join(", "),
    occasions: product.occasions.join(", "),
  };
}

function commaList(value: string): string[] {
  return [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))];
}

function statusLabel(status: AdminProductStatus): string {
  return status === "active" ? "Published" : status === "draft" ? "Draft" : "Archived";
}

function errorMessage(error: unknown): string {
  if (error instanceof AdminApiError) return error.message;
  return "The catalogue operation could not be completed.";
}

export default function CatalogueWorkspace({
  onBack,
  onSessionExpired,
  onCreateProduct,
  onUploadProductImage,
}: CatalogueWorkspaceProps) {
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<EditorDraft | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | AdminProductStatus>("all");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createdProductId, setCreatedProductId] = useState<string | null>(null);
  const editorRef = useRef<HTMLElement>(null);
  const addProductRef = useRef<HTMLButtonElement>(null);
  const restoreCreationFocus = useRef(false);

  async function loadCatalogue(preferredId?: string) {
    setLoading(true);
    setError(null);
    try {
      const catalogue = await listAdminProducts();
      const ordered = [...catalogue].sort((left, right) => left.name.localeCompare(right.name));
      const targetId = preferredId ?? selectedId ?? ordered[0]?.id ?? null;
      const target = ordered.find((product) => product.id === targetId) ?? ordered[0] ?? null;
      setProducts(ordered);
      setSelectedId(target?.id ?? null);
      setDraft(target ? editorDraft(target) : null);
      setConfirmPublish(false);
      setNotice(null);
    } catch (loadError) {
      if (loadError instanceof AdminApiError && loadError.status === 401) {
        onSessionExpired();
        return;
      }
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const task = window.setTimeout(() => void loadCatalogue(), 0);
    return () => window.clearTimeout(task);
    // The initial load intentionally runs once per workspace mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!creating && restoreCreationFocus.current) {
      restoreCreationFocus.current = false;
      addProductRef.current?.focus();
    }
  }, [creating]);

  const selected = products.find((product) => product.id === selectedId) ?? null;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return products.filter((product) => {
      const matchesStatus = status === "all" || product.status === status;
      const matchesQuery =
        needle.length === 0 ||
        [product.name, product.slug, product.categoryLabel, ...product.variants.map((variant) => variant.sku)]
          .some((value) => value.toLowerCase().includes(needle));
      return matchesStatus && matchesQuery;
    });
  }, [products, query, status]);

  const counts = useMemo(() => ({
    total: products.length,
    active: products.filter((product) => product.status === "active").length,
    draft: products.filter((product) => product.status === "draft").length,
    archived: products.filter((product) => product.status === "archived").length,
  }), [products]);

  const dirty = Boolean(selected && draft && JSON.stringify(editorDraft(selected)) !== JSON.stringify(draft));

  function selectProduct(product: AdminProduct) {
    if (dirty && !window.confirm("Discard unsaved catalogue changes?")) return;
    setSelectedId(product.id);
    setDraft(editorDraft(product));
    setConfirmPublish(false);
    setNotice(null);
    if (window.matchMedia("(max-width: 800px)").matches) {
      window.setTimeout(() => editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
    }
  }

  function replaceProduct(next: AdminProduct) {
    setProducts((current) => current.map((product) => product.id === next.id ? next : product));
    setSelectedId(next.id);
    setDraft(editorDraft(next));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !draft || !dirty) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateAdminProduct(selected.id, {
        name: draft.name.trim(),
        description: draft.description.trim(),
        productType: draft.productType,
        metal: draft.metal,
        purity: draft.purity,
        stoneType: draft.stoneType.trim(),
        grossWeightGrams: Number(draft.grossWeightGrams),
        netMetalWeightGrams: Number(draft.netMetalWeightGrams),
        stoneCarat: draft.stoneCarat.trim() === "" ? null : Number(draft.stoneCarat),
        certificationStatus: "showroom_confirmation_required",
        specificationStatus: "synthetic",
        commerceMode: "demo",
        careInstructions: draft.careInstructions.trim(),
        badge: draft.badge || null,
        collectionSlugs: commaList(draft.collectionSlugs),
        occasions: commaList(draft.occasions) as AdminProduct["occasions"],
        ...(selected.status !== draft.status && draft.status !== "active"
          ? { status: draft.status }
          : {}),
      });
      replaceProduct(updated);
      setNotice("Catalogue changes saved and audited.");
    } catch (saveError) {
      if (saveError instanceof AdminApiError && saveError.status === 401) {
        onSessionExpired();
        return;
      }
      setError(errorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function publish() {
    if (!selected) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await publishAdminProduct(selected.id);
      replaceProduct(updated);
      setConfirmPublish(false);
      setNotice("Product published to the local demo catalogue.");
    } catch (publishError) {
      if (publishError instanceof AdminApiError && publishError.status === 401) {
        onSessionExpired();
        return;
      }
      setError(errorMessage(publishError));
    } finally {
      setSaving(false);
    }
  }

  async function createProduct(input: NewProductInput, idempotencyKey: string): Promise<CreatedProductSummary> {
    if (!onCreateProduct) {
      throw new Error("The new-product service is not connected. Refresh the console and try again.");
    }
    try {
      return await onCreateProduct(input, idempotencyKey);
    } catch (createError) {
      if (createError instanceof AdminApiError && createError.status === 401) {
        onSessionExpired();
      }
      throw createError;
    }
  }

  async function uploadProductImage(file: File, slot: ProductImageSlot): Promise<ProductImageUpload> {
    if (!onUploadProductImage) {
      throw new Error("The media upload service is not connected. Refresh the console and try again.");
    }
    try {
      return await onUploadProductImage(file, slot);
    } catch (uploadError) {
      if (uploadError instanceof AdminApiError && uploadError.status === 401) {
        onSessionExpired();
      }
      throw uploadError;
    }
  }

  async function publishCreatedProduct(productId: string): Promise<CreatedProductSummary> {
    try {
      const published = await publishAdminProduct(productId);
      return { id: published.id, name: published.name, status: published.status };
    } catch (publishError) {
      if (publishError instanceof AdminApiError && publishError.status === 401) {
        onSessionExpired();
      }
      throw publishError;
    }
  }

  if (creating) {
    return (
      <ProductCreationWorkspace
        onCancel={() => {
          restoreCreationFocus.current = true;
          setCreating(false);
          void loadCatalogue(createdProductId ?? undefined);
          setCreatedProductId(null);
        }}
        onSubmit={createProduct}
        onUploadImage={uploadProductImage}
        onPublishProduct={publishCreatedProduct}
        onComplete={(product) => setCreatedProductId(product.id)}
      />
    );
  }

  return (
    <section className="catalogue-workspace" aria-labelledby="catalogue-title">
      <header className="workspace-heading">
        <div>
          <button className="workspace-back" type="button" onClick={onBack}>← Overview</button>
          <p className="eyebrow">CATALOGUE / MASTER EDIT</p>
          <h1 id="catalogue-title">Every piece,<br />in focus.</h1>
        </div>
        <div className="catalogue-heading-actions">
          <button ref={addProductRef} type="button" className="add-product-button" onClick={() => setCreating(true)}>
            <span aria-hidden="true">＋</span>
            <span><strong>Add new product</strong><small>Uploaded imagery · synthetic specs · demo stock</small></span>
            <i aria-hidden="true">→</i>
          </button>
          <div className="catalogue-counts" aria-label="Catalogue status counts">
            <div><span>TOTAL</span><strong>{counts.total}</strong></div>
            <div><span>DEMO PUBLISHED</span><strong>{counts.active}</strong></div>
            <div><span>DRAFT</span><strong>{counts.draft}</strong></div>
            <div><span>ARCHIVED</span><strong>{counts.archived}</strong></div>
          </div>
        </div>
      </header>

      <div className="catalogue-toolbar">
        <label>
          <span>Search catalogue</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Name, SKU, category…"
          />
        </label>
        <label>
          <span>Lifecycle</span>
          <select value={status} onChange={(event) => setStatus(event.target.value as typeof status)}>
            <option value="all">All products</option>
            <option value="active">Published</option>
            <option value="draft">Draft</option>
            <option value="archived">Archived</option>
          </select>
        </label>
        <button type="button" onClick={() => void loadCatalogue(selectedId ?? undefined)} disabled={loading}>
          {loading ? "Refreshing…" : "Refresh catalogue"}
        </button>
      </div>

      {error && products.length === 0 ? (
        <div className="workspace-empty" role="alert">
          <p>{error}</p>
          <button type="button" onClick={() => void loadCatalogue()}>Retry catalogue</button>
        </div>
      ) : (
        <div className="catalogue-layout">
          <section className="product-index" aria-label="Product index">
            <div className="product-index-head">
              <span>{loading ? "SYNCING" : `${filtered.length} RESULTS`}</span>
              <span>LOCAL DEMO CATALOGUE</span>
            </div>
            <div className="product-index-scroll">
              {filtered.map((product) => {
                const prices = product.variants.filter((variant) => variant.active).map((variant) => variant.pricePaise);
                return (
                  <button
                    type="button"
                    className={product.id === selectedId ? "product-row is-selected" : "product-row"}
                    onClick={() => selectProduct(product)}
                    key={product.id}
                  >
                    <img src={adminMediaUrl(product.image)} alt="" />
                    <span className="product-row-copy">
                      <small>{product.specifications.purity} {product.specifications.metal} · {product.variants.length} options</small>
                      <strong>{product.name}</strong>
                      <em>{prices.length ? `From ${price(Math.min(...prices))}` : "No active price"}</em>
                    </span>
                    <span className={`product-status is-${product.status}`}>{statusLabel(product.status)}</span>
                  </button>
                );
              })}
              {!loading && filtered.length === 0 ? <p className="no-results">No products match these filters.</p> : null}
            </div>
          </section>

          <section className="product-editor" aria-label="Product editor" ref={editorRef}>
            {selected && draft ? (
              <>
                <div className="editor-topline">
                  <span>PRODUCT / {selected.slug.toUpperCase()}</span>
                  <a href={adminStorefrontProductUrl(selected.slug)} target="_blank" rel="noreferrer">View storefront ↗</a>
                </div>

                <div className="media-inspector" aria-label="Product media inspector">
                  <figure>
                    <img src={adminMediaUrl(selected.image)} alt={`${selected.name}, primary catalogue view`} />
                    <figcaption><span>01 / PRIMARY</span><em>Mapped</em></figcaption>
                  </figure>
                  {selected.alternateImage ? (
                    <figure>
                      <img src={adminMediaUrl(selected.alternateImage)} alt={`${selected.name}, supporting jewellery view`} />
                      <figcaption><span>02 / SUPPORTING</span><em>Mapped</em></figcaption>
                    </figure>
                  ) : (
                    <div className="media-missing"><span>02 / SUPPORTING</span><p>No second source image mapped</p></div>
                  )}
                </div>

                <form className="product-form" onSubmit={save}>
                  <div className="form-grid">
                    <label className="field-wide">
                      <span>Product name</span>
                      <input
                        name="name"
                        value={draft.name}
                        onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                        minLength={1}
                        maxLength={160}
                        required
                      />
                    </label>
                    <label>
                      <span>Lifecycle</span>
                      <select
                        name="status"
                        value={draft.status}
                        onChange={(event) => setDraft({ ...draft, status: event.target.value as AdminProductStatus })}
                      >
                        {selected.status === "active" ? <option value="active">Published</option> : null}
                        <option value="draft">Draft</option>
                        <option value="archived">Archived</option>
                      </select>
                    </label>
                    <label className="field-full">
                      <span>Product description</span>
                      <textarea
                        name="description"
                        value={draft.description}
                        onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                        minLength={1}
                        maxLength={10_000}
                        rows={5}
                        required
                      />
                    </label>
                    <label>
                      <span>Jewellery type</span>
                      <select
                        name="productType"
                        value={draft.productType}
                        onChange={(event) => setDraft({
                          ...draft,
                          productType: event.target.value as EditorDraft["productType"],
                        })}
                      >
                        <option value="ring">Ring</option>
                        <option value="earring">Earring / jhumka</option>
                        <option value="bangle">Bangle / kada / bracelet</option>
                        <option value="chain">Chain / pendant</option>
                        <option value="necklace">Necklace</option>
                        <option value="set">Set / styling</option>
                      </select>
                    </label>
                    <label>
                      <span>Metal</span>
                      <select
                        name="metal"
                        value={draft.metal}
                        onChange={(event) => setDraft({
                          ...draft,
                          metal: event.target.value as EditorDraft["metal"],
                        })}
                      >
                        <option value="Yellow Gold">Yellow Gold</option>
                        <option value="Rose Gold">Rose Gold</option>
                        <option value="Dual-tone Gold">Dual-tone Gold</option>
                      </select>
                    </label>
                    <label>
                      <span>Purity</span>
                      <select
                        name="purity"
                        value={draft.purity}
                        onChange={(event) => setDraft({
                          ...draft,
                          purity: event.target.value as EditorDraft["purity"],
                        })}
                      >
                        <option value="18K">18K</option>
                        <option value="22K">22K</option>
                      </select>
                    </label>
                    <label>
                      <span>Stone type</span>
                      <input
                        name="stoneType"
                        value={draft.stoneType}
                        onChange={(event) => setDraft({ ...draft, stoneType: event.target.value })}
                        maxLength={120}
                        required
                      />
                    </label>
                    <label>
                      <span>Gross weight · demo grams</span>
                      <input
                        name="grossWeightGrams"
                        type="number"
                        min="0.01"
                        max="10000"
                        step="0.01"
                        value={draft.grossWeightGrams}
                        onChange={(event) => setDraft({ ...draft, grossWeightGrams: event.target.value })}
                        required
                      />
                    </label>
                    <label>
                      <span>Net metal weight · demo grams</span>
                      <input
                        name="netMetalWeightGrams"
                        type="number"
                        min="0.01"
                        max="10000"
                        step="0.01"
                        value={draft.netMetalWeightGrams}
                        onChange={(event) => setDraft({ ...draft, netMetalWeightGrams: event.target.value })}
                        required
                      />
                    </label>
                    <label>
                      <span>Stone carat · demo (optional)</span>
                      <input
                        name="stoneCarat"
                        type="number"
                        min="0.01"
                        max="1000"
                        step="0.01"
                        value={draft.stoneCarat}
                        onChange={(event) => setDraft({ ...draft, stoneCarat: event.target.value })}
                      />
                    </label>
                    <label>
                      <span>Badge</span>
                      <select
                        name="badge"
                        value={draft.badge}
                        onChange={(event) => setDraft({
                          ...draft,
                          badge: event.target.value as EditorDraft["badge"],
                        })}
                      >
                        <option value="">No badge</option>
                        <option value="new">New</option>
                        <option value="bestseller">Bestseller</option>
                        <option value="limited">Limited demo edit</option>
                      </select>
                    </label>
                    <label className="field-full">
                      <span>Collections · comma-separated slugs</span>
                      <input
                        name="collectionSlugs"
                        value={draft.collectionSlugs}
                        onChange={(event) => setDraft({ ...draft, collectionSlugs: event.target.value })}
                        placeholder="turkish-treasure, bridal-edit"
                      />
                    </label>
                    <label className="field-full">
                      <span>Occasions · everyday, work, brunch, evening, festive, wedding, vacation</span>
                      <input
                        name="occasions"
                        value={draft.occasions}
                        onChange={(event) => setDraft({ ...draft, occasions: event.target.value })}
                      />
                    </label>
                    <label className="field-full">
                      <span>Jewellery care instructions</span>
                      <textarea
                        name="careInstructions"
                        value={draft.careInstructions}
                        onChange={(event) => setDraft({ ...draft, careInstructions: event.target.value })}
                        minLength={1}
                        maxLength={2_000}
                        rows={3}
                        required
                      />
                    </label>
                    <p className="field-full form-contract-note">
                      Demo · synthetic specifications · certification requires showroom confirmation.
                    </p>
                  </div>

                  <section className="variant-inspector" aria-label="Variant and price inspection">
                    <header><span>JEWELLERY OPTIONS / INSPECTION</span><em>Demo stock is managed in Inventory</em></header>
                    <div>
                      {selected.variants.slice(0, 12).map((variant) => (
                        <article key={variant.id}>
                          <span>{Object.values(variant.optionValues).join(" · ")}</span>
                          <strong>{price(variant.pricePaise)}</strong>
                          <small>{variant.sku}</small>
                        </article>
                      ))}
                    </div>
                    {selected.variants.length > 12 ? <p>+ {selected.variants.length - 12} more options in this product</p> : null}
                  </section>

                  {error ? <p className="form-error" role="alert">{error}</p> : null}
                  {notice ? <p className="form-notice" role="status">{notice}</p> : null}

                  <div className="editor-actions">
                    <button className="save-product" type="submit" disabled={saving || !dirty}>
                      {saving ? "Saving…" : dirty ? "Save audited changes" : "Changes saved"}
                    </button>
                    <button
                      className="reset-product"
                      type="button"
                      onClick={() => setDraft(editorDraft(selected))}
                      disabled={saving || !dirty}
                    >
                      Reset
                    </button>
                    {selected.status !== "active" ? (
                      confirmPublish ? (
                        <div className="publish-confirm" role="group" aria-label="Confirm product publication">
                          <span>Publish to the local demo storefront?</span>
                          <button type="button" onClick={() => void publish()} disabled={saving}>Yes, demo publish</button>
                          <button type="button" onClick={() => setConfirmPublish(false)} disabled={saving}>Cancel</button>
                        </div>
                      ) : (
                        <button className="publish-product" type="button" onClick={() => setConfirmPublish(true)} disabled={saving}>
                          Publish demo product
                        </button>
                      )
                    ) : null}
                  </div>
                </form>
              </>
            ) : (
              <div className="workspace-empty"><p>{loading ? "Loading catalogue…" : "Select a product to begin."}</p></div>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
