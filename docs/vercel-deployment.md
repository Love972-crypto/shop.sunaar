# Vercel storefront deployment

Repository: `Love972-crypto/shop.sunaar` (private).
Vercel project: `shop-sunaar`, under `lovepreet1com`.

The existing local Vinext commands remain unchanged. Vercel uses the Next.js
preset, Node 22, `npm ci` and `npm run build:vercel`. Its separate TypeScript
configuration excludes the local Sites/Vite adapters. No visual changes are
part of this deployment. `.vercelignore` excludes unused source media and local
credentials, but retains the current desktop/mobile videos, logo reveal, logo
PNG and hero poster. The two runtime PNGs are explicitly tracked for Git builds.

## Scope and safety

This deployment is a catalogue preview, not a live ecommerce launch. Keep
`STOREFRONT_LAUNCH_READY=false`. Prices and stock remain synthetic demo data.
The Fastify API, database, admin and job worker are not deployed with this
Next.js storefront. The local API remains on port 4200.

Without a configured hosted commerce API, the server uses the published static
catalogue and browser purchase requests receive an explicit 503
`CATALOGUE_PREVIEW_ONLY` response. No orders, payments or shipments are created.
Local/LAN browsing continues to use the existing local API configuration.

The existing Sunaar Bot frontend's public API tunnel was unreachable during
deployment. No dead tunnel is persisted here. Until `SUNAAR_BOT_API_URL` points
to a reachable service, the assistant uses its existing WhatsApp/error fallback
and the showroom directory retains the checked-in seven-store snapshot.

## Future backend connection

- `COMMERCE_API_URL`: reachable commerce API base, ending in `/v1` (server).
- `NEXT_PUBLIC_API_URL`: reachable browser commerce API base; configure its
  CORS/cookies for the storefront origin and rebuild after changing it.
- `SUNAAR_BOT_API_URL`: reachable bot API origin for chat and store refresh.
- `NEXT_PUBLIC_SITE_URL`: optional canonical override; otherwise the Vercel
  production hostname is used automatically.

Do not relax API production safeguards or use an ephemeral in-memory server
as a live order system. Custom `shop.sunaarbystj.com` DNS/domain cutover is a
separate action and has not been performed.

Validation: `npm run build:vercel`; `npx tsx --test tests/vercel-preview.test.ts
tests/local-network-origin.test.ts tests/site-seo.test.ts tests/sunaar-resilience.test.ts`.
