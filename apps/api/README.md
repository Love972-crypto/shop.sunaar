# Sunaar commerce API

Fastify/TypeScript API for the local Sunaar jewellery storefront and its separate admin console. The checked-in configuration is a technical demo: it uses deterministic synthetic catalogue data, mock payment intent state and mock fulfilment state only.

## Local endpoints

- API: `http://localhost:4200/v1`
- Health: `http://localhost:4200/v1/health`
- Readiness: `http://localhost:4200/v1/ready`
- Worker health: `http://localhost:4201`

From the repository root, run `npm run dev:api`. The storefront and admin use signed guest/admin cookies under the `sunaar` namespace; customer and admin mutations additionally require their matching CSRF header.

## Demo catalogue and commerce

- 8 collections, 62 synthetic demo products and 201 generic jewellery variants.
- Server-authoritative integer-paise prices, options, stock and quote totals.
- Product metadata includes metal, purity, stone, weights, certification status, synthetic-specification status and generic option signatures.
- Guest Bag, wishlist, signed quote and duplicate-safe mock order flows.
- Shipping modes: `complimentary`, `threshold`, or `showroom_pickup`; the default is complimentary demo delivery.
- The local mock Razorpay intent never loads Razorpay Checkout or captures money.
- `SHIPMENT_CREATION_ENABLED=false` prevents production shipment creation; admin actions only simulate local state.

The production configuration fails closed if a mock payment/shipping driver is combined with a live operational switch. No card details pass through this API.

## Drivers and persistence

`STORE_DRIVER=memory` powers isolated local development and automated tests. `STORE_DRIVER=mysql` uses the Drizzle repository in `@sunaar/database` and migration `0007`. Production refuses the ephemeral memory driver.

Notifications use the transactional outbox. Local email can use console previews or Mailpit; no hosted SMTP account is needed for the demo. The worker expires reservations, retries outbox messages and clears expired session/idempotency records.

The existing Sunaar Bot remains a separate service on port `4000`; this API does not merge its RAG or admin stack.
