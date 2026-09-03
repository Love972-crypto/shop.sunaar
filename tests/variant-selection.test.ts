import assert from "node:assert/strict";
import test from "node:test";
import type { ProductVariant } from "../lib/catalog-model";
import { selectAvailableVariant } from "../lib/variant-selection";

const variants: ProductVariant[] = [
  {
    id: "ring-16",
    apiProductId: "product-1",
    sku: "SUN-RING-16",
    optionValues: { Size: "16", Finish: "High polish" },
    optionSignature: "finish=High polish|size=16",
    size: "16",
    price: 159_990,
    inStock: false,
  },
  {
    id: "ring-18",
    apiProductId: "product-1",
    sku: "SUN-RING-18",
    optionValues: { Size: "18", Finish: "High polish" },
    optionSignature: "finish=High polish|size=18",
    size: "18",
    price: 159_990,
    inStock: true,
  },
  {
    id: "ring-20",
    apiProductId: "product-1",
    sku: "SUN-RING-20",
    optionValues: { Size: "20", Finish: "Satin" },
    optionSignature: "finish=Satin|size=20",
    size: "20",
    price: 159_990,
    inStock: true,
  },
];

test("selects the exact available generic option combination", () => {
  assert.equal(
    selectAvailableVariant(variants, { Size: "18", Finish: "High polish" })?.id,
    "ring-18",
  );
});

test("never substitutes another variant for an unavailable selection", () => {
  assert.equal(selectAvailableVariant(variants, { Size: "16" }), undefined);
  assert.equal(selectAvailableVariant(variants, { Size: "22" }), undefined);
});

test("allows a partial selection while preserving every supplied constraint", () => {
  assert.equal(selectAvailableVariant(variants, { Finish: "High polish" })?.id, "ring-18");
  assert.equal(selectAvailableVariant(variants, { Finish: "Satin" })?.id, "ring-20");
});

test("uses the first available variant only when no choice was requested", () => {
  assert.equal(selectAvailableVariant(variants)?.id, "ring-18");
});
