"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AdminApiError,
  type AdminOrder,
  type AdminOrderDetail,
  type AdminOrderStatus,
  adminMediaUrl,
  createAdminShipment,
  getAdminOrder,
  listAdminOrders,
  refreshAdminShipmentTracking,
  scheduleAdminShipmentPickup,
} from "../lib/admin-api";

type OrdersWorkspaceProps = {
  onBack: () => void;
  onSessionExpired: () => void;
};

type OrderFilter = "all" | AdminOrderStatus;
type ConfirmAction = "create" | "pickup" | null;

const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

function money(paise: number): string {
  return currency.format(paise / 100);
}

function dateTime(value: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function human(value: string): string {
  return value.replaceAll("_", " ");
}

function errorMessage(error: unknown): string {
  if (!(error instanceof AdminApiError)) return "The order operation could not be completed.";
  if (error.code === "SHIPMENT_CREATION_DISABLED") {
    return "Shipment creation is safely disabled in this local environment. Enable the verified mock driver before operational testing.";
  }
  if (error.code === "ORDER_NOT_READY_TO_SHIP") return "This order is not in a shippable payment or fulfilment state.";
  if (error.code === "REFUND_IN_PROGRESS") return "Shipment is blocked while a payment refund is unresolved.";
  return error.message;
}

function orderMatches(order: AdminOrder, needle: string): boolean {
  return [
    order.publicId,
    order.customerEmail,
    order.shippingAddress.fullName,
    order.shippingAddress.phone,
    order.shippingAddress.postalCode,
    ...order.items.flatMap((item) => [item.sku, item.productName]),
  ].some((value) => value.toLowerCase().includes(needle));
}

export default function OrdersWorkspace({ onBack, onSessionExpired }: OrdersWorkspaceProps) {
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminOrderDetail | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<OrderFilter>("all");
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const detailRef = useRef<HTMLElement>(null);

  async function syncOrders(preferredId?: string, successNotice?: string) {
    setLoading(true);
    setError(null);
    try {
      const response = await listAdminOrders();
      const ordered = [...response].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
      const targetId = preferredId ?? selectedId ?? ordered[0]?.id ?? null;
      const target = ordered.find((order) => order.id === targetId) ?? ordered[0] ?? null;
      setOrders(ordered);
      setSelectedId(target?.id ?? null);
      setDetail(target ? await getAdminOrder(target.id) : null);
      setConfirmAction(null);
      setNotice(successNotice ?? null);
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
    const task = window.setTimeout(() => void syncOrders(), 0);
    return () => window.clearTimeout(task);
    // The initial API synchronization intentionally runs once per workspace mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return orders.filter((order) =>
      (filter === "all" || order.orderStatus === filter) &&
      (needle.length === 0 || orderMatches(order, needle)),
    );
  }, [filter, orders, query]);

  const counts = useMemo(() => ({
    total: orders.length,
    open: orders.filter((order) => !["completed", "cancelled"].includes(order.orderStatus)).length,
    ready: orders.filter((order) => order.orderStatus === "confirmed" && ["not_required", "captured", "partially_refunded"].includes(order.paymentStatus)).length,
    moving: orders.filter((order) => ["picking", "packed", "shipped"].includes(order.fulfillmentStatus)).length,
  }), [orders]);

  const selected = detail?.order.id === selectedId
    ? detail.order
    : orders.find((order) => order.id === selectedId) ?? null;
  const shipment = detail?.order.id === selectedId ? detail.shipment : null;
  const payment = detail?.order.id === selectedId ? detail.payment : null;
  const canCreateShipment = Boolean(
    selected && !shipment && selected.orderStatus === "confirmed" &&
    ["not_required", "captured", "partially_refunded"].includes(selected.paymentStatus) &&
    !["cancelled", "shipped", "delivered", "returned", "rto"].includes(selected.fulfillmentStatus),
  );

  async function selectOrder(order: AdminOrder) {
    if (order.id === selectedId && detail) return;
    setSelectedId(order.id);
    setDetailLoading(true);
    setError(null);
    setNotice(null);
    setConfirmAction(null);
    try {
      setDetail(await getAdminOrder(order.id));
      if (window.matchMedia("(max-width: 1100px)").matches) {
        window.setTimeout(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
      }
    } catch (loadError) {
      if (loadError instanceof AdminApiError && loadError.status === 401) {
        onSessionExpired();
        return;
      }
      setError(errorMessage(loadError));
    } finally {
      setDetailLoading(false);
    }
  }

  async function runAction(action: Exclude<ConfirmAction, null> | "tracking") {
    if (!selected) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      if (action === "create") {
        await createAdminShipment(selected.id);
        await syncOrders(selected.id, "Mock outbound shipment state created with an audited test-provider claim.");
      } else if (action === "pickup" && shipment) {
        await scheduleAdminShipmentPickup(shipment.id);
        await syncOrders(selected.id, "Mock pickup state scheduled through the test-provider boundary.");
      } else if (action === "tracking" && shipment) {
        await refreshAdminShipmentTracking(shipment.id);
        await syncOrders(selected.id, "Tracking refreshed and the order timeline synchronized.");
      }
    } catch (actionError) {
      if (actionError instanceof AdminApiError && actionError.status === 401) {
        onSessionExpired();
        return;
      }
      setError(errorMessage(actionError));
    } finally {
      setSaving(false);
      setConfirmAction(null);
    }
  }

  return (
    <section className="orders-workspace" aria-labelledby="orders-title">
      <header className="workspace-heading">
        <div>
          <button className="workspace-back" type="button" onClick={onBack}>← Overview</button>
          <p className="eyebrow">DEMO ORDERS / SIMULATED COMMERCE</p>
          <h1 id="orders-title">From promise<br />to doorstep.</h1>
        </div>
        <div className="order-counts" aria-label="Order status counts">
          <div><span>TOTAL</span><strong>{counts.total}</strong></div>
          <div><span>OPEN</span><strong>{counts.open}</strong></div>
          <div><span>SHIP READY</span><strong>{counts.ready}</strong></div>
          <div><span>IN MOTION</span><strong>{counts.moving}</strong></div>
        </div>
      </header>

      <div className="orders-toolbar">
        <label>
          <span>Find an order</span>
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Order, customer, phone, PIN, SKU…" />
        </label>
        <label>
          <span>Order state</span>
          <select value={filter} onChange={(event) => setFilter(event.target.value as OrderFilter)}>
            <option value="all">All orders</option>
            <option value="payment_pending">Payment pending</option>
            <option value="confirmed">Confirmed</option>
            <option value="processing">Processing</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </label>
        <button type="button" onClick={() => void syncOrders(selectedId ?? undefined)} disabled={loading}>
          {loading ? "Synchronizing…" : "Refresh orders"}
        </button>
      </div>

      {error && orders.length === 0 ? (
        <div className="workspace-empty" role="alert">
          <p>{error}</p>
          <button type="button" onClick={() => void syncOrders()}>Retry orders</button>
        </div>
      ) : orders.length === 0 && !loading ? (
        <div className="workspace-empty orders-empty">
          <span>00 / ORDERS</span>
          <h2>No demo orders yet.</h2>
          <p>New server-authoritative checkout orders will appear here automatically.</p>
          <button type="button" onClick={() => void syncOrders()}>Refresh orders</button>
        </div>
      ) : (
        <div className="orders-layout">
          <section className="order-index" aria-label="Customer order index">
            <div className="product-index-head"><span>{loading ? "SYNCING" : `${filtered.length} RESULTS`}</span><span>NEWEST FIRST</span></div>
            <div className="order-index-scroll">
              {filtered.map((order) => (
                <button
                  type="button"
                  className={order.id === selectedId ? "order-row is-selected" : "order-row"}
                  onClick={() => void selectOrder(order)}
                  key={order.id}
                  aria-label={`Open order ${order.publicId} for ${order.shippingAddress.fullName}`}
                >
                  <span className="order-row-id"><small>{dateTime(order.createdAt)}</small><strong>{order.publicId}</strong></span>
                  <span className="order-row-customer"><strong>{order.shippingAddress.fullName}</strong><small>{order.items.length} line{order.items.length === 1 ? "" : "s"} · {order.shippingAddress.postalCode}</small></span>
                  <span className="order-row-total"><strong>{money(order.totalPaise)}</strong><small>{human(order.fulfillmentStatus)}</small></span>
                </button>
              ))}
              {!loading && filtered.length === 0 ? <p className="no-results">No orders match these filters.</p> : null}
            </div>
          </section>

          <section className="order-detail" aria-label="Order operations" ref={detailRef}>
            {selected && detail?.order.id === selected.id ? (
              <>
                <div className="editor-topline"><span>ORDER / {selected.publicId}</span><span>UPDATED {dateTime(selected.updatedAt)}</span></div>
                <div className="order-detail-hero">
                  <div>
                    <p>{selected.shippingAddress.fullName}</p>
                    <h2>{money(selected.totalPaise)}</h2>
                    <span>{selected.items.reduce((sum, item) => sum + item.quantity, 0)} pieces · {selected.paymentMethod.toUpperCase()}</span>
                  </div>
                  <div className="order-state-stack">
                    <span><small>ORDER</small><strong>{human(selected.orderStatus)}</strong></span>
                    <span><small>PAYMENT</small><strong>{human(selected.paymentStatus)}</strong></span>
                    <span><small>FULFILMENT</small><strong>{human(selected.fulfillmentStatus)}</strong></span>
                  </div>
                </div>

                <section className="order-items" aria-label="Order line items">
                  <header><span>PIECES / IMMUTABLE SNAPSHOT</span><em>{selected.items.length} LINES</em></header>
                  {selected.items.map((item) => (
                    <article key={item.id}>
                      <img src={adminMediaUrl(item.image)} alt={`${item.productName}, order item`} />
                      <span><small>{item.sku}</small><strong>{item.productName}</strong><em>{Object.values(item.optionValues).join(" · ")} · Qty {item.quantity} · Demo</em></span>
                      <strong>{money(item.lineTotalPaise)}</strong>
                    </article>
                  ))}
                </section>

                <div className="order-operational-grid">
                  <section className="customer-card" aria-label="Delivery address">
                    <span>DEMO DELIVERY / IMMUTABLE SNAPSHOT</span>
                    <h3>{selected.shippingAddress.fullName}</h3>
                    <p>{selected.shippingAddress.line1}{selected.shippingAddress.line2 ? `, ${selected.shippingAddress.line2}` : ""}<br />{selected.shippingAddress.city}, {selected.shippingAddress.state} {selected.shippingAddress.postalCode}</p>
                    <a href={`tel:${selected.shippingAddress.phone}`}>{selected.shippingAddress.phone}</a>
                    <a href={`mailto:${selected.customerEmail}`}>{selected.customerEmail}</a>
                  </section>

                  <section className="payment-card" aria-label="Payment record">
                    <span>TEST PAYMENT / SERVER RECORD</span>
                    <div><small>METHOD</small><strong>{selected.paymentMethod.toUpperCase()}</strong></div>
                    <div><small>STATUS</small><strong>{human(payment?.status ?? selected.paymentStatus)}</strong></div>
                    <div><small>TEST CAPTURED</small><strong>{money(payment?.amountPaise ?? 0)}</strong></div>
                    <div><small>DEMO REFUNDED</small><strong>{money(payment?.refundedPaise ?? 0)}</strong></div>
                    <p>{payment?.providerPaymentId ? `Test-provider reference ···${payment.providerPaymentId.slice(-6)}` : "No test-provider reference"}</p>
                  </section>
                </div>

                <section className="shipment-console" aria-label="Outbound shipment operations">
                  <header><span>MOCK OUTBOUND / TEST-PROVIDER BOUNDARY</span><em>{shipment ? human(shipment.status) : "NOT CREATED"}</em></header>
                  {shipment ? (
                    <>
                      <div className="shipment-facts">
                        <div><small>AWB</small><strong>{shipment.awb}</strong></div>
                        <div><small>COURIER</small><strong>{shipment.courier}</strong></div>
                        <div><small>PICKUP</small><strong>{shipment.pickupScheduled ? "Scheduled" : "Pending"}</strong></div>
                        <div><small>EVENTS</small><strong>{shipment.events.length}</strong></div>
                      </div>
                      <div className="shipment-actions">
                        {!shipment.pickupScheduled ? (
                          <button type="button" onClick={() => setConfirmAction("pickup")} disabled={saving}>Simulate pickup</button>
                        ) : null}
                        <button type="button" onClick={() => void runAction("tracking")} disabled={saving}>Refresh tracking</button>
                        <a href={shipment.labelUrl} target="_blank" rel="noreferrer">Open label ↗</a>
                      </div>
                    </>
                  ) : canCreateShipment ? (
                    <div className="shipment-empty">
                      <p>Test-payment and demo-order state are ready for one idempotent mock shipment claim.</p>
                      <button type="button" onClick={() => setConfirmAction("create")} disabled={saving}>Simulate outbound shipment</button>
                    </div>
                  ) : (
                    <div className="shipment-empty"><p>This demo order is not currently eligible for mock shipment creation.</p></div>
                  )}

                  {confirmAction ? (
                    <div className="operation-confirm" role="group" aria-label={`Confirm ${confirmAction} operation`}>
                      <p>{confirmAction === "create" ? "Create only a mock shipment state and advance this demo order to picking?" : "Record only a simulated pickup state for this test AWB?"}</p>
                      <button type="button" onClick={() => void runAction(confirmAction)} disabled={saving}>{saving ? "Working…" : "Yes, continue"}</button>
                      <button type="button" onClick={() => setConfirmAction(null)} disabled={saving}>Cancel</button>
                    </div>
                  ) : null}
                </section>

                {error ? <p className="form-error order-message" role="alert">{error}</p> : null}
                {notice ? <p className="form-notice order-message" role="status">{notice}</p> : null}

                <section className="order-timeline" aria-label="Order history">
                  <header><span>STATE HISTORY / IMMUTABLE</span><em>{selected.statusHistory.length} EVENTS</em></header>
                  {[...selected.statusHistory].reverse().map((event) => (
                    <article key={event.id}>
                      <i aria-hidden="true" />
                      <span><small>{dateTime(event.createdAt)}</small><strong>{event.note}</strong><em>{human(event.orderStatus)} · {human(event.paymentStatus)} · {human(event.fulfillmentStatus)}</em></span>
                    </article>
                  ))}
                </section>
              </>
            ) : detailLoading ? <p className="workspace-loading">Loading the authoritative order record…</p> : null}
          </section>
        </div>
      )}
    </section>
  );
}
