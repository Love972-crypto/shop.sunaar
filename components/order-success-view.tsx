"use client";

import Link from "next/link";
import { Check, Clock3, PackageCheck, RefreshCcw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { formatINR } from "@/lib/catalog-model";
import {
  type ApiOrder,
  type ApiOrderTracking,
  readOrder,
  readOrderTracking,
} from "@/lib/commerce-client";

type SafeOrderReference = {
  number: string;
  orderId: string;
  itemCount: number;
  totalPaise: number;
  paymentMethod: "razorpay" | "cod";
  orderStatus: string;
  paymentStatus: string;
  fulfilmentStatus: string;
  providerOrderId?: string;
};

function statusLabel(value: string): string {
  return value.replace(/_/gu, " ");
}

function storedReference(): SafeOrderReference | null {
  try {
    const raw = window.sessionStorage.getItem("sunaar:order:v1");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SafeOrderReference>;
    return typeof parsed.number === "string" && typeof parsed.totalPaise === "number"
      ? parsed as SafeOrderReference
      : null;
  } catch {
    return null;
  }
}

export function OrderSuccessView() {
  const [reference, setReference] = useState<SafeOrderReference | null>(null);
  const [order, setOrder] = useState<ApiOrder | null>(null);
  const [tracking, setTracking] = useState<ApiOrderTracking | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const safe = storedReference();
    const queryNumber = new URLSearchParams(window.location.search).get("order");
    const number = queryNumber || safe?.number;
    setReference(safe);
    if (!number) {
      setError("No local demo order reference was found in this guest session.");
      setLoading(false);
      return;
    }
    try {
      const [nextOrder, nextTracking] = await Promise.all([
        readOrder(number),
        readOrderTracking(number),
      ]);
      setOrder(nextOrder);
      setTracking(nextTracking);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Demo order status could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => void load());
  }, [load]);

  const number = order?.number ?? reference?.number;
  const itemCount = order?.items.reduce((count, item) => count + item.quantity, 0) ?? reference?.itemCount;
  const totalPaise = order?.totalPaise ?? reference?.totalPaise;
  const paymentMethod = order?.paymentMethod ?? reference?.paymentMethod;
  const paymentStatus = tracking?.paymentStatus ?? order?.paymentStatus ?? reference?.paymentStatus;
  const fulfilmentStatus = tracking?.fulfilmentStatus ?? order?.fulfilmentStatus ?? reference?.fulfilmentStatus;
  const confirmed = paymentMethod === "cod" || paymentStatus === "captured";

  return (
    <div className="success-view">
      <span className="success-mark">
        {confirmed ? <Check aria-hidden="true" /> : <Clock3 aria-hidden="true" />}
      </span>
      <p className="eyebrow">{confirmed ? "Demo order recorded" : "Razorpay test intent created"}</p>
      <h1>{confirmed ? "Your local demo record is ready." : "Your edit is held only in the local demo."}</h1>

      {loading ? (
        <p role="status">Reading the authoritative demo order state…</p>
      ) : number && totalPaise !== undefined ? (
        <p>
          Demo order <strong>{number}</strong> · {itemCount} {itemCount === 1 ? "piece" : "pieces"} · {formatINR(totalPaise / 100)}
        </p>
      ) : (
        <p>{error || "No local demo order reference is available."}</p>
      )}

      {(order || reference) && (
        <dl className="success-status" aria-label="Demo order status">
          <div><dt>Demo order</dt><dd>{statusLabel(tracking?.orderStatus ?? order?.orderStatus ?? reference?.orderStatus ?? "pending")}</dd></div>
          <div><dt>Test payment</dt><dd>{statusLabel(paymentStatus ?? "pending")}</dd></div>
          <div><dt>Simulated fulfilment</dt><dd>{statusLabel(fulfilmentStatus ?? "unfulfilled")}</dd></div>
        </dl>
      )}

      {paymentMethod === "razorpay" && paymentStatus === "pending" && (
        <div className="success-pending-note" role="note">
          <PackageCheck aria-hidden="true" size={18} />
          <p>
            A mock Razorpay order was created, but no payment was collected. Demo
            inventory state remains reserved only for the local test window.
          </p>
        </div>
      )}
      {error && number && <p className="success-api-note">Demo order status is unavailable: {error}</p>}

      <div className="success-actions">
        <Link className="primary-button" href="/shop">Continue exploring</Link>
        <button className="text-link success-refresh" type="button" onClick={() => void load()} disabled={loading}>
          <RefreshCcw aria-hidden="true" size={14} /> Refresh demo status
        </button>
        <Link className="text-link" href="/">Return home</Link>
      </div>
    </div>
  );
}
