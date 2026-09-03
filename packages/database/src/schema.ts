import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

/**
 * Sunaar commerce schema.
 *
 * Invariants shared by every table:
 * - Monetary values are integer paise, never floating-point rupees.
 * - Public/business identifiers are separate from internal 36-char IDs.
 * - Mutable catalogue records use explicit lifecycle states and soft deletion.
 * - Order line snapshots remain immutable even if catalogue records change.
 */

const id = (name = "id") => varchar(name, { length: 36 });
const money = (name: string) => int(name, { unsigned: true });
const createdAt = () =>
  timestamp("created_at", { mode: "date", fsp: 3 }).defaultNow().notNull();
const updatedAt = () =>
  timestamp("updated_at", { mode: "date", fsp: 3 })
    .defaultNow()
    .onUpdateNow()
    .notNull();
const deletedAt = () => timestamp("deleted_at", { mode: "date", fsp: 3 });

export type JsonObject = Record<string, unknown>;
export type JewellerySpecificationsSnapshot = {
  productType: "ring" | "earring" | "bangle" | "chain" | "necklace" | "set";
  metal: "Yellow Gold" | "Rose Gold" | "Dual-tone Gold";
  purity: "18K" | "22K";
  stoneType: string;
  grossWeightGrams: number;
  netMetalWeightGrams: number;
  stoneCarat: number | null;
  certificationStatus: "showroom_confirmation_required";
  specificationStatus: "synthetic";
};
export type ProductSelectionSnapshot = {
  commerceMode: "demo";
  optionValues: Record<string, string>;
  optionSignature: string;
  specifications: JewellerySpecificationsSnapshot;
};
export type JewelleryProductMetadata = {
  specifications: JewellerySpecificationsSnapshot;
  careInstructions: string;
  commerceMode: "demo";
};
export type AddressSnapshot = {
  name: string;
  line1: string;
  line2?: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  phone?: string;
};

export const productStatuses = ["draft", "active", "archived"] as const;
export const variantStatuses = ["draft", "active", "archived"] as const;
export const mediaStatuses = ["pending", "ready", "failed", "archived"] as const;
export const cartStatuses = ["active", "converted", "abandoned", "expired"] as const;
export const orderStatuses = [
  "draft",
  "payment_pending",
  "confirmed",
  "processing",
  "completed",
  "cancelled",
] as const;
export const paymentStatuses = [
  "not_required",
  "pending",
  "authorized",
  "captured",
  "failed",
  "partially_refunded",
  "refunded",
] as const;
export const fulfillmentStatuses = [
  "unfulfilled",
  "reserved",
  "picking",
  "packed",
  "shipped",
  "delivered",
  "cancelled",
  "return_requested",
  "return_in_transit",
  "returned",
  "rto",
] as const;

// ---------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------

export const categories = mysqlTable(
  "categories",
  {
    id: id().primaryKey(),
    slug: varchar("slug", { length: 120 }).notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    description: text("description"),
    parentId: id("parent_id"),
    sortOrder: int("sort_order", { unsigned: true }).default(0).notNull(),
    status: mysqlEnum("status", productStatuses).default("active").notNull(),
    seoTitle: varchar("seo_title", { length: 180 }),
    seoDescription: varchar("seo_description", { length: 320 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (table) => [
    uniqueIndex("categories_slug_unique").on(table.slug),
    index("categories_parent_status_idx").on(table.parentId, table.status),
    index("categories_sort_idx").on(table.sortOrder),
  ],
);

export const products = mysqlTable(
  "products",
  {
    id: id().primaryKey(),
    externalReference: varchar("external_reference", { length: 64 }),
    categoryId: id("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "restrict", onUpdate: "cascade" }),
    slug: varchar("slug", { length: 180 }).notNull(),
    name: varchar("name", { length: 220 }).notNull(),
    shortDescription: varchar("short_description", { length: 500 }),
    description: text("description").notNull(),
    fabric: text("fabric"),
    fit: text("fit"),
    care: text("care"),
    metadata: json("metadata").$type<JewelleryProductMetadata>(),
    badge: mysqlEnum("badge", ["new", "bestseller", "limited"]),
    status: mysqlEnum("status", productStatuses).default("draft").notNull(),
    seoTitle: varchar("seo_title", { length: 180 }),
    seoDescription: varchar("seo_description", { length: 320 }),
    publishedAt: timestamp("published_at", { mode: "date", fsp: 3 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (table) => [
    uniqueIndex("products_slug_unique").on(table.slug),
    uniqueIndex("products_external_reference_unique").on(table.externalReference),
    index("products_category_status_idx").on(table.categoryId, table.status),
    index("products_status_published_idx").on(table.status, table.publishedAt),
    index("products_deleted_idx").on(table.deletedAt),
  ],
);

export const productVariants = mysqlTable(
  "product_variants",
  {
    id: id().primaryKey(),
    productId: id("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade", onUpdate: "cascade" }),
    sku: varchar("sku", { length: 80 }).notNull(),
    title: varchar("title", { length: 180 }).notNull(),
    size: varchar("size", { length: 32 }).notNull(),
    optionValues: json("option_values").$type<Record<string, string>>(),
    optionSignature: varchar("option_signature", { length: 512 }),
    colorCode: varchar("color_code", { length: 64 }).notNull(),
    colorName: varchar("color_name", { length: 100 }).notNull(),
    colorHex: varchar("color_hex", { length: 16 }),
    pricePaise: money("price_paise").notNull(),
    compareAtPricePaise: money("compare_at_price_paise"),
    costPricePaise: money("cost_price_paise"),
    weightGrams: int("weight_grams", { unsigned: true }).default(500).notNull(),
    status: mysqlEnum("status", variantStatuses).default("active").notNull(),
    sortOrder: int("sort_order", { unsigned: true }).default(0).notNull(),
    metadata: json("metadata").$type<JsonObject>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (table) => [
    uniqueIndex("product_variants_sku_unique").on(table.sku),
    uniqueIndex("product_variants_option_unique").on(table.productId, table.optionSignature),
    index("product_variants_product_status_idx").on(table.productId, table.status),
    index("product_variants_price_idx").on(table.pricePaise),
    index("product_variants_deleted_idx").on(table.deletedAt),
    check("product_variants_compare_price_check", sql`${table.compareAtPricePaise} is null or ${table.compareAtPricePaise} >= ${table.pricePaise}`),
  ],
);

export const productMedia = mysqlTable(
  "product_media",
  {
    id: id().primaryKey(),
    productId: id("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade", onUpdate: "cascade" }),
    variantId: id("variant_id").references(() => productVariants.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    kind: mysqlEnum("kind", ["image", "video"]).default("image").notNull(),
    role: mysqlEnum("role", ["primary", "alternate", "detail", "campaign", "swatch"])
      .default("detail")
      .notNull(),
    url: varchar("url", { length: 1024 }).notNull(),
    storageKey: varchar("storage_key", { length: 512 }),
    altText: varchar("alt_text", { length: 320 }).notNull(),
    mimeType: varchar("mime_type", { length: 100 }),
    width: int("width", { unsigned: true }),
    height: int("height", { unsigned: true }),
    bytes: bigint("bytes", { mode: "number", unsigned: true }),
    sortOrder: int("sort_order", { unsigned: true }).default(0).notNull(),
    status: mysqlEnum("status", mediaStatuses).default("ready").notNull(),
    metadata: json("metadata").$type<JsonObject>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (table) => [
    uniqueIndex("product_media_storage_key_unique").on(table.storageKey),
    index("product_media_product_order_idx").on(table.productId, table.sortOrder),
    index("product_media_variant_idx").on(table.variantId),
    index("product_media_status_idx").on(table.status),
  ],
);

export const productTags = mysqlTable(
  "product_tags",
  {
    productId: id("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade", onUpdate: "cascade" }),
    tag: varchar("tag", { length: 100 }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.productId, table.tag], name: "product_tags_pk" }),
    index("product_tags_tag_idx").on(table.tag),
  ],
);

export const collections = mysqlTable(
  "collections",
  {
    id: id().primaryKey(),
    slug: varchar("slug", { length: 160 }).notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    eyebrow: varchar("eyebrow", { length: 160 }),
    description: text("description"),
    heroMediaUrl: varchar("hero_media_url", { length: 1024 }),
    status: mysqlEnum("status", productStatuses).default("draft").notNull(),
    sortOrder: int("sort_order", { unsigned: true }).default(0).notNull(),
    publishedAt: timestamp("published_at", { mode: "date", fsp: 3 }),
    seoTitle: varchar("seo_title", { length: 180 }),
    seoDescription: varchar("seo_description", { length: 320 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (table) => [
    uniqueIndex("collections_slug_unique").on(table.slug),
    index("collections_status_sort_idx").on(table.status, table.sortOrder),
    index("collections_deleted_idx").on(table.deletedAt),
  ],
);

export const collectionProducts = mysqlTable(
  "collection_products",
  {
    collectionId: id("collection_id")
      .notNull()
      .references(() => collections.id, { onDelete: "cascade", onUpdate: "cascade" }),
    productId: id("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade", onUpdate: "cascade" }),
    sortOrder: int("sort_order", { unsigned: true }).default(0).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.collectionId, table.productId],
      name: "collection_products_pk",
    }),
    index("collection_products_product_idx").on(table.productId),
    index("collection_products_sort_idx").on(table.collectionId, table.sortOrder),
  ],
);

// ---------------------------------------------------------------------------
// Customers, guests and addresses
// ---------------------------------------------------------------------------

export const customers = mysqlTable(
  "customers",
  {
    id: id().primaryKey(),
    email: varchar("email", { length: 320 }),
    phone: varchar("phone", { length: 32 }),
    firstName: varchar("first_name", { length: 120 }),
    lastName: varchar("last_name", { length: 120 }),
    status: mysqlEnum("status", ["active", "disabled", "erasure_requested"])
      .default("active")
      .notNull(),
    emailVerifiedAt: timestamp("email_verified_at", { mode: "date", fsp: 3 }),
    phoneVerifiedAt: timestamp("phone_verified_at", { mode: "date", fsp: 3 }),
    marketingConsentAt: timestamp("marketing_consent_at", { mode: "date", fsp: 3 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (table) => [
    uniqueIndex("customers_email_unique").on(table.email),
    uniqueIndex("customers_phone_unique").on(table.phone),
    index("customers_status_created_idx").on(table.status, table.createdAt),
    index("customers_deleted_idx").on(table.deletedAt),
  ],
);

export const customerAddresses = mysqlTable(
  "customer_addresses",
  {
    id: id().primaryKey(),
    customerId: id("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade", onUpdate: "cascade" }),
    label: varchar("label", { length: 80 }),
    recipientName: varchar("recipient_name", { length: 180 }).notNull(),
    phone: varchar("phone", { length: 32 }).notNull(),
    line1: varchar("line1", { length: 240 }).notNull(),
    line2: varchar("line2", { length: 240 }),
    landmark: varchar("landmark", { length: 200 }),
    city: varchar("city", { length: 120 }).notNull(),
    state: varchar("state", { length: 120 }).notNull(),
    postalCode: varchar("postal_code", { length: 16 }).notNull(),
    countryCode: varchar("country_code", { length: 2 }).default("IN").notNull(),
    isDefault: boolean("is_default").default(false).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (table) => [
    index("customer_addresses_customer_idx").on(table.customerId, table.isDefault),
    index("customer_addresses_postal_idx").on(table.postalCode),
  ],
);

export const guestSessions = mysqlTable(
  "guest_sessions",
  {
    id: id().primaryKey(),
    tokenHash: varchar("token_hash", { length: 128 }).notNull(),
    customerId: id("customer_id").references(() => customers.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    expiresAt: timestamp("expires_at", { mode: "date", fsp: 3 }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { mode: "date", fsp: 3 })
      .defaultNow()
      .notNull(),
    metadata: json("metadata").$type<JsonObject>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("guest_sessions_token_hash_unique").on(table.tokenHash),
    index("guest_sessions_customer_idx").on(table.customerId),
    index("guest_sessions_expiry_idx").on(table.expiresAt),
  ],
);

// ---------------------------------------------------------------------------
// Carts and wishlists
// ---------------------------------------------------------------------------

export const carts = mysqlTable(
  "carts",
  {
    id: id().primaryKey(),
    ownerKey: varchar("owner_key", { length: 96 }).notNull(),
    customerId: id("customer_id").references(() => customers.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    guestSessionId: id("guest_session_id").references(() => guestSessions.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    status: mysqlEnum("status", cartStatuses).default("active").notNull(),
    currency: varchar("currency", { length: 3 }).default("INR").notNull(),
    expiresAt: timestamp("expires_at", { mode: "date", fsp: 3 }),
    convertedOrderId: id("converted_order_id"),
    version: int("version", { unsigned: true }).default(1).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("carts_owner_key_unique").on(table.ownerKey),
    index("carts_customer_status_idx").on(table.customerId, table.status),
    index("carts_guest_status_idx").on(table.guestSessionId, table.status),
    index("carts_expiry_idx").on(table.expiresAt),
  ],
);

export const cartItems = mysqlTable(
  "cart_items",
  {
    id: id().primaryKey(),
    cartId: id("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade", onUpdate: "cascade" }),
    variantId: id("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict", onUpdate: "cascade" }),
    quantity: int("quantity", { unsigned: true }).notNull(),
    snapshot: json("snapshot").$type<ProductSelectionSnapshot>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("cart_items_cart_variant_unique").on(table.cartId, table.variantId),
    index("cart_items_variant_idx").on(table.variantId),
    check("cart_items_quantity_check", sql`${table.quantity} > 0 and ${table.quantity} <= 20`),
  ],
);

export const wishlists = mysqlTable(
  "wishlists",
  {
    id: id().primaryKey(),
    ownerKey: varchar("owner_key", { length: 96 }).notNull(),
    customerId: id("customer_id").references(() => customers.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    guestSessionId: id("guest_session_id").references(() => guestSessions.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    version: int("version", { unsigned: true }).default(1).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("wishlists_owner_key_unique").on(table.ownerKey),
    index("wishlists_customer_idx").on(table.customerId),
    index("wishlists_guest_idx").on(table.guestSessionId),
  ],
);

export const wishlistItems = mysqlTable(
  "wishlist_items",
  {
    wishlistId: id("wishlist_id")
      .notNull()
      .references(() => wishlists.id, { onDelete: "cascade", onUpdate: "cascade" }),
    variantId: id("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "cascade", onUpdate: "cascade" }),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.wishlistId, table.variantId], name: "wishlist_items_pk" }),
    index("wishlist_items_variant_idx").on(table.variantId),
  ],
);

// ---------------------------------------------------------------------------
// Checkout and orders
// ---------------------------------------------------------------------------

export const checkoutQuotes = mysqlTable(
  "checkout_quotes",
  {
    id: id().primaryKey(),
    cartId: id("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade", onUpdate: "cascade" }),
    fingerprint: varchar("fingerprint", { length: 128 }).notNull(),
    currency: varchar("currency", { length: 3 }).default("INR").notNull(),
    subtotalPaise: money("subtotal_paise").notNull(),
    discountPaise: money("discount_paise").default(0).notNull(),
    shippingPaise: money("shipping_paise").default(0).notNull(),
    taxPaise: money("tax_paise").default(0).notNull(),
    totalPaise: money("total_paise").notNull(),
    lineSnapshot: json("line_snapshot").$type<JsonObject[]>().notNull(),
    shippingAddress: json("shipping_address").$type<AddressSnapshot>(),
    expiresAt: timestamp("expires_at", { mode: "date", fsp: 3 }).notNull(),
    consumedAt: timestamp("consumed_at", { mode: "date", fsp: 3 }),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("checkout_quotes_fingerprint_unique").on(table.fingerprint),
    index("checkout_quotes_cart_expiry_idx").on(table.cartId, table.expiresAt),
    check("checkout_quotes_total_check", sql`${table.totalPaise} = ${table.subtotalPaise} - ${table.discountPaise} + ${table.shippingPaise} + ${table.taxPaise}`),
  ],
);

export const orders = mysqlTable(
  "orders",
  {
    id: id().primaryKey(),
    orderNumber: varchar("order_number", { length: 32 }).notNull(),
    customerId: id("customer_id").references(() => customers.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    guestSessionId: id("guest_session_id").references(() => guestSessions.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    cartId: id("cart_id").references(() => carts.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    checkoutQuoteId: id("checkout_quote_id").references(() => checkoutQuotes.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    status: mysqlEnum("status", orderStatuses).default("draft").notNull(),
    paymentStatus: mysqlEnum("payment_status", paymentStatuses).default("pending").notNull(),
    fulfillmentStatus: mysqlEnum("fulfillment_status", fulfillmentStatuses)
      .default("unfulfilled")
      .notNull(),
    paymentMethod: mysqlEnum("payment_method", ["prepaid", "cod"]),
    currency: varchar("currency", { length: 3 }).default("INR").notNull(),
    subtotalPaise: money("subtotal_paise").notNull(),
    discountPaise: money("discount_paise").default(0).notNull(),
    shippingPaise: money("shipping_paise").default(0).notNull(),
    taxPaise: money("tax_paise").default(0).notNull(),
    totalPaise: money("total_paise").notNull(),
    customerEmail: varchar("customer_email", { length: 320 }).notNull(),
    customerPhone: varchar("customer_phone", { length: 32 }).notNull(),
    shippingAddress: json("shipping_address").$type<AddressSnapshot>().notNull(),
    billingAddress: json("billing_address").$type<AddressSnapshot>().notNull(),
    customerNote: text("customer_note"),
    internalNote: text("internal_note"),
    placedAt: timestamp("placed_at", { mode: "date", fsp: 3 }),
    cancelledAt: timestamp("cancelled_at", { mode: "date", fsp: 3 }),
    cancellationReason: varchar("cancellation_reason", { length: 500 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("orders_order_number_unique").on(table.orderNumber),
    uniqueIndex("orders_checkout_quote_unique").on(table.checkoutQuoteId),
    index("orders_customer_created_idx").on(table.customerId, table.createdAt),
    index("orders_guest_created_idx").on(table.guestSessionId, table.createdAt),
    index("orders_status_created_idx").on(table.status, table.createdAt),
    index("orders_payment_status_idx").on(table.paymentStatus, table.createdAt),
    index("orders_fulfillment_status_idx").on(table.fulfillmentStatus, table.createdAt),
    index("orders_email_idx").on(table.customerEmail),
    check("orders_total_check", sql`${table.totalPaise} = ${table.subtotalPaise} - ${table.discountPaise} + ${table.shippingPaise} + ${table.taxPaise}`),
  ],
);

export const orderItems = mysqlTable(
  "order_items",
  {
    id: id().primaryKey(),
    orderId: id("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade", onUpdate: "cascade" }),
    productId: id("product_id").references(() => products.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    variantId: id("variant_id").references(() => productVariants.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    productName: varchar("product_name", { length: 220 }).notNull(),
    productSlug: varchar("product_slug", { length: 180 }).notNull(),
    sku: varchar("sku", { length: 80 }).notNull(),
    variantTitle: varchar("variant_title", { length: 180 }).notNull(),
    size: varchar("size", { length: 32 }).notNull(),
    colorName: varchar("color_name", { length: 100 }).notNull(),
    optionValues: json("option_values").$type<Record<string, string>>(),
    optionSignature: varchar("option_signature", { length: 512 }),
    specifications: json("specifications").$type<JewellerySpecificationsSnapshot>(),
    imageUrl: varchar("image_url", { length: 1024 }),
    quantity: int("quantity", { unsigned: true }).notNull(),
    unitPricePaise: money("unit_price_paise").notNull(),
    discountPaise: money("discount_paise").default(0).notNull(),
    taxPaise: money("tax_paise").default(0).notNull(),
    lineTotalPaise: money("line_total_paise").notNull(),
    refundedQuantity: int("refunded_quantity", { unsigned: true }).default(0).notNull(),
    snapshot: json("snapshot").$type<JsonObject>(),
    createdAt: createdAt(),
  },
  (table) => [
    index("order_items_order_idx").on(table.orderId),
    index("order_items_product_idx").on(table.productId),
    index("order_items_variant_idx").on(table.variantId),
    index("order_items_sku_idx").on(table.sku),
    check("order_items_quantity_check", sql`${table.quantity} > 0`),
    check("order_items_refunded_quantity_check", sql`${table.refundedQuantity} <= ${table.quantity}`),
    check("order_items_total_check", sql`${table.lineTotalPaise} = (${table.unitPricePaise} * ${table.quantity}) - ${table.discountPaise} + ${table.taxPaise}`),
  ],
);

export const orderStatusHistory = mysqlTable(
  "order_status_history",
  {
    id: id().primaryKey(),
    orderId: id("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade", onUpdate: "cascade" }),
    fromStatus: mysqlEnum("from_status", orderStatuses),
    toStatus: mysqlEnum("to_status", orderStatuses).notNull(),
    reason: varchar("reason", { length: 500 }),
    actorType: mysqlEnum("actor_type", ["system", "customer", "admin", "provider"])
      .default("system")
      .notNull(),
    actorId: id("actor_id"),
    metadata: json("metadata").$type<JsonObject>(),
    createdAt: createdAt(),
  },
  (table) => [index("order_status_history_order_idx").on(table.orderId, table.createdAt)],
);

// ---------------------------------------------------------------------------
// Inventory and reservations
// ---------------------------------------------------------------------------

export const inventory = mysqlTable(
  "inventory",
  {
    id: id().primaryKey(),
    variantId: id("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "cascade", onUpdate: "cascade" }),
    onHand: int("on_hand", { unsigned: true }).default(0).notNull(),
    reserved: int("reserved", { unsigned: true }).default(0).notNull(),
    safetyStock: int("safety_stock", { unsigned: true }).default(0).notNull(),
    lowStockThreshold: int("low_stock_threshold", { unsigned: true }).default(3).notNull(),
    version: int("version", { unsigned: true }).default(1).notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("inventory_variant_unique").on(table.variantId),
    index("inventory_stock_idx").on(table.onHand, table.reserved),
    check("inventory_reserved_check", sql`${table.reserved} <= ${table.onHand}`),
  ],
);

export const inventoryMovements = mysqlTable(
  "inventory_movements",
  {
    id: id().primaryKey(),
    variantId: id("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict", onUpdate: "cascade" }),
    type: mysqlEnum("type", [
      "initial",
      "purchase",
      "adjustment",
      "reservation",
      "reservation_release",
      "sale",
      "cancellation",
      "return",
      "damage",
      "rto",
    ]).notNull(),
    quantityDelta: int("quantity_delta").notNull(),
    quantityBefore: int("quantity_before", { unsigned: true }).notNull(),
    quantityAfter: int("quantity_after", { unsigned: true }).notNull(),
    referenceType: varchar("reference_type", { length: 60 }),
    referenceId: id("reference_id"),
    reason: varchar("reason", { length: 500 }),
    actorAdminUserId: id("actor_admin_user_id"),
    metadata: json("metadata").$type<JsonObject>(),
    createdAt: createdAt(),
  },
  (table) => [
    index("inventory_movements_variant_idx").on(table.variantId, table.createdAt),
    index("inventory_movements_reference_idx").on(table.referenceType, table.referenceId),
  ],
);

export const inventoryReservations = mysqlTable(
  "inventory_reservations",
  {
    id: id().primaryKey(),
    variantId: id("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict", onUpdate: "cascade" }),
    cartId: id("cart_id").references(() => carts.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    orderId: id("order_id").references(() => orders.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    quantity: int("quantity", { unsigned: true }).notNull(),
    status: mysqlEnum("status", ["active", "committed", "released", "expired"])
      .default("active")
      .notNull(),
    expiresAt: timestamp("expires_at", { mode: "date", fsp: 3 }).notNull(),
    committedAt: timestamp("committed_at", { mode: "date", fsp: 3 }),
    releasedAt: timestamp("released_at", { mode: "date", fsp: 3 }),
    restockedAt: timestamp("restocked_at", { mode: "date", fsp: 3 }),
    releaseReason: varchar("release_reason", { length: 500 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("inventory_reservations_variant_status_idx").on(table.variantId, table.status),
    index("inventory_reservations_order_idx").on(table.orderId),
    index("inventory_reservations_expiry_idx").on(table.status, table.expiresAt),
    check("inventory_reservations_quantity_check", sql`${table.quantity} > 0`),
  ],
);

// ---------------------------------------------------------------------------
// Payments and refunds
// ---------------------------------------------------------------------------

export const payments = mysqlTable(
  "payments",
  {
    id: id().primaryKey(),
    orderId: id("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict", onUpdate: "cascade" }),
    provider: mysqlEnum("provider", ["mock", "razorpay", "cod"]).notNull(),
    providerOrderId: varchar("provider_order_id", { length: 160 }),
    providerPaymentId: varchar("provider_payment_id", { length: 160 }),
    providerSignature: varchar("provider_signature", { length: 256 }),
    status: mysqlEnum("status", paymentStatuses).default("pending").notNull(),
    method: varchar("method", { length: 80 }),
    currency: varchar("currency", { length: 3 }).default("INR").notNull(),
    amountPaise: money("amount_paise").notNull(),
    amountRefundedPaise: money("amount_refunded_paise").default(0).notNull(),
    failureCode: varchar("failure_code", { length: 120 }),
    failureDescription: varchar("failure_description", { length: 500 }),
    authorizedAt: timestamp("authorized_at", { mode: "date", fsp: 3 }),
    capturedAt: timestamp("captured_at", { mode: "date", fsp: 3 }),
    failedAt: timestamp("failed_at", { mode: "date", fsp: 3 }),
    providerPayload: json("provider_payload").$type<JsonObject>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("payments_provider_order_unique").on(table.provider, table.providerOrderId),
    uniqueIndex("payments_provider_payment_unique").on(table.provider, table.providerPaymentId),
    uniqueIndex("payments_order_unique").on(table.orderId),
    index("payments_status_created_idx").on(table.status, table.createdAt),
    check("payments_refund_amount_check", sql`${table.amountRefundedPaise} <= ${table.amountPaise}`),
  ],
);

export const refunds = mysqlTable(
  "refunds",
  {
    id: id().primaryKey(),
    orderId: id("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict", onUpdate: "cascade" }),
    paymentId: id("payment_id")
      .notNull()
      .references(() => payments.id, { onDelete: "restrict", onUpdate: "cascade" }),
    providerRefundId: varchar("provider_refund_id", { length: 160 }),
    providerIdempotencyKey: varchar("provider_idempotency_key", { length: 80 }),
    supersedesRefundId: id("supersedes_refund_id"),
    status: mysqlEnum("status", ["created", "pending", "processed", "failed"])
      .default("created")
      .notNull(),
    amountPaise: money("amount_paise").notNull(),
    reason: varchar("reason", { length: 500 }).notNull(),
    restockRequested: boolean("restock_requested").default(false).notNull(),
    requestedByAdminUserId: id("requested_by_admin_user_id"),
    providerPayload: json("provider_payload").$type<JsonObject>(),
    processedAt: timestamp("processed_at", { mode: "date", fsp: 3 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("refunds_provider_refund_unique").on(table.providerRefundId),
    uniqueIndex("refunds_provider_idempotency_unique").on(table.providerIdempotencyKey),
    uniqueIndex("refunds_supersedes_unique").on(table.supersedesRefundId),
    foreignKey({
      columns: [table.supersedesRefundId],
      foreignColumns: [table.id],
      name: "refunds_supersedes_refund_id_refunds_id_fk",
    })
      .onDelete("restrict")
      .onUpdate("cascade"),
    index("refunds_order_status_idx").on(table.orderId, table.status),
    index("refunds_payment_idx").on(table.paymentId),
    check("refunds_amount_check", sql`${table.amountPaise} > 0`),
  ],
);

// ---------------------------------------------------------------------------
// Shipping and returns
// ---------------------------------------------------------------------------

export const shipments = mysqlTable(
  "shipments",
  {
    id: id().primaryKey(),
    orderId: id("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict", onUpdate: "cascade" }),
    provider: mysqlEnum("provider", ["mock", "shiprocket", "manual"]).notNull(),
    direction: mysqlEnum("direction", ["outbound", "reverse"]).default("outbound").notNull(),
    providerShipmentId: varchar("provider_shipment_id", { length: 160 }),
    providerOrderId: varchar("provider_order_id", { length: 160 }),
    awb: varchar("awb", { length: 120 }),
    carrier: varchar("carrier", { length: 160 }),
    service: varchar("service", { length: 160 }),
    status: mysqlEnum("status", [
      "draft",
      "created",
      "pickup_scheduled",
      "picked_up",
      "in_transit",
      "out_for_delivery",
      "delivered",
      "delivery_failed",
      "cancelled",
      "rto_in_transit",
      "rto_delivered",
    ])
      .default("draft")
      .notNull(),
    trackingUrl: varchar("tracking_url", { length: 1024 }),
    labelUrl: varchar("label_url", { length: 1024 }),
    manifestUrl: varchar("manifest_url", { length: 1024 }),
    shippingAddress: json("shipping_address").$type<AddressSnapshot>().notNull(),
    weightGrams: int("weight_grams", { unsigned: true }).notNull(),
    dimensions: json("dimensions").$type<{ lengthCm: number; widthCm: number; heightCm: number }>(),
    shippedAt: timestamp("shipped_at", { mode: "date", fsp: 3 }),
    deliveredAt: timestamp("delivered_at", { mode: "date", fsp: 3 }),
    cancelledAt: timestamp("cancelled_at", { mode: "date", fsp: 3 }),
    providerPayload: json("provider_payload").$type<JsonObject>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("shipments_provider_id_unique").on(table.provider, table.providerShipmentId),
    uniqueIndex("shipments_awb_unique").on(table.awb),
    uniqueIndex("shipments_order_direction_unique").on(table.orderId, table.direction),
    index("shipments_order_status_idx").on(table.orderId, table.status),
    index("shipments_status_created_idx").on(table.status, table.createdAt),
  ],
);

export const shipmentEvents = mysqlTable(
  "shipment_events",
  {
    id: id().primaryKey(),
    shipmentId: id("shipment_id")
      .notNull()
      .references(() => shipments.id, { onDelete: "cascade", onUpdate: "cascade" }),
    providerEventId: varchar("provider_event_id", { length: 180 }),
    statusCode: varchar("status_code", { length: 80 }).notNull(),
    description: varchar("description", { length: 500 }).notNull(),
    location: varchar("location", { length: 240 }),
    occurredAt: timestamp("occurred_at", { mode: "date", fsp: 3 }).notNull(),
    payload: json("payload").$type<JsonObject>(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("shipment_events_provider_event_unique").on(
      table.shipmentId,
      table.providerEventId,
    ),
    index("shipment_events_timeline_idx").on(table.shipmentId, table.occurredAt),
  ],
);

export const returns = mysqlTable(
  "returns",
  {
    id: id().primaryKey(),
    returnNumber: varchar("return_number", { length: 32 }).notNull(),
    requestFingerprint: varchar("request_fingerprint", { length: 64 }).notNull(),
    orderId: id("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict", onUpdate: "cascade" }),
    shipmentId: id("shipment_id").references(() => shipments.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    refundId: id("refund_id").references(() => refunds.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    manualPayoutReference: varchar("manual_payout_reference", { length: 160 }),
    manualPayoutIdempotencyHash: varchar("manual_payout_idempotency_hash", { length: 64 }),
    status: mysqlEnum("status", [
      "requested",
      "approved",
      "rejected",
      "pickup_scheduled",
      "in_transit",
      "received",
      "inspected",
      "refund_pending",
      "refunded",
      "closed",
      "cancelled",
    ])
      .default("requested")
      .notNull(),
    reason: varchar("reason", { length: 500 }).notNull(),
    customerNote: text("customer_note"),
    adminNote: text("admin_note"),
    requestedAt: timestamp("requested_at", { mode: "date", fsp: 3 }).defaultNow().notNull(),
    approvedAt: timestamp("approved_at", { mode: "date", fsp: 3 }),
    receivedAt: timestamp("received_at", { mode: "date", fsp: 3 }),
    inspectedAt: timestamp("inspected_at", { mode: "date", fsp: 3 }),
    restockedAt: timestamp("restocked_at", { mode: "date", fsp: 3 }),
    payoutConfirmedAt: timestamp("payout_confirmed_at", { mode: "date", fsp: 3 }),
    closedAt: timestamp("closed_at", { mode: "date", fsp: 3 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("returns_return_number_unique").on(table.returnNumber),
    uniqueIndex("returns_request_fingerprint_unique").on(table.requestFingerprint),
    uniqueIndex("returns_refund_unique").on(table.refundId),
    uniqueIndex("returns_manual_payout_reference_unique").on(table.manualPayoutReference),
    uniqueIndex("returns_manual_payout_idempotency_unique").on(
      table.manualPayoutIdempotencyHash,
    ),
    index("returns_order_status_idx").on(table.orderId, table.status),
    index("returns_status_requested_idx").on(table.status, table.requestedAt),
  ],
);

export const returnItems = mysqlTable(
  "return_items",
  {
    id: id().primaryKey(),
    returnId: id("return_id")
      .notNull()
      .references(() => returns.id, { onDelete: "cascade", onUpdate: "cascade" }),
    orderItemId: id("order_item_id")
      .notNull()
      .references(() => orderItems.id, { onDelete: "restrict", onUpdate: "cascade" }),
    quantity: int("quantity", { unsigned: true }).notNull(),
    acceptedQuantity: int("accepted_quantity", { unsigned: true }).default(0).notNull(),
    reason: varchar("reason", { length: 80 }).notNull(),
    customerNote: text("customer_note"),
    condition: mysqlEnum("condition", ["pending", "resellable", "damaged", "missing"])
      .default("pending")
      .notNull(),
    resolution: mysqlEnum("resolution", ["refund", "replacement", "store_credit", "reject"]),
    refundAmountPaise: money("refund_amount_paise").default(0).notNull(),
    inspectionNote: text("inspection_note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("return_items_return_order_item_unique").on(table.returnId, table.orderItemId),
    index("return_items_order_item_idx").on(table.orderItemId),
    check("return_items_quantity_check", sql`${table.quantity} > 0`),
    check("return_items_accepted_quantity_check", sql`${table.acceptedQuantity} <= ${table.quantity}`),
  ],
);

// ---------------------------------------------------------------------------
// Admin identity, RBAC and audit
// ---------------------------------------------------------------------------

export const roles = mysqlTable(
  "roles",
  {
    id: id().primaryKey(),
    key: varchar("key", { length: 80 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    description: varchar("description", { length: 500 }),
    system: boolean("system").default(false).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex("roles_key_unique").on(table.key)],
);

export const permissions = mysqlTable(
  "permissions",
  {
    id: id().primaryKey(),
    key: varchar("key", { length: 120 }).notNull(),
    description: varchar("description", { length: 500 }),
    createdAt: createdAt(),
  },
  (table) => [uniqueIndex("permissions_key_unique").on(table.key)],
);

export const rolePermissions = mysqlTable(
  "role_permissions",
  {
    roleId: id("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade", onUpdate: "cascade" }),
    permissionId: id("permission_id")
      .notNull()
      .references(() => permissions.id, { onDelete: "cascade", onUpdate: "cascade" }),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.roleId, table.permissionId], name: "role_permissions_pk" }),
    index("role_permissions_permission_idx").on(table.permissionId),
  ],
);

export const adminUsers = mysqlTable(
  "admin_users",
  {
    id: id().primaryKey(),
    email: varchar("email", { length: 320 }).notNull(),
    displayName: varchar("display_name", { length: 180 }).notNull(),
    passwordHash: varchar("password_hash", { length: 255 }).notNull(),
    status: mysqlEnum("status", ["invited", "active", "locked", "disabled"])
      .default("invited")
      .notNull(),
    totpSecretEncrypted: text("totp_secret_encrypted"),
    totpEnabledAt: timestamp("totp_enabled_at", { mode: "date", fsp: 3 }),
    failedLoginCount: int("failed_login_count", { unsigned: true }).default(0).notNull(),
    lockedUntil: timestamp("locked_until", { mode: "date", fsp: 3 }),
    lastLoginAt: timestamp("last_login_at", { mode: "date", fsp: 3 }),
    passwordChangedAt: timestamp("password_changed_at", { mode: "date", fsp: 3 }),
    invitedAt: timestamp("invited_at", { mode: "date", fsp: 3 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (table) => [
    uniqueIndex("admin_users_email_unique").on(table.email),
    index("admin_users_status_idx").on(table.status),
    index("admin_users_deleted_idx").on(table.deletedAt),
  ],
);

export const adminUserRoles = mysqlTable(
  "admin_user_roles",
  {
    adminUserId: id("admin_user_id")
      .notNull()
      .references(() => adminUsers.id, { onDelete: "cascade", onUpdate: "cascade" }),
    roleId: id("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade", onUpdate: "cascade" }),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.adminUserId, table.roleId], name: "admin_user_roles_pk" }),
    index("admin_user_roles_role_idx").on(table.roleId),
  ],
);

export const adminSessions = mysqlTable(
  "admin_sessions",
  {
    id: id().primaryKey(),
    adminUserId: id("admin_user_id")
      .notNull()
      .references(() => adminUsers.id, { onDelete: "cascade", onUpdate: "cascade" }),
    tokenHash: varchar("token_hash", { length: 128 }).notNull(),
    csrfTokenHash: varchar("csrf_token_hash", { length: 128 }).notNull(),
    ipHash: varchar("ip_hash", { length: 128 }),
    userAgent: varchar("user_agent", { length: 500 }),
    expiresAt: timestamp("expires_at", { mode: "date", fsp: 3 }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { mode: "date", fsp: 3 })
      .defaultNow()
      .notNull(),
    revokedAt: timestamp("revoked_at", { mode: "date", fsp: 3 }),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("admin_sessions_token_hash_unique").on(table.tokenHash),
    index("admin_sessions_user_expiry_idx").on(table.adminUserId, table.expiresAt),
    index("admin_sessions_expiry_idx").on(table.expiresAt),
  ],
);

export const auditLogs = mysqlTable(
  "audit_logs",
  {
    id: id().primaryKey(),
    adminUserId: id("admin_user_id").references(() => adminUsers.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    action: varchar("action", { length: 160 }).notNull(),
    entityType: varchar("entity_type", { length: 100 }).notNull(),
    entityId: varchar("entity_id", { length: 160 }),
    requestId: varchar("request_id", { length: 80 }),
    ipHash: varchar("ip_hash", { length: 128 }),
    before: json("before").$type<JsonObject>(),
    after: json("after").$type<JsonObject>(),
    metadata: json("metadata").$type<JsonObject>(),
    createdAt: createdAt(),
  },
  (table) => [
    index("audit_logs_admin_created_idx").on(table.adminUserId, table.createdAt),
    index("audit_logs_entity_created_idx").on(table.entityType, table.entityId, table.createdAt),
    index("audit_logs_action_created_idx").on(table.action, table.createdAt),
    index("audit_logs_request_idx").on(table.requestId),
  ],
);

// ---------------------------------------------------------------------------
// Reliability, integrations and configuration
// ---------------------------------------------------------------------------

export const outboxMessages = mysqlTable(
  "outbox_messages",
  {
    id: id().primaryKey(),
    topic: varchar("topic", { length: 160 }).notNull(),
    aggregateType: varchar("aggregate_type", { length: 100 }).notNull(),
    aggregateId: varchar("aggregate_id", { length: 160 }).notNull(),
    payload: json("payload").$type<JsonObject>().notNull(),
    status: mysqlEnum("status", ["pending", "processing", "sent", "failed", "dead"])
      .default("pending")
      .notNull(),
    attempts: int("attempts", { unsigned: true }).default(0).notNull(),
    availableAt: timestamp("available_at", { mode: "date", fsp: 3 })
      .defaultNow()
      .notNull(),
    lockedAt: timestamp("locked_at", { mode: "date", fsp: 3 }),
    lockedBy: varchar("locked_by", { length: 120 }),
    processedAt: timestamp("processed_at", { mode: "date", fsp: 3 }),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("outbox_messages_dispatch_idx").on(table.status, table.availableAt),
    index("outbox_messages_aggregate_idx").on(table.aggregateType, table.aggregateId),
  ],
);

export const settings = mysqlTable(
  "settings",
  {
    key: varchar("key", { length: 160 }).primaryKey(),
    value: json("value").$type<unknown>().notNull(),
    description: varchar("description", { length: 500 }),
    public: boolean("public").default(false).notNull(),
    updatedByAdminUserId: id("updated_by_admin_user_id").references(() => adminUsers.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("settings_public_idx").on(table.public)],
);

export const idempotencyKeys = mysqlTable(
  "idempotency_keys",
  {
    id: id().primaryKey(),
    scope: varchar("scope", { length: 100 }).notNull(),
    key: varchar("key", { length: 180 }).notNull(),
    requestHash: varchar("request_hash", { length: 128 }).notNull(),
    status: mysqlEnum("status", ["processing", "completed", "failed"])
      .default("processing")
      .notNull(),
    responseStatus: int("response_status", { unsigned: true }),
    responseBody: json("response_body").$type<JsonObject>(),
    resourceType: varchar("resource_type", { length: 100 }),
    resourceId: varchar("resource_id", { length: 160 }),
    expiresAt: timestamp("expires_at", { mode: "date", fsp: 3 }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("idempotency_keys_scope_key_unique").on(table.scope, table.key),
    index("idempotency_keys_expiry_idx").on(table.expiresAt),
    index("idempotency_keys_resource_idx").on(table.resourceType, table.resourceId),
  ],
);

export const webhookEvents = mysqlTable(
  "webhook_events",
  {
    id: id().primaryKey(),
    provider: mysqlEnum("provider", ["razorpay", "shiprocket", "mock"]).notNull(),
    providerEventId: varchar("provider_event_id", { length: 180 }).notNull(),
    eventType: varchar("event_type", { length: 160 }).notNull(),
    signature: varchar("signature", { length: 512 }),
    payloadHash: varchar("payload_hash", { length: 128 }).notNull(),
    payload: json("payload").$type<JsonObject>().notNull(),
    status: mysqlEnum("status", ["received", "processing", "processed", "ignored", "failed"])
      .default("received")
      .notNull(),
    attempts: int("attempts", { unsigned: true }).default(0).notNull(),
    lastError: text("last_error"),
    receivedAt: timestamp("received_at", { mode: "date", fsp: 3 })
      .defaultNow()
      .notNull(),
    processedAt: timestamp("processed_at", { mode: "date", fsp: 3 }),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("webhook_events_provider_event_unique").on(
      table.provider,
      table.providerEventId,
    ),
    index("webhook_events_dispatch_idx").on(table.status, table.receivedAt),
    index("webhook_events_type_idx").on(table.provider, table.eventType, table.receivedAt),
  ],
);

export const schema = {
  categories,
  products,
  productVariants,
  productMedia,
  productTags,
  collections,
  collectionProducts,
  customers,
  customerAddresses,
  guestSessions,
  carts,
  cartItems,
  wishlists,
  wishlistItems,
  checkoutQuotes,
  orders,
  orderItems,
  orderStatusHistory,
  inventory,
  inventoryMovements,
  inventoryReservations,
  payments,
  refunds,
  shipments,
  shipmentEvents,
  returns,
  returnItems,
  roles,
  permissions,
  rolePermissions,
  adminUsers,
  adminUserRoles,
  adminSessions,
  auditLogs,
  outboxMessages,
  settings,
  idempotencyKeys,
  webhookEvents,
};

export type SunaarSchema = typeof schema;
