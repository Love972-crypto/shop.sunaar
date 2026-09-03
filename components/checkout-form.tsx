"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock3,
  LockKeyhole,
  PackageCheck,
  RefreshCcw,
  ShieldCheck,
} from "lucide-react";
import { formatINR } from "@/lib/catalog-model";
import { trackCommerceEvent } from "@/lib/commerce-events";
import { formatOptionValues } from "@/lib/option-display";
import {
  checkServiceability,
  type CheckoutAddress,
  type ApiCheckoutQuote,
  type ApiServiceability,
  CommerceClientError,
  createCheckoutQuote,
  createCustomerOrder,
  createRazorpayCheckout,
  storefrontMediaUrl,
} from "@/lib/commerce-client";
import { useStore } from "@/lib/store";

type CheckoutAttempt = {
  fingerprint: string;
  quote: ApiCheckoutQuote;
  idempotencyKey: string;
};

type CheckoutField = "email" | "firstName" | "lastName" | "phone" | "address" | "city" | "state" | "pin" | "terms";

function validateCheckout(data: FormData) {
  const errors: Partial<Record<CheckoutField, string>> = {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(formValue(data, "email"))) errors.email = "Enter a valid email address.";
  if (!formValue(data, "firstName")) errors.firstName = "Enter a first name.";
  if (!formValue(data, "lastName")) errors.lastName = "Enter a last name.";
  if (!/^[6-9][0-9]{9}$/u.test(formValue(data, "phone"))) errors.phone = "Enter a valid 10-digit Indian mobile number.";
  if (!formValue(data, "address")) errors.address = "Enter a street address for the demo record.";
  if (!formValue(data, "city")) errors.city = "Enter a city.";
  if (!formValue(data, "state")) errors.state = "Enter a state.";
  if (!/^[1-9][0-9]{5}$/u.test(formValue(data, "pin"))) errors.pin = "Enter a valid 6-digit PIN code.";
  if (data.get("terms") !== "on") errors.terms = "Confirm that you understand this is a local demo.";
  return errors;
}

function formValue(data: FormData, name: string): string {
  return String(data.get(name) ?? "").trim();
}

function checkoutError(error: unknown): string {
  if (!(error instanceof CommerceClientError)) {
    return error instanceof Error ? error.message : "Demo checkout could not be completed.";
  }
  if (error.code === "CART_CHANGED") return "Your demo Bag changed after review. Please review the demo total again.";
  if (error.code === "QUOTE_EXPIRED") return "The demo quote expired. Please review a fresh total.";
  if (error.code === "INSUFFICIENT_STOCK") return "Demo inventory no longer supports that quantity.";
  if (error.code === "CHECKOUT_DISABLED") return "Demo checkout is temporarily paused. Your Bag is still safe.";
  return error.message;
}

export function CheckoutForm() {
  const router = useRouter();
  const { cart, hydrated, pending: storePending, error: storeError, retry } = useStore();
  const attempt = useRef<CheckoutAttempt | null>(null);
  const [quote, setQuote] = useState<ApiCheckoutQuote | null>(null);
  const [serviceability, setServiceability] = useState<ApiServiceability | null>(null);
  const [phase, setPhase] = useState<"idle" | "serviceability" | "quote" | "order" | "payment">("idle");
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<CheckoutField, string>>>({});
  const subtotal = cart.subtotalPaise / 100;
  const itemCount = cart.itemCount;
  const busy = phase !== "idle" || storePending;

  useEffect(() => {
    if (!hydrated || itemCount === 0) return;
    trackCommerceEvent("begin_checkout", {
      item_count: itemCount,
      value: subtotal,
      currency: "INR",
    });
  }, [hydrated, itemCount, subtotal]);

  const resetReview = () => {
    if (!quote) return;
    attempt.current = null;
    setQuote(null);
    setServiceability(null);
    setError("");
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const validationErrors = validateCheckout(data);
    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      setError("Please complete the highlighted demo details.");
      const firstField = Object.keys(validationErrors)[0];
      const control = form.elements.namedItem(firstField);
      if (control instanceof HTMLElement) control.focus();
      return;
    }
    if (cart.items.length === 0 || !cart.id) {
      setError("Your demo Bag is empty.");
      return;
    }

    setFieldErrors({});
    const paymentMethod = formValue(data, "payment") === "razorpay" ? "razorpay" : "cod";
    const line2 = formValue(data, "line2");
    const shippingAddress: CheckoutAddress = {
      fullName: `${formValue(data, "firstName")} ${formValue(data, "lastName")}`.trim(),
      phone: formValue(data, "phone"),
      line1: formValue(data, "address"),
      ...(line2 ? { line2 } : {}),
      city: formValue(data, "city"),
      state: formValue(data, "state"),
      postalCode: formValue(data, "pin"),
      country: "IN",
    };
    const customerEmail = formValue(data, "email").toLocaleLowerCase("en");
    const fingerprint = JSON.stringify({
      cartId: cart.id,
      customerEmail,
      shippingAddress,
      paymentMethod,
    });

    setError("");
    try {
      let currentAttempt = attempt.current;
      if (!currentAttempt || currentAttempt.fingerprint !== fingerprint) {
        setPhase("serviceability");
        const delivery = await checkServiceability(shippingAddress.postalCode, paymentMethod);
        setServiceability(delivery);
        if (!delivery.serviceable) {
          throw new CommerceClientError(
            "Demo delivery is not available for this PIN code in the local simulation.",
            409,
            "ADDRESS_UNSERVICEABLE",
          );
        }
        if (paymentMethod === "cod" && !delivery.codAvailable) {
          throw new CommerceClientError(
            "Demo COD is not available for this PIN code.",
            409,
            "COD_UNAVAILABLE",
          );
        }
        setPhase("quote");
        const nextQuote = await createCheckoutQuote(cart.id, shippingAddress);
        currentAttempt = {
          fingerprint,
          quote: nextQuote,
          idempotencyKey: `sunaar_${globalThis.crypto.randomUUID().replace(/-/gu, "")}`,
        };
        attempt.current = currentAttempt;
        setQuote(nextQuote);
        setPhase("idle");
        return;
      }

      setPhase("order");
      const order = await createCustomerOrder({
        cartId: cart.id,
        quoteToken: currentAttempt.quote.token,
        customerEmail,
        shippingAddress,
        paymentMethod,
      }, currentAttempt.idempotencyKey);

      let providerOrderId: string | undefined;
      if (paymentMethod === "razorpay") {
        setPhase("payment");
        const payment = await createRazorpayCheckout(order.id);
        providerOrderId = payment.providerOrderId;
      }

      trackCommerceEvent("local_order_complete", {
        order_number: order.number,
        item_count: order.items.reduce((count, item) => count + item.quantity, 0),
        value: order.totalPaise / 100,
        currency: "INR",
        payment_method: order.paymentMethod,
      });

      window.sessionStorage.setItem("sunaar:order:v1", JSON.stringify({
        number: order.number,
        orderId: order.id,
        itemCount: order.items.reduce((count, item) => count + item.quantity, 0),
        totalPaise: order.totalPaise,
        paymentMethod: order.paymentMethod,
        orderStatus: order.orderStatus,
        paymentStatus: order.paymentStatus,
        fulfilmentStatus: order.fulfilmentStatus,
        ...(providerOrderId ? { providerOrderId } : {}),
      }));

      if (paymentMethod === "cod") await retry();
      router.push(`/order/success?order=${encodeURIComponent(order.number)}`);
    } catch (checkoutFailure) {
      if (
        checkoutFailure instanceof CommerceClientError &&
        ["CART_CHANGED", "QUOTE_EXPIRED", "ADDRESS_CHANGED"].includes(checkoutFailure.code)
      ) {
        attempt.current = null;
        setQuote(null);
      }
      setError(checkoutError(checkoutFailure));
      setPhase("idle");
    }
  };

  if (!hydrated) {
    return (
      <div className="loading-state commerce-loading commerce-loading--checkout" role="status" aria-live="polite">
        <span aria-hidden="true" />
        <p>Opening local demo checkout…</p>
      </div>
    );
  }

  if (storeError && cart.items.length === 0) {
    return (
      <section className="empty-state cart-empty commerce-empty commerce-empty--checkout" role="alert">
        <div className="commerce-empty__mark" aria-hidden="true">
          <RefreshCcw size={34} strokeWidth={1.15} />
        </div>
        <div className="commerce-empty__copy">
          <p className="eyebrow">Demo checkout / Bag connection</p>
          <h2>Your Bag could not be loaded.</h2>
          <p>{storeError}</p>
        </div>
        <button className="primary-button" type="button" onClick={() => void retry()}>
          Try again
        </button>
      </section>
    );
  }

  if (cart.items.length === 0) {
    return (
      <section className="empty-state cart-empty commerce-empty commerce-empty--checkout">
        <div className="commerce-empty__mark" aria-hidden="true">
          <LockKeyhole size={34} strokeWidth={1.15} />
          <span>00</span>
        </div>
        <div className="commerce-empty__copy">
          <p className="eyebrow">Demo checkout / Nothing to review</p>
          <h2>Your demo Bag is waiting.</h2>
          <p>Add a jewellery piece before entering demo checkout.</p>
        </div>
        <div className="commerce-empty__actions">
          <Link className="primary-button" href="/shop">
            Explore all jewellery <ArrowRight aria-hidden="true" size={15} />
          </Link>
          <Link className="text-link" href="/wishlist">Revisit wishlist</Link>
        </div>
      </section>
    );
  }

  return (
    <form
      className="checkout-layout checkout-workspace"
      aria-describedby="checkout-note"
      noValidate
      onSubmit={submit}
      onChange={(event) => {
        resetReview();
        const name = (event.target as unknown as HTMLInputElement).name as CheckoutField;
        if (name) setFieldErrors((current) => ({ ...current, [name]: undefined }));
      }}
    >
      <div className="checkout-fields">
        <div id="checkout-note" className="demo-notice checkout-disclosure" role="note">
          <LockKeyhole aria-hidden="true" size={18} />
          <div>
            <strong>Local jewellery demo checkout</strong>
            <p>
              This creates a mock order only inside the local Sunaar backend. No card,
              UPI, bank detail, charge, shipment, or external fulfilment is initiated.
            </p>
          </div>
        </div>

        <section className="checkout-section checkout-step-card" aria-labelledby="contact-heading">
          <header className="checkout-step-card__heading">
            <div><p className="eyebrow">Detail 01</p><h2 id="contact-heading">Who is stepping into the light?</h2></div>
            <span>Contact</span>
          </header>
          <p className="checkout-step-card__intro">Used only for the local demo order record and confirmation workflow.</p>
          <div className="form-grid">
            <label className="full-field">
              <span>Email address</span>
              <input type="email" name="email" autoComplete="email" placeholder="name@example.com" required aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email ? "email-error" : undefined} />
              {fieldErrors.email && <small id="email-error" className="field-error">{fieldErrors.email}</small>}
            </label>
            <label><span>First name</span><input name="firstName" autoComplete="given-name" required aria-invalid={Boolean(fieldErrors.firstName)} aria-describedby={fieldErrors.firstName ? "first-name-error" : undefined} />{fieldErrors.firstName && <small id="first-name-error" className="field-error">{fieldErrors.firstName}</small>}</label>
            <label><span>Last name</span><input name="lastName" autoComplete="family-name" required aria-invalid={Boolean(fieldErrors.lastName)} aria-describedby={fieldErrors.lastName ? "last-name-error" : undefined} />{fieldErrors.lastName && <small id="last-name-error" className="field-error">{fieldErrors.lastName}</small>}</label>
            <label className="full-field">
              <span>Phone number</span>
              <input type="tel" name="phone" inputMode="numeric" pattern="[6-9][0-9]{9}" placeholder="10-digit Indian mobile" autoComplete="tel" aria-describedby={fieldErrors.phone ? "phone-error" : "phone-hint"} aria-invalid={Boolean(fieldErrors.phone)} title="Enter a valid 10-digit Indian mobile number" required />
              <small id="phone-hint">10 digits, beginning with 6–9.</small>
              {fieldErrors.phone && <small id="phone-error" className="field-error">{fieldErrors.phone}</small>}
            </label>
          </div>
        </section>

        <section className="checkout-section checkout-step-card" aria-labelledby="address-heading">
          <header className="checkout-step-card__heading">
            <div><p className="eyebrow">Detail 02</p><h2 id="address-heading">Where would the demo delivery be modelled?</h2></div>
            <span>Address</span>
          </header>
          <p className="checkout-step-card__intro">The server simulates serviceability and freezes this address into the local demo snapshot.</p>
          <div className="form-grid">
            <label className="full-field"><span>Street address</span><input name="address" autoComplete="address-line1" required aria-invalid={Boolean(fieldErrors.address)} aria-describedby={fieldErrors.address ? "address-error" : undefined} />{fieldErrors.address && <small id="address-error" className="field-error">{fieldErrors.address}</small>}</label>
            <label className="full-field"><span>Apartment, floor, landmark (optional)</span><input name="line2" autoComplete="address-line2" /></label>
            <label><span>City</span><input name="city" autoComplete="address-level2" required aria-invalid={Boolean(fieldErrors.city)} aria-describedby={fieldErrors.city ? "city-error" : undefined} />{fieldErrors.city && <small id="city-error" className="field-error">{fieldErrors.city}</small>}</label>
            <label><span>State</span><input name="state" autoComplete="address-level1" required aria-invalid={Boolean(fieldErrors.state)} aria-describedby={fieldErrors.state ? "state-error" : undefined} />{fieldErrors.state && <small id="state-error" className="field-error">{fieldErrors.state}</small>}</label>
            <label>
              <span>PIN code</span>
              <input name="pin" inputMode="numeric" pattern="[1-9][0-9]{5}" autoComplete="postal-code" aria-describedby={fieldErrors.pin ? "pin-error" : "pin-hint"} aria-invalid={Boolean(fieldErrors.pin)} title="Enter a valid 6-digit Indian PIN code" required />
              <small id="pin-hint">The demo serviceability simulator rejects PIN codes ending in 000.</small>
              {fieldErrors.pin && <small id="pin-error" className="field-error">{fieldErrors.pin}</small>}
            </label>
            <label><span>Country</span><input value="India" readOnly aria-readonly="true" /></label>
          </div>
        </section>

        <fieldset className="checkout-section checkout-step-card delivery-options">
          <legend><span className="eyebrow">Detail 03</span>Demo payment path</legend>
          <label>
            <input type="radio" name="payment" value="cod" defaultChecked />
            <span><strong>Demo COD</strong><small>Confirms a mock local order without collecting payment details</small></span>
            <PackageCheck aria-hidden="true" size={19} />
          </label>
          <label>
            <input type="radio" name="payment" value="razorpay" />
            <span><strong>Razorpay test intent</strong><small>Creates a mock provider order only; no payment is captured</small></span>
            <LockKeyhole aria-hidden="true" size={19} />
          </label>
        </fieldset>

        <label className="checkout-terms">
          <input type="checkbox" name="terms" required aria-invalid={Boolean(fieldErrors.terms)} aria-describedby={fieldErrors.terms ? "terms-error" : undefined} />
          <span>I understand this is a local technical test order with no real charge or delivery.</span>
        </label>
        {fieldErrors.terms && <p id="terms-error" className="field-error" role="alert">{fieldErrors.terms}</p>}

        {serviceability && (
          <div className="checkout-serviceability" role="status" aria-live="polite">
            <CheckCircle2 aria-hidden="true" size={18} />
            <span>
              Demo serviceability available for PIN {serviceability.postalCode} · approximately {serviceability.estimatedDays} days · no dispatch
            </span>
          </div>
        )}
        {error && <p className="form-error checkout-error" role="alert">{error}</p>}
        <Link className="checkout-return-link" href="/cart"><ArrowLeft aria-hidden="true" size={15} />Return to Bag</Link>
      </div>

      <aside className="order-summary checkout-summary" aria-labelledby="checkout-summary-title">
        <header className="order-summary__heading">
          <div><p className="eyebrow">Server review</p><h2 id="checkout-summary-title">Your demo order</h2></div>
          <span>{itemCount} {itemCount === 1 ? "piece" : "pieces"}</span>
        </header>
        <div className="checkout-items">
          {cart.items.map((line) => (
            <div key={line.id}>
              <img src={storefrontMediaUrl(line.imageUrl)} alt="" loading="lazy" decoding="async" />
              <span>
                <strong>{line.productName}</strong>
                <small>
                  Demo option · {formatOptionValues(line.optionValues)} · Qty {line.quantity}
                  <br />Synthetic · {line.specifications.purity} {line.specifications.metal} · {line.specifications.stoneType}
                </small>
              </span>
              <b>{formatINR(line.lineTotalPaise / 100)}</b>
            </div>
          ))}
        </div>
        <dl>
          <div><dt>Demo Bag subtotal</dt><dd>{formatINR(subtotal)}</dd></div>
          <div><dt>Demo delivery</dt><dd>{quote ? (quote.shippingPaise ? formatINR(quote.shippingPaise / 100) : "Complimentary") : "After PIN review"}</dd></div>
          <div className="summary-total"><dt>{quote ? "Demo server total" : "Demo total"}</dt><dd>{quote ? formatINR(quote.totalPaise / 100) : "Pending demo quote"}</dd></div>
        </dl>
        {quote && (
          <p className="checkout-quote-proof" role="status">
            <Clock3 aria-hidden="true" size={15} /> Demo quote valid until {new Date(quote.expiresAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
          </p>
        )}
        <button className="primary-button" type="submit" disabled={busy} aria-busy={busy || undefined}>
          {phase === "serviceability" && "Checking PIN…"}
          {phase === "quote" && "Securing demo server total…"}
          {phase === "order" && "Creating mock local order…"}
          {phase === "payment" && "Creating test intent…"}
          {phase === "idle" && (quote ? "Confirm demo order" : "Review demo total")}
          {phase === "idle" && <ArrowRight aria-hidden="true" size={15} />}
        </button>
        {storeError && <p className="form-error" role="alert">{storeError}</p>}
        <p className="summary-note">Synthetic totals only. No charge, tax invoice, payment, or shipment is created.</p>
        <ul className="order-summary__assurances" aria-label="Demo checkout assurances">
          <li><ShieldCheck aria-hidden="true" size={16} /> Signed quote and server-authoritative demo stock</li>
          <li><PackageCheck aria-hidden="true" size={16} /> Duplicate-safe mock order creation</li>
        </ul>
        <Link className="order-summary__help" href="/help#questions">Read how demo checkout works</Link>
      </aside>
    </form>
  );
}
