# SUNAAR environment contract

The root `.env.example` is the canonical local configuration contract. App and
package examples contain exact subsets so a setting cannot quietly change when
the API, admin app, or database command is started independently.

Run the drift check from the repository root:

```bash
node scripts/verify-environment-contract.mjs
```

The final gate requires Node 22 LTS. During an example-file-only check (for
example, before switching the local Node installation), use:

```bash
node scripts/verify-environment-contract.mjs --contract-only
```

## Runtime identity and readiness

- `SERVICE_VERSION` identifies the application release.
- `RELEASE_COMMIT` is the exact source commit used for the process.
- `SUNAAR_BUILD_ID` is the SHA-256 candidate-source fingerprint. It distinguishes
  dirty/local candidates that share the same base commit and binds browser evidence
  to the exact bytes that were built.
- `DATABASE_MIGRATION_VERSION` is the migration version the release expects.
- `LOG_LEVEL` controls structured API logs; production secrets and auth headers
  must remain in the logger redaction list.
- `GRACEFUL_SHUTDOWN_TIMEOUT_MS` bounds shutdown while Fastify drains traffic
  and the MySQL pool closes.

### Closure-only process control

`SUNAAR_CLOSURE_SHUTDOWN_SECRET` is not an application credential or a public
API setting. It remains empty for normal development and deployment. The Day-10
verifier generates a fresh 32–256 character printable non-space ASCII secret for
one run and injects it only into verifier-owned compiled API and worker processes
bound to loopback.
It authenticates `POST /__sunaar/closure/shutdown` through the
`x-sunaar-closure-secret` header so Windows verification can prove an orderly
exit, provider/database-pool closure, and port release without force-killing a
process.

The closure secret is separate from `INTERNAL_JOB_SECRET`, must never be logged
or copied into evidence, and must never be configured in production. When it is
unset the closure route is absent; production startup rejects a configured
value. Emergency tree termination is cleanup only and fails the graceful-
shutdown proof rather than being reported as a pass.

The readiness payload reports these release fields together with database
reachability. A configured migration version is not proof that migrations ran;
the clean MySQL verification gate records that proof separately.

`NEXT_PUBLIC_SITE_URL` is the storefront's exact public origin. It keeps social
metadata deterministic without reading request headers, which lets browsers use
their native back/forward cache. Keep it on `http://localhost:3200` locally and
set the final HTTPS domain during the later controlled cutover.

`STOREFRONT_LAUNCH_READY` is `false` for every local and mock-provider build.
Only set it to `true` after the public HTTPS origin, real inventory, fulfilment,
checkout, legal policies, and customer support commitments are launch-ready. It
controls merchant `Offer` structured data; ordinary `Product` identity metadata
remains available without falsely advertising simulated prices or availability.

`NEXT_PUBLIC_API_URL` is the admin browser's absolute `/v1` API base. Next.js embeds
it during `next build`, so verification pins it at build time; changing only the
runtime process environment cannot redirect an already-built admin bundle.

## Cookies and subdomains

Leave `COOKIE_DOMAIN` empty on localhost. At a future controlled subdomain
cutover it may be set to the shared parent hostname (for example,
`.sunaar.in`). It accepts a hostname only—never a URL, port, or path. Guest and
admin session/CSRF cookie names remain separate.

## Fail-closed providers

- `PAYMENT_DRIVER=razorpay_test` requires an `rzp_test_` key plus non-placeholder
  key and webhook secrets.
- `PAYMENT_DRIVER=razorpay_live` requires an `rzp_live_` key plus non-placeholder
  key and webhook secrets.
- The Shiprocket HTTP adapter is outside Day 1–10. Therefore
  `SHIPPING_DRIVER=shiprocket` with `SHIPMENT_CREATION_ENABLED=true` fails during
  startup rather than returning a surprise runtime `501`.
- Local verification uses `SHIPPING_DRIVER=mock`, `PAYMENT_DRIVER=mock`, and
  Mailpit. No paid credential is needed.
