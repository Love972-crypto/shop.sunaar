# UX Contract

## Product context

- Audience: jewellery explorers and local demo administrators.
- Primary jobs: discover Sunaar collections; compare synthetic specifications; save and add options; rehearse quote/order/inventory/return flows; find a showroom; ask the existing Sunaar assistant.
- Target market: India.
- Active locale: English with `en-IN` number and currency behavior.
- Language policy: concise English; published collection/proper names remain unchanged; domain review is required before any commercial claim.
- Timezone/calendar: API timestamps are ISO 8601; admin renders local browser time. No delivery-date promise is made.
- Accessibility target: WCAG 2.2 AA.

## Business-context sources

| Domain / scope | Authoritative source | Source type | Reviewed date |
|---|---|---|---|
| Catalogue/specifications | `packages/contracts/src/catalogue.ts`, `packages/contracts/src/jewellery.ts` | API contract | 2026-08-27 |
| Published collection media | `docs/provenance/sunaar-v7-collection-gallery-provenance.json` | Source manifest | 2026-08-27 |
| Price, Bag, order, payment and return lifecycle | `packages/contracts/src/commerce.ts`, `apps/api/src/service.ts` | Contract/domain service | 2026-08-27 |
| Permission model | `packages/contracts/src/admin.ts`, `apps/api/src/auth.ts` | Permission contract | 2026-08-27 |
| Data lifecycle and authority | `docs/day-01-10-architecture.md` | Architecture record | 2026-08-27 |
| Launch/payment/shipment safety | `.env.example`, `apps/api/src/config.ts` | Runtime policy | 2026-08-27 |
| Showroom refresh/fallback | `lib/sunaar-site-content.ts` | Server adapter | 2026-08-27 |
| Demo disclosure language | `app/help/page.tsx` | Maintained product copy | 2026-08-27 |

## Visual contract

- Project contract: `DESIGN.md`.
- Ownership: existing runtime canonical.
- Runtime sources: `app/globals.css`, `app/brand-prelude.css`, the scoped `app/storefront-redesign.css` discovery module, and shared components.
- Mapping/audit: `premium-ui.json`.
- Drift gate: DESIGN lint, static anti-pattern scan and representative browser screenshots.
- Themes: one adaptive light/dark editorial system plus forced-colors and reduced-transparency fallbacks.
- Review policy: update CSS and `DESIGN.md` in the same changeset for shared visual decisions.

## Canonical UI Map

| Capability | Canonical owner | Source of truth | Allowed variants | Verification |
|---|---|---|---|---|
| Product list/filter | `FilterBar` + server catalogue query | URL query + API | desktop rail / mobile modal sheet | keyboard + route test |
| Product option | Product card/detail option controls | variant `optionValues`/`optionSignature` | size, length, One Size | contract + E2E; the sole enabled option auto-selects, multi-option pieces require an explicit choice |
| Bag/wishlist | `StoreProvider` | API guest session | add/update/remove/move | API + browser |
| Checkout | `CheckoutForm` | signed server quote | Demo COD / Razorpay test intent | API + E2E |
| Admin form | creation/catalogue workspaces | strict shared contract | create / edit / publish | typecheck + API |
| Confirmation | app-owned inline group/dialog | owning component | reversible / external-risk simulation | keyboard + E2E |
| Store directory | stores routes | 15-minute server cache | upstream / last-known-good / v7 fallback | unit + browser |

## Component behavior

| Component | Default | Hover | Focus | Active | Disabled | Busy | Error |
|---|---|---|---|---|---|---|---|
| Button | labelled, stable 48px geometry | wine/contrast shift | 2px outline + separation | pressed state | reduced opacity + reason in context | label changes, duplicate blocked | inline alert near owner |
| Icon button | accessible name required | subtle surface shift | same visible ring | pressed/selected via ARIA | unavailable action blocked | no geometry change | owning panel reports |
| Input/select | persistent label | border emphasis | visible outline/border | n/a | visually muted | form owns pending | inline, field-specific |
| Search | URL-committed submit | underline/border | visible ring | result route | n/a | result shell | recoverable catalogue message |
| Product list | ordered editorial grid | detail crop/controlled lift | links/actions visible | saved/selected ARIA | demo unavailable | skeleton/sweep | fallback or retry |

## Dataset navigation

- Admin tables: scrollable indexed lists with persistent selection and detail workspace.
- Exploratory lists: 16 products initially, deterministic client reveal thereafter.
- URL state: public search, collection, product type, occasion, metal, purity, stone, size, price, stock and sort are shareable query parameters.
- Page size: API supports up to 100; storefront requests the full 62-piece demo and reveals in 16-piece groups.
- States: loading reserves geometry; no-results suggests clearing filters; connection error offers retry/fallback without hiding the store directory.
- Back/scroll: normal browser restoration remains eligible; route filters are URL-owned.
- Selection: Bag/wishlist actions affect one variant; admin mutations remain one explicit record at a time.

## Flow ledger

| Operation | Trigger | Pending | Success destination | Success feedback | Failure recovery | Focus outcome | Source ref |
|---|---|---|---|---|---|---|---|
| Add to Bag | product option CTA | local `Adding to demo Bag…` busy state | same page | `Added to demo Bag` live status plus persistent `View demo Bag` link | retain option; inline retry message | stays on CTA | `lib/store.tsx` |
| Save wishlist | heart action | action disabled | same page | selected heart/ARIA | inline store error | stays on action | `lib/store.tsx` |
| Update Bag | quantity/option control | affected controls disabled | Bag | server total refresh | retain line and report error | control retained | `components/cart-view.tsx` |
| Demo checkout | submit details | duplicate blocked | order success | mock reference/status | stale quote refreshes; fields preserved | alert then invalid field | `components/checkout-form.tsx` |
| Create product | admin creation submit | form locked | review/publish step | audited draft notice | owned inline validation/retry | first invalid or status | `product-creation-workspace.tsx` |
| Publish product | explicit confirmation | action locked | selected product | demo-published notice | remains selected with error | returns to publish control | `catalogue-workspace.tsx` |
| Adjust inventory | admin submit | form locked | same record | movement and version refresh | conflict refresh/retry | returns to record | `inventory-workspace.tsx` |
| Mock return | staged admin actions | affected action locked | same return | state timeline update | server message + retry | action/status | `returns-workspace.tsx` |

## Navigation and responsive behavior

- Titles use `%s · Sunaar The Jeweller`; home uses the full house line.
- Unknown routes render a branded recovery page. Route errors offer retry and home navigation; permission failures stay inside admin.
- Header, mega menu, breadcrumbs and tabs preserve current route state; active state is visible and accessible.
- Product detail task order is summary → option/quantity → demo Bag action → secondary details/serviceability. Details open first because the lead already carries the editorial story.
- Demo availability never exposes low-count scarcity pressure. It identifies only selected/available, choose-an-option, or unavailable local-simulation state.
- On narrow product pages, floating quiz/assistant launchers yield while purchase feedback is present so the sticky action and recovery/Bag link remain unobscured and tappable.
- Home catalogue discovery uses a numbered six-category House Index, followed later by the existing four image-led entrances into the eight published collections. This is an information-architecture addition; it may not replace or duplicate the established house styling.
- The shop links back to `NEXT_PUBLIC_MAIN_SITE_URL`; the parent Sunaar site should later add a same-tab `Shop` link to `https://shop.sunaarbystj.com/`. No source-repository or DNS mutation is part of this local handoff.
- Desktop filter rail becomes a focus-trapped mobile dialog under 820px. Admin index/detail stacks under its compact breakpoint.
- Dense tables become labelled rows/cards; critical values are never available only by hover.
- Focus is restored to launchers after dialogs/sheets. Fixed header offsets are respected by target sections.

## Overlays and feedback

- Dialog primitive: native `dialog` with explicit label, Escape support, background scroll lock and opener focus restoration.
- Destructive levels: reversible local simulation may use inline confirmation; irreversible/external actions are disabled in this fork.
- Status feedback: inline/live-region messages owned by the current workspace; no detached toast system.
- Banners: persistent demo disclosure on purchase surfaces; store fallback status appears only when not upstream.
- Unsaved changes: app-owned confirm UI; drafts remain until saved/reset or explicitly discarded.
- Layer order: brand prelude > dialog/sheet > header/mega menu > launchers > route content.

## Async and resilience

- Mutations are pessimistic and server-authoritative.
- Order/product creation requires idempotency keys; duplicate submission is blocked client-side and replay-safe server-side.
- Guest state is API/session-backed and refreshed across tabs via `BroadcastChannel`.
- Catalogue has a checked-in 62-product visual fallback. Store details use upstream → last-known-good → v7 fallback. Writes never queue offline.
- Assistant proxy timeout is 30 seconds; UI retains the failed question for one-click retry and provides WhatsApp fallback.
- Store refresh is 15 minutes with a one-minute failure backoff.
- Session expiry returns admin to re-authentication without pretending the mutation succeeded.
- Stale cart/quote/version conflicts refresh authoritative state and preserve recoverable input.

## Validation

- Shared Zod contracts validate every API boundary; server recalculates price, stock and totals.
- Client validation occurs on submit and clears as the user edits; API field errors remain authoritative.
- Errors are inline and announced. The first invalid checkout field receives focus.
- Payment secrets, provider credentials and session hashes are never exposed to public UI.
- Forms use app-owned validation/`noValidate` where implemented, prevent duplicates and preserve fields after recoverable failure.

## Permission and clipboard

- Admin modules are hidden or disabled according to shared permissions; direct unauthorized requests receive 401/403.
- No secret-copy control exists. Order/reference copying must never place credentials or full sensitive data in success text.
- Disabled states include adjacent explanatory text rather than tooltip-only reasons.

## Migration status

- Ledger: `premium-ui.json` and provenance manifests.
- Canonical primitives: Shop Web-derived shared header, filter, product, commerce and admin workspace components.
- Compatibility-only persistence aliases are confined below public contracts and documented in the audit manifest.
- Removal gate: legacy persistence bridges may be removed only after MySQL migration/backfill and repository tests pass.

## Verification

- Static: lint, full typecheck, contract/database/API/storefront/admin tests, build-all, DESIGN lint and anti-pattern searches.
- Browser matrix: desktop, phone, tablet and short landscape; Chromium/Firefox/WebKit where automated.
- Accessibility: keyboard-only, visible focus, landmark/name audit, axe, reduced motion, forced colors and error/live-region behavior.
- Visual comparison: Shop Web screenshots with brand/media regions intentionally masked.
- Failure evidence: offline API, assistant timeout, store refresh failure, stale quote and admin version conflict.
- Domain review: confirm all real commercial, certification, delivery and return copy before any launch-ready flag can change.
