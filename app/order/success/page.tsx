import type { Metadata } from "next";
import Link from "next/link";
import { OrderSuccessView } from "@/components/order-success-view";

export const metadata: Metadata = {
  title: "Demo order status",
  robots: { index: false, follow: false },
};

export default function OrderSuccessPage() {
  return (
    <div className="inner-page commerce-page commerce-page--success">
      <ol className="commerce-steps commerce-steps--complete" aria-label="Checkout progress">
        <li className="is-complete">
          <span>01</span>
          Bag
        </li>
        <li className="is-complete">
          <span>02</span>
          Details
        </li>
        <li className="is-current is-complete" aria-current="step">
          <span>03</span>
          Complete
        </li>
      </ol>

      <section className="success-stage" aria-label="Local demo order record and status">
        <OrderSuccessView />
      </section>

      <section className="success-next-chapter" aria-labelledby="next-chapter-title">
        <div>
          <p className="eyebrow">The next chapter</p>
          <h2 id="next-chapter-title">The light stays on.</h2>
        </div>
        <div className="success-next-chapter__links">
          <Link href="/collections/daily-bling">
            <span>01 / Everyday light</span>
            <strong>Enter Daily Bling</strong>
          </Link>
          <Link href="/story">
            <span>02 / The maison</span>
            <strong>Meet the house behind the jewellery</strong>
          </Link>
          <Link href="/help">
            <span>03 / Care</span>
            <strong>Sizing, demo delivery, and jewellery care</strong>
          </Link>
        </div>
        <p className="success-disclaimer">
          This confirmation belongs to the local Sunaar technical environment.
          No real payment, external shipment, or production fulfilment is created.
        </p>
      </section>
    </div>
  );
}
