import type { Metadata } from "next";
import Link from "next/link";
import { WishlistView } from "@/components/wishlist-view";

export const metadata: Metadata = {
  title: "Wishlist",
  robots: { index: false, follow: true },
};

export default function WishlistPage() {
  return (
    <div className="inner-page utility-page commerce-page commerce-page--wishlist">
      <header className="utility-heading commerce-hero commerce-hero--wishlist">
        <div className="commerce-hero__copy">
          <p className="eyebrow">Private edit / Guest session</p>
          <h1>The pieces that stayed with you.</h1>
          <p className="commerce-hero__lede">
            A private edit of jewellery worth returning to—held only for this guest
            session and never tied to a customer account.
          </p>
        </div>
        <div className="wishlist-ritual" aria-label="How wishlist works">
          <span>01 / Notice</span>
          <span>02 / Save</span>
          <span>03 / Revisit</span>
        </div>
      </header>

      <WishlistView />

      <section className="commerce-aftercare commerce-aftercare--wishlist">
        <div>
          <p className="eyebrow">Build your jewellery edit</p>
          <h2>Save slowly. Style instinctively.</h2>
        </div>
        <p>
          Move between bridal, diamond, kundan, men’s and everyday jewellery. Every
          saved demo piece remains private to this guest session.
        </p>
        <div className="commerce-aftercare__links">
          <Link className="text-link" href="/collections/daily-bling">
            Enter Daily Bling
          </Link>
          <Link className="text-link" href="/collections/bridal-edit">
            Discover Bridal Edit
          </Link>
        </div>
      </section>
    </div>
  );
}
