"use client";

import Link from "next/link";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Heart,
  MapPin,
  Maximize2,
  Minus,
  Plus,
  ShoppingBag,
  X,
} from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { formatINR, type Product } from "@/lib/catalog-model";
import { checkServiceability } from "@/lib/commerce-client";
import { trackCommerceEvent } from "@/lib/commerce-events";
import { getProductExperience } from "@/lib/product-experience";
import { useStore } from "@/lib/store";

const productTabs = [
  ["story", "Story"],
  ["details", "Details"],
  ["delivery", "Delivery"],
] as const;

// Gallery, variant and purchase flow adapted from 21st.dev component 7820.
export function ProductDetailView({ product }: { product: Product }) {
  const { addToCart, wishlist, toggleWishlist, hydrated, pending, error } = useStore();
  const variants = product.variants ?? [];
  const hasVariantData = variants.length > 0;
  const firstAvailableVariant = variants.find((variant) => variant.inStock);
  const availableSizes = product.sizes.filter((candidateSize) =>
    !hasVariantData
    || variants.some((variant) => variant.size === candidateSize && variant.inStock),
  );
  const [view, setView] = useState(0);
  const [size, setSize] = useState(availableSizes.length === 1 ? availableSizes[0] : "");
  const [quantity, setQuantity] = useState(1);
  const [activeTab, setActiveTab] = useState<"story" | "details" | "delivery">("details");
  const [message, setMessage] = useState("");
  const [added, setAdded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [postalCode, setPostalCode] = useState("");
  const [deliveryMessage, setDeliveryMessage] = useState("");
  const [deliveryError, setDeliveryError] = useState(false);
  const [deliveryBusy, setDeliveryBusy] = useState(false);
  const addedTimer = useRef<number | null>(null);
  const addInFlight = useRef(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dialogCloseRef = useRef<HTMLButtonElement>(null);
  const expandTriggerRef = useRef<HTMLButtonElement>(null);
  const saved = wishlist.items.some((item) => item.productSlug === product.slug);
  const selectedVariant = size
    ? variants.find((variant) => variant.size === size && variant.inStock)
    : undefined;
  const displayVariant = selectedVariant
    ?? firstAvailableVariant;
  const displayPrice = displayVariant?.price ?? product.price;
  const productAvailable = hasVariantData
    ? Boolean(firstAvailableVariant)
    : product.inStock !== false;
  const selectedAvailableQuantity = selectedVariant?.availableQuantity;
  const maxQuantity = Math.max(1, Math.min(10, selectedAvailableQuantity ?? 10));
  const sizeIsAvailable = (candidateSize: string) => availableSizes.includes(candidateSize);
  const views = [
    { label: "Full piece", image: product.image, detail: false },
    ...(product.alternateImage
      ? [{ label: "Detail crop", image: product.alternateImage, detail: true }]
      : []),
  ];
  const experience = getProductExperience(product);

  const add = async () => {
    if (!hydrated || pending || addInFlight.current) return;
    if (!size) {
      setMessage("Choose an option before adding this demo piece.");
      return;
    }
    if (!productAvailable || !sizeIsAvailable(size)) {
      setMessage("That option is unavailable in this demo. Choose another option.");
      return;
    }
    addInFlight.current = true;
    setAdding(true);
    try {
      await addToCart(product, { size }, quantity);
      trackCommerceEvent("add_to_cart", {
        item_id: product.id,
        item_name: product.name,
        price: selectedVariant?.price ?? product.price,
        quantity,
        size,
        option_signature: selectedVariant?.optionSignature,
      });
      setMessage(`${product.name} was added to your demo Bag.`);
      setAdded(true);
    } catch {
      setMessage("This selection could not be added. Please try again.");
      return;
    } finally {
      addInFlight.current = false;
      setAdding(false);
    }

    if (addedTimer.current !== null) {
      window.clearTimeout(addedTimer.current);
    }

    addedTimer.current = window.setTimeout(() => {
      setAdded(false);
      addedTimer.current = null;
    }, 1800);
  };

  useEffect(
    () => () => {
      if (addedTimer.current !== null) {
        window.clearTimeout(addedTimer.current);
      }
    },
    [],
  );

  useEffect(() => {
    trackCommerceEvent("view_item", {
      item_id: product.id,
      item_name: product.name,
      category: product.categoryLabel,
      price: product.price,
    });
  }, [product.categoryLabel, product.id, product.name, product.price]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (expanded && !dialog.open) {
      dialog.showModal();
      dialogCloseRef.current?.focus();
    } else if (!expanded && dialog.open) {
      dialog.close();
    }
  }, [expanded]);

  const estimateDelivery = async () => {
    if (!/^[1-9][0-9]{5}$/u.test(postalCode)) {
      setDeliveryMessage("Enter a valid 6-digit Indian PIN code.");
      setDeliveryError(true);
      return;
    }
    setDeliveryBusy(true);
    setDeliveryMessage("");
    setDeliveryError(false);
    try {
      const estimate = await checkServiceability(postalCode, "razorpay");
      setDeliveryMessage(
        estimate.serviceable
          ? `Demo delivery estimate: approximately ${estimate.estimatedDays} days. No dispatch is created.`
          : "This PIN code is outside the current local serviceability simulation.",
      );
    } catch {
      setDeliveryMessage("Demo serviceability could not be checked. Try again.");
      setDeliveryError(true);
    } finally {
      setDeliveryBusy(false);
    }
  };

  const activeView = views[view] ?? views[0];
  const imageForView = activeView.image;
  const moveTabFocus = (
    event: KeyboardEvent<HTMLButtonElement>,
    currentId: (typeof productTabs)[number][0],
  ) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const current = productTabs.findIndex(([id]) => id === currentId);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? productTabs.length - 1
          : (current + (event.key === "ArrowRight" ? 1 : -1) + productTabs.length) %
            productTabs.length;
    const nextId = productTabs[next][0];
    setActiveTab(nextId);
    document.getElementById(`product-tab-${nextId}`)?.focus();
  };

  return (
    <section className="product-detail product-detail-stage" aria-label={product.name}>
      <div className="product-gallery" data-route-image>
        <div className="product-main-image">
          <img
            key={`backdrop-${imageForView}`}
            className="product-main-backdrop"
            src={imageForView}
            alt=""
            aria-hidden="true"
            decoding="async"
          />
          <img
            key={`model-${imageForView}`}
            className={`product-main-model model-full-frame ${activeView.detail ? "product-main-model--detail" : ""}`}
            src={imageForView}
            alt={`${product.name}, ${activeView.label}`}
            decoding="async"
          />
          <div className="product-image-index" aria-hidden="true">
            <span>{String(view + 1).padStart(2, "0")}</span>
            <i />
            <span>{String(views.length).padStart(2, "0")}</span>
          </div>
          <div className="product-image-caption">
            <span>{activeView.label}</span>
            <span>{product.occasions.join(" / ")}</span>
          </div>
          <button
            ref={expandTriggerRef}
            type="button"
            className="product-image-expand"
            aria-label={`Open a larger view of ${product.name}`}
            onClick={() => setExpanded(true)}
          >
            <Maximize2 aria-hidden="true" size={15} /> View full frame
          </button>
          {views.length > 1 && (
            <>
              <button
                type="button"
                className="gallery-arrow gallery-arrow-left"
                aria-label="Previous image"
                onClick={() =>
                  setView((current) => (current - 1 + views.length) % views.length)
                }
              >
                <ChevronLeft aria-hidden="true" />
              </button>
              <button
                type="button"
                className="gallery-arrow gallery-arrow-right"
                aria-label="Next image"
                onClick={() => setView((current) => (current + 1) % views.length)}
              >
                <ChevronRight aria-hidden="true" />
              </button>
            </>
          )}
        </div>
        <div className="gallery-thumbnails" aria-label="Product views" role="group">
          {views.map((item, index) => (
            <button
              key={`${item.label}-${item.image}`}
              type="button"
              aria-label={`Show ${item.label}`}
              aria-pressed={view === index}
              className={view === index ? "is-active" : ""}
              onClick={() => setView(index)}
            >
              <img
                className={`model-full-frame ${item.detail ? "is-detail" : ""}`}
                src={item.image}
                alt=""
                loading="lazy"
                decoding="async"
              />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
        <p className="sr-only" role="status" aria-live="polite">
          {activeView.label}, view {view + 1} of {views.length}.
        </p>
        <p className="gallery-note">
          One published source image and one Sharp-generated closer crop. No alternate angle is implied.
        </p>
      </div>

      <div className="product-information" data-route-reveal>
        <div className="product-edition">
          <span>Demo catalogue · Sunaar The Jeweller</span>
          <span>Piece {product.id.replace("sun-", "")}</span>
        </div>
        <div className="product-title-row">
          <div>
            <p className="eyebrow">{product.collectionName} / {product.categoryLabel}</p>
            <h1>{product.name}</h1>
          </div>
          <button
            className={`detail-wishlist ${saved ? "is-saved" : ""}`}
            type="button"
            onClick={() => {
              if (!saved) {
                trackCommerceEvent("add_to_wishlist", {
                  item_id: product.id,
                  item_name: product.name,
                });
              }
              void toggleWishlist(product, size ? { size } : undefined).catch(() => undefined);
            }}
            aria-label={saved ? "Remove from wishlist" : "Add to wishlist"}
            aria-pressed={saved}
            disabled={!hydrated || pending}
          >
            <Heart aria-hidden="true" fill={saved ? "currentColor" : "none"} />
          </button>
        </div>

        <div className="detail-price" aria-live="polite">
          <span>{formatINR(displayPrice)}</span>
          <small>Synthetic demo price · no real payment</small>
        </div>
        <p className="product-lead">{product.description}</p>
        <div className="product-signals" aria-label="Product highlights">
          <span>Metal · {product.metal}</span>
          <span>Purity · {product.purity}</span>
          <span>Certification · Showroom confirmation required</span>
        </div>

        <fieldset
          className={`variant-group variant-group--size ${
            !size && message.startsWith("Choose an option") ? "is-required" : ""
          }`}
          aria-invalid={!size && message.startsWith("Choose an option")}
          aria-describedby="product-purchase-message"
        >
          <legend>
            {product.sizes.length === 1 ? "Option" : "Size / length"} <Link href="/help#size-guide">Jewellery size guide</Link>
          </legend>
          <div className="detail-sizes">
            {product.sizes.map((option) => {
              const available = sizeIsAvailable(option);
              return (
                <button
                  key={option}
                  type="button"
                  aria-label={`${option}${available ? "" : " unavailable in this demo"}`}
                  aria-pressed={size === option}
                  className={size === option ? "is-selected" : ""}
                  disabled={!available}
                  onClick={() => {
                    setSize(option);
                    setQuantity(1);
                    setMessage("");
                  }}
                >
                  {option}
                </button>
              );
            })}
          </div>
          <p className="variant-availability" role="status" aria-live="polite">
            {!productAvailable
              ? "Demo availability · unavailable in this local simulation."
              : selectedVariant
                ? `Demo availability · ${size} is selected and available.`
                : "Demo availability · choose an enabled option."}
          </p>
        </fieldset>

        <div className={`purchase-row ${error || message ? "purchase-row--has-feedback" : ""}`}>
          <div className="quantity-stepper" aria-label="Quantity">
            <button
              type="button"
              aria-label="Decrease quantity"
              disabled={adding || pending || quantity === 1}
              onClick={() => setQuantity((value) => Math.max(1, value - 1))}
            >
              <Minus aria-hidden="true" size={16} />
            </button>
            <span aria-live="polite">{quantity}</span>
            <button
              type="button"
              aria-label="Increase quantity"
              disabled={adding || pending || quantity >= maxQuantity}
              onClick={() => setQuantity((value) => Math.min(maxQuantity, value + 1))}
            >
              <Plus aria-hidden="true" size={16} />
            </button>
          </div>
          <button
            className={`primary-button add-to-bag ${added ? "is-added" : ""}`}
            type="button"
            disabled={!hydrated || !productAvailable}
            aria-disabled={adding || pending || undefined}
            aria-busy={adding || undefined}
            onClick={() => {
              if (adding || pending) return;
              void add();
            }}
          >
            {!productAvailable ? (
              "Demo unavailable"
            ) : adding ? (
              "Adding to demo Bag…"
            ) : added ? (
              <>
                <Check aria-hidden="true" size={18} />
                Added to demo Bag
              </>
            ) : (
              <>
                <ShoppingBag aria-hidden="true" size={18} />
                Add to demo Bag
              </>
            )}
          </button>
          <p
            id="product-purchase-message"
            className="purchase-message"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            <span>{error || message}</span>
            {!error && message.endsWith("was added to your demo Bag.") && (
              <Link className="text-link" href="/cart">View demo Bag</Link>
            )}
          </p>
        </div>
        <div className="product-assurance">
          <span>
            <b>01</b>
            Synthetic specifications
          </span>
          <span>
            <b>02</b>
            Showroom confirmation
          </span>
          <span>
            <b>03</b>
            Server-confirmed demo Bag
          </span>
        </div>

        <div className="product-tabs" role="tablist" aria-label="Product information">
          {productTabs.map(([id, label]) => (
            <button
              key={id}
              id={`product-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              aria-controls="product-tab-panel"
              tabIndex={activeTab === id ? 0 : -1}
              onKeyDown={(event) => moveTabFocus(event, id)}
              onClick={() => setActiveTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <div
          id="product-tab-panel"
          className="product-tab-panel"
          role="tabpanel"
          aria-labelledby={`product-tab-${activeTab}`}
        >
          {activeTab === "story" && <p>{product.description}</p>}
          {activeTab === "details" && (
            <dl>
              <div>
                <dt>Product type</dt>
                <dd>{product.categoryLabel}</dd>
              </div>
              <div>
                <dt>Metal and purity</dt>
                <dd>{product.metal} · {product.purity}</dd>
              </div>
              <div>
                <dt>Stone</dt>
                <dd>{product.stoneType}</dd>
              </div>
              <div>
                <dt>Demo weights</dt>
                <dd>{product.grossWeightGrams} g gross · {product.netMetalWeightGrams} g net metal{product.stoneCarat ? ` · ${product.stoneCarat} ct stone` : ""}</dd>
              </div>
              <div>
                <dt>Specification status</dt>
                <dd>Synthetic demo · showroom confirmation required</dd>
              </div>
              <div>
                <dt>Care</dt>
                <dd>{product.careInstructions}</dd>
              </div>
            </dl>
          )}
          {activeTab === "delivery" && (
            <div className="delivery-copy">
              <p>Current demo configuration uses complimentary delivery. No real dispatch or shipment is created.</p>
              <p>Returns are a reversible local workflow only; no pickup, refund or exchange is promised.</p>
            </div>
          )}
        </div>

        <form
          className="delivery-estimator"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void estimateDelivery();
          }}
        >
          <div>
            <MapPin aria-hidden="true" size={17} />
            <span><strong>Demo serviceability</strong><small>Local simulation only</small></span>
          </div>
          <label>
            <span className="sr-only">Demo delivery PIN code</span>
            <input
              value={postalCode}
              inputMode="numeric"
              maxLength={6}
              pattern="[1-9][0-9]{5}"
              placeholder="6-digit PIN"
              aria-invalid={deliveryError || undefined}
              aria-describedby={deliveryMessage ? "demo-delivery-message" : undefined}
              onChange={(event) => {
                setPostalCode(event.target.value.replace(/\D/gu, "").slice(0, 6));
                setDeliveryMessage("");
                setDeliveryError(false);
              }}
            />
          </label>
          <button type="submit" disabled={!hydrated || deliveryBusy} aria-busy={deliveryBusy || undefined}>
            {deliveryBusy ? "Checking…" : "Check"}
          </button>
          {deliveryMessage && (
            <p
              id="demo-delivery-message"
              role={deliveryError ? "alert" : "status"}
              aria-live={deliveryError ? "assertive" : "polite"}
            >
              {deliveryMessage}
            </p>
          )}
        </form>
      </div>

      <section className="product-confidence" aria-labelledby="product-confidence-title">
        <div className="product-confidence__heading">
          <p className="eyebrow">Demo specification note</p>
          <h2 id="product-confidence-title">Know what needs showroom confirmation.</h2>
        </div>
        <dl>
          <div><dt>Demo options</dt><dd>{experience.referenceOption}</dd></div>
          <div><dt>How to choose</dt><dd>{experience.optionGuidance}</dd></div>
          <div><dt>Wearing note</dt><dd>{experience.wearingNote}</dd></div>
          <div><dt>Showroom note</dt><dd>{experience.showroomNote}</dd></div>
        </dl>
        <p className="product-confidence__note">
          Collection imagery is sourced from Sunaar&apos;s published v7 gallery. Detail images are same-source crops, not alternate angles.
        </p>
      </section>

      <dialog
        ref={dialogRef}
        className="product-lightbox"
        aria-label={`${product.name}, enlarged view`}
        onCancel={(event) => {
          event.preventDefault();
          setExpanded(false);
        }}
        onClose={() => {
          setExpanded(false);
          expandTriggerRef.current?.focus();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) setExpanded(false);
        }}
      >
        <button ref={dialogCloseRef} type="button" aria-label="Close enlarged view" onClick={() => setExpanded(false)}>
          <X aria-hidden="true" size={20} /> Close
        </button>
        <img className={activeView.detail ? "is-detail" : ""} src={imageForView} alt={`${product.name}, ${activeView.label}`} />
        <p>{activeView.label} / {product.metal} / {product.purity}</p>
      </dialog>
    </section>
  );
}
