import Link from "next/link";
import { RefreshCcw } from "lucide-react";

export function CatalogueUnavailable({ message }: { message?: string }) {
  return (
    <div className="inner-page utility-page commerce-page">
      <section className="empty-state catalogue-empty-state" role="alert">
        <RefreshCcw aria-hidden="true" size={30} strokeWidth={1.2} />
        <p className="eyebrow">Catalogue connection</p>
        <h1>The edit is being relit.</h1>
        <p>{message ?? "The Sunaar catalogue is temporarily unavailable."}</p>
        <Link className="primary-button" href="/shop">
          Try the catalogue again
        </Link>
      </section>
    </div>
  );
}
