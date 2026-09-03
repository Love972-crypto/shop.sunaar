# Sunaar local commerce architecture

## System boundary

The storefront is an isolated fork of the current Shop Web working-tree snapshot. The original Shop Web and Sunaar Bot repositories are inputs only and remain untouched.

| Surface | Local URL | Authority |
| --- | --- | --- |
| Storefront | `http://localhost:3200` | Customer-facing rendering and guest interactions |
| Admin | `http://localhost:3201` | Catalogue, inventory, order and return simulation |
| Commerce API | `http://localhost:4200/v1` | Price, stock, Bag, wishlist, quote, order and admin mutations |
| Worker | `http://localhost:4201` | Local outbox and expiry jobs |
| Existing Sunaar Bot | `http://localhost:4000` | Separate assistant/showroom source; never merged |

Shared validation lives in `packages/contracts`; MySQL/Drizzle persistence lives in `packages/database`.

## Catalogue contract

- 8 published-v7 collections and 62 unique source images.
- 62 deterministic synthetic demo products and 201 generic variants.
- Product fields: jewellery type, metal, purity, stone, gross/net metal weight, optional stone carat, certification status and `specificationStatus: "synthetic"`.
- Variant fields: stable SKU, `optionValues`, `optionSignature`, integer-paise price and deterministic stock.
- Full/detail images are same-source crops; no invented alternate angle.
- Cart and order lines retain immutable jewellery specification and generic-option snapshots.

## Authority and safety boundaries

- Browsers never access MySQL or provider secrets.
- The API recalculates price, shipping and stock from server data; clients submit variant IDs and quantities only.
- Guest Bag and wishlist state belongs to the signed API session, not a customer account.
- `STOREFRONT_LAUNCH_READY=false` suppresses merchant `Offer` structured data.
- Local checkout creates a signed demo quote and mock order only.
- Razorpay UI is limited to a test-intent label; Razorpay Checkout is not loaded.
- `SHIPMENT_CREATION_ENABLED=false`; admin fulfilment actions simulate local state only.
- No real certification, stock, payment, delivery, return or refund promise is generated.

## State model

```text
Order:       draft | payment_pending | confirmed | processing | completed | cancelled
Payment:     not_required | pending | authorized | captured | failed |
             partially_refunded | refunded
Fulfilment:  unfulfilled | reserved | picking | packed | shipped | delivered |
             cancelled | return_requested | return_in_transit | returned | rto
Return:      requested | approved | in_transit | received | inspected |
             refund_pending | refunded | closed
```

State transitions remain transactional, monotonic and idempotent even though this build uses mock provider state. Inventory uses versioned on-hand/reserved rows; order submission is duplicate-safe.

## Resilience

- Showrooms refresh from the published Sunaar source every 15 minutes.
- A failed refresh keeps the last-known-good snapshot and retries after one minute.
- The checked-in seven-showroom snapshot is always available.
- Assistant requests use a same-origin allowlisted proxy, a bounded timeout, retry UI and WhatsApp fallback; no callback or lead form exists.

## Persistence

Use a fresh `sunaar_local` MySQL database. Migration `0007` introduces native jewellery metadata and generic option snapshots. A few apparel-named columns remain repository-only compatibility bridges; they are absent from public contracts and UI.

Production credentials, live payment, live shipment, deployment and DNS cutover are outside this handoff.
