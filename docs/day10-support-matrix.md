# Declared Day 10 support matrix

## Browser and viewport coverage

| Coverage class | Browser/device | Evidence boundary |
|---|---|---|
| Automated | Playwright bundled Chromium, Firefox and WebKit | Full declared route/state/device-project matrix; WebKit is not physical Safari proof |
| Automated, installed browser | System Chrome and Edge | Native BFCache restoration plus the configured desktop projects |
| Manual PC acceptance | Installed Chrome, Edge and Firefox | One frozen-candidate spot-check recorded by browser version, tester, date and evidence hash |
| Manual physical-device acceptance | Real iPhone Safari | Portrait/landscape, Safari address-bar/BFCache behaviour and VoiceOver; never inferred from emulation |

Declared automated viewport projects cover 320×568, 390×844, 412×915,
768×1024, 820×1180, 844×390, 1366×768, 1440×900, and 1920×1080.
The matrix also covers mouse, touch, keyboard-only, 200% zoom/reflow, reduced
motion, portrait/landscape, slow network, offline, and process restart where
the project is applicable.

Bundled Chromium, Firefox and WebKit automation prove the same hard-document
history/state journey but are not reported as native Safari BFCache proof.

## Offline boundary

- Offline coverage begins after a storefront page has loaded and hydrated. Device-local Bag and Wishlist interactions remain available on that page.
- An internal navigation attempt while offline stays on the usable current page and announces that reconnection is required.
- A cold offline visit or hard reload is outside the Day 1–10 contract because this release does not install a service worker or advertise PWA/offline-shell support.

- On mobile, an already-open navigation dialog closes before the offline notice is announced; the current hydrated page and device-local Bag/Wishlist state remain usable.

## Route coverage

- Storefront: homepage, shop, 11 collections, 48 products, search, wishlist, Bag, checkout, success, story, and help (68 variants).
- Admin: overview and status only for the written Day 1–10 boundary.
- API: every registered public, admin, webhook, and internal route must match the shared route/OpenAPI registry.

## Closure definition

Closure means zero known reproducible P0–P3 defects in this declared matrix. Physical iPhone acceptance remains explicitly user-observed evidence and is never inferred from emulation.

An automated full pass and manual acceptance are separate gates. Neither an
older LAN/browser screenshot nor a targeted development run qualifies the
frozen candidate unless its commit/build ID and evidence hash are recorded in
the release ledger.
