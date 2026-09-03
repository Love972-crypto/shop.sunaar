import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  ADMIN_PERMISSIONS,
  ADMIN_ROLES,
  API_ROUTE_SIGNATURES,
  API_PATHS,
  AddCartItemRequestSchema,
  AddressInputSchema,
  AdminAuditLogSchema,
  AdminCreateProductRequestSchema,
  AdminCloseReturnRequestSchema,
  AdminConfirmManualReturnPayoutRequestSchema,
  AdminInspectReturnRequestSchema,
  AdminRefundReturnRequestSchema,
  AdminResolveRefundRequestSchema,
  CheckoutQuoteRequestSchema,
  CreateOrderRequestSchema,
  MoneyPaiseSchema,
  OPENAPI_COMPONENT_SCHEMAS,
  OPENAPI_ENDPOINTS,
  OrderStatusSchema,
  PaymentStatusSchema,
  QuantitySchema,
  RazorpayWebhookSchema,
  ROLE_PERMISSIONS,
  ShippingServiceabilityRequestSchema,
  SizeCodeSchema,
  UpdateProductRequestSchema,
  apiPathBuilders,
} from "../dist/index.js";

const CART_ID = "1bba3c1e-5e6e-4a43-88b7-faca30b7c539";
const VARIANT_ID = "9e957b5d-5f45-45e9-90a4-40573164ec4b";

const validAddress = {
  fullName: "Aarohi Singh",
  line1: "21, Rose Garden Road",
  line2: "Sector 17",
  city: "Chandigarh",
  state: "Chandigarh",
  postalCode: "160017",
  country: "IN",
  phone: "+919876543210",
};

test("money accepts integer paise and rejects floats, negatives, and unsafe values", () => {
  assert.equal(MoneyPaiseSchema.parse(0), 0);
  assert.equal(MoneyPaiseSchema.parse(2_490_00), 2_490_00);
  assert.equal(MoneyPaiseSchema.safeParse(-1).success, false);
  assert.equal(MoneyPaiseSchema.safeParse(2490.5).success, false);
  assert.equal(
    MoneyPaiseSchema.safeParse(Number.MAX_SAFE_INTEGER + 1).success,
    false,
  );
  assert.equal(MoneyPaiseSchema.safeParse("249000").success, false);
});

test("jewellery sizes, lengths and customer quantities remain within catalogue rules", () => {
  for (const size of [
    "10",
    "12",
    "14",
    "16",
    "18",
    "20",
    "22",
    "2.2",
    "2.4",
    "2.6",
    "2.8",
    "6.5 in",
    "7 in",
    "7.5 in",
    "16 in",
    "18 in",
    "20 in",
    "22 in",
    "One Size",
  ]) {
    assert.equal(SizeCodeSchema.safeParse(size).success, true);
  }
  assert.equal(SizeCodeSchema.safeParse("XS").success, false);
  assert.equal(SizeCodeSchema.safeParse("32").success, false);

  assert.equal(QuantitySchema.parse(1), 1);
  assert.equal(QuantitySchema.parse(10), 10);
  for (const quantity of [0, 11, 1.5, "2"]) {
    assert.equal(QuantitySchema.safeParse(quantity).success, false);
  }
});

test("Indian checkout address requires a valid PIN and mobile number", () => {
  assert.deepEqual(AddressInputSchema.parse(validAddress), validAddress);
  assert.equal(
    AddressInputSchema.safeParse({ ...validAddress, postalCode: "012345" }).success,
    false,
  );
  assert.equal(
    AddressInputSchema.safeParse({ ...validAddress, postalCode: "16001" }).success,
    false,
  );
  assert.equal(
    AddressInputSchema.safeParse({ ...validAddress, phone: "+911234567890" }).success,
    false,
  );
  assert.equal(
    AddressInputSchema.safeParse({ ...validAddress, country: "US" }).success,
    false,
  );
  assert.equal(
    AddressInputSchema.safeParse({ ...validAddress, landmark: "Ignored landmark" }).success,
    false,
    "landmark is rejected until immutable address snapshots persist it",
  );
});

test("Day 1-10 quote accepts standard shipping only and rejects unsupported fields", () => {
  const request = { cartId: CART_ID, shippingAddress: validAddress };
  assert.deepEqual(CheckoutQuoteRequestSchema.parse(request), {
    ...request,
    shippingMethod: "standard",
  });
  assert.equal(
    CheckoutQuoteRequestSchema.safeParse({ ...request, shippingMethod: "express" }).success,
    false,
  );
  assert.equal(
    CheckoutQuoteRequestSchema.safeParse({ ...request, couponCode: "LIGHT10" }).success,
    false,
  );
  assert.deepEqual(
    ShippingServiceabilityRequestSchema.parse({ postalCode: "160017" }),
    { postalCode: "160017", cod: false, weightKg: 0.5 },
  );
  assert.equal(
    ShippingServiceabilityRequestSchema.safeParse({ deliveryPostalCode: "160017" }).success,
    false,
  );
});

test("order and payment state contracts reject invented states", () => {
  for (const status of [
    "draft",
    "payment_pending",
    "confirmed",
    "processing",
    "completed",
    "cancelled",
  ]) {
    assert.equal(OrderStatusSchema.safeParse(status).success, true);
  }
  assert.equal(OrderStatusSchema.safeParse("paid").success, false);
  assert.equal(OrderStatusSchema.safeParse("shipped").success, false);
  assert.equal(PaymentStatusSchema.safeParse("captured").success, true);
  assert.equal(PaymentStatusSchema.safeParse("successful").success, false);
});

test("customer order creation has no client-authoritative prices or line items", () => {
  const validRequest = {
    cartId: CART_ID,
    quoteToken: "quote.YWJjZGVmZ2hpamtsbW5vcA.signature",
    customerEmail: "aarohi@example.com",
    shippingAddress: validAddress,
    paymentMethod: "razorpay",
    termsAccepted: true,
  };

  const parsed = CreateOrderRequestSchema.parse(validRequest);
  assert.equal(Object.hasOwn(parsed, "totalPaise"), false);
  assert.equal(Object.hasOwn(parsed, "items"), false);

  for (const injected of [
    { totalPaise: 1 },
    { subtotalPaise: 1 },
    { shippingPaise: 0 },
    { items: [{ variantId: VARIANT_ID, quantity: 1, pricePaise: 1 }] },
    { pricePaise: 1 },
  ]) {
    assert.equal(
      CreateOrderRequestSchema.safeParse({ ...validRequest, ...injected }).success,
      false,
    );
  }
});

test("cart add request rejects injected price and accepts only variant plus quantity", () => {
  assert.deepEqual(AddCartItemRequestSchema.parse({
    variantId: VARIANT_ID,
    quantity: 2,
  }), {
    variantId: VARIANT_ID,
    quantity: 2,
  });
  assert.equal(
    AddCartItemRequestSchema.safeParse({
      variantId: VARIANT_ID,
      quantity: 2,
      unitPricePaise: 1,
    }).success,
    false,
  );
});

test("catalogue PATCH keeps omitted create defaults absent", () => {
  const patch = {
    name: "Diamond Love Sculpted Ring",
    description: "Updated catalogue copy.",
    status: "draft",
  };
  assert.deepEqual(UpdateProductRequestSchema.parse(patch), patch);
  assert.equal(UpdateProductRequestSchema.safeParse({}).success, false);
  assert.equal(
    UpdateProductRequestSchema.safeParse({ ...patch, unknownField: true }).success,
    false,
  );
  assert.equal(UpdateProductRequestSchema.safeParse({ status: "active" }).success, false);
});

test("Razorpay webhook payload requires the event's primary entity", () => {
  const base = {
    entity: "event",
    account_id: "acc_sunaar",
    event: "payment.captured",
    contains: ["payment"],
    created_at: 1_722_500_000,
  };
  const payment = {
    entity: {
      id: "pay_ABC123",
      entity: "payment",
      amount: 249_000,
      currency: "INR",
      status: "captured",
      order_id: "order_ABC123",
    },
  };

  assert.equal(
    RazorpayWebhookSchema.safeParse({
      ...base,
      payload: { payment },
    }).success,
    true,
  );
  assert.equal(
    RazorpayWebhookSchema.safeParse({ ...base, payload: {} }).success,
    false,
  );
  assert.equal(
    RazorpayWebhookSchema.safeParse({
      ...base,
      payload: { payment: { entity: { ...payment.entity, amount: 10.5 } } },
    }).success,
    false,
  );
});

test("endpoint templates, concrete builders, OpenAPI registry, and owner RBAC stay exported", () => {
  assert.equal(API_PATHS.productBySlug, "/v1/products/{slug}");
  assert.equal(
    apiPathBuilders.productBySlug("silk & light"),
    "/v1/products/silk%20%26%20light",
  );
  assert.ok(OPENAPI_COMPONENT_SCHEMAS.CreateOrderRequest);
  assert.ok(OPENAPI_COMPONENT_SCHEMAS.RazorpayWebhook);
  assert.ok(OPENAPI_COMPONENT_SCHEMAS.AdminCreateProductRequest);
  assert.ok(OPENAPI_COMPONENT_SCHEMAS.AdminProductCreateResult);
  assert.ok(OPENAPI_COMPONENT_SCHEMAS.AdminProductMediaUploadRequest);
  assert.equal(OPENAPI_ENDPOINTS.createAdminProduct.path, API_PATHS.adminProducts);
  assert.equal(OPENAPI_ENDPOINTS.uploadAdminProductMedia.path, API_PATHS.adminMediaUploads);
  assert.equal(
    apiPathBuilders.mediaUploadByFileName("media image.webp"),
    "/v1/media/uploads/media%20image.webp",
  );
  assert.equal(API_PATHS.adminReturnInspect, "/v1/admin/returns/{returnId}/inspect");
  assert.equal(
    apiPathBuilders.adminReturnRefund(CART_ID),
    `/v1/admin/returns/${CART_ID}/refund`,
  );
  assert.ok(OPENAPI_COMPONENT_SCHEMAS.AdminInspectReturnRequest);
  assert.ok(OPENAPI_COMPONENT_SCHEMAS.AdminRefundReturnRequest);
  assert.equal(OPENAPI_ENDPOINTS.refundAdminReturn.path, API_PATHS.adminReturnRefund);
  assert.equal(
    apiPathBuilders.adminRefundResolve(CART_ID),
    `/v1/admin/refunds/${CART_ID}/resolve`,
  );
  assert.equal(OPENAPI_ENDPOINTS.resolveAdminRefund.path, API_PATHS.adminRefundResolve);
  assert.deepEqual(AdminResolveRefundRequestSchema.parse({}), {});
  assert.equal(
    AdminResolveRefundRequestSchema.safeParse({ force: true }).success,
    false,
  );
  assert.equal(
    apiPathBuilders.adminReturnManualPayout(CART_ID),
    `/v1/admin/returns/${CART_ID}/manual-payout`,
  );
  assert.equal(OPENAPI_ENDPOINTS.closeAdminReturn.path, API_PATHS.adminReturnClose);
  assert.ok(ROLE_PERMISSIONS.owner.includes("payments.refund"));
  assert.ok(ROLE_PERMISSIONS.owner.includes("admin.users.write"));
});

test("admin jewellery onboarding is demo-only with synthetic specs and unique options", () => {
  const request = {
    slug: "diamond-love-sculpted-ring",
    name: "Diamond Love Sculpted Ring",
    categorySlug: "ring",
    categoryName: "Rings",
    description: "A synthetic demo jewellery record for the Sunaar catalogue.",
    productType: "ring",
    metal: "Yellow Gold",
    purity: "18K",
    stoneType: "Diamond-tone stones",
    grossWeightGrams: 8.4,
    netMetalWeightGrams: 7.9,
    stoneCarat: 0.5,
    careInstructions: "Keep dry, store separately and request showroom inspection.",
    media: [{
      id: "11111111-1111-4111-8111-111111111111",
      url: "https://api.sunaar.test/v1/media/uploads/11111111-1111-4111-8111-111111111111.webp",
      alt: "Sunaar sculpted ring full piece",
      width: 1600,
      height: 2000,
      position: 0,
    }],
    variants: [{
      sku: "SUN-DL-RING-10",
      size: "10",
      optionValues: { size: "10" },
      pricePaise: 5_999_000,
      compareAtPricePaise: null,
      openingStock: 8,
    }],
  };
  const parsed = AdminCreateProductRequestSchema.parse(request);
  assert.equal(parsed.badge, null);
  assert.deepEqual(parsed.occasions, []);
  assert.equal(parsed.variants[0].active, true);
  assert.equal(parsed.commerceMode, "demo");
  assert.equal(parsed.specificationStatus, "synthetic");
  assert.equal(parsed.certificationStatus, "showroom_confirmation_required");
  assert.equal("status" in parsed, false);
  assert.equal(
    AdminCreateProductRequestSchema.safeParse({
      ...request,
      careInstructions: "C".repeat(2_000),
      stoneType: "S".repeat(120),
    }).success,
    true,
    "jewellery copy boundaries must remain publishable through the public presenter",
  );
  for (const overLimit of [
    { careInstructions: "C".repeat(2_001) },
    { stoneType: "S".repeat(121) },
  ]) {
    assert.equal(
      AdminCreateProductRequestSchema.safeParse({ ...request, ...overLimit }).success,
      false,
    );
  }
  assert.equal(
    AdminCreateProductRequestSchema.safeParse({
      ...request,
      variants: request.variants.map((variant) => ({ ...variant, active: false })),
    }).success,
    false,
    "at least one active jewellery option is required",
  );
  assert.equal(
    AdminCreateProductRequestSchema.safeParse({
      ...request,
      netMetalWeightGrams: 8.5,
    }).success,
    false,
    "net metal weight cannot exceed gross weight",
  );
  assert.equal(
    AdminCreateProductRequestSchema.safeParse({ ...request, status: "active" }).success,
    false,
  );
  assert.equal(
    AdminCreateProductRequestSchema.safeParse({
      ...request,
      variants: [request.variants[0], request.variants[0]],
    }).success,
    false,
  );
  assert.equal(
    AdminCreateProductRequestSchema.safeParse({
      ...request,
      media: [{ ...request.media[0], id: undefined }],
    }).success,
    false,
    "product media must carry the upload id",
  );
  assert.equal(
    AdminCreateProductRequestSchema.safeParse({
      ...request,
      media: [request.media[0], { ...request.media[0], position: 1 }],
    }).success,
    false,
    "the same upload cannot be reused as primary and alternate media",
  );
  assert.equal(
    AdminCreateProductRequestSchema.safeParse({
      ...request,
      variants: [
        request.variants[0],
        {
          ...request.variants[0],
          sku: "SUN-DL-RING-10-B",
        },
      ],
    }).success,
    false,
    "canonical jewellery option signatures must be unique",
  );
  assert.equal(
    AdminCreateProductRequestSchema.safeParse({
      ...request,
      variants: [{ ...request.variants[0], compareAtPricePaise: 6_999_000 }],
    }).success,
    false,
    "demo catalogue products cannot make compare-at or discount claims",
  );
  assert.equal(
    AdminCreateProductRequestSchema.safeParse({
      ...request,
      fabric: "Silk",
    }).success,
    false,
    "legacy apparel fields are rejected",
  );
});

test("shared RBAC registry is complete, unique, and least-privilege", () => {
  assert.deepEqual(Object.keys(ROLE_PERMISSIONS), [...ADMIN_ROLES]);
  assert.deepEqual(ROLE_PERMISSIONS.owner, ADMIN_PERMISSIONS);
  assert.deepEqual(ROLE_PERMISSIONS, {
    owner: ADMIN_PERMISSIONS,
    manager: [
      "catalogue.read",
      "catalogue.write",
      "catalogue.publish",
      "inventory.read",
      "inventory.adjust",
      "orders.read",
      "orders.manage",
      "payments.read",
      "payments.refund",
      "shipments.read",
      "shipments.manage",
      "returns.read",
      "returns.manage",
      "reports.read",
      "audit.read",
      "settings.read",
    ],
    catalogue: [
      "catalogue.read",
      "catalogue.write",
      "catalogue.publish",
      "inventory.read",
    ],
    fulfilment: [
      "inventory.read",
      "inventory.adjust",
      "orders.read",
      "orders.manage",
      "shipments.read",
      "shipments.manage",
      "returns.read",
      "returns.manage",
    ],
    support: [
      "orders.read",
      "orders.manage",
      "payments.read",
      "shipments.read",
      "returns.read",
      "returns.manage",
    ],
    analyst: [
      "catalogue.read",
      "inventory.read",
      "orders.read",
      "payments.read",
      "shipments.read",
      "returns.read",
      "reports.read",
    ],
  });
  assert.equal(new Set(ADMIN_PERMISSIONS).size, ADMIN_PERMISSIONS.length);
  for (const role of ADMIN_ROLES) {
    const assigned = ROLE_PERMISSIONS[role];
    assert.equal(new Set(assigned).size, assigned.length, `${role} has duplicate permissions`);
    for (const permission of assigned) {
      assert.ok(ADMIN_PERMISSIONS.includes(permission), `${role} has unknown ${permission}`);
    }
  }
  assert.equal(ROLE_PERMISSIONS.manager.includes("settings.write"), false);
  assert.equal(ROLE_PERMISSIONS.manager.includes("admin.users.write"), false);
  assert.equal(ROLE_PERMISSIONS.analyst.includes("orders.manage"), false);
});

test("admin audit contract exactly matches the runtime domain shape", () => {
  const audit = {
    id: CART_ID,
    actorId: VARIANT_ID,
    action: "inventory.adjust",
    resourceType: "variant",
    resourceId: VARIANT_ID,
    metadata: { delta: 2 },
    requestId: "req-day2-0001",
    createdAt: "2026-08-03T12:00:00.000Z",
  };
  assert.deepEqual(AdminAuditLogSchema.parse(audit), audit);
  assert.equal(
    AdminAuditLogSchema.safeParse({
      ...audit,
      actorAdminId: audit.actorId,
      targetType: audit.resourceType,
    }).success,
    false,
  );
});

test("Fastify, API paths, and OpenAPI route signatures remain one-to-one", async () => {
  const appSource = await readFile(
    new URL("../../../apps/api/src/app.ts", import.meta.url),
    "utf8",
  );
  const routePattern = /app\.(get|post|patch|delete)(?:<[^>]+>)?\(\s*"([^"]+)"/gu;
  const runtimeSignatures = [];
  for (const match of appSource.matchAll(routePattern)) {
    const method = match[1]?.toUpperCase();
    const runtimePath = match[2];
    if (!method || !runtimePath?.startsWith("/v1/")) continue;
    const openApiPath = runtimePath.replace(/:([A-Za-z][A-Za-z0-9]*)/gu, "{$1}");
    runtimeSignatures.push(`${method} ${openApiPath}`);
  }

  assert.deepEqual(
    [...new Set(API_ROUTE_SIGNATURES)].sort(),
    [...new Set(runtimeSignatures)].sort(),
  );
  assert.equal(new Set(API_ROUTE_SIGNATURES).size, API_ROUTE_SIGNATURES.length);
  const operationIds = Object.values(OPENAPI_ENDPOINTS).map(
    (definition) => definition.operationId,
  );
  assert.equal(new Set(operationIds).size, operationIds.length);

  const registeredPaths = new Set(
    API_ROUTE_SIGNATURES.map((signature) => signature.slice(signature.indexOf(" ") + 1)),
  );
  assert.deepEqual(
    [...registeredPaths].sort(),
    [...new Set(Object.values(API_PATHS))].sort(),
  );

  for (const phantom of [
    "adminTwoFactorSetup",
    "adminTwoFactorConfirm",
    "adminUsers",
    "adminUserRoles",
  ]) {
    assert.equal(phantom in API_PATHS, false, `${phantom} must not be advertised in v1`);
  }
});

test("return inspection contract requires explicit item-level QC decisions", () => {
  assert.deepEqual(
    AdminInspectReturnRequestSchema.parse({
      items: [
        {
          returnItemId: VARIANT_ID,
          acceptedQuantity: 1,
          condition: "resellable",
          resolution: "refund",
          note: "Tags intact",
        },
      ],
      note: "QC completed",
    }),
    {
      items: [
        {
          returnItemId: VARIANT_ID,
          acceptedQuantity: 1,
          condition: "resellable",
          resolution: "refund",
          note: "Tags intact",
        },
      ],
      note: "QC completed",
    },
  );
  assert.equal(
    AdminInspectReturnRequestSchema.safeParse({
      items: [{ returnItemId: VARIANT_ID, acceptedQuantity: -1, condition: "new" }],
    }).success,
    false,
  );
  assert.deepEqual(
    AdminRefundReturnRequestSchema.parse({
      idempotencyKey: "return-refund-key-000001",
    }),
    { idempotencyKey: "return-refund-key-000001" },
  );
  assert.deepEqual(
    AdminConfirmManualReturnPayoutRequestSchema.parse({
      idempotencyKey: "cod-manual-payout-key-0001",
      payoutReference: "UTR-COD-2026-000001",
      note: "Bank statement verified",
    }),
    {
      idempotencyKey: "cod-manual-payout-key-0001",
      payoutReference: "UTR-COD-2026-000001",
      note: "Bank statement verified",
    },
  );
  assert.deepEqual(AdminCloseReturnRequestSchema.parse({}), {});
});
