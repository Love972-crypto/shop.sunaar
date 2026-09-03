# @sunaar/database

MySQL 8/Drizzle persistence for the local Sunaar jewellery demo.

## Guarantees

- Integer-paise price, shipping, refund and total fields.
- Exactly 8 deterministic collections, 62 synthetic demo products and 201 generic jewellery variants in the canonical seed.
- Stable SKU, `optionValues` and `optionSignature` values with unique product/option pairs.
- Jewellery specification snapshots on cart and order lines.
- Versioned on-hand/reserved inventory and expiring reservations.
- Duplicate-safe payment, mock shipment, idempotency and webhook identifiers.
- RBAC-backed admin sessions, TOTP fields and audit logs.
- Production checkout and shipment kill switches seeded off.

## Local workflow

```text
npm run db:generate
npm run db:migrate
npm run db:seed
npm run test:database
```

Migration `0007` adds the jewellery metadata and generic-option snapshots. Use a fresh isolated `sunaar_local` database; do not point this demo at the original Shop Web or Sunaar Bot database.

The repository retains a few legacy column names only as internal migration bridges. Public contracts, API payloads, admin forms and cart/order snapshots are jewellery-native.
