"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AdminApiError,
  type AdminAuditLog,
  type AdminOrder,
  type AdminOrderDetail,
  type AdminOutboxMessage,
  type AdminReturn,
  type AdminReturnItemCondition,
  type AdminReturnStatus,
  approveAdminReturn,
  closeAdminReturn,
  confirmAdminReturnManualPayout,
  getAdminOrder,
  inspectAdminReturn,
  listAdminAudit,
  listAdminOrders,
  listAdminOutbox,
  listAdminReturns,
  receiveAdminReturn,
  refundAdminReturn,
  retryAdminOutboxMessage,
} from "../lib/admin-api";

type ReturnsWorkspaceProps = {
  onBack: () => void;
  onSessionExpired: () => void;
};

type ReturnFilter = "all" | AdminReturnStatus;
type WorkspaceView = "workflow" | "audit" | "notifications";
type ReturnAction = "approve" | "receive" | "inspect" | "refund" | "payout" | "close";

type QcDraft = {
  returnItemId: string;
  acceptedQuantity: number;
  condition: Exclude<AdminReturnItemCondition, "pending">;
  resolution: "refund" | "reject";
  note: string;
};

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

function actionLabel(action: ReturnAction): string {
  return {
    approve: "Approve mock return",
    receive: "Simulate return receipt",
    inspect: "Commit mock item QC",
    refund: "Record mock provider refund",
    payout: "Record mock COD payout",
    close: "Close mock rejected return",
  }[action];
}

function returnError(error: unknown): string {
  if (!(error instanceof AdminApiError)) return "The return operation could not be completed.";
  const mapped: Record<string, string> = {
    RETURN_QC_REQUIRED: "Receive and inspect every requested piece before starting a payout.",
    PAYMENT_NOT_REFUNDABLE: "This COD order has no provider payment. Confirm the verified manual payout instead.",
    MANUAL_PAYOUT_NOT_ALLOWED: "This prepaid order must use its captured payment provider refund.",
    SHIPMENT_CREATION_DISABLED: "Reverse shipment creation is safely disabled in this environment.",
    RETURN_NOT_REFUNDABLE: "QC did not approve any refundable quantity.",
  };
  return mapped[error.code] ?? error.message;
}

function makeQcDrafts(returnRequest: AdminReturn | null): QcDraft[] {
  return returnRequest?.items.map((item) => ({
    returnItemId: item.id,
    acceptedQuantity: item.condition === "pending" ? item.requestedQuantity : item.acceptedQuantity,
    condition: item.condition === "pending" ? "resellable" : item.condition,
    resolution: item.resolution === "reject" ? "reject" : "refund",
    note: item.inspectionNote ?? "",
  })) ?? [];
}

function returnMatches(item: AdminReturn, order: AdminOrder | undefined, needle: string): boolean {
  return [
    item.returnNumber,
    item.reason,
    item.customerNote ?? "",
    order?.publicId ?? "",
    order?.customerEmail ?? "",
    order?.shippingAddress.fullName ?? "",
    ...(order?.items.flatMap((line) => [line.sku, line.productName]) ?? []),
  ].some((value) => value.toLowerCase().includes(needle));
}

export default function ReturnsWorkspace({ onBack, onSessionExpired }: ReturnsWorkspaceProps) {
  const [returns, setReturns] = useState<AdminReturn[]>([]);
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [audit, setAudit] = useState<AdminAuditLog[]>([]);
  const [outbox, setOutbox] = useState<AdminOutboxMessage[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [orderDetail, setOrderDetail] = useState<AdminOrderDetail | null>(null);
  const [view, setView] = useState<WorkspaceView>("workflow");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ReturnFilter>("all");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ReturnAction | null>(null);
  const [adminNote, setAdminNote] = useState("");
  const [payoutReference, setPayoutReference] = useState("");
  const [qcDrafts, setQcDrafts] = useState<QcDraft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const detailRef = useRef<HTMLElement>(null);

  async function syncWorkspace(preferredId?: string, successNotice?: string) {
    setLoading(true);
    setError(null);
    try {
      const [returnRows, orderRows, auditRows, outboxRows] = await Promise.all([
        listAdminReturns(),
        listAdminOrders(),
        listAdminAudit(),
        listAdminOutbox(),
      ]);
      const orderedReturns = [...returnRows].sort((left, right) => right.requestedAt.localeCompare(left.requestedAt));
      const targetId = preferredId ?? selectedId ?? orderedReturns[0]?.id ?? null;
      const target = orderedReturns.find((entry) => entry.id === targetId) ?? orderedReturns[0] ?? null;
      setReturns(orderedReturns);
      setOrders(orderRows);
      setAudit([...auditRows].sort((left, right) => right.createdAt.localeCompare(left.createdAt)));
      setOutbox([...outboxRows].sort((left, right) => right.createdAt.localeCompare(left.createdAt)));
      setSelectedId(target?.id ?? null);
      setOrderDetail(target ? await getAdminOrder(target.orderId) : null);
      setQcDrafts(makeQcDrafts(target));
      setAdminNote(target?.adminNote ?? "");
      setPayoutReference(target?.manualPayoutReference ?? "");
      setConfirmAction(null);
      setNotice(successNotice ?? null);
    } catch (loadError) {
      if (loadError instanceof AdminApiError && loadError.status === 401) {
        onSessionExpired();
        return;
      }
      setError(returnError(loadError));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const task = window.setTimeout(() => void syncWorkspace(), 0);
    return () => window.clearTimeout(task);
    // The initial four-ledger synchronization intentionally runs once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const orderById = useMemo(() => new Map(orders.map((order) => [order.id, order])), [orders]);
  const selectedReturn = returns.find((entry) => entry.id === selectedId) ?? null;
  const selectedOrder = selectedReturn ? orderById.get(selectedReturn.orderId) ?? null : null;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return returns.filter((entry) =>
      (filter === "all" || entry.status === filter) &&
      (needle.length === 0 || returnMatches(entry, orderById.get(entry.orderId), needle)),
    );
  }, [filter, orderById, query, returns]);

  const counts = useMemo(() => ({
    total: returns.length,
    action: returns.filter((entry) => ["requested", "received", "inspected", "refund_pending"].includes(entry.status)).length,
    moving: returns.filter((entry) => ["approved", "pickup_scheduled", "in_transit"].includes(entry.status)).length,
    resolved: returns.filter((entry) => ["refunded", "closed", "rejected", "cancelled"].includes(entry.status)).length,
  }), [returns]);

  const acceptedRefundPaise = selectedReturn?.items
    .filter((item) => item.resolution === "refund" && item.acceptedQuantity > 0)
    .reduce((sum, item) => sum + item.refundAmountPaise, 0) ?? 0;
  const allRejected = Boolean(selectedReturn?.items.every((item) => item.resolution === "reject"));

  async function selectReturn(entry: AdminReturn) {
    if (entry.id === selectedId && orderDetail?.order.id === entry.orderId) return;
    setSelectedId(entry.id);
    setError(null);
    setNotice(null);
    setConfirmAction(null);
    setQcDrafts(makeQcDrafts(entry));
    setAdminNote(entry.adminNote ?? "");
    setPayoutReference(entry.manualPayoutReference ?? "");
    try {
      setOrderDetail(await getAdminOrder(entry.orderId));
      if (window.matchMedia("(max-width: 1100px)").matches) {
        window.setTimeout(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
      }
    } catch (loadError) {
      if (loadError instanceof AdminApiError && loadError.status === 401) onSessionExpired();
      else setError(returnError(loadError));
    }
  }

  function updateQc(returnItemId: string, patch: Partial<QcDraft>) {
    setQcDrafts((current) => current.map((item) => item.returnItemId === returnItemId ? { ...item, ...patch } : item));
  }

  function validateAction(action: ReturnAction): string | null {
    if (!selectedReturn) return "Select a return request first.";
    if (action === "inspect") {
      for (const draft of qcDrafts) {
        const source = selectedReturn.items.find((item) => item.id === draft.returnItemId);
        if (!source || draft.acceptedQuantity < 0 || draft.acceptedQuantity > source.requestedQuantity) {
          return "Accepted quantity must stay inside the customer's requested quantity.";
        }
        if (draft.resolution === "reject" && draft.acceptedQuantity !== 0) {
          return "Rejected pieces must use an accepted quantity of zero.";
        }
        if (draft.resolution === "refund" && draft.acceptedQuantity < 1) {
          return "A refundable QC line needs at least one accepted piece.";
        }
      }
    }
    if (action === "payout" && !/^[A-Za-z0-9._:/-]{6,160}$/u.test(payoutReference.trim())) {
      return "Enter the verified bank/UPI payout reference before confirmation.";
    }
    return null;
  }

  async function runAction(action: ReturnAction) {
    if (!selectedReturn) return;
    const validation = validateAction(action);
    if (validation) {
      setError(validation);
      setConfirmAction(null);
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    const note = adminNote.trim() || undefined;
    try {
      if (action === "approve") await approveAdminReturn(selectedReturn.id, note);
      if (action === "receive") await receiveAdminReturn(selectedReturn.id, note);
      if (action === "inspect") {
        await inspectAdminReturn({
          returnId: selectedReturn.id,
          note,
          items: qcDrafts.map((item) => ({
            returnItemId: item.returnItemId,
            acceptedQuantity: item.acceptedQuantity,
            condition: item.condition,
            resolution: item.resolution,
            ...(item.note.trim() ? { note: item.note.trim() } : {}),
          })),
        });
      }
      if (action === "refund") {
        await refundAdminReturn(selectedReturn.id, `return-refund:${selectedReturn.id}:${window.crypto.randomUUID()}`);
      }
      if (action === "payout") {
        await confirmAdminReturnManualPayout({
          returnId: selectedReturn.id,
          idempotencyKey: `return-payout:${selectedReturn.id}:${window.crypto.randomUUID()}`,
          payoutReference: payoutReference.trim(),
          note,
        });
      }
      if (action === "close") await closeAdminReturn(selectedReturn.id, note);
      await syncWorkspace(selectedReturn.id, `${actionLabel(action)} completed with audit and notification records synchronized.`);
    } catch (actionError) {
      if (actionError instanceof AdminApiError && actionError.status === 401) {
        onSessionExpired();
        return;
      }
      setError(returnError(actionError));
      // Approval commits before reverse-provider creation; always reload authoritative state after any mutation error.
      try {
        const refreshed = await listAdminReturns();
        setReturns([...refreshed].sort((left, right) => right.requestedAt.localeCompare(left.requestedAt)));
      } catch {
        // Preserve the actionable primary error when the recovery refresh also fails.
      }
    } finally {
      setSaving(false);
      setConfirmAction(null);
    }
  }

  async function retryMessage(message: AdminOutboxMessage) {
    setSaving(true);
    setError(null);
    try {
      await retryAdminOutboxMessage(message.id);
      await syncWorkspace(selectedId ?? undefined, `Notification ${message.id} returned to the durable delivery queue.`);
      setView("notifications");
    } catch (retryError) {
      if (retryError instanceof AdminApiError && retryError.status === 401) onSessionExpired();
      else setError(returnError(retryError));
    } finally {
      setSaving(false);
    }
  }

  const action = selectedReturn?.status === "requested" ? "approve"
    : ["approved", "pickup_scheduled", "in_transit"].includes(selectedReturn?.status ?? "") ? "receive"
      : selectedReturn?.status === "received" ? "inspect"
        : selectedReturn && ["inspected", "refund_pending"].includes(selectedReturn.status) && allRejected ? "close"
          : selectedReturn && ["inspected", "refund_pending"].includes(selectedReturn.status)
            ? selectedOrder?.paymentMethod === "cod" ? "payout" : "refund"
            : null;

  return (
    <section className="returns-workspace" aria-labelledby="returns-title">
      <header className="workspace-heading">
        <div>
          <button className="workspace-back" type="button" onClick={onBack}>← Overview</button>
          <p className="eyebrow">DEMO RETURNS / SIMULATED RECOVERY</p>
          <h1 id="returns-title">Inspect with care.<br />Resolve with proof.</h1>
        </div>
        <div className="return-counts" aria-label="Return status counts">
          <div><span>TOTAL</span><strong>{counts.total}</strong></div>
          <div><span>ACTION</span><strong>{counts.action}</strong></div>
          <div><span>IN MOTION</span><strong>{counts.moving}</strong></div>
          <div><span>RESOLVED</span><strong>{counts.resolved}</strong></div>
        </div>
      </header>

      <nav className="returns-tabs" aria-label="Returns operations views">
        {(["workflow", "audit", "notifications"] as const).map((entry) => (
          <button type="button" key={entry} className={view === entry ? "is-active" : undefined} onClick={() => setView(entry)}>
            {entry === "workflow" ? "Return workflow" : entry === "audit" ? "Audit trail" : "Notifications"}
            <span>{entry === "workflow" ? returns.length : entry === "audit" ? audit.length : outbox.length}</span>
          </button>
        ))}
      </nav>

      {error ? <p className="form-error return-message" role="alert">{error}</p> : null}
      {notice ? <p className="form-notice return-message" role="status">{notice}</p> : null}

      {view === "audit" ? (
        <section className="operations-ledger" aria-label="Immutable admin audit trail">
          <header><span>IMMUTABLE AUDIT</span><em>{audit.length} RECORDS</em></header>
          {audit.map((entry) => (
            <article key={entry.id}>
              <span><small>{dateTime(entry.createdAt)}</small><strong>{human(entry.action)}</strong></span>
              <span><small>{entry.resourceType}</small><strong>{entry.resourceId}</strong></span>
              <span><small>REQUEST</small><strong>{entry.requestId}</strong></span>
              <code>{Object.entries(entry.metadata).slice(0, 3).map(([key, value]) => `${key}: ${String(value)}`).join(" · ") || "No public metadata"}</code>
            </article>
          ))}
          {!loading && audit.length === 0 ? <p className="no-results">No audited admin mutations yet.</p> : null}
        </section>
      ) : view === "notifications" ? (
        <section className="operations-ledger outbox-ledger" aria-label="Durable notification outbox">
          <header><span>DEMO NOTIFICATION CAPTURE</span><em>{outbox.length} MESSAGES</em></header>
          {outbox.map((message) => (
            <article key={message.id}>
              <span><small>{dateTime(message.createdAt)}</small><strong>{human(message.topic)}</strong></span>
              <span><small>RECIPIENT</small><strong>{message.recipient}</strong></span>
              <span><small>CAPTURE STATUS</small><strong>{human(message.status)} · {message.attempts} attempts</strong></span>
              <code>{message.lastError ?? `Next attempt ${dateTime(message.nextAttemptAt)}`}</code>
              {["failed", "dead_letter"].includes(message.status) ? (
                <button type="button" onClick={() => void retryMessage(message)} disabled={saving}>Retry notification</button>
              ) : null}
            </article>
          ))}
          {!loading && outbox.length === 0 ? <p className="no-results">No durable notifications yet.</p> : null}
        </section>
      ) : (
        <>
          <div className="returns-toolbar">
            <label><span>Find a return</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Return, order, customer, SKU…" /></label>
            <label><span>Return state</span><select value={filter} onChange={(event) => setFilter(event.target.value as ReturnFilter)}>
              <option value="all">All returns</option><option value="requested">Requested</option><option value="approved">Approved</option>
              <option value="received">Received</option><option value="inspected">Inspected</option><option value="refund_pending">Refund pending</option>
              <option value="refunded">Refunded</option><option value="closed">Closed</option>
            </select></label>
            <button type="button" onClick={() => void syncWorkspace(selectedId ?? undefined)} disabled={loading}>{loading ? "Synchronizing…" : "Refresh ledgers"}</button>
          </div>

          {returns.length === 0 && !loading ? (
            <div className="workspace-empty"><span>00 / DEMO RETURNS</span><h2>No mock return requests.</h2><p>Eligible local demo requests will enter this audited simulation.</p><button type="button" onClick={() => void syncWorkspace()}>Refresh demo returns</button></div>
          ) : (
            <div className="returns-layout">
              <section className="return-index" aria-label="Customer return index">
                <div className="product-index-head"><span>{loading ? "SYNCING" : `${filtered.length} RESULTS`}</span><span>NEWEST FIRST</span></div>
                <div className="return-index-scroll">
                  {filtered.map((entry) => {
                    const order = orderById.get(entry.orderId);
                    return <button type="button" key={entry.id} className={entry.id === selectedId ? "return-row is-selected" : "return-row"} onClick={() => void selectReturn(entry)} aria-label={`Open return ${entry.returnNumber}`}>
                      <span><small>{dateTime(entry.requestedAt)}</small><strong>{entry.returnNumber}</strong></span>
                      <span><strong>{order?.shippingAddress.fullName ?? "Customer return"}</strong><small>{order?.publicId ?? entry.orderId} · {entry.items.length} line{entry.items.length === 1 ? "" : "s"}</small></span>
                      <em>{human(entry.status)}</em>
                    </button>;
                  })}
                  {!loading && filtered.length === 0 ? <p className="no-results">No returns match these filters.</p> : null}
                </div>
              </section>

              <section className="return-detail" aria-label="Return operations" ref={detailRef}>
                {selectedReturn && selectedOrder && orderDetail?.order.id === selectedOrder.id ? (
                  <>
                    <div className="editor-topline"><span>RETURN / {selectedReturn.returnNumber}</span><span>{human(selectedReturn.status)}</span></div>
                    <div className="return-detail-hero">
                      <div><p>{selectedOrder.shippingAddress.fullName}</p><h2>{selectedOrder.publicId}</h2><span>{selectedReturn.reason} · requested {dateTime(selectedReturn.requestedAt)}</span></div>
                      <div><small>MOCK REFUND AFTER QC</small><strong>{money(acceptedRefundPaise)}</strong><em>{selectedOrder.paymentMethod.toUpperCase()} DEMO</em></div>
                    </div>

                    <section className="return-items" aria-label="Return item quality control">
                      <header><span>ITEM QC / INVENTORY FENCE</span><em>{selectedReturn.items.length} LINES</em></header>
                      {selectedReturn.items.map((item) => {
                        const orderItem = selectedOrder.items.find((line) => line.id === item.orderItemId);
                        const draft = qcDrafts.find((entry) => entry.returnItemId === item.id);
                        return <article key={item.id}>
                          <div><small>{orderItem?.sku ?? item.orderItemId}</small><strong>{orderItem?.productName ?? "Order item"}</strong><em>{item.reason} · requested {item.requestedQuantity}</em></div>
                          {selectedReturn.status === "received" && draft ? (
                            <div className="qc-grid">
                              <label><span>Accepted</span><input aria-label={`Accepted quantity for ${orderItem?.productName ?? item.id}`} type="number" min="0" max={item.requestedQuantity} value={draft.acceptedQuantity} onChange={(event) => updateQc(item.id, { acceptedQuantity: Number(event.target.value) })} /></label>
                              <label><span>Condition</span><select aria-label={`Condition for ${orderItem?.productName ?? item.id}`} value={draft.condition} onChange={(event) => updateQc(item.id, { condition: event.target.value as QcDraft["condition"] })}><option value="resellable">Resellable</option><option value="damaged">Damaged</option><option value="missing">Missing</option></select></label>
                              <label><span>Resolution</span><select aria-label={`Resolution for ${orderItem?.productName ?? item.id}`} value={draft.resolution} onChange={(event) => updateQc(item.id, { resolution: event.target.value as QcDraft["resolution"], ...(event.target.value === "reject" ? { acceptedQuantity: 0 } : {}) })}><option value="refund">Refund</option><option value="reject">Reject</option></select></label>
                              <label><span>QC note</span><input aria-label={`QC note for ${orderItem?.productName ?? item.id}`} value={draft.note} onChange={(event) => updateQc(item.id, { note: event.target.value })} placeholder="Optional evidence note" /></label>
                            </div>
                          ) : (
                            <div className="qc-result"><span>{human(item.condition)}</span><strong>{item.resolution ? human(item.resolution) : "pending QC"}</strong><em>{item.acceptedQuantity} accepted · {money(item.refundAmountPaise)}</em></div>
                          )}
                        </article>;
                      })}
                    </section>

                    <section className="return-action-console" aria-label="Return state action">
                      <header><span>NEXT CONTROLLED ACTION</span><em>{action ? actionLabel(action) : "NO ACTION REQUIRED"}</em></header>
                      <label><span>Admin evidence note</span><textarea value={adminNote} onChange={(event) => setAdminNote(event.target.value)} maxLength={500} placeholder="Optional operational evidence" /></label>
                      {action === "payout" ? <label><span>Verified payout reference</span><input value={payoutReference} onChange={(event) => setPayoutReference(event.target.value)} placeholder="UTR-COD-2026-000001" /></label> : null}
                      {action ? <button type="button" onClick={() => setConfirmAction(action)} disabled={saving}>{actionLabel(action)}</button> : <p>This mock return is terminal or waiting on a test-provider event.</p>}
                      {confirmAction ? <div className="operation-confirm" role="group" aria-label={`Confirm ${confirmAction} return operation`}><p>Commit “{actionLabel(confirmAction)}” to the immutable return record?</p><button type="button" onClick={() => void runAction(confirmAction)} disabled={saving}>{saving ? "Working…" : "Yes, commit"}</button><button type="button" onClick={() => setConfirmAction(null)} disabled={saving}>Cancel</button></div> : null}
                    </section>

                    <section className="return-proof" aria-label="Return evidence summary">
                      <div><small>MOCK REVERSE SHIPMENT</small><strong>{orderDetail.reverseShipment?.awb ?? "Not linked"}</strong><em>{orderDetail.reverseShipment ? human(orderDetail.reverseShipment.status) : "test provider pending"}</em></div>
                      <div><small>MOCK PAYOUT</small><strong>{selectedReturn.manualPayoutReference ?? selectedReturn.refundId ?? "Not recorded"}</strong><em>{selectedReturn.payoutConfirmedAt ? dateTime(selectedReturn.payoutConfirmedAt) : "awaiting demo resolution"}</em></div>
                      <div><small>DEMO RESTOCK</small><strong>{selectedReturn.restockedAt ? "Committed" : "Not committed"}</strong><em>synthetic resellable units only</em></div>
                    </section>
                  </>
                ) : <p className="workspace-loading">Loading the return and immutable order snapshot…</p>}
              </section>
            </div>
          )}
        </>
      )}
    </section>
  );
}
