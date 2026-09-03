import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  seedCatalogCollections,
  seedCatalogProducts,
  seedCatalogStock,
} from "../src/seed-catalog.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/;

const EXPECTED_COLLECTIONS = [
  "Turkish Treasure",
  "Swarna Mohini",
  "Luxe Gents",
  "Mangalam",
  "Bridal Edit",
  "Diamond Love",
  "Kundan Glory",
  "Daily Bling",
];

describe("catalogue API seed adapter", () => {
  it("maps all 62 published-v7 demo products and eight collections", () => {
    const variants = seedCatalogProducts.flatMap((product) => product.variants);

    assert.equal(seedCatalogProducts.length, 62);
    assert.equal(seedCatalogCollections.length, 8);
    assert.deepEqual(
      seedCatalogCollections.map((collection) => collection.name),
      EXPECTED_COLLECTIONS,
    );
    assert.equal(Object.keys(seedCatalogStock).length, variants.length);
    assert.equal(new Set(variants.map((variant) => variant.id)).size, variants.length);
    assert.equal(new Set(seedCatalogProducts.map((product) => product.image)).size, 62);
    assert.ok(seedCatalogProducts.every((product) => UUID_PATTERN.test(product.id)));
    assert.ok(variants.every((variant) => UUID_PATTERN.test(variant.id)));
    assert.ok(seedCatalogCollections.every((collection) => UUID_PATTERN.test(collection.id)));
    assert.ok(
      variants.every((variant) => {
        const stock = seedCatalogStock[variant.id];
        return Number.isInteger(stock) && stock >= 0;
      }),
    );
  });

  it("normalizes media and preserves deterministic jewellery specifications and options", () => {
    for (const product of seedCatalogProducts) {
      assert.ok(product.image.startsWith("http://localhost:3200/"));
      assert.ok(
        product.alternateImage === null ||
          product.alternateImage.startsWith("http://localhost:3200/"),
      );
      assert.equal(product.commerceMode, "demo");
      assert.equal(product.specifications.specificationStatus, "synthetic");
      assert.equal(
        product.specifications.certificationStatus,
        "showroom_confirmation_required",
      );
      assert.ok(
        product.variants.every(
          (variant) =>
            Number.isSafeInteger(variant.pricePaise) &&
            variant.compareAtPaise === null &&
            variant.optionValues.size === variant.size &&
            variant.optionSignature === `size=${encodeURIComponent(variant.size)}`,
        ),
      );
    }
    assert.ok(
      seedCatalogCollections.every((collection) =>
        collection.image.startsWith("http://localhost:3200/"),
      ),
    );

    const earrings = seedCatalogProducts.find(
      (product) => product.slug === "turkish-treasure-01-enamel-drop-earrings",
    );
    assert.ok(earrings);
    assert.equal(earrings.specifications.productType, "earring");
    assert.deepEqual(earrings.collectionSlugs, ["turkish-treasure"]);
    assert.equal(earrings.variants.length, 1);
    assert.equal(earrings.variants[0]?.size, "One Size");

    const ring = seedCatalogProducts.find(
      (product) => product.slug === "swarna-mohini-05-everyday-gold-ring-edit",
    );
    assert.ok(ring);
    assert.equal(ring.specifications.productType, "ring");
    assert.deepEqual(
      ring.variants.map((variant) => variant.size),
      ["10", "12", "14", "16", "18", "20", "22"],
    );
  });
});
