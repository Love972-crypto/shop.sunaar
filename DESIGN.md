---
version: alpha
name: "Sunaar The Jeweller"
description: "A cinematic jewellery house storefront that preserves the Shop Web editorial system while making every commerce claim visibly local and synthetic."
colors:
  ink: "#21171D"
  ivory: "#F7F2E9"
  paper: "#FCFAF6"
  wine: "#6B2F45"
  rose: "#D0A0A8"
  gold: "#B9975B"
  muted: "#71666B"
  night: "#0D080C"
typography:
  display:
    fontFamily: "Cormorant Garamond, Georgia, serif"
  sans:
    fontFamily: "Manrope, Arial, sans-serif"
rounded:
  DEFAULT: "0px"
  control: "0px"
  capsule: "999px"
spacing:
  header-height: "78px"
  control-min-height: "48px"
  page-max: "1600px"
  focus-offset: "3px"
components:
  brand-lockup: {}
  header: {}
  button: {}
  product-card: {}
  product-gallery: {}
  filter-sheet: {}
  dialog: {}
  admin-workspace: {}
---

# Sunaar The Jeweller Design System

## Overview

### Creative North Star

The visual world is a late-evening jewellery salon photographed through warm glass: ivory paper, wine lacquer, precise gold hairlines and large editorial type. The memorable signature is the golden thread—seen in hero motion, controlled reveals and fine borders—paired with authentic Sunaar imagery. It must feel like the same LUMIÈRE Shop Web composition, not a generic jewellery template.

### Product context and register

- **Audience and primary job:** India-based jewellery explorers comparing collections, types, scale and showroom options; local staff rehearsing catalogue and commerce workflows.
- **Target markets and evidence:** India, evidenced by INR formatting, Indian jewellery sizes, seven Indian showrooms and the `IN` address contract.
- **Locales and language:** English-only UI. Product names may retain published proper nouns. No automatic Hindi/Punjabi transliteration is introduced.
- **Usage scene:** cinematic discovery on phone and desktop; focused product/Bag tasks; dense but calm admin work.
- **Register:** hybrid. Home, story and collection openings lead with brand expression. Shop filters, product options, Bag, checkout, help and admin lead with familiar task clarity.
- **Memorable signature:** the continuously moving model-led jewellery hero (8-second generated desktop loop with the established 15-second mobile edit), golden-thread transitions and the numbered House Index used for fast category discovery.
- **Restraint:** purchase-adjacent surfaces use direct labels, stable geometry and explicit demo disclosures; no decorative motion may obscure price, options, errors or focus.
- **Anti-references:** marketplace grids, black-and-gold casino luxury, rounded SaaS dashboards, invented certification badges, fake discount urgency and fabricated jewellery angles.
- **Token ownership:** Model B. `app/globals.css` and `app/brand-prelude.css` are canonical shared runtime sources. `app/storefront-redesign.css` is a deliberately scoped catalogue-discovery layer and introduces no replacement token system. This file mirrors the accepted shared values. `premium-ui.json` maps routes and audit gates; `npx -p @google/design.md designmd lint DESIGN.md` guards structure.

### Commerce inspiration boundary

Major jewellery houses inform information architecture, not visual imitation. Tanishq contributes category-first discovery, collection worlds and showroom confidence; CaratLane contributes service clarity; Tiffany contributes restraint in collection merchandising. Talwarsons contributes only the desktop hero's model-led pacing, full-bleed restraint and compact bottom-centred campaign treatment; no competitor footage, jewellery, model, copy or brand asset is reused. The 21st.dev references contribute an image-led navigation model and progressive product reveal behavior. The LUMIÈRE/Sunaar palette, typography, hard-edge geometry, spacing, glass language and cinematic motion remain unchanged.

## Colors

`ink` and `ivory` form the primary accessible text/surface pair. `paper` provides the quiet raised reading surface. `wine` is the brand/action accent, `rose` supports editorial warmth, and `gold` is an expressive edge or thread—not body text on pale surfaces. `muted` is secondary text only where contrast remains sufficient. `night` anchors the prelude and dark cinematic stages.

The header switches atomically between ivory-on-image and ink-on-glass. Selection is wine with ivory text. Keyboard focus uses a 2px ink outline, 3px offset and ivory separation ring. Forced-colors and reduced-transparency modes must retain visible boundaries without depending on blur or gradients.

## Typography

Cormorant Garamond is the display face for headings and campaign statements; Manrope is the interface, body, numeric and control face. Display headings use compact line-height around `0.98` and slight negative tracking. Eyebrows use uppercase Manrope, semibold weight and generous tracking. Prices use Indian grouping and never use a decorative face when precision matters.

English fallback stacks are Georgia for display and Arial/sans-serif for interface text. Controls do not use italics. Long published product names wrap; navigation and compact metadata may truncate only when a full accessible name remains available.

## Layout

The desktop header is 78px with a three-column grid and content capped at 1600px. Editorial sections intentionally alternate full-bleed media with measured copy. On tall desktop viewports the opening film uses a restrained bottom-centred copy block, symmetric contrast scrims and one square gold final CTA; the mobile and short-landscape compositions retain their established geometry. The new House Index reuses the shared geometry and token vocabulary, then hands back to the existing signature-collection module instead of duplicating it. Shop/product/commerce routes preserve stable grid geometry while mobile filters become a focus-trapped sheet. Breakpoints follow implemented component evidence, notably 820px for the filter sheet, 800px for compact admin behavior and 700px for the mobile brand lockup.

Spacing is optical and editorial rather than a forced 4px/8px scale. Controls keep a minimum 48px action height. Safe-area insets are respected by fixed launchers, preludes and bottom actions. Image wrappers reserve geometry to avoid layout jumps.

## Elevation & Depth

Hierarchy comes first from tone, borders, scale and media—not generic card shadows. Glass surfaces use the implemented plum/ivory fallbacks, blur up to 18px and a fine gold/ivory edge. The shared cinematic shadow is `0 28px 80px rgba(15, 8, 12, 0.28)`. Static catalogue content stays mostly flat; deeper shadows are reserved for overlays, floating assistants and active editorial layers.

## Shapes

The default language is square and architectural: buttons, inputs, cards and panels use hard edges. Capsules are deliberate exceptions for small hero controls, status chips and circular icon actions. Dividers are one-pixel translucent lines. Lucide icons use restrained strokes and align optically with uppercase labels.

## Components

### Foundational visual states

Default, hover, focus-visible, pressed, selected, disabled, busy, success and error must remain distinguishable without motion alone. Hover shifts may be subtle; focus is never suppressed. Busy controls retain dimensions and disable duplicate submission. Errors use owned inline copy and `role="alert"`; success/state updates use polite live regions. The shared loading treatment is the implemented low-contrast sweep and must stop under reduced motion.

### Buttons and actions

Primary actions are ink-on-ivory or ivory-on-ink with a 48px minimum height. Wine is the hover/action accent. Text links use a fine underline and optional arrow shift. Purchase vocabulary is always `Add to demo Bag`, `Demo checkout`, `Demo COD` or `Razorpay test intent`. Destructive admin actions are separated and require owned confirmation UI.

### Navigation and data display

The fixed header preserves Shop Web geometry and uses the exact deployed Sunaar horizontal lockup. Desktop mega navigation and mobile menus expose the same information architecture. Breadcrumbs, tabs and result counts remain plain and predictable. Product cards retain editorial media interactions while product specifications and prices always show `Demo`/synthetic status.

### Forms and overlays

Inputs use explicit labels, visible focus, inline validation and app-owned recovery. Mobile filter and assistant dialogs trap focus, support Escape and restore focus to the opener. Overlays prevent background scroll. No lead/callback form is permitted. Checkout fields state that data stays inside the local demo stack.

### Iconography

Lucide React is the only interface icon family. Typical sizes are 13–19px with 1.4–1.6 stroke width. Icons support labels rather than replacing them for unfamiliar actions. Filled hearts are reserved for selected wishlist state.

### Motion

Motion is cinematic on brand routes and concise on product routes. Shared feedback transitions sit near 180–280ms; the prelude and hero use authored GSAP/video timelines. The desktop hero uses Sunaar campaign footage reframed from the clean model half of the supplied split-screen master, slowed to 15 seconds and stripped of audio; its promotional card half is not carried into the storefront. The campaign cut deliberately removes ambient particles, grain and the broad light sweep so the jewellery film remains the focal event; the golden thread stays as the single house signature. Motion must be seek-safe, interruptible and non-blocking. `prefers-reduced-motion` removes scrubbing, parallax and nonessential transforms while preserving content and controls.

### Content and data visualization

Voice is assured, specific and restrained. Authentic collection imagery may be described as authentic; all generated prices, weights, purity, options, availability, orders and returns are explicitly synthetic/demo. No comparison price, discount, certification guarantee, scarcity pressure or real-delivery promise is allowed. Admin data is formatted for quick scanning, with text alternatives for every status color.

## Do's and Don'ts

- **Do:** preserve the Shop Web component geometry and motion grammar when substituting Sunaar content.
- **Do:** use the exact official lockup and authentic published-v7 imagery with traceable provenance.
- **Do:** keep demo safety adjacent to every purchase decision and server-authoritative total.
- **Don't:** invent alternate jewellery angles, certification marks, discounts, stock urgency or live-payment language.
- **Don't:** introduce generic gradients, rounded card stacks, emoji icons, default blue SaaS controls or ornamental motion on task-critical admin screens.

## Reconcile drift

| Rule | Evidence | Verdict | Action |
|---|---|---|---|
| Runtime tokens own exact values | `app/globals.css` defines the mirrored root variables | MATCH | Keep CSS canonical and lint this mirror |
| Catalogue inspiration must not restyle the house | `app/storefront-redesign.css` is scoped to `.shop-home` and consumes existing tokens | MATCH | Reject global header/card/token overrides |
| Square architectural controls | Shared buttons and form fields use hard edges; some hero chips are pills | INTENTIONAL EXCEPTION | Capsules are scoped above |
| Product surfaces must be demo-safe | Product, Bag and checkout use explicit synthetic/no-payment copy | MATCH | Preserve in UI audits |
