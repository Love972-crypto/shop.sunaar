"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { adminApiBase } from "../../lib/admin-api";

type ApiHealth = {
  status: string;
  service: string;
  storeDriver: string;
};

type CataloguePage = {
  pageInfo: {
    totalItems: number;
  };
};

type ApiEnvelope<T> = {
  ok: boolean;
  data: T;
};

type StatusPhase = "checking" | "connected" | "unavailable" | "timeout";

type StatusSnapshot = {
  phase: StatusPhase;
  health: ApiHealth | null;
  catalogue: CataloguePage | null;
  message: string;
  lastChecked: Date | null;
};

const initialSnapshot: StatusSnapshot = {
  phase: "checking",
  health: null,
  catalogue: null,
  message: "Checking the local commerce API…",
  lastChecked: null,
};

async function readApi<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(`${adminApiBase()}${path}`, {
    cache: "no-store",
    credentials: "include",
    signal,
  });

  if (!response.ok) {
    throw new Error(`API returned HTTP ${response.status}`);
  }

  const payload = (await response.json()) as ApiEnvelope<T>;
  if (!payload.ok || payload.data === undefined) {
    throw new Error("API returned an invalid response envelope");
  }

  return payload.data;
}

function checkedAt(value: Date | null): string {
  if (!value) return "Not checked yet";
  return new Intl.DateTimeFormat("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(value);
}

function serviceLabel(value: string | null | undefined): string {
  if (!value || value.toLowerCase() === "sunaar-api") return "Sunaar API";
  return value;
}

export default function SystemStatusPage() {
  const [snapshot, setSnapshot] = useState<StatusSnapshot>(initialSnapshot);
  const [endpoint, setEndpoint] = useState("Not checked");

  const refresh = useCallback(async () => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 2_500);
    setEndpoint(adminApiBase());

    setSnapshot((current) => ({
      ...current,
      phase: "checking",
      message: "Checking the local commerce API…",
    }));

    try {
      const [health, catalogue] = await Promise.all([
        readApi<ApiHealth>("/health", controller.signal),
        readApi<CataloguePage>("/products?page=1", controller.signal),
      ]);
      const connected = health.status === "ok";
      setSnapshot({
        phase: connected ? "connected" : "unavailable",
        health,
        catalogue,
        message: connected
          ? "Healthy and accepting local requests"
          : "API replied, but did not report a healthy state.",
        lastChecked: new Date(),
      });
    } catch (error) {
      const timedOut =
        typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
      setSnapshot({
        phase: timedOut ? "timeout" : "unavailable",
        health: null,
        catalogue: null,
        message: timedOut
          ? "The API did not answer within 2.5 seconds."
          : error instanceof Error
            ? error.message
            : "API connection failed",
        lastChecked: new Date(),
      });
    } finally {
      window.clearTimeout(timeout);
    }
  }, []);

  useEffect(() => {
    const task = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(task);
  }, [refresh]);

  const connected = snapshot.phase === "connected";
  const stateLabel =
    snapshot.phase === "checking"
      ? "Checking API"
      : snapshot.phase === "timeout"
        ? "API timed out"
        : connected
          ? "API connected"
          : "API unavailable";

  return (
    <main className="status-page">
      <header>
        <Link className="wordmark" href="/">Sunaar</Link>
        <span>Private console · system proof</span>
      </header>

      <section className="status-hero">
        <div>
          <p className="eyebrow">SYSTEM / LOCAL DEMO</p>
          <h1>Commerce<br />pulse.</h1>
        </div>
        <div className="status-actions">
          <div
            className={`live-indicator is-${snapshot.phase}`}
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            <i aria-hidden="true" />
            <span>{stateLabel}</span>
          </div>
          <button type="button" onClick={() => void refresh()} disabled={snapshot.phase === "checking"}>
            {snapshot.phase === "checking" ? "Checking…" : "Retry connection"}
          </button>
          <small>Last checked: {checkedAt(snapshot.lastChecked)}</small>
        </div>
      </section>

      <section className="status-grid" aria-label="Local demo backend status">
        <article>
          <span>01 / SERVICE</span>
          <strong>{serviceLabel(snapshot.health?.service)}</strong>
          <p>{snapshot.message}</p>
        </article>
        <article>
          <span>02 / STORAGE</span>
          <strong>{snapshot.health?.storeDriver ?? "Unavailable"}</strong>
          <p>Local validation mode; MySQL is required for the durable release proof.</p>
        </article>
        <article>
          <span>03 / CATALOGUE</span>
          <strong>{snapshot.catalogue?.pageInfo.totalItems ?? "—"}</strong>
          <p>Published products returned by the commerce API.</p>
        </article>
        <article>
          <span>04 / BOUNDARY</span>
          <strong>API only</strong>
          <p>Storefront and admin never read the database directly.</p>
        </article>
      </section>

      <footer>
        <Link href="/">← Admin overview</Link>
        <span>Storefront · separate client boundary</span>
        <span>API · {endpoint.replace(/^https?:\/\//u, "")}</span>
      </footer>
    </main>
  );
}
