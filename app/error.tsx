"use client";

import Link from "next/link";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="page-shell">
      <section className="empty-state" role="alert" aria-labelledby="route-error-title">
        <p className="eyebrow">Sunaar demo</p>
        <h1 id="route-error-title">That view could not be prepared.</h1>
        <p>Your demo Bag is safe. Try this view again, or return to the storefront.</p>
        <div className="button-row">
          <button className="primary-button" type="button" onClick={reset}>
            Try again
          </button>
          <Link className="text-link" href="/">
            Return home
          </Link>
        </div>
      </section>
    </main>
  );
}
