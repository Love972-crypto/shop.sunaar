"use client";

import Link from "next/link";
import {
  ArrowRight,
  Heart,
  Minus,
  PackageCheck,
  Plus,
  RefreshCcw,
  ShieldCheck,
  ShoppingBag,
  Trash2,
} from "lucide-react";
import { formatINR } from "@/lib/catalog-model";
import { storefrontMediaUrl } from "@/lib/commerce-client";
import { formatOptionValues } from "@/lib/option-display";
import { useStore } from "@/lib/store";

export function CartView() {
  const {
    cart,
    productsBySlug,
    hydrated,
    pending,
    error,
    retry,
    removeFromCart,
    updateQuantity,
    updateSize,
    moveToWishlist,
  } = useStore();
  const subtotal = cart.subtotalPaise / 100;
  const itemCount = cart.itemCount;
  const shipping = 0;

  if (!hydrated) {
    return (
      <div
        className="loading-state commerce-loading commerce-loading--bag"
        role="status"
        aria-live="polite"
      >
        <span aria-hidden="true" />
        <p>Preparing your Bag…</p>
      </div>
    );
  }

  if (error && cart.items.length === 0) {
    return (
      <section className="empty-state cart-empty commerce-empty commerce-empty--bag" role="alert">
        <div className="commerce-empty__mark" aria-hidden="true">
          <RefreshCcw size={34} strokeWidth={1.15} />
        </div>
        <div className="commerce-empty__copy">
          <p className="eyebrow">Bag connection</p>
          <h2>Your Bag could not be loaded.</h2>
          <p>{error}</p>
        </div>
        <button className="primary-button" type="button" onClick={() => void retry()}>
          Try again
        </button>
      </section>
    );
  }

  if (cart.items.length === 0) {
    return (
      <section className="empty-state cart-empty commerce-empty commerce-empty--bag">
        <div className="commerce-empty__mark" aria-hidden="true">
          <ShoppingBag size={34} strokeWidth={1.15} />
          <span>00</span>
        </div>
        <div className="commerce-empty__copy">
          <p className="eyebrow">Your Bag / Nothing held</p>
          <h2>Find the piece that changes the room.</h2>
          <p>
            Begin with the house jewellery edit, return to a saved piece, or explore all
            eight Sunaar collections.
          </p>
        </div>
        <div className="commerce-empty__actions">
          <Link className="primary-button" href="/shop">
            Explore all jewellery <ArrowRight aria-hidden="true" size={15} />
          </Link>
          <Link className="text-link" href="/wishlist">View wishlist</Link>
        </div>
        <div className="commerce-empty__suggestions" aria-label="Suggested collections">
          <Link href="/collections/daily-bling">Daily Bling</Link>
          <Link href="/collections/bridal-edit">Bridal Edit</Link>
          <Link href="/collections/diamond-love">Diamond Love</Link>
        </div>
      </section>
    );
  }

  return (
    <div className="cart-layout cart-workspace">
      <section className="cart-lines" aria-labelledby="bag-edit-title" aria-busy={pending || undefined}>
        <header className="cart-lines__heading">
          <div>
            <p className="eyebrow">The edit</p>
            <h2 id="bag-edit-title">{itemCount} {itemCount === 1 ? "piece" : "pieces"}</h2>
          </div>
          <Link className="text-link" href="/shop">Continue exploring</Link>
        </header>

        <p className="sr-only" role="status" aria-live="polite">
          {pending ? "Updating demo Bag…" : ""}
        </p>
        {error && <p className="form-error" role="alert">{error}</p>}

        {cart.items.map((line) => {
          const product = productsBySlug[line.productSlug];
          const sizes = product?.sizes ?? [line.size];
          const maximumQuantity = Math.max(1, Math.min(10, line.availableQuantity ?? 10));
          const sizeIsAvailable = (size: string) =>
            !product?.variants
            || product.variants.some((variant) => variant.size === size && variant.inStock);
          return (
            <article className="cart-line cart-line--editorial" key={line.id}>
              <Link
                className="cart-line-image"
                href={`/product/${line.productSlug}`}
                aria-label={`View ${line.productName}`}
              >
                <img
                  src={storefrontMediaUrl(line.imageUrl)}
                  alt=""
                  loading="lazy"
                  decoding="async"
                />
                {!line.inStock && <span>Demo unavailable</span>}
              </Link>
              <div className="cart-line-copy">
                <p className="cart-line-category">{product?.categoryLabel ?? "Sunaar"}</p>
                <Link className="cart-line-name" href={`/product/${line.productSlug}`}>
                  {line.productName}
                </Link>
                <span className="cart-line-colour">
                  <i
                    aria-hidden="true"
                    style={{ backgroundColor: product?.metalPresentation.value ?? "#c89b3c" }}
                  />
                  Synthetic specification · {line.specifications.purity} {line.specifications.metal} · {line.specifications.stoneType}
                </span>
                <span className="cart-line-option-summary">
                  Demo option · {formatOptionValues(line.optionValues)}
                </span>
                <label className="cart-line-size">
                  <span>{sizes.length === 1 ? "Option" : "Size / length"}</span>
                  <select
                    value={line.size}
                    aria-label={`${sizes.length === 1 ? "Option" : "Size or length"} for ${line.productName}`}
                    disabled={pending || !product}
                    onChange={(event) => void updateSize(
                      line.id,
                      line.productSlug,
                      { ...line.optionValues, size: event.target.value },
                    ).catch(() => undefined)}
                  >
                    {sizes.map((size) => (
                      <option key={size} value={size} disabled={!sizeIsAvailable(size)}>{size}</option>
                    ))}
                  </select>
                </label>
                <div className="cart-line-actions">
                  <div className="quantity-stepper">
                    <button
                      type="button"
                      aria-label={`Decrease ${line.productName} quantity`}
                      disabled={pending || line.quantity === 1}
                      onClick={() => void updateQuantity(line.id, line.quantity - 1).catch(() => undefined)}
                    >
                      <Minus aria-hidden="true" size={14} />
                    </button>
                    <span aria-live="polite"><span className="sr-only">Quantity: </span>{line.quantity}</span>
                    <button
                      type="button"
                      aria-label={`Increase ${line.productName} quantity`}
                      disabled={pending || line.quantity >= maximumQuantity}
                      onClick={() => void updateQuantity(line.id, line.quantity + 1).catch(() => undefined)}
                    >
                      <Plus aria-hidden="true" size={14} />
                    </button>
                  </div>
                  <button
                    type="button"
                    aria-label={`Move ${line.productName} to wishlist`}
                    disabled={pending}
                    onClick={() => void moveToWishlist(line.id).catch(() => undefined)}
                  >
                    <Heart aria-hidden="true" size={14} /> Move to wishlist
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${line.productName}`}
                    disabled={pending}
                    onClick={() => void removeFromCart(line.id).catch(() => undefined)}
                  >
                    <Trash2 aria-hidden="true" size={15} /> Remove
                  </button>
                </div>
              </div>
              <strong className="cart-line-total">
                <span className="sr-only">Line total: </span>
                {formatINR(line.lineTotalPaise / 100)}
              </strong>
            </article>
          );
        })}
      </section>

      <aside className="order-summary cart-summary" aria-labelledby="summary-title">
        <header className="order-summary__heading">
          <div><p className="eyebrow">Your selection</p><h2 id="summary-title">Demo order summary</h2></div>
          <span>{itemCount} {itemCount === 1 ? "piece" : "pieces"}</span>
        </header>
        <dl>
          <div><dt>Demo subtotal</dt><dd>{formatINR(subtotal)}</dd></div>
          <div><dt>Demo delivery</dt><dd>Complimentary</dd></div>
          <div className="summary-total"><dt>Demo total</dt><dd>{formatINR(subtotal + shipping)}</dd></div>
        </dl>
        <div className="shipping-threshold" role="note">
          <div>
            <PackageCheck aria-hidden="true" size={17} />
            <p><strong>Complimentary demo delivery.</strong> No shipment is created.</p>
          </div>
        </div>
        <Link className="primary-button" href="/checkout">
          Demo checkout <ArrowRight aria-hidden="true" size={15} />
        </Link>
        <p className="summary-note">Synthetic demo totals are calculated by the server. No payment or shipment is created.</p>
        <ul className="order-summary__assurances" aria-label="Demo order assurances">
          <li><ShieldCheck aria-hidden="true" size={16} /> Server-authoritative demo price and stock</li>
          <li><RefreshCcw aria-hidden="true" size={16} /> Synced to this guest demo session</li>
        </ul>
        <Link className="order-summary__help" href="/help">Need help with sizing or demo delivery?</Link>
      </aside>
    </div>
  );
}
