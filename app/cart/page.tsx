import type { Metadata } from "next";
import Link from "next/link";
import { CartView } from "@/components/cart-view";

export const metadata: Metadata = {
  title: "Bag",
  robots: { index: false, follow: true },
};

export default function CartPage() {
  return (
    <div className="inner-page utility-page commerce-page commerce-page--bag">
      <header className="utility-heading commerce-hero commerce-hero--bag">
        <div className="commerce-hero__copy">
          <p className="eyebrow">Guest demo / Bag</p>
          <h1>Your edit, held in light.</h1>
          <p className="commerce-hero__lede">
            Review each jewellery option and synthetic specification before entering
            the local demo checkout.
          </p>
        </div>
        <ol className="commerce-steps" aria-label="Checkout progress">
          <li className="is-current" aria-current="step">
            <span>01</span>
            Bag
          </li>
          <li>
            <span>02</span>
            Details
          </li>
          <li>
            <span>03</span>
            Complete
          </li>
        </ol>
      </header>

      <section className="commerce-assurance" aria-label="Shopping assurances" tabIndex={0}>
        <p>
          <span>Delivery</span>
          Complimentary demo configuration
        </p>
        <p>
          <span>Specifications</span>
          Synthetic · showroom confirmation
        </p>
        <p>
          <span>Safety</span>
          No real payment or dispatch
        </p>
      </section>

      <CartView />

      <section className="commerce-aftercare commerce-aftercare--bag">
        <div>
          <p className="eyebrow">A considered decision</p>
          <h2>Need another look before you decide?</h2>
        </div>
        <p>
          Compare saved pieces, check the jewellery size guide, or return to all 62
          demo products. Your Bag remains attached to this local guest demo session.
        </p>
        <div className="commerce-aftercare__links">
          <Link className="text-link" href="/wishlist">
            View wishlist
          </Link>
          <Link className="text-link" href="/help#size-guide">
            Read the jewellery size guide
          </Link>
        </div>
      </section>
    </div>
  );
}
