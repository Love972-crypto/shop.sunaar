# Sunaar The Jeweller — Shop (commerce demo)

A full jewellery e-commerce demo for **Sunaar The Jeweller**: a cinematic customer storefront, a separate staff admin console, and a Fastify commerce API with MySQL persistence and a background worker. All products, prices, weights and stock are **synthetic demo data** — no real sale, payment, shipment or refund ever happens.

![Node](https://img.shields.io/badge/Node.js-22.23-339933?logo=nodedotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![vinext](https://img.shields.io/badge/vinext-Vite%208-646CFF?logo=vite&logoColor=white)
![Fastify](https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white)
![MySQL](https://img.shields.io/badge/MySQL-8.4-4479A1?logo=mysql&logoColor=white)
![Drizzle](https://img.shields.io/badge/Drizzle-ORM-C5F74F?logo=drizzle&logoColor=black)
![Zod](https://img.shields.io/badge/Zod-4-3E67B1?logo=zod&logoColor=white)
![Playwright](https://img.shields.io/badge/Playwright-E2E-2EAD33?logo=playwright&logoColor=white)

---

## What problem it solves / who uses it

Sunaar is a jewellery brand with several physical showrooms. This repository is a working technical demo of what its online shop could look like, end to end:

- **Shoppers** browse 8 collections and 62 pieces, choose options, add to a Bag or wishlist, and walk through a realistic checkout that ends in a mock order.
- **Staff** sign in to a separate admin console (password plus a 6-digit authenticator code) to manage catalogue, inventory, orders and returns — all simulated locally.
- **Developers** get a realistic reference architecture: the browser never decides prices or stock; a single API is the authority, with shared validated contracts, idempotent writes, an outbox for notifications and fail-closed payment/shipping switches.

The storefront started as a fork of an earlier fashion shop layout and keeps that visual system, with the catalogue replaced by jewellery. `DESIGN.md` records the visual rules and `UX-CONTRACT.md` records navigation, validation, accessibility and demo-safety rules.

## Features

### Storefront (repository root, port 3200)

| Feature | What it does |
| --- | --- |
| Brand prelude | A short logo-reveal video on the first direct visit to the home page in a browser session; shortened or skipped for reduced motion, small screens, data-saver or slow connections. |
| Cinematic home page | Autoplaying hero video (desktop and mobile versions), scroll-driven GSAP motion, category index and collection entrances. |
| Catalogue | `/shop`, `/collections/[slug]` and `/search` with filters, sort, result counts and a mega menu. |
| Predictive search | Suggestions while typing in the header search. |
| Product page | `/product/[slug]`: jewellery specs (type, metal, purity, stone, gross/net weight, certification status), option pickers, variant availability and related pieces. |
| Bag and wishlist | `/cart` and `/wishlist`, stored in a signed **server-side guest session** through the API, not in the browser. |
| Checkout | `/checkout`: address, PIN-code serviceability check, COD or Razorpay test option, a server-calculated quote, then a duplicate-safe mock order and `/order/success`. |
| Style quiz | A three-question quiz (mood, occasion, jewellery form) that sends the shopper to a matching collection or filtered search. |
| Showrooms | `/stores` and `/stores/[slug]`: seven showrooms with address, timings, phone and a map link. Refreshed from the published Sunaar site content every 15 minutes, with a checked-in fallback. |
| Sunaar assistant | Chat widget that talks to the separate Sunaar Bot service through `/api/sunaar/chat`, with timeouts and a WhatsApp fallback. |
| Story and Help | Brand story, size guide, care, demo delivery/returns, privacy and demo terms. |
| SEO | `robots.txt` and `sitemap.xml` routes; product metadata. Merchant `Offer` data stays off until `STOREFRONT_LAUNCH_READY=true`. |
| Catalogue fallback | If the API is down, catalogue pages render from the checked-in catalogue in `lib/catalog.ts`; purchase actions fail safely instead of faking stock. |

### Admin console (`apps/admin`, port 3201)

| Feature | What it does |
| --- | --- |
| Two-step sign-in | Work email and password, then a 6-digit TOTP code. Sessions expire after idle time; repeated failures lock the account. |
| Catalogue | Create and edit products, options, collections and media uploads; publish products. |
| Inventory | Synthetic stock levels, reservations and audited manual adjustments. |
| Orders | Mock payments, packing, shipment creation (simulated), pickup and tracking refresh, refunds. |
| Returns | Approve, receive, inspect (QC), refund or manual payout, and close returns. |
| Status page | `/status` shows API health and release identity. |

### Commerce API (`apps/api`, port 4200) and worker (health on port 4201)

| Feature | What it does |
| --- | --- |
| Single source of truth | Prices (integer paise), options, stock, Bag, wishlist, quotes, orders and all admin actions go through this API. Clients send only variant IDs and quantities. |
| Guest sessions | Signed cookies plus a CSRF header for every customer write. |
| Checkout | Serviceability check, quote with expiry, idempotent order creation, inventory reservation with expiry. |
| Payments | `mock` (default) or `razorpay_test` driver; Razorpay order/verify endpoints and a signed webhook. Live mode is blocked in this fork. |
| Shipping | `mock` (default) driver; a Shiprocket webhook endpoint exists, but real shipment creation is switched off. |
| Notifications | Transactional outbox delivered by the worker to `console`, `memory`, Mailpit or SMTP. |
| Worker jobs | Processes the outbox with retries, expires stale reservations, and cleans up expired sessions, idempotency keys and old webhook records. |
| Security | Helmet headers, CORS allowlist, rate limiting, scrypt password hashes, TOTP, encrypted admin TOTP and CSRF fields in MySQL, audit log, log redaction of cookies and auth headers. |
| Health | `/v1/health` and `/v1/ready` (release identity and database reachability). |

## How it works

```mermaid
flowchart LR
    C["Shopper browser"] --> SF["Storefront<br/>vinext :3200"]
    S["Staff browser"] --> AD["Admin console<br/>Next.js :3201"]
    SF -->|"server render:<br/>catalogue reads"| API["Commerce API<br/>Fastify :4200/v1"]
    C -->|"Bag, wishlist, checkout<br/>signed cookie + CSRF"| API
    AD -->|"admin session + CSRF"| API
    API --> REPO{"STORE_DRIVER"}
    REPO -->|"memory"| MEM["In-memory repository"]
    REPO -->|"mysql"| DB[("MySQL 8<br/>Drizzle schema")]
    API --> PAY["Payment adapter<br/>mock or Razorpay test"]
    API --> SHIP["Shipping adapter<br/>mock"]
    WK["Worker<br/>health :4201"] --> DB
    WK --> MAIL["Mailpit or SMTP"]
    SF -->|"/api/sunaar/chat and<br/>showroom refresh"| BOT["Sunaar Bot service<br/>separate repo"]
    SF -.->|"API unreachable"| FB["Checked-in catalogue<br/>and showroom snapshot"]
```

1. **The storefront renders pages on the server.** `lib/commerce-api.ts` asks the commerce API for products and collections. If the API cannot be reached, it falls back to the checked-in catalogue (`lib/catalog.ts`), so browsing still works.
2. **Shopping actions go straight from the browser to the API.** `lib/commerce-client.ts` works out the API address (on a local or LAN host it uses port 4200 on the same host; on a hosted preview it uses `/v1`, which returns `503 CATALOGUE_PREVIEW_ONLY`). The API creates a signed guest session cookie and expects a matching CSRF header on every write.
3. **Shared contracts keep everyone honest.** `packages/contracts` defines strict Zod schemas and path builders used by the storefront, admin and API, so request and response shapes cannot drift.
4. **The API stores data through a repository.** With `STORE_DRIVER=memory` everything lives in memory (great for development and tests). With `STORE_DRIVER=mysql` it uses the Drizzle schema in `packages/database` (39 tables: catalogue, carts, quotes, orders, inventory and reservations, payments, refunds, shipments, returns, roles and permissions, admin users and sessions, audit logs, outbox, idempotency keys, webhook events). Production refuses the memory driver.
5. **Checkout is server-authoritative.** The browser checks serviceability, asks for a quote (prices, shipping and totals are recalculated on the server), then creates the order with an idempotency key. Stock is reserved and the reservation expires if not completed. Payment state is mock (or Razorpay test).
6. **Side effects go through an outbox.** Order emails and similar messages are written to `outbox_messages` in the same transaction; the worker sends them later and retries on failure.
7. **Staff use the admin console**, which logs in with password + TOTP and then calls the `/v1/admin/*` endpoints for catalogue, inventory, orders, returns, audit and outbox.
8. **Showroom data and the chat assistant come from the separate Sunaar Bot service.** Showrooms refresh every 15 minutes, keep the last good copy on failure (retry after one minute), and fall back to the checked-in seven-showroom list.

### API endpoint groups

| Group | Paths (all under `/v1`) |
| --- | --- |
| Health | `health`, `ready` |
| Session | `session`, `sessions/guest` |
| Catalogue | `products`, `products/:slug`, `search`, `collections`, `collections/:slug`, `media/uploads/:fileName` |
| Bag and wishlist | `cart`, `cart/items`, `cart/items/:itemId`, `wishlist`, `wishlist/items`, `wishlist/items/:variantId` |
| Checkout and orders | `shipping/serviceability`, `checkout/quote`, `orders`, `orders/:orderNumber`, `.../cancel`, `.../returns`, `.../track` |
| Payments | `payments/razorpay/order`, `payments/razorpay/verify` |
| Webhooks | `webhooks/razorpay`, `webhooks/shiprocket` |
| Admin auth | `admin/auth/login`, `admin/auth/2fa/verify`, `admin/auth/session`, `admin/auth/logout` |
| Admin operations | `admin/products` (+ `publish`), `admin/media/uploads`, `admin/inventory` (+ `adjustments`), `admin/orders` (+ `shipment`, `reverse-shipment`, `refund`), `admin/shipments/:id/pickup`, `.../refresh-tracking`, `admin/returns` (+ `approve`, `receive`, `inspect`, `refund`, `manual-payout`, `close`), `admin/refunds/:id/resolve`, `admin/audit`, `admin/outbox` (+ `retry`) |
| Internal jobs | `internal/reservations/expire`, `internal/outbox/process` (protected by `INTERNAL_JOB_SECRET`) |

## Tech stack

| Layer | Technology |
| --- | --- |
| Storefront | React 19, Next.js 16 App Router API on **vinext 0.2** (Vite 8, React Server Components), Cloudflare Worker entry for local/preview builds |
| Motion and UI | GSAP 3 + ScrollTrigger, lucide-react icons, Tailwind CSS 4 + custom CSS |
| Admin | Next.js 16 (`next dev` / `next build`), React 19 |
| API | Fastify 5 with `@fastify/cookie`, `cors`, `helmet`, `rate-limit`; Nodemailer; sharp for media |
| Contracts | Zod 4 (`@sunaar/contracts`) |
| Database | MySQL 8.4, Drizzle ORM + Drizzle Kit, `mysql2` (`@sunaar/database`) |
| Local services | Docker Compose: MySQL and Mailpit |
| Tests | Node test runner + `tsx`, Playwright with axe-core accessibility checks |
| Hosting preview | Vercel (`build:vercel`) for the storefront catalogue only |
| Language | TypeScript 5.9, npm workspaces |

## Run it locally

### Prerequisites

- **Node.js 22.23.1 or newer within 22.x** (`.nvmrc` / `.node-version` pin 22.23.1) and **npm 10.9.8+** (below 11)
- Optional: Docker, for MySQL and Mailpit
- Optional: the separate Sunaar Bot service on port 4000, only if you want to test chat or live showroom refresh

### Quick start (in-memory, no database)

```bash
npm install                      # also runs postinstall patches for vinext
cp .env.example .env             # then replace every "replace-..." placeholder with your own local values
npm run dev:commerce             # storefront :3200, admin :3201, API :4200 together
```

Open:

| Surface | URL |
| --- | --- |
| Storefront | `http://localhost:3200` |
| Admin | `http://localhost:3201` (status page at `/status`) |
| API | `http://localhost:4200/v1` (health at `/v1/health`) |
| Worker health | `http://localhost:4201` (only when the worker is running) |

Run pieces separately with `npm run dev:storefront`, `npm run dev:admin`, `npm run dev:api` and `npm run dev:worker`.

### With MySQL and Mailpit

```bash
docker compose up -d mysql mailpit   # MySQL on 127.0.0.1:3307, Mailpit UI on :8025
# set STORE_DRIVER=mysql and DATABASE_URL in .env
npm run db:migrate                   # apply Drizzle migrations (up to 0007)
npm run db:seed                      # 8 collections, 62 products, 201 variants
npm run dev:commerce
```

### Useful scripts

| Command | What it does |
| --- | --- |
| `npm run build:all` | Build contracts, database, storefront, admin and API |
| `npm run build:vercel` | Next.js build of the storefront for Vercel |
| `npm run lint` | ESLint with zero warnings allowed |
| `npm run typecheck` | Type-check every workspace |
| `npm run audit:sunaar` | Fail if leftover apparel wording appears in source |
| `npm run db:generate` | Generate a new Drizzle migration |
| `npm run images:optimize` | Convert PNG image masters to optimised files with sharp |
| `npm run media:hero-autoplay` | Build hero videos (uses ffmpeg) |
| `npm run demo:offline` | Build a single-file offline HTML demo from the catalogue |
| `npm run verify:environment` | Check that all `.env.example` files agree |

## Configuration

The root `.env.example` is the master list; `apps/api/.env.example`, `apps/admin/.env.example` and `packages/database/.env.example` are exact subsets (checked by `npm run verify:environment`). Only names are shown here — set your own values and never commit a real `.env`.

| Variable | Meaning |
| --- | --- |
| `COMMERCE_API_URL` | Server-side API base (ends in `/v1`) used by the storefront. |
| `NEXT_PUBLIC_API_URL` | Browser API base; baked in at build time. |
| `SUNAAR_BOT_API_URL` | Sunaar Bot service origin for chat and showroom refresh. |
| `NEXT_PUBLIC_SITE_URL` | Exact public origin of the storefront (for metadata). |
| `NEXT_PUBLIC_MAIN_SITE_URL` | Link back to the main Sunaar website. |
| `STOREFRONT_LAUNCH_READY` | `false` keeps merchant Offer structured data off. |
| `NODE_ENV`, `SERVICE_VERSION`, `RELEASE_COMMIT`, `SUNAAR_BUILD_ID`, `DATABASE_MIGRATION_VERSION` | Release identity reported by health/readiness. |
| `LOG_LEVEL`, `HOST`, `PORT`, `GRACEFUL_SHUTDOWN_TIMEOUT_MS` | API process settings. |
| `STORE_DRIVER` | `memory` or `mysql`. |
| `DATABASE_URL`, `DATABASE_SSL`, `DATABASE_POOL_SIZE`, `SEED_INITIAL_STOCK` | MySQL connection and seed stock per variant. |
| `CORS_ORIGINS`, `MEDIA_ORIGIN`, `API_PUBLIC_ORIGIN` | Allowed browser origins and public URLs. |
| `MEDIA_UPLOAD_DIR`, `MEDIA_UPLOAD_MAX_BYTES` | Where admin uploads are stored and their size limit. |
| `COOKIE_SECRET`, `COOKIE_DOMAIN` | Cookie signing secret (32+ chars) and optional shared cookie domain. |
| `ADMIN_DATA_ENCRYPTION_KEY` | Key (32+ chars) for encrypting admin TOTP and CSRF fields in MySQL. |
| `ADMIN_BOOTSTRAP_EMAIL`, `ADMIN_BOOTSTRAP_PASSWORD`, `ADMIN_BOOTSTRAP_TOTP_SECRET` | First owner account created on start-up. |
| `PAYMENT_DRIVER`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | `mock` or `razorpay_test`, plus Razorpay test keys. |
| `SHIPPING_DRIVER`, `SHIPROCKET_TOKEN`, `SHIPROCKET_WEBHOOK_SECRET` | `mock` or `shiprocket`. |
| `SHIPPING_MODE`, `SHIPPING_THRESHOLD_PAISE`, `SHIPPING_FEE_PAISE` | `complimentary`, `threshold` or `showroom_pickup`, and fees. |
| `EMAIL_DRIVER`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | `console`, `memory`, `mailpit` or `smtp`. |
| `INTERNAL_JOB_SECRET` | Protects the `/v1/internal/*` job endpoints. |
| `CHECKOUT_ENABLED`, `SHIPMENT_CREATION_ENABLED` | Feature switches (shipment creation stays `false`). |
| `RESERVATION_MINUTES`, `QUOTE_MINUTES`, `SESSION_DAYS` | Expiry windows for stock holds, quotes and guest sessions. |
| `ADMIN_SESSION_HOURS`, `ADMIN_SESSION_IDLE_MINUTES`, `ADMIN_LOGIN_CHALLENGE_MINUTES`, `ADMIN_MAX_FAILED_ATTEMPTS`, `ADMIN_LOCK_MINUTES` | Admin session and lockout rules. |
| `OUTBOX_POLL_INTERVAL_MS`, `RESERVATION_POLL_INTERVAL_MS`, `CLEANUP_POLL_INTERVAL_MS`, `STALE_CLAIM_MINUTES`, `WORKER_BATCH_SIZE`, `OUTBOX_MAX_ATTEMPTS` | Worker timing and retry settings. |
| `WEBHOOK_RETENTION_DAYS`, `SESSION_RETENTION_DAYS` | How long old records are kept. |
| `WORKER_HEALTH_PORT` | Port of the worker's health server. |
| `SUNAAR_CLOSURE_SHUTDOWN_SECRET` | Verification-harness only; leave empty (production rejects it). |

See `docs/environment-contract.md` for the full rules (for example, Razorpay test mode requires real-looking test keys, and Shiprocket with shipment creation fails at start-up).

## Tests

| Command | What it covers |
| --- | --- |
| `npm run test:contracts` | Contract schemas and path builders |
| `npm run test:database` | Schema, seed plan and catalogue fixture |
| `npm run test:api` | Config, seed catalogue, auth security, worker runtime/process and API integration (in-memory) |
| `npm run test:mysql` | API against a real MySQL database |
| `npm run test:mailpit` | Email delivery through Mailpit |
| `npm run test:storefront` (or `npm test`) | Builds the storefront and checks server-rendered pages with the API unreachable |
| `npm run test:local-origin` | LAN origin handling, SEO, showroom resilience, variant selection |
| `npm run test:e2e` | Playwright suite in `tests/e2e`: commerce flow, accessibility (axe), device matrix, hero autoplay, motion, route integrity, admin status and auth |

`tests/legacy-shop-e2e` holds older tests from the original fashion shop, kept for history only. The `verify:*` and `evidence:*` scripts are a larger release-verification harness.

## Deploy

- **Storefront catalogue preview on Vercel:** `vercel.json` runs `npm ci` and `npm run build:vercel` (Next.js preset, `tsconfig.vercel.json`). Only the storefront is deployed; without a hosted API, browsing uses the checked-in catalogue and every purchase call returns `503 CATALOGUE_PREVIEW_ONLY`. `.vercelignore` keeps local env files, docs, tests and unused media out of the upload. Details: `docs/vercel-deployment.md`.
- **API, admin and worker** are not deployed by this repository. Build them with `npm run build:all`; start with `npm run start --workspace @sunaar/api` and `npm run worker --workspace @sunaar/api`.

## Folder map

```text
shop.sunaar/
├── app/                        Storefront routes (App Router conventions)
│   ├── page.tsx                Home page
│   ├── shop/, search/, collections/[slug]/, product/[slug]/   Catalogue
│   ├── cart/, wishlist/, checkout/, order/success/            Shopping flow
│   ├── stores/, stores/[slug]/ Showroom directory
│   ├── story/, help/           Brand story; size, care, policies
│   ├── api/sunaar/chat/        Allowlisted proxy to the Sunaar Bot assistant
│   ├── v1/[...path]/           Hosted-preview stub: always 503 CATALOGUE_PREVIEW_ONLY
│   ├── v1/media/uploads/       Same-origin proxy for API product images
│   └── robots.txt/, sitemap.xml/  SEO routes
├── components/                 Header, mega menu, hero, prelude, product views,
│                               cart, checkout, wishlist, quiz, assistant, footer
├── lib/
│   ├── catalog.ts              Checked-in fallback catalogue (8 collections)
│   ├── commerce-api.ts         Server-side API reads with fallback
│   ├── commerce-client.ts      Browser API calls (session, cart, checkout)
│   ├── store.tsx               React context for Bag and wishlist
│   ├── sunaar-site-content.ts  15-minute showroom refresh with fallback
│   └── sunaar-store-data.ts    Checked-in showroom list and WhatsApp link
├── apps/
│   ├── admin/                  Staff console (Next.js, port 3201)
│   └── api/                    Fastify API, repositories, adapters, worker, tests
├── packages/
│   ├── contracts/              Shared Zod schemas, OpenAPI names, API paths
│   └── database/               Drizzle MySQL schema, migrations, seed
├── tests/                      Storefront unit/render tests, Playwright e2e, legacy e2e
├── scripts/                    Postinstall patches, media builders, verification harness
├── docs/                       Architecture, environment contract, setup, deploy, provenance
├── public/                     Images, videos, logo, web manifest
├── worker/index.ts             Cloudflare Worker entry for the vinext build
├── offline-demo/               Template for the single-file offline demo
├── compose.yaml                Local MySQL and Mailpit
├── DESIGN.md, UX-CONTRACT.md   Visual and UX rules
└── vercel.json                 Vercel build settings
```

`db/`, `drizzle/` and `examples/d1/` at the root are leftovers from the starter template (an empty Cloudflare D1 setup) and are not used by the shop.

## Good to know

- **Create two git-ignored files before `npm run dev` or `npm run build`.** `vite.config.ts` imports `./.openai/hosting.json` and `./build/sites-vite-plugin.ts`, but both paths are in `.gitignore`. Add `.openai/hosting.json` with `{ "d1": null, "r2": null }` and a `build/sites-vite-plugin.ts` that exports a `sites()` Vite plugin (a no-op plugin is enough for local work). The Vercel build (`build:vercel`) does not need them.
- **Replace every `replace-...` placeholder** in your `.env`. Production start-up rejects placeholder secrets, mock drivers combined with live switches, and the in-memory store.
- **`npm install` patches vinext** inside `node_modules` (static streaming, video range requests, video MIME types, image-size limits). `npm run verify:vinext-runtime` checks the patches are applied.
- **Backend packages must be built first.** The `dev:api`, `dev:worker`, `dev:commerce`, `typecheck` and test scripts already run `build:backend-deps` for you.
- **The admin's API address is fixed at build time** through `NEXT_PUBLIC_API_URL`; rebuild after changing it.
- **The assistant and live showrooms need the separate Sunaar Bot service.** Without it, chat shows a WhatsApp fallback and showrooms use the checked-in list.
- **Nothing is real:** no live Razorpay Checkout, no shipment creation, no certification claims. Keep `STOREFRONT_LAUNCH_READY=false` until real inventory, fulfilment, payments and policies exist.
- **Use a fresh, isolated MySQL database** for this demo, not a production or shared one.
