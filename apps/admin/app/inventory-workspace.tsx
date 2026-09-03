"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  AdminApiError,
  type AdminInventoryAdjustmentReason,
  type AdminInventoryRecord,
  type AdminProduct,
  adminMediaUrl,
  adjustAdminInventory,
  listAdminInventory,
  listAdminProducts,
} from "../lib/admin-api";

type InventoryWorkspaceProps = {
  onBack: () => void;
  onSessionExpired: () => void;
};

type StockFilter = "all" | "available" | "low" | "out" | "reserved";

type InventoryRow = AdminInventoryRecord & {
  sku: string;
  size: string;
  optionValues: Record<string, string>;
  optionSignature: string;
  productType: string;
  metal: string;
  purity: string;
  productName: string;
  productSlug: string;
  image: string;
};

const reasons: Array<{ value: AdminInventoryAdjustmentReason; label: string }> = [
  { value: "purchase_receipt", label: "Demo purchase receipt" },
  { value: "manual_correction", label: "Demo manual correction" },
  { value: "damage", label: "Synthetic damage" },
  { value: "loss", label: "Synthetic loss" },
  { value: "return_restock", label: "Demo return restock" },
];

function joinInventory(products: AdminProduct[], inventory: AdminInventoryRecord[]): InventoryRow[] {
  const variants = new Map<string, InventoryRow>();
  for (const product of products) {
    for (const variant of product.variants) {
      variants.set(variant.id, {
        variantId: variant.id,
        sku: variant.sku,
        size: variant.size,
        optionValues: variant.optionValues,
        optionSignature: variant.optionSignature,
        productType: product.specifications.productType,
        metal: product.specifications.metal,
        purity: product.specifications.purity,
        productName: product.name,
        productSlug: product.slug,
        image: product.image,
        onHand: 0,
        reserved: 0,
        available: 0,
        version: 0,
        updatedAt: product.updatedAt,
      });
    }
  }
  return inventory.flatMap((record) => {
    const metadata = variants.get(record.variantId);
    return metadata ? [{ ...metadata, ...record }] : [];
  }).sort((left, right) => left.sku.localeCompare(right.sku));
}

function errorMessage(error: unknown): string {
  if (error instanceof AdminApiError) return error.message;
  return "The inventory operation could not be completed.";
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

export default function InventoryWorkspace({ onBack, onSessionExpired }: InventoryWorkspaceProps) {
  const [rows, setRows] = useState<InventoryRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<StockFilter>("all");
  const [delta, setDelta] = useState("1");
  const [reason, setReason] = useState<AdminInventoryAdjustmentReason>("purchase_receipt");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const editorRef = useRef<HTMLElement>(null);

  async function loadInventory(preferredId?: string, conflict = false) {
    setLoading(true);
    if (!conflict) setError(null);
    try {
      const [products, inventory] = await Promise.all([listAdminProducts(), listAdminInventory()]);
      const joined = joinInventory(products, inventory);
      const targetId = preferredId ?? selectedId ?? joined[0]?.variantId ?? null;
      setRows(joined);
      setSelectedId(joined.some((row) => row.variantId === targetId) ? targetId : joined[0]?.variantId ?? null);
      if (conflict) {
        setError("Stock changed in another session. The latest version is loaded; review it before retrying.");
      } else {
        setNotice(null);
      }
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
    const task = window.setTimeout(() => void loadInventory(), 0);
    return () => window.clearTimeout(task);
    // The initial API synchronization intentionally runs once per workspace mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selected = rows.find((row) => row.variantId === selectedId) ?? null;
  const numericDelta = Number(delta);
  const validDelta = Number.isInteger(numericDelta) && numericDelta !== 0 && Math.abs(numericDelta) <= 1_000_000;
  const projectedOnHand = selected && validDelta ? selected.onHand + numericDelta : null;
  const safeAdjustment = Boolean(selected && validDelta && projectedOnHand !== null && projectedOnHand >= selected.reserved);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      const matchesQuery = needle.length === 0 ||
        [row.sku, row.productName, row.size, row.productType, row.metal, row.purity, ...Object.values(row.optionValues)]
          .some((value) => value.toLowerCase().includes(needle));
      const matchesFilter = filter === "all" ||
        (filter === "available" && row.available > 5) ||
        (filter === "low" && row.available > 0 && row.available <= 5) ||
        (filter === "out" && row.available === 0) ||
        (filter === "reserved" && row.reserved > 0);
      return matchesQuery && matchesFilter;
    });
  }, [filter, query, rows]);

  const counts = useMemo(() => ({
    variants: rows.length,
    onHand: rows.reduce((total, row) => total + row.onHand, 0),
    reserved: rows.reduce((total, row) => total + row.reserved, 0),
    low: rows.filter((row) => row.available <= 5).length,
  }), [rows]);

  function selectRow(row: InventoryRow) {
    setSelectedId(row.variantId);
    setDelta("1");
    setReason("purchase_receipt");
    setReference("");
    setNote("");
    setError(null);
    setNotice(null);
    if (window.matchMedia("(max-width: 800px)").matches) {
      window.setTimeout(() => editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
    }
  }

  async function submitAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !safeAdjustment) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const result = await adjustAdminInventory({
        variantId: selected.variantId,
        delta: numericDelta,
        reason,
        reference: reference.trim() || undefined,
        note: note.trim() || undefined,
        expectedVersion: selected.version,
      });
      const next = {
        ...selected,
        ...result.inventory,
        available: result.inventory.onHand - result.inventory.reserved,
      };
      setRows((current) => current.map((row) => row.variantId === next.variantId ? next : row));
      setDelta(numericDelta > 0 ? "1" : "-1");
      setReference("");
      setNote("");
      setNotice(`${signed(result.movement.delta)} demo units recorded and audited as ${result.movement.id}.`);
    } catch (adjustmentError) {
      if (adjustmentError instanceof AdminApiError && adjustmentError.status === 401) {
        onSessionExpired();
        return;
      }
      if (adjustmentError instanceof AdminApiError && adjustmentError.code === "INVENTORY_VERSION_CONFLICT") {
        await loadInventory(selected.variantId, true);
        return;
      }
      setError(errorMessage(adjustmentError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="inventory-workspace" aria-labelledby="inventory-title">
      <header className="workspace-heading">
        <div>
          <button className="workspace-back" type="button" onClick={onBack}>← Overview</button>
          <p className="eyebrow">DEMO INVENTORY / CONTROLLED MOVEMENT</p>
          <h1 id="inventory-title">Synthetic stock,<br />clearly marked.</h1>
        </div>
        <div className="inventory-counts" aria-label="Inventory status counts">
          <div><span>VARIANTS</span><strong>{counts.variants}</strong></div>
          <div><span>DEMO ON HAND</span><strong>{counts.onHand}</strong></div>
          <div><span>DEMO RESERVED</span><strong>{counts.reserved}</strong></div>
          <div><span>LOW / OUT</span><strong>{counts.low}</strong></div>
        </div>
      </header>

      <div className="inventory-toolbar">
        <label>
          <span>Find a variant</span>
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="SKU, product, option, metal, purity…" />
        </label>
        <label>
          <span>Availability</span>
          <select value={filter} onChange={(event) => setFilter(event.target.value as StockFilter)}>
            <option value="all">All variants</option>
            <option value="available">Available above 5</option>
            <option value="low">Low stock 1–5</option>
            <option value="out">Out of stock</option>
            <option value="reserved">Has reservations</option>
          </select>
        </label>
        <button type="button" onClick={() => void loadInventory(selectedId ?? undefined)} disabled={loading}>
          {loading ? "Synchronizing…" : "Refresh stock"}
        </button>
      </div>

      {error && rows.length === 0 ? (
        <div className="workspace-empty" role="alert">
          <p>{error}</p>
          <button type="button" onClick={() => void loadInventory()}>Retry inventory</button>
        </div>
      ) : (
        <div className="inventory-layout">
          <section className="inventory-index" aria-label="Inventory variant index">
            <div className="product-index-head">
              <span>{loading ? "SYNCING" : `${filtered.length} RESULTS`}</span>
              <span>DEMO STOCK</span>
            </div>
            <div className="inventory-index-scroll">
              {filtered.map((row) => (
                <button
                  type="button"
                  className={row.variantId === selectedId ? "inventory-row is-selected" : "inventory-row"}
                  onClick={() => selectRow(row)}
                  key={row.variantId}
                  aria-label={`${row.productName}, ${Object.values(row.optionValues).join(", ")}, ${row.metal}, ${row.purity}, SKU ${row.sku}`}
                >
                  <img src={adminMediaUrl(row.image)} alt="" />
                  <span className="inventory-row-copy">
                    <small>{row.sku}</small>
                    <strong>{row.productName}</strong>
                    <em>{Object.values(row.optionValues).join(" · ")} · {row.metal} · {row.purity}</em>
                  </span>
                  <span className="stock-figures">
                    <strong>{row.available}</strong>
                    <small>AVAILABLE</small>
                    {row.reserved ? <em>{row.reserved} held</em> : null}
                  </span>
                </button>
              ))}
              {!loading && filtered.length === 0 ? <p className="no-results">No variants match these filters.</p> : null}
            </div>
          </section>

          <section className="inventory-editor" aria-label="Inventory adjustment editor" ref={editorRef}>
            {selected ? (
              <>
                <div className="editor-topline">
                  <span>VARIANT / {selected.sku}</span>
                  <span>VERSION {selected.version}</span>
                </div>
                <div className="inventory-focus">
                  <img src={adminMediaUrl(selected.image)} alt={`${selected.productName}, inventory reference`} />
                  <div>
                    <p>{Object.values(selected.optionValues).join(" / ")} · {selected.metal} · {selected.purity}</p>
                    <h2>{selected.productName}</h2>
                    <span>{selected.productType} · synthetic demo specification</span>
                  </div>
                </div>

                <div className="stock-ledger" aria-label="Current stock ledger">
                  <div><span>DEMO ON HAND</span><strong data-testid="inventory-on-hand">{selected.onHand}</strong></div>
                  <div><span>DEMO RESERVED</span><strong data-testid="inventory-reserved">{selected.reserved}</strong></div>
                  <div><span>DEMO AVAILABLE</span><strong data-testid="inventory-available">{selected.available}</strong></div>
                  <div><span>VERSION</span><strong data-testid="inventory-version">{selected.version}</strong></div>
                </div>

                <form className="inventory-form" onSubmit={submitAdjustment}>
                  <div className="inventory-form-grid">
                    <label>
                      <span>Adjustment units</span>
                      <input
                        name="delta"
                        type="number"
                        step="1"
                        min="-1000000"
                        max="1000000"
                        value={delta}
                        onChange={(event) => setDelta(event.target.value)}
                        required
                      />
                    </label>
                    <label>
                      <span>Movement reason</span>
                      <select name="reason" value={reason} onChange={(event) => setReason(event.target.value as AdminInventoryAdjustmentReason)}>
                        {reasons.map((item) => <option value={item.value} key={item.value}>{item.label}</option>)}
                      </select>
                    </label>
                    <label>
                      <span>Reference (optional)</span>
                      <input name="reference" value={reference} onChange={(event) => setReference(event.target.value)} maxLength={120} placeholder="PO, return or count reference" />
                    </label>
                    <label>
                      <span>Internal note (optional)</span>
                      <input name="note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} placeholder="Why this movement is required" />
                    </label>
                  </div>

                  <div className={safeAdjustment ? "movement-preview" : "movement-preview is-invalid"} aria-live="polite">
                    <span>PROJECTED ON HAND</span>
                    <strong>{projectedOnHand ?? "—"}</strong>
                    <p>
                      {!validDelta ? "Enter a non-zero whole number." : projectedOnHand !== null && projectedOnHand < selected.reserved
                        ? `Cannot fall below ${selected.reserved} units reserved by local demo orders.`
                        : `${signed(numericDelta)} demo units will be written as a version-checked, audited movement.`}
                    </p>
                  </div>

                  {error ? <p className="form-error inventory-message" role="alert">{error}</p> : null}
                  {notice ? <p className="form-notice inventory-message" role="status">{notice}</p> : null}

                  <button className="commit-movement" type="submit" disabled={saving || !safeAdjustment}>
                    {saving ? "Recording demo movement…" : "Record demo stock movement"}
                  </button>
                </form>
              </>
            ) : <p className="no-results">Select a variant to inspect stock.</p>}
          </section>
        </div>
      )}
    </section>
  );
}
