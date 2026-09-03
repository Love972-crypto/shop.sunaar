import Link from "next/link";
import { Gem } from "lucide-react";

export default function NotFound() {
  return (
    <main className="page-shell">
      <section className="empty-state" aria-labelledby="not-found-title">
        <Gem aria-hidden="true" size={30} strokeWidth={1.35} />
        <p className="eyebrow">404 · Sunaar demo</p>
        <h1 id="not-found-title">This piece is not in the edit.</h1>
        <p>The link may have moved, or the demo catalogue may have been refreshed.</p>
        <div className="button-row">
          <Link className="primary-button" href="/shop">
            Explore the demo shop
          </Link>
          <Link className="text-link" href="/">
            Return home
          </Link>
        </div>
      </section>
    </main>
  );
}
