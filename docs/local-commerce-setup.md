# Local Sunaar commerce setup

This workspace is an isolated technical demo. Do not add live provider credentials or point it at the original Shop Web/Sunaar Bot database.

## Install and configure

```bash
npm install
node scripts/verify-environment-contract.mjs --contract-only
```

Copy `.env.example` to an untracked `.env` only when API or MySQL work needs it. Keep unique local placeholders for cookie, encryption and job secrets.

Recommended local mode:

```dotenv
HOST=0.0.0.0
PORT=4200
STORE_DRIVER=memory
CORS_ORIGINS=http://localhost:3200,http://127.0.0.1:3200,http://localhost:3201,http://127.0.0.1:3201
MEDIA_ORIGIN=http://localhost:3200
PAYMENT_DRIVER=mock
SHIPPING_DRIVER=mock
EMAIL_DRIVER=mailpit
CHECKOUT_ENABLED=true
SHIPMENT_CREATION_ENABLED=false
STOREFRONT_LAUNCH_READY=false
```

`CHECKOUT_ENABLED=true` enables only the signed demo quote/order simulation. It does not load Razorpay Checkout or capture money. Keep production shipment creation disabled.

## Run

```bash
npm run dev:commerce
```

Or run the three services separately with `npm run dev:storefront`, `npm run dev:admin` and `npm run dev:api`.

- Storefront: `http://localhost:3200`
- Admin: `http://localhost:3201`
- Admin status: `http://localhost:3201/status`
- Commerce API: `http://localhost:4200/v1`
- API health: `http://localhost:4200/v1/health`
- Worker health: `http://localhost:4201`
- Existing Sunaar Bot: `http://localhost:4000` (start separately only for assistant testing)

The storefront falls back to its checked-in seven-showroom snapshot if the bot is unavailable.

## Optional local services

```bash
docker compose up -d mysql mailpit
```

Mailpit is available at `http://localhost:8025`. For MySQL, use a fresh `sunaar_local` database, set `STORE_DRIVER=mysql`, then run:

```bash
npm run db:migrate
npm run db:seed
```

Migration `0007` and the deterministic seed create 8 collections, 62 synthetic demo products and 201 generic jewellery variants.

## Verify

```bash
npm run lint
npm run typecheck
npm run test:contracts
npm run test:database
npm run test:api
npm run test:storefront
npm run test:local-origin
npm run build:all
```

No live payment, production shipment, deployment or DNS action is part of this local handoff.
