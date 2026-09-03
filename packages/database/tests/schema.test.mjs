import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { ADMIN_PERMISSIONS, ADMIN_ROLES, ROLE_PERMISSIONS } from "@sunaar/contracts";

import { loadCatalogFixture } from "../src/catalog-fixture.ts";
import { createDatabase } from "../src/connection.ts";
import { schema } from "../src/schema.ts";
import { buildSeedPlan, deterministicId } from "../src/seed-plan.ts";

const migrationsUrl = new URL("../drizzle/", import.meta.url);

const readMigrations = async () => {
  const names = (await readdir(migrationsUrl))
    .filter((name) => /^\d+_.+\.sql$/u.test(name))
    .sort();
  return Promise.all(
    names.map(async (name) => ({ name, sql: await readFile(new URL(name, migrationsUrl), "utf8") })),
  );
};

const expectedTables = [
  "admin_sessions",
  "admin_user_roles",
  "admin_users",
  "audit_logs",
  "cart_items",
  "carts",
  "categories",
  "checkout_quotes",
  "collection_products",
  "collections",
  "customer_addresses",
  "customers",
  "guest_sessions",
  "idempotency_keys",
  "inventory",
  "inventory_movements",
  "inventory_reservations",
  "order_items",
  "order_status_history",
  "orders",
  "outbox_messages",
  "payments",
  "permissions",
  "product_media",
  "product_tags",
  "product_variants",
  "products",
  "refunds",
  "return_items",
  "returns",
  "role_permissions",
  "roles",
  "settings",
  "shipment_events",
  "shipments",
  "webhook_events",
  "wishlist_items",
  "wishlists",
];

test("schema exports every Day 1-10 persistence table", () => {
  assert.equal(Object.keys(schema).length, expectedTables.length);
  for (const tableName of expectedTables) {
    const camelName = tableName.replace(/_([a-z])/g, (_, char) => char.toUpperCase());
    assert.ok(schema[camelName], `missing schema export ${camelName}`);
  }
});

test("generated migration contains all tables and commerce constraints", async () => {
  const migrations = await readMigrations();
  const migration = migrations.map((entry) => entry.sql).join("\n");

  for (const tableName of expectedTables) {
    assert.ok(
      migration.includes(`CREATE TABLE \`${tableName}\``),
      `migration is missing table ${tableName}`,
    );
  }

  assert.match(migration, /product_variants_sku_unique/);
  assert.match(migration, /product_variants_option_unique/);
  assert.match(migration, /inventory_reserved_check/);
  assert.match(migration, /orders_total_check/);
  assert.match(migration, /order_items_total_check/);
  assert.match(migration, /webhook_events_provider_event_unique/);
  assert.match(migration, /idempotency_keys_scope_key_unique/);
  assert.match(migration, /admin_sessions_token_hash_unique/);
  assert.match(migration, /payments_order_unique/);
  assert.match(migration, /shipments_order_direction_unique/);
  assert.match(migration, /restocked_at/);
  assert.match(migration, /restock_requested/);
  assert.match(migration, /provider_idempotency_key/);
  assert.match(migration, /refunds_supersedes_unique/);
  assert.match(migration, /returns_request_fingerprint_unique/);
  assert.match(migration, /accepted_quantity/);
  assert.match(migration, /refunded_quantity/);
  assert.match(migration, /order_items_refunded_quantity_check/);
  assert.match(migration, /return_items_accepted_quantity_check/);
  assert.match(migration, /returns_refund_unique/);
  assert.match(migration, /returns_refund_id_refunds_id_fk/);
  assert.match(migration, /manual_payout_reference/);
  assert.match(migration, /manual_payout_idempotency_hash/);
  assert.match(migration, /payout_confirmed_at/);
  assert.match(migration, /returns_manual_payout_reference_unique/);
  assert.match(migration, /returns_manual_payout_idempotency_unique/);
  assert.match(migration, /legacy_unspecified/);
  assert.match(
    migration,
    /enum\('not_required','pending','authorized','captured','failed','partially_refunded','refunded'\)/,
  );
  assert.match(
    migration,
    /enum\('unfulfilled','reserved','picking','packed','shipped','delivered','cancelled','return_requested','return_in_transit','returned','rto'\)/,
  );
  assert.doesNotMatch(
    migrations.find((entry) => entry.name.startsWith("0001_"))?.sql ?? "",
    /enum\('not_required'.+DEFAULT 'created'/,
  );
  const paymentMigration = migrations.find((entry) => entry.name.startsWith("0001_"))?.sql ?? "";
  assert.ok(
    paymentMigration.indexOf("payments_order_unique") <
      paymentMigration.indexOf("DROP INDEX `payments_order_status_idx`"),
    "replacement payment order index must exist before the foreign-key backing index is dropped",
  );
  assert.match(migration, /FOREIGN KEY/);
  assert.doesNotMatch(
    migration,
    /timestamp\(3\).+ON UPDATE CURRENT_TIMESTAMP(?!\(3\))/,
    "fractional timestamp columns must retain precision in ON UPDATE clauses on MySQL 8.4",
  );

  const paiseColumns = [...migration.matchAll(/^\s*`[a-z_]*paise` ([^,\n]+)/gm)].map(
    (match) => match[1],
  );
  assert.ok(paiseColumns.length >= 20, "expected comprehensive money columns");
  assert.ok(
    paiseColumns.every((type) => type.startsWith("int unsigned")),
    "every money value must be an unsigned integer paise column",
  );
  assert.doesNotMatch(migration, /`[a-z_]*paise` (decimal|double|float)/i);
});

test("catalogue loader deterministically maps all 62 jewellery products and 8 collections", async () => {
  const fixture = await loadCatalogFixture();
  const expectedVariantCount = fixture.products.reduce(
    (count, product) => count + product.variants.length,
    0,
  );
  const plan = buildSeedPlan(fixture, 8);
  const secondPlan = buildSeedPlan(fixture, 8);

  assert.equal(fixture.products.length, 62);
  assert.equal(fixture.collections.length, 8);
  assert.equal(plan.products.length, 62);
  assert.equal(plan.variants.length, expectedVariantCount);
  assert.equal(plan.inventory.length, expectedVariantCount);
  assert.equal(plan.inventoryMovements.length, expectedVariantCount);
  assert.equal(plan.collections.length, fixture.collections.length);
  assert.deepEqual(plan, secondPlan, "seed plan must be repeatable");

  assert.equal(new Set(plan.products.map((row) => row.id)).size, 62);
  assert.equal(new Set(plan.products.map((row) => row.slug)).size, 62);
  assert.equal(new Set(plan.variants.map((row) => row.sku)).size, plan.variants.length);
  assert.equal(new Set(plan.variants.map((row) => row.id)).size, plan.variants.length);
  assert.ok(plan.variants.every((row) => row.compareAtPricePaise === null));
  assert.ok(plan.variants.every((row) => row.optionSignature && row.optionValues));
  assert.ok(plan.inventory.every((row) => row.onHand >= 0 && row.reserved === 0));
  assert.equal(plan.collectionProducts.length, 62);
});

const demoFixture = {
  products: [
    {
      id: "sun-test",
      slug: "test-demo-ring",
      name: "Test Demo Ring",
      category: "ring",
      categoryLabel: "Rings",
      collectionSlug: "daily-bling",
      collectionName: "Daily Bling",
      productType: "ring",
      metal: "Yellow Gold",
      purity: "18K",
      stoneType: "Diamond-tone stones",
      grossWeightGrams: 5.2,
      netMetalWeightGrams: 4.9,
      stoneCarat: 0.2,
      certificationStatus: "showroom_confirmation_required",
      specificationStatus: "synthetic",
      commerceMode: "demo",
      price: 59_990,
      pricePaise: 5_999_000,
      image: "/test.webp",
      sizes: ["10"],
      options: [{ name: "Size", values: ["10"] }],
      variants: [{
        id: "sun-test-v01",
        sku: "SUN-TEST-10",
        optionValues: { size: "10" },
        optionSignature: "size=10",
        size: "10",
        price: 59_990,
        inStock: false,
        availableQuantity: 0,
      }],
      occasions: ["Everyday"],
      tags: ["daily-bling"],
      careInstructions: "Keep dry and store separately.",
      description: "Synthetic demo jewellery fixture.",
    },
  ],
  collections: [{
    slug: "daily-bling",
    name: "Daily Bling",
    eyebrow: "Everyday jewellery",
    description: "Synthetic demo collection.",
    image: "/daily-bling.webp",
  }],
};

test("seed IDs and defaults are stable and safety-first", () => {
  assert.equal(
    deterministicId("product:sun-001"),
    deterministicId("product:sun-001"),
  );
  assert.notEqual(
    deterministicId("product:sun-001"),
    deterministicId("product:sun-002"),
  );

  const plan = buildSeedPlan(demoFixture, 0);
  const settings = Object.fromEntries(plan.settings.map((row) => [row.key, row.value]));
  assert.equal(settings["commerce.checkout.enabled"], false);
  assert.equal(settings["commerce.shipment_creation.enabled"], false);
  assert.equal(settings["commerce.shipping.mode"], "complimentary");
  assert.equal(settings["commerce.shipping.free_threshold_paise"], 0);
  assert.equal(settings["commerce.shipping.standard_fee_paise"], 0);
  assert.throws(() => buildSeedPlan(demoFixture, -1), /non-negative integer/);
});

test("database RBAC seed is derived exactly from the shared contract registry", () => {
  const plan = buildSeedPlan(demoFixture, 0);

  assert.deepEqual(plan.roles.map((row) => row.key), [...ADMIN_ROLES]);
  assert.deepEqual(plan.permissions.map((row) => row.key), [...ADMIN_PERMISSIONS]);

  const permissionById = new Map(plan.permissions.map((row) => [row.id, row.key]));
  const roleById = new Map(plan.roles.map((row) => [row.id, row.key]));
  const seeded = Object.fromEntries(ADMIN_ROLES.map((role) => [role, []]));
  for (const row of plan.rolePermissions) {
    const role = roleById.get(row.roleId);
    const permission = permissionById.get(row.permissionId);
    assert.ok(role, `unknown seeded role id ${row.roleId}`);
    assert.ok(permission, `unknown seeded permission id ${row.permissionId}`);
    seeded[role].push(permission);
  }
  for (const role of ADMIN_ROLES) {
    assert.deepEqual(seeded[role], [...ROLE_PERMISSIONS[role]]);
  }
});

test("connection helper rejects unsafe/non-MySQL configuration before opening a socket", () => {
  assert.throws(() => createDatabase("postgres://localhost/sunaar"), /mysql:\/\//);
  assert.throws(() => createDatabase("mysql://localhost"), /database name/);
});
