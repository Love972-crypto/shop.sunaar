# Sunaar The Jeweller — local jewellery commerce demo

An isolated jewellery-ecommerce fork of the current Shop Web working-tree snapshot. It preserves the established LUMIÈRE layout, typography, spacing, glass effects, components and motion while replacing the fashion catalogue with Sunaar The Jeweller's eight published-v7 collections.

The shopping information architecture is informed by leading jewellery houses: a category-first House Index, image-led collection entrances, a complete catalogue and clear showroom continuity. These additions remain inside the existing visual system; they are not a replacement theme.

This repository is a technical demo. Its 62 products, prices, weights, purity, options and stock are deterministic synthetic data. It does not create a real sale, payment, shipment, pickup, refund, delivery or certification claim.

## Local services

| Surface | URL | Purpose |
|---|---|---|
| Storefront | `http://localhost:3200` | Public jewellery catalogue and guest demo commerce |
| Admin | `http://localhost:3201` | Local catalogue, inventory, order and return simulation |
| Commerce API | `http://localhost:4200/v1` | Server-authoritative demo catalogue and commerce |
| Worker health | `http://localhost:4201` | Local notification/cleanup worker health |
| Existing Sunaar Bot | `http://localhost:4000` | Separately deployed assistant and published store snapshot |

```bash
npm install
npm run dev:commerce
```

Run the assistant service separately from its own Sunaar Bot repository when chat or live showroom refresh needs to be exercised. The storefront always retains the checked-in seven-store v7 fallback.

## Catalogue and commerce scope

- 8 collections and 62 unique published-v7 source images.
- Same-source Sharp full/detail crops; no fabricated alternate angles.
- Jewellery-native product specifications, generic option signatures, deterministic demo prices and stock.
- Guest Bag, wishlist, signed quote, duplicate-safe mock order, admin catalogue/inventory/orders/returns and demo notifications.
- Shipping modes: `complimentary`, `threshold`, or `showroom_pickup`; the checked-in default is complimentary demo delivery.
- `STOREFRONT_LAUNCH_READY=false`, no merchant `Offer` structured data, no live Razorpay Checkout and no production shipment creation.

The exact deployed Sunaar Bot logo/favicons are used across the storefront and admin. Media and source provenance live in [docs/provenance](docs/provenance).

For the eventual parent-site bridge, set `NEXT_PUBLIC_MAIN_SITE_URL=https://sunaarbystj.com` here and add a same-tab `Shop` link to `https://shop.sunaarbystj.com/` in the official site only after the subdomain is approved. Production-domain wiring and DNS remain outside this local demo.

## Verification

```bash
npm run lint
npm run audit:sunaar
npm run typecheck
npm run test:contracts
npm run test:database
npm run test:api
npm run test:storefront
npm run test:local-origin
npm run build:all
npx -p @google/design.md designmd lint DESIGN.md
```

`DESIGN.md` records the visual contract while the existing CSS variables remain the runtime source of truth. `UX-CONTRACT.md` records shared navigation, validation, resilience, accessibility and demo-safety behavior.

The source Shop Web's apparel-specific historical E2E fixtures are preserved under `tests/legacy-shop-e2e` for provenance only. The runnable `tests/e2e` suite contains Sunaar-native routes, products, generic options and demo-safety assertions.

## Architecture and safety

- Root application: customer storefront.
- `apps/admin`: separate staff console.
- `apps/api`: only authority for catalogue prices, stock, Bag, wishlist, quote, order and admin mutations.
- `packages/contracts`: strict shared API schemas.
- `packages/database`: MySQL/Drizzle persistence and deterministic seed.
- `app/api/sunaar/chat`: same-origin allowlisted assistant proxy; no callback or lead form.
- `lib/sunaar-site-content.ts`: 15-minute published-store refresh with last-known-good and checked-in fallback.

See [DESIGN.md](DESIGN.md), [UX-CONTRACT.md](UX-CONTRACT.md), [docs/day-01-10-architecture.md](docs/day-01-10-architecture.md) and [docs/local-commerce-setup.md](docs/local-commerce-setup.md).
