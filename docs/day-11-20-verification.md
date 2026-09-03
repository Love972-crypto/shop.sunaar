# SUNAAR Day 11–20 delivery ledger

## Closure rule

Each day is a gated increment. A day closes only after implementation, targeted
tests, cumulative regression, responsive browser inspection, console inspection,
build, typecheck, lint, and evidence are green. A reproducible regression is fixed
and retested before the next day begins.

## Delivery sequence

| Day | Scope | Status |
| --- | --- | --- |
| 11 | Storefront catalogue API handoff | Closed |
| 12 | Guest-session Bag and Wishlist | Closed |
| 13 | Server quote, order, payment and tracking checkout | Closed |
| 14 | Secure admin login, TOTP and session shell | Closed |
| 15 | Admin catalogue and media operations | Closed |
| 16 | Admin inventory operations | Closed |
| 17 | Admin order, fulfilment and payment operations | Closed |
| 18 | Admin returns, refunds, notifications and audit | Closed |
| 19 | Integrated responsive, accessibility and failure hardening | Pending |
| 20 | Clean-room glitch hunt and local release candidate | Pending |

## Day 11 — storefront catalogue API handoff

### Delivered

- Shop, Search, Collection and Product routes read catalogue data from the
  commerce API rather than the static browser catalogue.
- API product and collection contracts are adapted into the existing cinematic
  presentation model without changing the visual direction.
- Price, availability, product count, search results, collection membership,
  product detail and variant options now originate at the API boundary.
- The route keeps a bounded compatibility identity for Day 11 device-local Bag
  and Wishlist state; authoritative API product and variant identities are
  retained for the Day 12 handoff.
- API-unavailable routes render an intentional recovery state instead of a blank
  page or an unhandled browser error.
- Catalogue filter values and sorting are translated to the API contract.

### Defect closed

- **D11-001 / P1 — Quick Add line disappeared on Bag navigation.**
  - Reproduction: API-backed Shop stored a generated colour slug while the Day 10
    local Bag validator expected the frozen prototype colour identity.
  - Root cause: the public API intentionally exposes colour name/hex but not the
    former browser-only colour id.
  - Fix: a bounded Day 11 compatibility map retains the frozen browser identity
    while API/database product and variant ids remain available for Day 12.
  - Regression: the failed Quick Add test passed in isolation and in the full
    nine-test catalogue + commerce run.

### Gate evidence

- Catalogue/API targeted browser tests: **4/4 passed**.
- Catalogue plus existing commerce regression: **9/9 passed**.
- Storefront typecheck: passed.
- Browser-test typecheck: passed.
- Zero-warning lint: passed.
- Storefront production build: passed.
- Desktop route matrix: Shop, Search, Sarees collection and product detail passed
  with zero console warnings/errors.
- Mobile 390×844 collection inspection: no horizontal overflow; 10/10 Gen Z
  products rendered.
- Screenshots:
  - `docs/screenshots/day11-shop-api-desktop.png`
  - `docs/screenshots/day11-collection-api-mobile.png`

## Day 12 — guest-session Bag and Wishlist

### Delivered

- Bag and Wishlist now read and mutate the commerce API under a signed, HttpOnly
  guest-session bearer and readable double-submit CSRF cookie.
- Prices, stock flags, line totals, item counts and Bag subtotal are rendered from
  server responses; browser-injected product prices are no longer consumed.
- The former `sunaar:cart:v1` and `sunaar:wishlist:v1` values are accepted only
  as a one-time compatibility migration, removed after success and never written
  again.
- Product cards, product detail, header counts, Bag editing, Wishlist rendering,
  move-to-Wishlist and checkout review use API product/variant identities.
- Duplicate quick-adds merge on the server, size changes select a real variant,
  mutations synchronize across tabs through `BroadcastChannel`, and focus refresh
  recovers changes made while a tab was inactive.
- API unavailability produces an intentional retry state. A stale/corrupt CSRF
  cookie is rotated and one mutation retry is performed automatically.
- Local documentation and copy now describe guest-session persistence rather than
  claiming the Bag is stored on-device.

### Defects closed

- **D12-001 / P1 — loopback storefront could not call the API.**
  - Reproduction: a storefront opened at `http://127.0.0.1:3000` received no CORS
    permission from a default API configured only for `localhost`.
  - Root cause: the two valid local hostname forms were not both present in the
    canonical development origins.
  - Fix: root/API environment examples and API defaults now include localhost and
    127.0.0.1 for storefront and admin; an API config regression test freezes the
    four-origin development set.
- **D12-002 / P0 — API failed after a clean restart.**
  - Reproduction: restarting the memory API after Day 11 produced an invalid
    relative import from the database catalogue fixture's data URL.
  - Root cause: `lib/catalog.ts` gained a runtime re-export when the Day 11 model
    types were split; the deterministic seed loader intentionally supports a
    self-contained TypeScript fixture.
  - Fix: the catalogue fixture retains type-only imports; UI currency formatting
    imports from `catalog-model.ts`. The 48-product/660-variant deterministic loader
    and a real API restart are green.
- **D12-003 / P2 — React commerce provider failed zero-warning lint.**
  - Reproduction: the new provider synchronously entered its stateful initializer
    from an effect and wrapped the context object in memoization the compiler could
    not preserve.
  - Fix: initialization is scheduled as an external-system callback and the
    unnecessary context-object memoization was removed.

### Gate evidence

- Day 12 targeted browser tests: **5/5 passed**.
- Day 11 + Day 12 + commerce cumulative regression: **14/14 passed**.
- Complete memory/API security and commerce regression: **64/64 passed**.
- Deterministic database catalogue loader regression: **6/6 passed**.
- All-workspace typecheck: passed.
- Zero-warning lint: passed.
- Storefront, admin, contracts, database and API production builds: passed.
- API restart/readiness and `127.0.0.1:3000` credentialed CORS probe: passed.
- Desktop 1440×900 Bag inspection: server totals and guest-session assurance render.
- Mobile 390×844 Bag inspection: complete product editor and summary render with
  `scrollWidth === clientWidth` and no horizontal overflow.
- Screenshots:
  - `docs/screenshots/day12-bag-api-desktop.png`
  - `docs/screenshots/day12-bag-api-mobile.png`

## Day 13 — server quote, order, payment intent and tracking

### Delivered

- Checkout now verifies the delivery PIN through the shipping-provider boundary,
  obtains a signed server quote, and requires an explicit second confirmation
  before order creation.
- The browser submits only cart identity, address, payment method and quote token;
  product lines, prices, shipping and totals remain server-authoritative.
- Order creation uses a stable per-attempt idempotency key and retains the signed
  quote across a retry, protecting double-submit and lost-response recovery.
- Cash on delivery creates a confirmed local backend order, commits inventory,
  clears the server Bag and produces a durable order number.
- Razorpay selection creates only a mock provider order in the local environment.
  It never renders card, UPI or banking fields and clearly leaves payment pending.
- The success route reads both the authoritative order and tracking endpoints,
  displays order/payment/fulfilment status and permits an explicit refresh.
- `sessionStorage` retains only a safe order reference and status summary; customer
  email, phone and shipping address are not copied into browser storage.
- Unsupported local PIN codes stop at serviceability and never create a quote or
  order.

### Defect closed

- **D13-001 / P3 — cumulative checkout assertion rejected the new safe URL.**
  - Reproduction: the legacy commerce test required `/order/success` to end the URL,
    while the API checkout intentionally adds the non-sensitive public order number
    as `?order=SUN-…` for authoritative tracking reloads.
  - Root cause: the test froze the former sessionStorage-only demo route rather than
    the new server-order contract.
  - Fix: the assertion now validates the complete public order-number pattern. The
    failed journey passed targeted and the entire cumulative suite passed again.

### Gate evidence

- Day 13 targeted browser tests: **4/4 passed**.
- Failed cumulative journey retest: **1/1 passed**.
- Day 11–13 plus commerce cumulative regression: **18/18 passed**.
- Storefront and browser-test typechecks: passed.
- Zero-warning lint: passed.
- Storefront, admin, API and shared-package production builds: passed.
- Desktop 1440×900 reviewed-checkout inspection: serviceability, server total and
  idempotent confirmation render with no horizontal overflow.
- Mobile 390×844 success inspection: public order number and all three tracking
  states render with `scrollWidth === clientWidth`.
- Screenshots:
  - `docs/screenshots/day13-server-checkout-desktop.png`
  - `docs/screenshots/day13-order-tracking-mobile.png`

## Day 14 — secure admin authentication and session shell

### Delivered

- The separate admin application now enforces a real two-step owner sign-in:
  password credentials create a five-minute single-use challenge and the current
  six-digit TOTP opens the console.
- Authentication uses the API's signed HttpOnly session cookie plus its separate
  readable CSRF cookie. Passwords, bearer values, CSRF values and challenge tokens
  are never persisted to localStorage or sessionStorage by the admin application.
- Failed credentials, consumed/expired TOTP challenges, account lock and rate-limit
  states receive intentional user-safe messages without exposing provider or stack
  detail. A submitted password is removed from React state immediately.
- Secure logout submits the CSRF header, revokes the backend session, clears both
  cookies and returns to the authentication boundary. Replaying the former signed
  session cookie remains unauthorized.
- The authenticated overview exposes the active identity, owner role, permission
  count, idle/absolute expiry and four staged operations modules without direct
  database access.
- The admin API origin adapts local `localhost`/`127.0.0.1` configuration to the
  browser's LAN hostname, matching the storefront handoff behavior.
- Desktop, touch, tablet, landscape and reduced-motion authentication layouts share
  the same keyboard-accessible controls and remain free of horizontal overflow.

### Defects closed

- **D14-001 / P1 — authentication matrix exhausted the shared login limiter.**
  - Reproduction: an incorrectly forwarded Playwright project argument fanned the
    three mutation journeys across all 13 projects and produced rate-limit replies.
  - Root cause: authentication mutations shared one memory API and IP-level limiter.
  - Fix: mutation journeys execute once in the canonical Chrome project while the
    anonymous boundary and responsive overflow proof still run on every declared
    project. The direct Playwright command now receives its project arguments.
- **D14-002 / P3 — valid error copy collided with Next's route announcer.**
  - Reproduction: a generic `getByRole("alert")` matched both the product alert and
    Next's empty accessibility announcer.
  - Fix: regression assertions target the visible form alert while the announcer
    remains intact for navigation accessibility.
- **D14-003 / P3 — development instrumentation produced false security failures.**
  - Reproduction: Next development mode owns one internal sessionStorage entry and
    a 32px DevTools control, failing zero-storage and 44px product-control checks.
  - Fix: storage proof now forbids sensitive admin/auth keys and actual cookie,
    password or CSRF values; touch-target proof excludes only the framework-owned
    shadow-root instrumentation. Production UI controls retain the 44px gate.
- **D14-004 / P3 — full-page capture stitching distorted sticky admin evidence.**
  - Reproduction: the in-app browser's full-page stitching duplicated the sticky
    mobile header and clipped grid paint despite correct computed 375px boxes.
  - Fix: admin visual evidence uses exact viewport captures; computed client/scroll
    widths and the cross-browser overflow assertions remain the layout authority.

### Gate evidence

- Day 14 canonical authentication regression: **4/4 passed**.
- Cross-device authentication matrix: **16 passed, 36 intentionally skipped**;
  anonymous/responsive proof ran in all 13 projects and shared auth mutations once.
- Day 11–14 plus commerce cumulative regression: **22/22 passed**.
- Complete API security and commerce regression: **64/64 passed**.
- All-workspace typecheck: passed.
- Zero-warning lint: passed.
- Storefront, admin, API and shared-package production builds: passed.
- Desktop 1440×900 authenticated console: `scrollWidth === clientWidth`.
- Mobile 390×844 authenticated console: `scrollWidth === clientWidth`.
- Screenshots:
  - `docs/screenshots/day14-admin-signin-desktop.png`
  - `docs/screenshots/day14-admin-dashboard-desktop.png`
  - `docs/screenshots/day14-admin-dashboard-mobile.png`

## Day 15 — admin catalogue and media operations

### Delivered

- The authenticated console now opens a real catalogue workspace backed only by
  `GET /v1/admin/products`: 48 products, lifecycle counts, search by name/slug/SKU/
  category, status filtering and explicit API refresh.
- Each product has an operational editor for the fields the current backend truly
  supports: name, description and lifecycle status. Save requests include the admin
  CSRF token and create the existing immutable API audit record.
- Draft and archived products expose a separate publish confirmation. Publication
  uses the dedicated permissioned endpoint and customer product visibility changes
  immediately through the public catalogue API.
- Primary and alternate fashion assets render through the storefront media origin
  with garment-specific accessible descriptions. The selected product's complete
  variant/SKU/colour/price matrix is inspectable without inventing unsupported write
  controls.
- Product media upload, variant mutation and price mutation remain visibly read-only
  because the current API slice does not persist those writes; no fake upload or
  silently ignored admin action is presented.
- Desktop uses a two-pane product index/editor. Tablet and mobile stack the index and
  editor, scroll selected products into focus and preserve native input/select/textarea
  behavior with no horizontal overflow.

### Defects closed

- **D15-001 / P2 — product draft state was synchronized by a cascading effect.**
  - Reproduction: zero-warning lint rejected synchronous editor state writes inside
    the selected-product effect.
  - Fix: load, select and refresh transitions now initialize draft state explicitly;
    dirty/reset/confirm behavior is deterministic without the render cascade.
- **D15-002 / P3 — alternate media verification assumed one aspect ratio.**
  - Reproduction: Noor's primary asset is 960×1200 while its alternate fashion view
    is the valid 960×1501 source image.
  - Fix: regression evidence records each source's exact natural dimensions and the
    editor uses non-distorting `object-fit: cover` presentation.
- **D15-003 / P1 — catalogue PATCH inherited create-only defaults.**
  - Reproduction: `{name, description, status}` parsed into additional absent fields
    such as collections/occasions/badge, causing the route to reject a supported
    edit as `UNSUPPORTED_PRODUCT_FIELDS`.
  - Root cause: `UpdateProductRequestSchema` was a partial view of a schema whose
    fields retained create-time `.default(...)` behavior.
  - Fix: shared no-default write fields now derive a create schema with defaults and
    an independent strict optional PATCH schema. A contract regression proves omitted
    fields remain absent and unknown fields still fail.

### Gate evidence

- Day 15 canonical catalogue regression: **3/3 passed**.
- Cross-device catalogue matrix: **15 passed, 24 intentionally skipped**; responsive
  workspace proof ran in all 13 projects and shared mutations once.
- Shared contract regression: **14/14 passed**.
- Day 11–15 plus commerce cumulative regression: **25/25 passed**.
- Complete API security and commerce regression: **64/64 passed**.
- All-workspace typecheck: passed.
- Zero-warning lint: passed.
- Storefront, admin, API and shared-package production builds: passed.
- Desktop 1440×900 catalogue/media workspace: 48 API rows, healthy media and
  `scrollWidth === clientWidth`.
- Mobile 390×844 selected product editor: 333px editor inside a 375px client width,
  healthy primary/alternate media and no horizontal overflow.
- Screenshots:
  - `docs/screenshots/day15-catalogue-desktop.png`
  - `docs/screenshots/day15-catalogue-mobile.png`

## Day 16 — admin inventory operations

### Delivered

- The authenticated console now opens an Inventory workspace backed by the real
  catalogue and inventory APIs. All 660 size/colour variants are joined to their
  product, SKU, media, colour and size metadata without a second source of stock
  truth.
- On-hand, reserved, available and optimistic-lock version values remain distinct.
  Aggregate variant, on-hand, reserved and low/out counts are calculated from the
  live response; search and availability filters cover the full variant set.
- Stock changes are append-only movements rather than direct overwrites. Every
  mutation requires a non-zero integer delta, an operational reason, an optional
  reference/note, the admin CSRF token and the exact loaded `expectedVersion`.
- Client validation prevents a movement below active reservations. The API remains
  authoritative and rejects negative stock, stale versions, unknown variants and
  malformed fields.
- A successful movement immediately replaces the selected live snapshot and shows
  its immutable movement id. A stale concurrent write reloads the latest version,
  presents a visible conflict message and requires a human to review and retry.
- The real browser gate added one unit to Noor XS, proved the public storefront
  availability increased by one, then restored the same unit and proved the public
  value returned to its original quantity.
- Desktop uses a two-pane stock ledger and adjustment editor. Tablet, mobile and
  short landscape use an intentionally stacked control surface with no horizontal
  overflow and native keyboard/touch inputs.

### Defects closed

- **D16-001 / P2 — inventory workspace overflowed at tablet and short-landscape widths.**
  - Reproduction: 820×1180 WebKit and 844×390 Chromium measured 97px and 74px of
    horizontal overflow after the persistent admin sidebar reduced usable canvas
    width.
  - Root cause: the inventory hero metrics and two-pane ledger used viewport-only
    breakpoints instead of accounting for the 200px console navigation rail.
  - Fix: the inventory hero, metric strip, index and editor switch to their stacked
    operational layout at the 1100px admin-canvas breakpoint. Both failed devices
    passed targeted retest and the full matrix.
- **D16-002 / P3 — stale-conflict assertion collided with the route announcer.**
  - Reproduction: a generic alert query matched both the visible inventory conflict
    and Next's empty navigation announcer.
  - Fix: regression evidence targets the visible inventory message while preserving
    the framework announcer for assistive navigation.

### Gate evidence

- Day 16 canonical inventory regression: **3/3 passed**.
- Cross-device inventory matrix: **15 passed, 24 intentionally skipped**; the
  responsive workspace proof ran in all 13 projects and shared mutations once.
- Day 11–16 plus commerce cumulative regression: **28/28 passed**.
- Complete API security and commerce regression: **64/64 passed**.
- Reversible stock proof: public Noor XS availability **8 → 9 → 8** with audited
  version increments and CSRF-protected requests.
- All-workspace typecheck: passed.
- Zero-warning lint: passed.
- Storefront, admin, API and shared-package production builds: passed.
- Desktop 1440×900 Inventory workspace: 660 variants, zero console warnings/errors
  and `scrollWidth === clientWidth`.
- Mobile 390×844 Inventory workspace: stacked metrics and controls, zero console
  warnings/errors and `scrollWidth === clientWidth`.
- Screenshots:
  - `docs/screenshots/day16-inventory-desktop.png`
  - `docs/screenshots/day16-inventory-mobile.png`

## Day 17 — admin orders and fulfilment operations

### Delivered

- The authenticated console now opens a real Orders workspace backed by
  `GET /v1/admin/orders` and `GET /v1/admin/orders/:id`; customer, address,
  item, price, payment and state-history snapshots remain server-authoritative.
- Search covers public order number, customer identity, phone, PIN, product and
  SKU. Order-state filtering and total/open/ship-ready/in-motion counts derive
  from the complete API response rather than presentation-only fixtures.
- Outbound fulfilment is explicit and permissioned: shipment creation, pickup
  scheduling and tracking refresh send the admin CSRF token and render the
  provider AWB, label, tracking status and timestamps returned by the API.
- The workspace never invents unsupported cancellation/refund controls. It
  exposes only operations implemented by the current backend and presents
  provider/kill-switch/invalid-state failures as intentional recovery states.
- A real browser journey creates a customer COD order, then proves the unchanged
  order number, garment line, delivery address and `not required` payment state
  appear in the admin ledger.
- Desktop uses an indexed two-pane operations surface. Tablet, mobile, short
  landscape and reduced-motion projects use the same accessible controls with a
  stacked, overflow-free layout.

### Defects closed

- **D17-001 / P3 — active order-row click could hold the real-order proof open.**
  - Reproduction: after filtering to one order, the row was already selected and
    its authoritative detail was visible, but an unnecessary second click could
    remain in Playwright's stability wait during a development refresh.
  - Fix: the regression asserts the auto-selected row and detail directly. The
    real COD-to-admin proof now completes in 15.8 seconds.
- **D17-002 / P2 — one-process device matrix exhausted Windows browser workers.**
  - Reproduction: the first 12 device projects passed, then the shared service
    process exited before the final three projects started.
  - Root cause: browser/service process accumulation in the Windows harness, not
    an application assertion or viewport failure.
  - Fix: the final WebKit tablet, Chromium landscape and WebKit reduced-motion
    projects ran on a clean production-service batch and all passed. Day 20's
    verifier will preserve this batch boundary.
- **D17-003 / P2 — monolithic cross-day run reached the intentional login limiter.**
  - Reproduction: Day 14, 15, 16 and 17 together issue six valid/invalid login
    requests from one test IP inside one minute; the sixth correctly receives the
    production `5 requests/minute` response.
  - Fix: no security setting was weakened. Customer multi-tab and Day 17 real
    order proofs were rerun in isolated clean batches and passed; the cumulative
    verifier is required to reset services between admin batches.

### Gate evidence

- Day 17 canonical order regression: **3/3 passed**.
- Cross-device order matrix: **15 passed, 24 intentionally skipped**; responsive
  proof ran in all 13 projects and shared fulfilment/real-order mutations once.
- Final three resource-sensitive projects: **3/3 passed** on a clean production
  service batch (WebKit tablet, Chromium short landscape, WebKit reduced motion).
- Day 11–16 cumulative baseline: **28/28 passed**; Day 17 operations and real
  customer-order additions: **3/3 passed** in rate-limit-safe batches.
- Targeted two-tab Wishlist hydration retest: **1/1 passed**.
- Targeted real customer COD → admin ledger retest: **1/1 passed**.
- Complete API security and commerce regression: **64/64 passed**.
- Five failed-passwords → 15-minute account-lock regression remains green; the
  browser suite did not relax or bypass the production security boundary.
- All-workspace typecheck: passed.
- Zero-warning lint: passed.
- Storefront, admin, API and shared-package production builds: passed.
- Desktop, mobile, tablet, short-landscape and reduced-motion order workspaces
  passed automated horizontal-overflow and 44px touch-target assertions.

## Day 18 — admin returns, refunds, notifications and audit

### Delivered

- The authenticated console now opens a Returns workspace backed by the live
  returns, orders, immutable audit and durable notification-outbox APIs.
- Return search joins return number, order number, customer identity, product and
  SKU while state filters and action/in-motion/resolved counts stay derived from
  authoritative records.
- The visible operation is computed from backend state: request approval creates
  the reverse shipment, receive records atelier custody, item-level QC captures
  accepted quantity/condition/resolution, inspected prepaid returns use provider
  refund, inspected COD returns require a verified manual payout reference, and
  all-rejected inspections may close without inventory restock.
- Every mutation sends the signed-session CSRF token and requires explicit human
  confirmation. Idempotency keys are generated once at the refund/payout action
  boundary and never exposed as reusable presentation state.
- Item QC prevents accepted quantities outside the customer request, prevents a
  rejected line retaining accepted units and prevents zero-quantity refunds.
  Backend validation remains authoritative for every race and invalid state.
- Return evidence exposes reverse AWB/status, provider refund or manual payout
  reference and resellable-only restock state without displaying bearer secrets.
- Audit view renders request/resource identity plus bounded public metadata.
  Notification view renders topic, recipient, attempts and durable status, with
  explicit retry only for failed/dead-letter messages.
- An approval/provider split failure always reloads the return ledger because the
  approval transaction may have committed before reverse-provider creation failed.

### Defect closed

- **D18-001 / P3 — responsive audit assertion changed a contract identifier.**
  - Reproduction: the UI correctly rendered immutable action `return.receive`,
    while the first browser assertion expected the presentation string
    `return receive`.
  - Fix: the regression now preserves and checks the exact audit/outbox contract
    identifiers. Canonical suite passed 3/3 on immediate rerun.

### Gate evidence

- Day 18 canonical workflow/recovery regression: **3/3 passed**.
- Cross-device Day 18 matrix: **15 passed, 24 intentionally skipped**; responsive
  workflow/audit/outbox proof ran in all 13 projects and shared mutations once.
- Firefox desktop responsive proof: **1/1 passed** in its isolated Windows process.
- Day 17 + Day 18 cumulative admin operations slice: **6/6 passed**, including a
  real customer COD order followed by the mocked complete return-control surface.
- Complete API security/commerce/returns regression: **64/64 passed**; the existing
  backend suite covers provider refunds, COD manual payout, resellable restock,
  rejected close, reverse shipment, durable notifications and immutable audit.
- All-workspace typecheck: passed.
- Zero-warning lint: passed.
- Storefront, admin, API and shared-package production builds: passed.
- 320/390/412 mobile, 768/820 tablet, 844×390 landscape and reduced-motion return
  surfaces passed horizontal-overflow and 44px touch-target assertions.

## Day 19 — integrated accessibility and failure hardening

### Delivered

- One integrated admin regression opens Catalogue, Inventory, Orders and Returns
  using keyboard focus plus the real Enter key, then returns to Overview without
  horizontal overflow or browser-console failures on every declared device.
- Sign-in, authenticated Overview and Returns are scanned with axe against WCAG
  2 A/AA and 2.1 A/AA. Critical and serious violations are a hard failure on
  Chromium, Firefox and WebKit rather than a report-only result.
- System status now has deterministic browser proof for connected, HTTP 503 and
  2.5-second timeout states. Each state keeps an explicit recovery action and
  never leaves a blank screen.
- Returns has deterministic recovery proof for an unavailable API and an expired
  admin session. A 401 immediately returns to sign-in; a transport failure keeps
  a visible retry path without leaking session data.
- The shared overflow assertion now reports the first out-of-viewport elements,
  making future responsive regressions actionable instead of returning only a
  document width delta.

### Defects closed

- **D19-001 / P2 — small admin utility labels failed WCAG AA contrast.**
  - Reproduction: axe found Overview date, account role, security metadata,
    module state and Returns count/filter labels between 2.76:1 and 4.19:1.
  - Root cause: 8–10px labels inherited low-opacity decorative colours that did
    not meet the 4.5:1 threshold on the midnight console background.
  - Fix: operational metadata uses the readable ivory utility token, while gold,
    green and active-tab semantic colours retain specific overrides. All three
    browser engines pass with zero critical/serious findings.
- **D19-002 / P2 — admin toolbars overflowed the tablet/short-landscape canvas.**
  - Reproduction: WebKit 820×1180 exposed 6px and Chromium 844×390 exposed 21px
    horizontal overflow while a persistent 200px navigation rail was active.
  - Root cause: Catalogue, Inventory and Orders retained fixed minimum search and
    filter columns below 900px.
  - Fix: every operational toolbar uses fluid minmax columns below 900px; the
    isolated failed targets and the complete matrix passed on rerun.
- **D19-003 / P3 — Firefox locator press could time out after verified focus.**
  - Reproduction: Firefox focused Open Catalogue, then Playwright's locator-level
    press waited to resolve the same element again until the action timeout.
  - Fix: after the explicit focus assertion, the regression sends the actual page
    keyboard Enter event. This verifies user behaviour and passes every engine.
- **D19-004 / P3 — Inventory regression expected obsolete editorial copy.**
  - Reproduction: the implemented accessible heading is "Stock, without the
    guesswork." while the first integrated assertion used an earlier draft line.
  - Fix: the test now freezes the shipped heading and no longer misclassifies
    correct Inventory navigation as an application failure.

### Gate evidence

- Day 19 canonical accessibility/failure regression: **4/4 passed**.
- Cross-device/browser matrix: **18 passed, 34 intentionally skipped**; keyboard
  and overflow proof ran on all 13 projects, axe ran on all three browser engines,
  and deterministic failure injection ran once on Chrome.
- Non-Firefox device batch: **16 passed, 32 intentionally skipped**.
- Isolated Firefox batch: **2 passed, 2 intentionally skipped**.
- Day 15–19 cumulative admin regression: **16/16 passed**.
- Complete API security, commerce, fulfilment and returns regression: **64/64 passed**.
- All-workspace typecheck, zero-warning lint and storefront/admin/API production
  builds: passed.
- 320/390/412 mobile, 768/820 tablet, 844×390 landscape, 1366/1440/1920 desktop
  and reduced-motion projects have zero known reproducible Day 19 defects.
