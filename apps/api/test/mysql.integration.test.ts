import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";

import type {
  AdminUser,
  AuditLog,
  Cart,
  CheckoutQuote,
  GuestSession,
  Order,
  OutboxMessage,
  Payment,
  Product,
  ProductVariant,
  Refund,
  Wishlist,
} from "../src/domain.js";
import { DomainError } from "../src/domain.js";
import { InMemoryCommerceRepository } from "../src/repository-memory.js";
import {
  MySqlCommerceRepository,
  createMySqlCommerceRepository,
} from "../src/repository-mysql.js";
import type { CommerceRepository } from "../src/repository.js";

const databaseUrl =
  process.env.DAY10_DATABASE_URL ??
  process.env.DATABASE_URL ??
  "mysql://sunaar:sunaar_local_only@127.0.0.1:3307/sunaar_test";
const encryptionKey = "day10-test-encryption-key-is-at-least-32-characters";

const parsedDatabaseUrl = new URL(databaseUrl);
const databaseName = decodeURIComponent(parsedDatabaseUrl.pathname.replace(/^\//u, ""));
if (
  parsedDatabaseUrl.protocol !== "mysql:" ||
  !["127.0.0.1", "localhost", "::1", "[::1]"].includes(parsedDatabaseUrl.hostname) ||
  Number(parsedDatabaseUrl.port || 3306) !== 3307 ||
  databaseName !== "sunaar_test"
) {
  throw new Error(
    "MySQL integration tests are destructive and require exactly 127.0.0.1:3307/sunaar_test",
  );
}

const now = () => new Date();
const iso = () => now().toISOString();
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const unique = (prefix: string) => `${prefix}-${randomUUID()}`;

const makeMySql = () =>
  createMySqlCommerceRepository({
    databaseUrl,
    encryptionKey,
    mediaOrigin: "http://localhost:3200",
  });

const saveSession = async (repository: CommerceRepository, token = unique("guest-token")) => {
  const createdAt = iso();
  const session: GuestSession = {
    id: repository.nextId("guest"),
    csrfTokenHash: sha256(unique("csrf")),
    createdAt,
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  };
  await repository.saveGuestSession(session, token);
  return { session, token };
};

const address = {
  fullName: "Day Ten Test",
  phone: "9876543210",
  line1: "10 Verification Lane",
  line2: null,
  city: "New Delhi",
  state: "Delhi",
  postalCode: "110001",
  country: "IN" as const,
};

const makeOrderFixture = async (
  repository: CommerceRepository,
  product: Product,
  variant: ProductVariant,
  options: { persist?: boolean; paymentMethod?: "razorpay" | "cod" } = {},
) => {
  const createdAt = iso();
  const { session } = await saveSession(repository);
  const cart = await repository.getCart(session.id, new Date(createdAt));
  const cartItemId = repository.nextId("cart_item");
  const line = {
    cartItemId,
    productId: product.id,
    productSlug: product.slug,
    variantId: variant.id,
    sku: variant.sku,
    productName: product.name,
    size: variant.size,
    colorName: variant.colorName,
    image: product.image,
    unitPricePaise: variant.pricePaise,
    quantity: 1,
    lineTotalPaise: variant.pricePaise,
  };
  const quote: CheckoutQuote = {
    id: repository.nextId("quote"),
    token: unique("quote-token"),
    sessionId: session.id,
    cartId: cart.id,
    cartVersion: cart.version,
    lines: [line],
    subtotalPaise: variant.pricePaise,
    shippingPaise: 0,
    totalPaise: variant.pricePaise,
    currency: "INR",
    postalCode: address.postalCode,
    shippingAddress: address,
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    createdAt,
  };
  await repository.saveQuote(quote);
  const paymentMethod = options.paymentMethod ?? "razorpay";
  const order: Order = {
    id: repository.nextId("order"),
    publicId: `SUN-T-${randomUUID().slice(0, 18)}`,
    sessionId: session.id,
    quoteId: quote.id,
    customerEmail: `${randomUUID()}@example.test`,
    paymentMethod,
    orderStatus: paymentMethod === "razorpay" ? "payment_pending" : "confirmed",
    paymentStatus: paymentMethod === "razorpay" ? "pending" : "not_required",
    fulfillmentStatus: "unfulfilled",
    currency: "INR",
    subtotalPaise: quote.subtotalPaise,
    shippingPaise: quote.shippingPaise,
    totalPaise: quote.totalPaise,
    shippingAddress: address,
    items: [{ ...line, id: repository.nextId("order_item") }],
    statusHistory: [
      {
        id: repository.nextId("order_event"),
        orderStatus: paymentMethod === "razorpay" ? "payment_pending" : "confirmed",
        paymentStatus: paymentMethod === "razorpay" ? "pending" : "not_required",
        fulfillmentStatus: "unfulfilled",
        note: "Day 3 persistence fixture",
        createdAt,
      },
    ],
    createdAt,
    updatedAt: createdAt,
  };
  if (options.persist !== false) await repository.saveOrder(order);
  return { session, cart, quote, order };
};

const firstProductAndVariant = async (repository: CommerceRepository) => {
  const product = (await repository.listProducts())[0];
  assert.ok(product, "seeded product is required");
  const variant = product.variants[0];
  assert.ok(variant, "seeded variant is required");
  return { product, variant };
};

test("memory and MySQL repositories share guest cart and wishlist CAS behavior", async (t) => {
  const mysqlRepository = makeMySql();
  const { variant } = await firstProductAndVariant(mysqlRepository);
  await mysqlRepository.close();

  const factories: Array<[string, () => CommerceRepository]> = [
    ["memory", () => new InMemoryCommerceRepository()],
    ["mysql", () => makeMySql()],
  ];
  for (const [driver, factory] of factories) {
    await t.test(driver, async () => {
      const repository = factory();
      try {
        const { session, token } = await saveSession(repository);
        assert.equal((await repository.getGuestSessionByToken(token))?.id, session.id);
        assert.equal(await repository.getGuestSessionByToken(session.id), null);

        const cart = await repository.getCart(session.id, now());
        const firstCart: Cart = {
          ...structuredClone(cart),
          version: cart.version + 1,
          items: [
            {
              id: repository.nextId("cart_item"),
              variantId: variant.id,
              quantity: 1,
              createdAt: iso(),
              updatedAt: iso(),
            },
          ],
          updatedAt: iso(),
        };
        const secondCart: Cart = {
          ...structuredClone(firstCart),
          items: [{ ...firstCart.items[0]!, quantity: 2 }],
        };
        const cartResults = await Promise.all([
          repository.saveCartIfVersion(firstCart, cart.version),
          repository.saveCartIfVersion(secondCart, cart.version),
        ]);
        assert.deepEqual([...cartResults].sort(), [false, true]);
        assert.equal((await repository.getCart(session.id, now())).version, cart.version + 1);

        const wishlist = await repository.getWishlist(session.id, now());
        const firstWishlist: Wishlist = {
          ...structuredClone(wishlist),
          version: wishlist.version + 1,
          variantIds: [variant.id],
          updatedAt: iso(),
        };
        const secondWishlist: Wishlist = {
          ...structuredClone(firstWishlist),
          variantIds: [],
        };
        const wishlistResults = await Promise.all([
          repository.saveWishlistIfVersion(firstWishlist, wishlist.version),
          repository.saveWishlistIfVersion(secondWishlist, wishlist.version),
        ]);
        assert.deepEqual([...wishlistResults].sort(), [false, true]);
        assert.equal(
          (await repository.getWishlist(session.id, now())).version,
          wishlist.version + 1,
        );
      } finally {
        await repository.close();
      }
    });
  }
});

test("memory and MySQL atomically create a draft product with opening inventory and audit", async (t) => {
  const factories: Array<[string, () => CommerceRepository]> = [
    ["memory", () => new InMemoryCommerceRepository()],
    ["mysql", () => makeMySql()],
  ];
  for (const [driver, factory] of factories) {
    await t.test(driver, async () => {
      const repository = factory();
      try {
        const createdAt = iso();
        const actorId = repository.nextId("admin");
        const admin: AdminUser = {
          id: actorId,
          email: `${randomUUID()}@sunaar.test`,
          displayName: "Product Onboarding Owner",
          passwordSalt: unique("salt"),
          passwordHash: unique("hash"),
          totpSecret: "JBSWY3DPEHPK3PXP",
          roles: ["owner"],
          active: true,
          failedLoginCount: 0,
          lockedUntil: null,
          lastLoginAt: null,
          createdAt,
        };
        await repository.saveAdminUser(admin);
        const productId = repository.nextId("product");
        const variantId = repository.nextId("variant");
        const suffix = randomUUID();
        const product: Product = {
          id: productId,
          slug: `mysql-parity-${suffix}`,
          name: "MySQL Parity Product",
          category: "suit-sets",
          categoryLabel: "Suit Sets",
          description: "A durable product onboarding repository parity fixture.",
          fabric: "Silk blend",
          fit: "Tailored",
          care: "Dry clean only",
          image: "https://media.example.test/products/parity-primary.webp",
          alternateImage: null,
          media: [{
            id: randomUUID(),
            type: "image",
            url: "https://media.example.test/products/parity-primary.webp",
            alt: "MySQL parity product primary view",
            width: 1600,
            height: 2000,
            position: 0,
            contentType: "image/webp",
            bytes: 123_456,
            storageKey: `parity/${suffix}.webp`,
          }],
          badge: "New",
          occasions: ["festive"],
          tags: ["repository-parity"],
          collectionSlugs: ["suit-sets"],
          status: "draft",
          variants: [{
            id: variantId,
            productId,
            sku: `SUN-PARITY-${suffix.replace(/-/gu, "").slice(0, 18).toUpperCase()}`,
            size: "M",
            colorId: "wine",
            colorName: "Wine",
            colorHex: "#6B2F45",
            pricePaise: 899_000,
            compareAtPaise: 999_000,
            active: true,
          }],
          createdAt,
          updatedAt: createdAt,
        };
        const auditLog: AuditLog = {
          id: repository.nextId("audit"),
          actorId,
          action: "product.create",
          resourceType: "product",
          resourceId: productId,
          requestId: `req_${randomUUID()}`,
          metadata: { variantCount: 1, openingStock: 9 },
          createdAt,
        };
        const unknownCollectionProductId = repository.nextId("product");
        const unknownCollectionVariantId = repository.nextId("variant");
        await assert.rejects(
          repository.createProductWithOpeningStock({
            product: {
              ...product,
              id: unknownCollectionProductId,
              slug: `${product.slug}-unknown-collection`,
              collectionSlugs: ["not-a-real-collection"],
              variants: [{
                ...product.variants[0]!,
                id: unknownCollectionVariantId,
                productId: unknownCollectionProductId,
                sku: `SUN-UNKNOWN-${suffix.replace(/-/gu, "").slice(0, 16).toUpperCase()}`,
              }],
            },
            openingStock: { [unknownCollectionVariantId]: 1 },
            actorId,
            auditLog: {
              ...auditLog,
              id: repository.nextId("audit"),
              resourceId: unknownCollectionProductId,
            },
            idempotency: {
              scope: `admin-product-create:${actorId}`,
              key: unique("product-create-unknown-collection"),
              requestHash: sha256(`unknown-collection:${unknownCollectionProductId}`),
              resourceId: unknownCollectionProductId,
              createdAt,
            },
            now: new Date(createdAt),
          }),
          (error: unknown) =>
            error instanceof DomainError && error.code === "COLLECTION_NOT_FOUND",
        );
        assert.equal(await repository.getProductById(unknownCollectionProductId), null);
        assert.equal(await repository.getCollectionBySlug("not-a-real-collection"), null);

        const idempotency = {
          scope: `admin-product-create:${actorId}`,
          key: unique("product-create-key"),
          requestHash: sha256(JSON.stringify(product)),
          resourceId: productId,
          createdAt,
        };
        const created = await repository.createProductWithOpeningStock({
          product,
          openingStock: { [variantId]: 9 },
          actorId,
          auditLog,
          idempotency,
          now: new Date(createdAt),
        });
        assert.deepEqual(created, { productId, replayed: false });
        const replayed = await repository.createProductWithOpeningStock({
          product,
          openingStock: { [variantId]: 9 },
          actorId,
          auditLog,
          idempotency: { ...idempotency, resourceId: productId },
          now: new Date(createdAt),
        });
        assert.deepEqual(replayed, { productId, replayed: true });
        assert.equal((await repository.getProductById(productId))?.status, "draft");
        assert.equal((await repository.getProductById(productId))?.media?.[0]?.width, 1600);
        assert.deepEqual(await repository.getInventory(variantId), {
          variantId,
          onHand: 9,
          reserved: 0,
          version: 1,
          updatedAt: createdAt,
        });
        assert.equal(
          (await repository.listAuditLogs()).some((entry) => entry.id === auditLog.id),
          true,
        );

        const conflictId = repository.nextId("product");
        await assert.rejects(
          repository.createProductWithOpeningStock({
            product: {
              ...product,
              id: conflictId,
              slug: `${product.slug}-sku-conflict`,
              variants: [{ ...product.variants[0]!, id: repository.nextId("variant"), productId: conflictId }],
            },
            openingStock: {},
            actorId,
            auditLog: { ...auditLog, id: repository.nextId("audit"), resourceId: conflictId },
            idempotency: {
              scope: `admin-product-create:${actorId}`,
              key: unique("product-create-sku-conflict"),
              requestHash: sha256(`sku-conflict:${conflictId}`),
              resourceId: conflictId,
              createdAt,
            },
            now: new Date(createdAt),
          }),
          (error: unknown) => error instanceof DomainError && error.code === "SKU_CONFLICT",
        );
        assert.equal(await repository.getProductById(conflictId), null);

        const reusedMediaProductId = repository.nextId("product");
        const reusedMediaVariantId = repository.nextId("variant");
        await assert.rejects(
          repository.createProductWithOpeningStock({
            product: {
              ...product,
              id: reusedMediaProductId,
              slug: `${product.slug}-media-conflict`,
              variants: [{
                ...product.variants[0]!,
                id: reusedMediaVariantId,
                productId: reusedMediaProductId,
                sku: `SUN-MEDIA-${suffix.replace(/-/gu, "").slice(0, 18).toUpperCase()}`,
              }],
            },
            openingStock: { [reusedMediaVariantId]: 1 },
            actorId,
            auditLog: {
              ...auditLog,
              id: repository.nextId("audit"),
              resourceId: reusedMediaProductId,
            },
            idempotency: {
              scope: `admin-product-create:${actorId}`,
              key: unique("product-create-media-conflict"),
              requestHash: sha256(`media-conflict:${reusedMediaProductId}`),
              resourceId: reusedMediaProductId,
              createdAt,
            },
            now: new Date(createdAt),
          }),
          (error: unknown) =>
            error instanceof DomainError && error.code === "MEDIA_ALREADY_ATTACHED",
        );
        assert.equal(await repository.getProductById(reusedMediaProductId), null);

        const expiredReuseAt = new Date(
          new Date(createdAt).getTime() + 8 * 24 * 60 * 60 * 1000,
        );
        const expiredReuseCreatedAt = expiredReuseAt.toISOString();
        const expiredReuseProductId = repository.nextId("product");
        const expiredReuseVariantId = repository.nextId("variant");
        const expiredReuseProduct: Product = {
          ...product,
          id: expiredReuseProductId,
          slug: `${product.slug}-expired-key-reuse`,
          image: `https://media.example.test/products/${suffix}-expired-reuse.webp`,
          media: [{
            ...product.media![0]!,
            id: randomUUID(),
            url: `https://media.example.test/products/${suffix}-expired-reuse.webp`,
            storageKey: `parity/${suffix}-expired-reuse.webp`,
          }],
          variants: [{
            ...product.variants[0]!,
            id: expiredReuseVariantId,
            productId: expiredReuseProductId,
            sku: `SUN-EXPIRED-${suffix.replace(/-/gu, "").slice(0, 17).toUpperCase()}`,
          }],
          createdAt: expiredReuseCreatedAt,
          updatedAt: expiredReuseCreatedAt,
        };
        const expiredReuseInput = {
          product: expiredReuseProduct,
          openingStock: { [expiredReuseVariantId]: 4 },
          actorId,
          auditLog: {
            ...auditLog,
            id: repository.nextId("audit"),
            resourceId: expiredReuseProductId,
            requestId: `req_${randomUUID()}`,
            createdAt: expiredReuseCreatedAt,
          },
          idempotency: {
            ...idempotency,
            requestHash: sha256(`expired-reuse:${expiredReuseProductId}`),
            resourceId: expiredReuseProductId,
            createdAt: expiredReuseCreatedAt,
          },
          now: expiredReuseAt,
        };
        assert.deepEqual(
          await repository.createProductWithOpeningStock(expiredReuseInput),
          { productId: expiredReuseProductId, replayed: false },
        );
        assert.deepEqual(
          await repository.createProductWithOpeningStock(expiredReuseInput),
          { productId: expiredReuseProductId, replayed: true },
        );
        assert.equal((await repository.getInventory(expiredReuseVariantId))?.onHand, 4);
      } finally {
        await repository.close();
      }
    });
  }
});

test("MySQL preserves max-contract catalogue metadata and replays product creation after reconnect", async () => {
  let repository = makeMySql();
  try {
    const createdAt = iso();
    const actorId = repository.nextId("admin");
    await repository.saveAdminUser({
      id: actorId,
      email: `${randomUUID()}@sunaar.test`,
      displayName: "Maximum Contract Owner",
      passwordSalt: unique("salt"),
      passwordHash: unique("hash"),
      totpSecret: "JBSWY3DPEHPK3PXP",
      roles: ["owner"],
      active: true,
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      createdAt,
    });

    const collectionSlugs = Array.from({ length: 20 }, (_, index) => {
      const prefix = `maximum-${index.toString().padStart(2, "0")}-`;
      return `${prefix}${"c".repeat(100 - prefix.length)}`;
    });
    for (const [index, slug] of collectionSlugs.entries()) {
      await repository.database.pool.query(
        "INSERT INTO collections (id, slug, name, status, sort_order, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?, ?) ON DUPLICATE KEY UPDATE status = 'active', deleted_at = NULL, updated_at = VALUES(updated_at)",
        [
          randomUUID(),
          slug,
          `Maximum collection ${index}`,
          index,
          new Date(createdAt),
          new Date(createdAt),
        ],
      );
    }

    const tags = [
      "festive",
      ...Array.from({ length: 29 }, (_, index) => {
        const prefix = `tag-${index.toString().padStart(2, "0")}-`;
        return `${prefix}${"t".repeat(100 - prefix.length)}`;
      }),
    ];
    const occasions = [
      "everyday",
      "work",
      "brunch",
      "evening",
      "festive",
      "wedding",
      "vacation",
    ];
    const productId = repository.nextId("product");
    const variantId = repository.nextId("variant");
    const suffix = randomUUID();
    const product: Product = {
      id: productId,
      slug: `maximum-metadata-${suffix}`,
      name: "Maximum Catalogue Metadata Product",
      category: "suit-sets",
      categoryLabel: "C".repeat(100),
      description: "A regression fixture that exercises every bounded catalogue metadata field.",
      fabric: "Silk",
      fit: "Tailored",
      care: "Dry clean only",
      image: `https://media.example.test/products/${suffix}.webp`,
      alternateImage: null,
      media: [{
        id: randomUUID(),
        type: "image",
        url: `https://media.example.test/products/${suffix}.webp`,
        alt: "Maximum metadata product primary view",
        width: 1600,
        height: 2000,
        position: 0,
        contentType: "image/webp",
        bytes: 456_789,
        storageKey: `maximum/${suffix}.webp`,
      }],
      badge: null,
      occasions,
      tags,
      collectionSlugs,
      status: "draft",
      variants: [{
        id: variantId,
        productId,
        sku: `SUN-MAX-${suffix.replace(/-/gu, "").slice(0, 24).toUpperCase()}`,
        size: "One Size",
        colorId: "champagne",
        colorName: "Champagne",
        colorHex: "#B9975B",
        pricePaise: 2_490_000,
        compareAtPaise: null,
        active: true,
      }],
      createdAt,
      updatedAt: createdAt,
    };
    const auditLog: AuditLog = {
      id: repository.nextId("audit"),
      actorId,
      action: "product.create",
      resourceType: "product",
      resourceId: productId,
      requestId: `req_${randomUUID()}`,
      metadata: { maximumContract: true },
      createdAt,
    };
    const idempotency = {
      scope: `admin-product-create:${actorId}`,
      key: unique("maximum-product-create"),
      requestHash: sha256(JSON.stringify({ product, openingStock: 3 })),
      resourceId: productId,
      createdAt,
    };
    const creationInput = {
      product,
      openingStock: { [variantId]: 3 },
      actorId,
      auditLog,
      idempotency,
      now: new Date(createdAt),
    };

    assert.deepEqual(await repository.createProductWithOpeningStock(creationInput), {
      productId,
      replayed: false,
    });
    const [metadataRows] = await repository.database.pool.query(
      "SELECT CHAR_LENGTH(short_description) AS metadataLength FROM products WHERE id = ?",
      [productId],
    );
    assert.ok(Number((metadataRows as Array<{ metadataLength: number }>)[0]?.metadataLength) <= 500);

    const hydrated = await repository.getProductById(productId);
    assert.deepEqual([...(hydrated?.tags ?? [])].sort(), [...tags].sort());
    assert.deepEqual([...(hydrated?.occasions ?? [])].sort(), [...occasions].sort());
    assert.deepEqual([...(hydrated?.collectionSlugs ?? [])].sort(), [...collectionSlugs].sort());
    assert.equal(hydrated?.categoryLabel, product.categoryLabel);

    // Simulate the client losing the committed response, then retrying after an API restart.
    await repository.close();
    repository = makeMySql();
    assert.deepEqual(await repository.createProductWithOpeningStock(creationInput), {
      productId,
      replayed: true,
    });
    await assert.rejects(
      repository.createProductWithOpeningStock({
        ...creationInput,
        idempotency: { ...idempotency, requestHash: sha256("different-body") },
      }),
      (error: unknown) => error instanceof DomainError && error.code === "IDEMPOTENCY_CONFLICT",
    );
    const [claimRows] = await repository.database.pool.query(
      "SELECT status, response_status AS responseStatus, resource_id AS resourceId FROM idempotency_keys WHERE scope = ? AND `key` = ?",
      [idempotency.scope, idempotency.key],
    );
    assert.deepEqual((claimRows as Array<Record<string, unknown>>)[0], {
      status: "completed",
      responseStatus: 201,
      resourceId: productId,
    });
  } finally {
    await repository.close();
  }
});

test("MySQL persists only lookup hashes for guest, challenge, and admin bearer tokens", async () => {
  const repository = makeMySql();
  try {
    const guestToken = unique("raw-guest-bearer");
    const { session } = await saveSession(repository, guestToken);
    const createdAt = iso();
    const admin: AdminUser = {
      id: repository.nextId("admin"),
      email: `${randomUUID()}@sunaar.test`,
      displayName: "Day 3 Owner",
      passwordSalt: unique("salt"),
      passwordHash: unique("password-hash"),
      totpSecret: "JBSWY3DPEHPK3PXP",
      roles: ["owner"],
      active: true,
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      createdAt,
    };
    await repository.saveAdminUser(admin);
    const challengeToken = unique("raw-challenge-bearer");
    const challenge = {
      id: repository.nextId("challenge"),
      adminUserId: admin.id,
      createdAt,
      expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      consumedAt: null,
    };
    await repository.saveAdminLoginChallenge(challenge, challengeToken);
    const adminToken = unique("raw-admin-bearer");
    const adminSession = {
      id: repository.nextId("admin_session"),
      adminUserId: admin.id,
      csrfTokenHash: sha256(unique("admin-csrf")),
      createdAt,
      lastSeenAt: createdAt,
      expiresAt: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(),
    };
    await repository.saveAdminSession(adminSession, adminToken);

    const [guestRows] = await repository.database.pool.query(
      "SELECT id, token_hash AS tokenHash, metadata FROM guest_sessions WHERE id = ?",
      [session.id],
    );
    const [adminRows] = await repository.database.pool.query(
      "SELECT id, token_hash AS tokenHash, csrf_token_hash AS csrfTokenHash, user_agent AS userAgent FROM admin_sessions WHERE id = ?",
      [adminSession.id],
    );
    const [challengeRows] = await repository.database.pool.query(
      "SELECT id, `key`, response_body AS responseBody FROM idempotency_keys WHERE id = ?",
      [challenge.id],
    );
    const guestRow = (guestRows as Array<Record<string, unknown>>)[0]!;
    const adminRow = (adminRows as Array<Record<string, unknown>>)[0]!;
    const challengeRow = (challengeRows as Array<Record<string, unknown>>)[0]!;
    assert.equal(guestRow.tokenHash, sha256(guestToken));
    assert.equal(adminRow.tokenHash, sha256(adminToken));
    assert.equal(challengeRow.key, sha256(challengeToken));
    assert.equal(adminRow.userAgent, null);
    const rawDump = JSON.stringify([guestRow, adminRow, challengeRow]);
    for (const rawToken of [guestToken, adminToken, challengeToken]) {
      assert.equal(rawDump.includes(rawToken), false);
    }
    assert.equal((await repository.getAdminSessionByToken(adminToken))?.id, adminSession.id);
    assert.equal(await repository.getAdminSessionByToken(adminSession.id), null);
  } finally {
    await repository.close();
  }
});

test("MySQL connection restart preserves sessions, stock, orders, refunds, outbox, and audit", async () => {
  let repository: MySqlCommerceRepository | null = makeMySql();
  let reopened: MySqlCommerceRepository | null = null;
  try {
    const { product, variant } = await firstProductAndVariant(repository);
    const fixture = await makeOrderFixture(repository, product, variant);
    const guestToken = unique("restart-token");
    const persistentGuest = await saveSession(repository, guestToken);
    const persistentCart = await repository.getCart(persistentGuest.session.id, now());
    const persistentWishlist = await repository.getWishlist(persistentGuest.session.id, now());
    const payment: Payment = {
      id: repository.nextId("payment"),
      orderId: fixture.order.id,
      provider: "razorpay",
      providerOrderId: unique("provider-order"),
      providerPaymentId: unique("provider-payment"),
      amountPaise: fixture.order.totalPaise,
      refundedPaise: 1,
      status: "partially_refunded",
      createdAt: iso(),
      updatedAt: iso(),
    };
    await repository.savePayment(payment);
    const refund: Refund = {
      id: repository.nextId("refund"),
      paymentId: payment.id,
      providerRefundId: unique("provider-refund"),
      providerIdempotencyKey: unique("provider-refund-key"),
      supersedesRefundId: null,
      status: "processed",
      amountPaise: 1,
      reason: "Day 3 restart persistence",
      restockRequested: false,
      createdAt: iso(),
      updatedAt: iso(),
    };
    await repository.saveRefund(refund);
    const outbox: OutboxMessage = {
      id: repository.nextId("outbox"),
      topic: "day3.persistence",
      recipient: "evidence@example.test",
      payload: { orderId: fixture.order.id },
      status: "pending",
      attempts: 0,
      nextAttemptAt: iso(),
      lastError: null,
      createdAt: iso(),
      updatedAt: iso(),
    };
    await repository.saveOutboxMessage(outbox);
    const admin: AdminUser = {
      id: repository.nextId("admin"),
      email: `${randomUUID()}@sunaar.test`,
      displayName: "Restart Auditor",
      passwordSalt: unique("salt"),
      passwordHash: unique("password-hash"),
      totpSecret: "JBSWY3DPEHPK3PXP",
      roles: ["analyst"],
      active: true,
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      createdAt: iso(),
    };
    await repository.saveAdminUser(admin);
    const audit: AuditLog = {
      id: repository.nextId("audit"),
      actorId: admin.id,
      action: "day3.restart.proof",
      resourceType: "order",
      resourceId: fixture.order.id,
      metadata: { durable: true },
      requestId: unique("request"),
      createdAt: iso(),
    };
    await repository.saveAuditLog(audit);
    const stockBefore = await repository.getInventory(variant.id);
    assert.ok(stockBefore);
    const adjusted = await repository.adjustInventory({
      variantId: variant.id,
      delta: 1,
      expectedVersion: stockBefore.version,
      reason: "day3_restart_probe",
      reference: fixture.order.id,
      note: null,
      createdBy: admin.id,
      now: now(),
    });

    await repository.close();
    repository = null;
    reopened = makeMySql();
    await reopened.ping();
    assert.equal((await reopened.getGuestSessionByToken(guestToken))?.id, persistentGuest.session.id);
    assert.equal((await reopened.getCart(persistentGuest.session.id, now())).id, persistentCart.id);
    assert.equal(
      (await reopened.getWishlist(persistentGuest.session.id, now())).id,
      persistentWishlist.id,
    );
    assert.equal((await reopened.getOrderById(fixture.order.id))?.publicId, fixture.order.publicId);
    assert.equal((await reopened.getPaymentById(payment.id))?.status, "partially_refunded");
    assert.equal((await reopened.getRefundById(refund.id))?.status, "processed");
    assert.equal((await reopened.getOutboxMessage(outbox.id))?.topic, outbox.topic);
    assert.ok((await reopened.listAuditLogs()).some((entry) => entry.id === audit.id));
    assert.equal((await reopened.getInventory(variant.id))?.onHand, adjusted.inventory.onHand);
    await reopened.adjustInventory({
      variantId: variant.id,
      delta: -1,
      expectedVersion: adjusted.inventory.version,
      reason: "day3_restart_probe_cleanup",
      reference: fixture.order.id,
      note: null,
      createdBy: admin.id,
      now: now(),
    });
  } finally {
    if (repository) await repository.close();
    if (reopened) await reopened.close();
  }
});

test("MySQL transaction wrapper retries only transient deadlock victims", async () => {
  const repository = makeMySql();
  try {
    let attempts = 0;
    const result = await repository.database.transaction(async () => {
      attempts += 1;
      if (attempts === 1) {
        const deadlock = new Error("deterministic Day 3 deadlock victim") as Error & {
          code: string;
          errno: number;
        };
        deadlock.code = "ER_LOCK_DEADLOCK";
        deadlock.errno = 1213;
        throw deadlock;
      }
      return "retried";
    });
    assert.equal(result, "retried");
    assert.equal(attempts, 2);

    let nonTransientAttempts = 0;
    await assert.rejects(
      repository.database.transaction(async () => {
        nonTransientAttempts += 1;
        throw new Error("non-transient");
      }),
      /non-transient/u,
    );
    assert.equal(nonTransientAttempts, 1);
  } finally {
    await repository.close();
  }
});

test("MySQL outbox maps terminal dead letters, fences lease completion, and recovers stale claims", async () => {
  const repository = makeMySql();
  try {
    const base = new Date();
    const oldDue = new Date(base.getTime() - 10 * 24 * 60 * 60 * 1000);
    const deadLetterMessage: OutboxMessage = {
      id: repository.nextId("outbox"),
      topic: "day9.dead-letter",
      recipient: "dead-letter@example.test",
      payload: { proof: "terminal-mapping" },
      status: "pending",
      attempts: 0,
      nextAttemptAt: oldDue.toISOString(),
      lastError: null,
      createdAt: oldDue.toISOString(),
      updatedAt: oldDue.toISOString(),
    };
    await repository.saveOutboxMessage(deadLetterMessage);
    const [claimed] = await repository.claimOutboxMessages({
      workerId: "day9-worker-owner",
      limit: 1,
      now: base,
      staleBefore: new Date(base.getTime() - 5 * 60_000),
    });
    assert.equal(claimed?.id, deadLetterMessage.id);
    assert.equal(claimed.status, "processing");
    assert.equal(claimed.attempts, 1);
    assert.equal(
      await repository.completeOutboxMessage({
        id: claimed.id,
        workerId: "wrong-worker",
        expectedAttempts: claimed.attempts,
        status: "dead_letter",
        nextAttemptAt: new Date(base.getTime() + 60 * 60_000),
        lastError: "provider rejected message",
        now: base,
      }),
      false,
    );
    assert.equal(
      await repository.completeOutboxMessage({
        id: claimed.id,
        workerId: "day9-worker-owner",
        expectedAttempts: claimed.attempts + 1,
        status: "dead_letter",
        nextAttemptAt: new Date(base.getTime() + 60 * 60_000),
        lastError: "provider rejected message",
        now: base,
      }),
      false,
    );
    assert.equal(
      await repository.completeOutboxMessage({
        id: claimed.id,
        workerId: "day9-worker-owner",
        expectedAttempts: claimed.attempts,
        status: "dead_letter",
        nextAttemptAt: new Date(base.getTime() + 60 * 60_000),
        lastError: "provider rejected message",
        now: base,
      }),
      true,
    );
    const terminal = await repository.getOutboxMessage(claimed.id);
    assert.equal(terminal?.status, "dead_letter");
    assert.equal(terminal?.attempts, 1);
    assert.equal(terminal?.lastError, "provider rejected message");
    const [terminalRows] = await repository.database.pool.query(
      "SELECT status, processed_at AS processedAt, locked_at AS lockedAt, locked_by AS lockedBy FROM outbox_messages WHERE id = ?",
      [claimed.id],
    );
    const terminalRow = (terminalRows as Array<Record<string, unknown>>)[0]!;
    assert.equal(terminalRow.status, "dead");
    assert.ok(terminalRow.processedAt instanceof Date);
    assert.equal(terminalRow.lockedAt, null);
    assert.equal(terminalRow.lockedBy, null);

    const retried = await repository.retryOutboxMessage(claimed.id, new Date(base.getTime() + 1));
    assert.equal(retried?.status, "pending");
    assert.equal(retried?.attempts, 0);
    assert.equal(retried?.lastError, null);

    const staleMessage: OutboxMessage = {
      ...deadLetterMessage,
      id: repository.nextId("outbox"),
      topic: "day9.stale-claim",
      recipient: "stale-claim@example.test",
      payload: { proof: "lease-recovery" },
      nextAttemptAt: new Date(oldDue.getTime() + 1).toISOString(),
    };
    await repository.saveOutboxMessage(staleMessage);
    const [firstLease] = await repository.claimOutboxMessages({
      workerId: "day9-crashed-worker",
      limit: 1,
      now: base,
      staleBefore: new Date(base.getTime() - 5 * 60_000),
    });
    assert.equal(firstLease?.id, staleMessage.id);
    assert.equal(firstLease.attempts, 1);
    const recoveryTime = new Date(base.getTime() + 10 * 60_000);
    const [recoveredLease] = await repository.claimOutboxMessages({
      workerId: "day9-recovery-worker",
      limit: 1,
      now: recoveryTime,
      staleBefore: new Date(base.getTime() + 5 * 60_000),
    });
    assert.equal(recoveredLease?.id, staleMessage.id);
    assert.equal(recoveredLease.status, "processing");
    assert.equal(recoveredLease.attempts, 2);
    assert.equal(
      await repository.completeOutboxMessage({
        id: staleMessage.id,
        workerId: "day9-crashed-worker",
        expectedAttempts: 1,
        status: "sent",
        nextAttemptAt: recoveryTime,
        lastError: null,
        now: recoveryTime,
      }),
      false,
    );
    assert.equal(
      await repository.completeOutboxMessage({
        id: staleMessage.id,
        workerId: "day9-recovery-worker",
        expectedAttempts: recoveredLease.attempts,
        status: "sent",
        nextAttemptAt: recoveryTime,
        lastError: null,
        now: recoveryTime,
      }),
      true,
    );
    assert.equal((await repository.getOutboxMessage(staleMessage.id))?.status, "sent");
  } finally {
    await repository.close();
  }
});

test("MySQL cleanup removes only expired or retained terminal data and is idempotent", async () => {
  const repository = makeMySql();
  try {
    const cleanupNow = new Date();
    const old = new Date(cleanupNow.getTime() - 10 * 24 * 60 * 60 * 1000);
    const retentionBefore = new Date(cleanupNow.getTime() - 5 * 24 * 60 * 60 * 1000);
    const future = new Date(cleanupNow.getTime() + 24 * 60 * 60 * 1000);

    // test:mysql is intentionally runnable more than once against the guarded
    // test schema. Remove eligible leftovers from an earlier run before
    // asserting exact counts for the fixtures created below.
    await repository.cleanupExpiredData({
      now: cleanupNow,
      webhookRetentionBefore: retentionBefore,
      revokedSessionRetentionBefore: retentionBefore,
    });

    const expiredGuestToken = unique("cleanup-expired-guest");
    const expiredGuest: GuestSession = {
      id: repository.nextId("guest"),
      csrfTokenHash: sha256(unique("cleanup-csrf")),
      createdAt: old.toISOString(),
      expiresAt: old.toISOString(),
    };
    await repository.saveGuestSession(expiredGuest, expiredGuestToken);
    const liveGuestToken = unique("cleanup-live-guest");
    const liveGuest: GuestSession = {
      ...expiredGuest,
      id: repository.nextId("guest"),
      createdAt: cleanupNow.toISOString(),
      expiresAt: future.toISOString(),
    };
    await repository.saveGuestSession(liveGuest, liveGuestToken);

    const admin: AdminUser = {
      id: repository.nextId("admin"),
      email: `${randomUUID()}@sunaar.test`,
      displayName: "Cleanup Owner",
      passwordSalt: unique("salt"),
      passwordHash: unique("password-hash"),
      totpSecret: "JBSWY3DPEHPK3PXP",
      roles: ["owner"],
      active: true,
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      createdAt: old.toISOString(),
    };
    await repository.saveAdminUser(admin);
    const saveAdminSession = async (
      label: string,
      expiresAt: Date,
    ) => {
      const token = unique(label);
      const session = {
        id: repository.nextId("admin_session"),
        adminUserId: admin.id,
        csrfTokenHash: sha256(unique(`${label}-csrf`)),
        createdAt: old.toISOString(),
        lastSeenAt: old.toISOString(),
        expiresAt: expiresAt.toISOString(),
      };
      await repository.saveAdminSession(session, token);
      return { session, token };
    };
    const expiredAdmin = await saveAdminSession("cleanup-expired-admin", old);
    const liveAdmin = await saveAdminSession("cleanup-live-admin", future);
    const oldRevokedAdmin = await saveAdminSession("cleanup-old-revoked-admin", future);
    await repository.revokeAdminSession(oldRevokedAdmin.session.id, old);
    const recentRevokedAdmin = await saveAdminSession("cleanup-recent-revoked-admin", future);
    await repository.revokeAdminSession(recentRevokedAdmin.session.id, cleanupNow);

    const expiredChallengeToken = unique("cleanup-expired-challenge");
    await repository.saveAdminLoginChallenge(
      {
        id: repository.nextId("challenge"),
        adminUserId: admin.id,
        createdAt: old.toISOString(),
        expiresAt: old.toISOString(),
        consumedAt: null,
      },
      expiredChallengeToken,
    );
    const liveChallengeToken = unique("cleanup-live-challenge");
    await repository.saveAdminLoginChallenge(
      {
        id: repository.nextId("challenge"),
        adminUserId: admin.id,
        createdAt: cleanupNow.toISOString(),
        expiresAt: future.toISOString(),
        consumedAt: null,
      },
      liveChallengeToken,
    );

    const expiredIdempotencyKey = unique("cleanup-expired-idempotency");
    await repository.claimIdempotency({
      scope: "day9-cleanup",
      key: expiredIdempotencyKey,
      requestHash: sha256("expired-request"),
      resourceId: unique("resource"),
      createdAt: old.toISOString(),
    });
    const liveIdempotencyKey = unique("cleanup-live-idempotency");
    await repository.claimIdempotency({
      scope: "day9-cleanup",
      key: liveIdempotencyKey,
      requestHash: sha256("live-request"),
      resourceId: unique("resource"),
      createdAt: cleanupNow.toISOString(),
    });

    const oldProcessedWebhook = {
      id: repository.nextId("webhook"),
      provider: "razorpay" as const,
      externalId: unique("evt-old-processed"),
      eventType: "payment.captured",
      payload: { proof: "old-terminal" },
      status: "processing" as const,
      processedAt: null,
      lastError: null,
    };
    await repository.claimWebhookEvent(oldProcessedWebhook, old);
    await repository.completeWebhookEvent("razorpay", oldProcessedWebhook.externalId, {
      status: "processed",
      processedAt: old.toISOString(),
      lastError: null,
    });
    const recentProcessedWebhook = {
      ...oldProcessedWebhook,
      id: repository.nextId("webhook"),
      externalId: unique("evt-recent-processed"),
      payload: { proof: "recent-terminal" },
    };
    await repository.claimWebhookEvent(recentProcessedWebhook, cleanupNow);
    await repository.completeWebhookEvent("razorpay", recentProcessedWebhook.externalId, {
      status: "processed",
      processedAt: cleanupNow.toISOString(),
      lastError: null,
    });
    const oldFailedWebhook = {
      ...oldProcessedWebhook,
      id: repository.nextId("webhook"),
      externalId: unique("evt-old-failed"),
      payload: { proof: "old-retryable" },
    };
    await repository.claimWebhookEvent(oldFailedWebhook, old);
    await repository.completeWebhookEvent("razorpay", oldFailedWebhook.externalId, {
      status: "failed",
      processedAt: old.toISOString(),
      lastError: "retryable failure",
    });

    const cleaned = await repository.cleanupExpiredData({
      now: cleanupNow,
      webhookRetentionBefore: retentionBefore,
      revokedSessionRetentionBefore: retentionBefore,
    });
    assert.deepEqual(cleaned, {
      guestSessions: 1,
      adminSessions: 2,
      loginChallenges: 1,
      idempotencyKeys: 1,
      webhookEvents: 1,
    });
    assert.equal(await repository.getGuestSessionByToken(expiredGuestToken), null);
    assert.equal((await repository.getGuestSessionByToken(liveGuestToken))?.id, liveGuest.id);
    assert.equal(await repository.getAdminSessionByToken(expiredAdmin.token), null);
    assert.equal((await repository.getAdminSessionByToken(liveAdmin.token))?.id, liveAdmin.session.id);
    assert.equal(await repository.consumeAdminLoginChallenge(expiredChallengeToken, cleanupNow), null);
    assert.ok(await repository.consumeAdminLoginChallenge(liveChallengeToken, cleanupNow));
    assert.equal(
      await repository.getIdempotency("day9-cleanup", expiredIdempotencyKey, cleanupNow),
      null,
    );
    assert.ok(await repository.getIdempotency("day9-cleanup", liveIdempotencyKey, cleanupNow));

    const [preservedAdminRows] = await repository.database.pool.query(
      "SELECT id FROM admin_sessions WHERE id IN (?, ?) ORDER BY id",
      [recentRevokedAdmin.session.id, liveAdmin.session.id],
    );
    assert.equal((preservedAdminRows as unknown[]).length, 2);
    const [removedAdminRows] = await repository.database.pool.query(
      "SELECT id FROM admin_sessions WHERE id IN (?, ?)",
      [expiredAdmin.session.id, oldRevokedAdmin.session.id],
    );
    assert.equal((removedAdminRows as unknown[]).length, 0);
    const [webhookRows] = await repository.database.pool.query(
      "SELECT provider_event_id AS externalId, status FROM webhook_events WHERE provider_event_id IN (?, ?, ?) ORDER BY provider_event_id",
      [
        oldProcessedWebhook.externalId,
        recentProcessedWebhook.externalId,
        oldFailedWebhook.externalId,
      ],
    );
    const survivingWebhooks = webhookRows as Array<{ externalId: string; status: string }>;
    assert.deepEqual(
      new Map(survivingWebhooks.map((row) => [row.externalId, row.status])),
      new Map([
        [recentProcessedWebhook.externalId, "processed"],
        [oldFailedWebhook.externalId, "failed"],
      ]),
    );
    assert.deepEqual(
      await repository.cleanupExpiredData({
        now: cleanupNow,
        webhookRetentionBefore: retentionBefore,
        revokedSessionRetentionBefore: retentionBefore,
      }),
      {
        guestSessions: 0,
        adminSessions: 0,
        loginChallenges: 0,
        idempotencyKeys: 0,
        webhookEvents: 0,
      },
    );
  } finally {
    await repository.close();
  }
});

test("MySQL row locks prevent overselling and failed order creation rolls back atomically", async () => {
  const repository = makeMySql();
  try {
    const products = await repository.listProducts();
    const candidates = products.flatMap((product) =>
      product.variants.map((variant) => ({ product, variant })),
    );
    const inventoryRows = await repository.listInventory();
    const inventoryByVariant = new Map(inventoryRows.map((row) => [row.variantId, row]));
    const first = candidates.find(({ variant }) => {
      const stock = inventoryByVariant.get(variant.id);
      return stock && stock.reserved === 0 && stock.onHand >= 2;
    });
    assert.ok(first, "an unreserved seeded variant is required");
    const original = inventoryByVariant.get(first.variant.id)!;
    await repository.adjustInventory({
      variantId: first.variant.id,
      delta: 1 - original.onHand,
      expectedVersion: original.version,
      reason: "day3_race_setup",
      reference: null,
      note: null,
      createdBy: "system",
      now: now(),
    });
    const orderA = await makeOrderFixture(repository, first.product, first.variant);
    const orderB = await makeOrderFixture(repository, first.product, first.variant);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const race = await Promise.allSettled([
      repository.reserveInventory({
        orderId: orderA.order.id,
        lines: [{ variantId: first.variant.id, quantity: 1 }],
        expiresAt,
        now: now(),
      }),
      repository.reserveInventory({
        orderId: orderB.order.id,
        lines: [{ variantId: first.variant.id, quantity: 1 }],
        expiresAt,
        now: now(),
      }),
    ]);
    assert.equal(race.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(race.filter((result) => result.status === "rejected").length, 1);
    const rejection = race.find((result) => result.status === "rejected");
    assert.ok(rejection?.status === "rejected" && rejection.reason instanceof DomainError);
    assert.equal(rejection.reason.code, "INSUFFICIENT_STOCK");
    assert.equal((await repository.getInventory(first.variant.id))?.reserved, 1);
    const winnerOrderId = race[0]?.status === "fulfilled" ? orderA.order.id : orderB.order.id;
    await repository.releaseReservations(winnerOrderId, "released", now());
    const released = await repository.getInventory(first.variant.id);
    assert.ok(released);
    assert.equal(released.reserved, 0);
    await repository.adjustInventory({
      variantId: first.variant.id,
      delta: original.onHand - released.onHand,
      expectedVersion: released.version,
      reason: "day3_race_cleanup",
      reference: null,
      note: null,
      createdBy: "system",
      now: now(),
    });

    const refreshed = await repository.listInventory();
    const second = candidates.find(({ variant }) => {
      const stock = refreshed.find((row) => row.variantId === variant.id);
      return variant.id !== first.variant.id && stock && stock.reserved === 0 && stock.onHand > 0;
    });
    assert.ok(second, "a second unreserved seeded variant is required");
    const secondStock = refreshed.find((row) => row.variantId === second.variant.id)!;
    const emptied = await repository.adjustInventory({
      variantId: second.variant.id,
      delta: -secondStock.onHand,
      expectedVersion: secondStock.version,
      reason: "day3_rollback_setup",
      reference: null,
      note: null,
      createdBy: "system",
      now: now(),
    });
    const rollbackFixture = await makeOrderFixture(repository, second.product, second.variant, {
      persist: false,
    });
    await assert.rejects(
      repository.createOrderWithReservations({
        order: rollbackFixture.order,
        lines: [{ variantId: second.variant.id, quantity: 1 }],
        expiresAt,
        now: now(),
      }),
      (error: unknown) => error instanceof DomainError && error.code === "INSUFFICIENT_STOCK",
    );
    assert.equal(await repository.getOrderById(rollbackFixture.order.id), null);
    assert.equal(
      (await repository.listReservations(rollbackFixture.order.id)).length,
      0,
    );
    await repository.adjustInventory({
      variantId: second.variant.id,
      delta: secondStock.onHand,
      expectedVersion: emptied.inventory.version,
      reason: "day3_rollback_cleanup",
      reference: null,
      note: null,
      createdBy: "system",
      now: now(),
    });
  } finally {
    await repository.close();
  }
});
