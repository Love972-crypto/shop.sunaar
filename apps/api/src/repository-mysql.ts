import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";

import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import {
  optionSignatureFor,
  type JewellerySpecifications,
} from "@sunaar/contracts";
import {
  adminSessions,
  adminUserRoles,
  adminUsers,
  auditLogs,
  cartItems,
  carts,
  categories,
  checkoutQuotes,
  collectionProducts,
  collections,
  createDatabase,
  guestSessions,
  idempotencyKeys,
  inventory,
  inventoryMovements,
  inventoryReservations,
  orderItems,
  orders,
  orderStatusHistory,
  outboxMessages,
  payments,
  productMedia,
  products,
  productTags,
  productVariants,
  refunds,
  returnItems,
  returns,
  roles,
  shipmentEvents,
  shipments,
  webhookEvents,
  wishlistItems,
  wishlists,
  type DatabaseHandle,
  type SunaarDatabase,
  type TransactionClient,
} from "@sunaar/database";

import {
  DomainError,
  type Address,
  type AdminLoginChallenge,
  type AdminRole,
  type AdminSession,
  type AdminUser,
  type AuditLog,
  type Cart,
  type CheckoutQuote,
  type Collection,
  type FulfillmentStatus,
  type GuestSession,
  type IdempotencyRecord,
  type InventoryMovement,
  type InventoryRecord,
  type InventoryReservation,
  type Order,
  type OrderStatus,
  type OrderStatusEvent,
  type OutboxMessage,
  type Payment,
  type PaymentStatus,
  type Product,
  type ProductMedia,
  type ProductVariant,
  type QuoteLine,
  type Refund,
  type ReturnRequest,
  type ReservationStatus,
  type Shipment,
  type ShipmentEvent,
  type WebhookEvent,
  type Wishlist,
} from "./domain.js";
import type {
  CleanupResult,
  CommerceRepository,
  CreateProductWithOpeningStockInput,
} from "./repository.js";

type QueryClient = SunaarDatabase | TransactionClient;
type JsonRecord = Record<string, unknown>;

const toIso = (value: Date | string): string =>
  value instanceof Date ? value.toISOString() : new Date(value).toISOString();
const asDate = (value: string): Date => new Date(value);
const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");
const LIVE_REFUND_IDEMPOTENCY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const stableId = (value: string): string => {
  const hash = sha256(`sunaar:mysql-repository:${value}`);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
};
const parseJson = <T>(value: string | null | undefined, fallback: T): T => {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
};
const isMySqlDuplicateKey = (error: unknown, depth = 0): boolean => {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; errno?: unknown; cause?: unknown };
  return (
    candidate.code === "ER_DUP_ENTRY" ||
    candidate.errno === 1062 ||
    (depth < 4 && isMySqlDuplicateKey(candidate.cause, depth + 1))
  );
};

const domainProductMetadata = (product: Product): string =>
  JSON.stringify({
    categoryLabel: product.categoryLabel,
  });

const productDatabaseMetadata = (product: Product) => ({
  specifications: product.specifications,
  careInstructions: product.careInstructions,
  commerceMode: product.commerceMode,
});

const productTypes = new Set<JewellerySpecifications["productType"]>([
  "ring",
  "earring",
  "bangle",
  "chain",
  "necklace",
  "set",
]);

const fallbackJewellerySpecifications = (
  category: string,
  materialHint = "",
): JewellerySpecifications => {
  const normalizedMaterial = materialHint.toLowerCase();
  const productType = productTypes.has(category as JewellerySpecifications["productType"])
    ? (category as JewellerySpecifications["productType"])
    : "set";
  const metal: JewellerySpecifications["metal"] = normalizedMaterial.includes("rose")
    ? "Rose Gold"
    : normalizedMaterial.includes("dual")
      ? "Dual-tone Gold"
      : "Yellow Gold";
  return {
    productType,
    metal,
    purity: normalizedMaterial.includes("18k") ? "18K" : "22K",
    stoneType: "Showroom confirmation required",
    grossWeightGrams: 10,
    netMetalWeightGrams: 9.6,
    stoneCarat: null,
    certificationStatus: "showroom_confirmation_required",
    specificationStatus: "synthetic",
  };
};

const metalDatabasePresentation = {
  "Yellow Gold": { code: "yellow-gold", hex: "#C9A452" },
  "Rose Gold": { code: "rose-gold", hex: "#B98272" },
  "Dual-tone Gold": { code: "dual-tone-gold", hex: "#B7A27C" },
} as const;

const PRODUCT_TAG_FORMAT_MARKER = "__sunaar_catalogue_v2";
const PRODUCT_OCCASION_PREFIX = "__sunaar_occasion:";

const encodedProductTags = (product: Product): string[] => [
  PRODUCT_TAG_FORMAT_MARKER,
  ...new Set([
    ...product.tags,
    ...product.occasions.map((occasion) => `${PRODUCT_OCCASION_PREFIX}${occasion}`),
  ]),
];

const decodedProductTags = (rawTags: string[]): { occasions: string[]; tags: string[] } => {
  if (rawTags.includes(PRODUCT_TAG_FORMAT_MARKER)) {
    return {
      occasions: rawTags
        .filter((tag) => tag.startsWith(PRODUCT_OCCASION_PREFIX))
        .map((tag) => tag.slice(PRODUCT_OCCASION_PREFIX.length)),
      tags: rawTags.filter(
        (tag) => tag !== PRODUCT_TAG_FORMAT_MARKER && !tag.startsWith(PRODUCT_OCCASION_PREFIX),
      ),
    };
  }
  return {
    occasions: rawTags
      .map((tag) => knownOccasions.get(tag))
      .filter((value): value is string => Boolean(value)),
    tags: rawTags.filter((tag) => !knownOccasions.has(tag)),
  };
};

const PRODUCT_MEDIA_CONTENT_TYPES = new Set<ProductMedia["contentType"]>([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
]);

const knownOccasions = new Map<string, string>([
  ["everyday", "Everyday"],
  ["festive", "Festive"],
  ["party", "Party"],
  ["wedding-guest", "Wedding Guest"],
  ["night-out", "Night Out"],
  ["work", "Work"],
  ["cocktail", "Cocktail"],
]);

const badgeToDb = (badge: Product["badge"]): "new" | "bestseller" | "limited" | null =>
  badge ? (badge.toLowerCase() as "new" | "bestseller" | "limited") : null;
const badgeFromDb = (badge: "new" | "bestseller" | "limited" | null): Product["badge"] =>
  badge === "new" ? "New" : badge === "bestseller" ? "Bestseller" : badge === "limited" ? "Limited" : null;

const mediaRowsForProduct = (product: Product, now?: Date) => {
  const authoritative = [...(product.media ?? [])].sort(
    (left, right) => left.position - right.position,
  );
  if (authoritative.length > 0) {
    return authoritative.map((media) => ({
      id: media.id,
      productId: product.id,
      kind: "image" as const,
      role: media.position === 0 ? "primary" as const : "detail" as const,
      url: media.url,
      storageKey: media.storageKey,
      altText: media.alt,
      mimeType: media.contentType,
      width: media.width,
      height: media.height,
      bytes: media.bytes,
      sortOrder: media.position,
      status: "ready" as const,
      ...(now ? { createdAt: now, updatedAt: now } : {}),
    }));
  }
  return [
    ...(product.image
      ? [{
          id: stableId(`media:${product.id}:primary`),
          productId: product.id,
          kind: "image" as const,
          role: "primary" as const,
          url: product.image,
          storageKey: null,
          altText: `${product.name} — full piece`,
          mimeType: null,
          width: null,
          height: null,
          bytes: null,
          sortOrder: 0,
          status: "ready" as const,
          ...(now ? { createdAt: now, updatedAt: now } : {}),
        }]
      : []),
    ...(product.alternateImage
      ? [{
          id: stableId(`media:${product.id}:alternate`),
          productId: product.id,
          kind: "image" as const,
          role: "detail" as const,
          url: product.alternateImage,
          storageKey: null,
          altText: `${product.name} — same-source detail crop`,
          mimeType: null,
          width: null,
          height: null,
          bytes: null,
          sortOrder: 1,
          status: "ready" as const,
          ...(now ? { createdAt: now, updatedAt: now } : {}),
        }]
      : []),
  ];
};

const requireActiveCollections = async (
  database: QueryClient,
  collectionSlugs: readonly string[],
): Promise<Map<string, string>> => {
  const slugs = [...new Set(collectionSlugs)];
  if (slugs.length === 0) return new Map();
  const rows = await database
    .select({ id: collections.id, slug: collections.slug })
    .from(collections)
    .where(
      and(
        inArray(collections.slug, slugs),
        eq(collections.status, "active"),
        isNull(collections.deletedAt),
      ),
    );
  const collectionIds = new Map(rows.map((row) => [row.slug, row.id]));
  const missing = slugs.filter((slug) => !collectionIds.has(slug));
  if (missing.length > 0) {
    throw new DomainError(
      400,
      "COLLECTION_NOT_FOUND",
      "Every product collection must already exist and be active",
      { collectionSlugs: missing },
    );
  }
  return collectionIds;
};

const toDbAddress = (address: Address) => ({
  name: address.fullName,
  phone: address.phone,
  line1: address.line1,
  ...(address.line2 ? { line2: address.line2 } : {}),
  city: address.city,
  state: address.state,
  postalCode: address.postalCode,
  country: address.country,
});
const fromDbAddress = (address: {
  name: string;
  phone?: string;
  line1: string;
  line2?: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}): Address => ({
  fullName: address.name,
  phone: address.phone ?? "",
  line1: address.line1,
  line2: address.line2 ?? null,
  city: address.city,
  state: address.state,
  postalCode: address.postalCode,
  country: "IN",
});

const orderStatusToDb = (status: OrderStatus) => status;
const paymentStatusToDb = (status: PaymentStatus) => status;
const fulfillmentStatusToDb = (status: FulfillmentStatus) => status;

const shipmentStatusToDb = (status: string) => {
  const normalized = status.toLowerCase().replace(/[ -]+/g, "_");
  const supported = new Set([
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
  ]);
  return (supported.has(normalized) ? normalized : "created") as
    | "draft"
    | "created"
    | "pickup_scheduled"
    | "picked_up"
    | "in_transit"
    | "out_for_delivery"
    | "delivered"
    | "delivery_failed"
    | "cancelled"
    | "rto_in_transit"
    | "rto_delivered";
};

export type MySqlCommerceRepositoryOptions = {
  databaseUrl?: string;
  database?: DatabaseHandle;
  encryptionKey?: string;
  mediaOrigin?: string;
};

/**
 * Production repository for the CommerceRepository contract.
 *
 * The adapter owns no domain state. Every mutation is persisted immediately,
 * and inventory/order-sensitive operations use MySQL transactions and row locks.
 */
export class MySqlCommerceRepository implements CommerceRepository {
  readonly driver = "mysql" as const;
  readonly database: DatabaseHandle;
  private readonly encryptionKeyMaterial: string | undefined;
  private readonly mediaOrigin: string;

  constructor(options: MySqlCommerceRepositoryOptions = {}) {
    this.database = options.database ?? createDatabase(options.databaseUrl);
    this.encryptionKeyMaterial =
      options.encryptionKey ??
      process.env.ADMIN_DATA_ENCRYPTION_KEY ??
      process.env.COOKIE_SECRET;
    this.mediaOrigin = (options.mediaOrigin ?? process.env.MEDIA_ORIGIN ?? "http://localhost:3200")
      .replace(/\/$/u, "");
  }

  async close(): Promise<void> {
    await this.database.close();
  }

  async ping(): Promise<void> {
    await this.database.db.execute(sql`select 1 as ok`);
  }

  nextId(prefix: string): string {
    void prefix;
    return randomUUID();
  }

  nextOrderNumber(now: Date): string {
    const numeric = randomBytes(6).readUIntBE(0, 6).toString().padStart(12, "0").slice(-12);
    return `SUN-${now.getUTCFullYear()}-${numeric}`;
  }

  private encryptionKey(): Buffer {
    if (!this.encryptionKeyMaterial || this.encryptionKeyMaterial.length < 32) {
      throw new DomainError(
        500,
        "MYSQL_ENCRYPTION_KEY_REQUIRED",
        "ADMIN_DATA_ENCRYPTION_KEY (or COOKIE_SECRET) must contain at least 32 characters",
      );
    }
    return createHash("sha256").update(this.encryptionKeyMaterial).digest();
  }

  private encrypt(value: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.encryptionKey(), iv);
    const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1.${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
  }

  private decrypt(value: string): string {
    const [version, ivPart, tagPart, encryptedPart] = value.split(".");
    if (version !== "v1" || !ivPart || !tagPart || !encryptedPart) {
      throw new DomainError(500, "ENCRYPTED_DATA_INVALID", "Encrypted repository data is invalid");
    }
    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.encryptionKey(),
      Buffer.from(ivPart, "base64url"),
    );
    decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(encryptedPart, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  }

  private mediaUrl(value: string): string {
    if (!value || /^(?:https?:|data:|blob:)/iu.test(value)) return value;
    return new URL(value.startsWith("/") ? value : `/${value}`, `${this.mediaOrigin}/`).toString();
  }

  private async hydrateProducts(includeInactive = false): Promise<Product[]> {
    const baseRows = await this.database.db
      .select({ product: products, category: categories })
      .from(products)
      .innerJoin(categories, eq(products.categoryId, categories.id))
      .where(
        and(
          isNull(products.deletedAt),
          isNull(categories.deletedAt),
          includeInactive ? undefined : eq(products.status, "active"),
        ),
      )
      .orderBy(asc(products.createdAt));
    if (baseRows.length === 0) return [];

    const productIds = baseRows.map(({ product }) => product.id);
    const [variantRows, mediaRows, tagRows, membershipRows] = await Promise.all([
      this.database.db
        .select()
        .from(productVariants)
        .where(and(inArray(productVariants.productId, productIds), isNull(productVariants.deletedAt)))
        .orderBy(asc(productVariants.sortOrder)),
      this.database.db
        .select()
        .from(productMedia)
        .where(and(inArray(productMedia.productId, productIds), isNull(productMedia.deletedAt)))
        .orderBy(asc(productMedia.sortOrder)),
      this.database.db
        .select()
        .from(productTags)
        .where(inArray(productTags.productId, productIds)),
      this.database.db
        .select({ productId: collectionProducts.productId, slug: collections.slug })
        .from(collectionProducts)
        .innerJoin(collections, eq(collectionProducts.collectionId, collections.id))
        .where(
          and(
            inArray(collectionProducts.productId, productIds),
            eq(collections.status, "active"),
            isNull(collections.deletedAt),
          ),
        ),
    ]);

    return baseRows.map(({ product, category }) => {
      const metadata = parseJson<{
        categoryLabel?: string;
        occasions?: string[];
        tags?: string[];
        collectionSlugs?: string[];
      }>(product.shortDescription, {});
      const jewelleryMetadata = product.metadata;
      const specifications =
        jewelleryMetadata?.specifications ??
        fallbackJewellerySpecifications(category.slug, product.fabric ?? "");
      const rawTags = tagRows.filter((row) => row.productId === product.id).map((row) => row.tag);
      const decodedTags = decodedProductTags(rawTags);
      const productMediaRows = mediaRows.filter((row) => row.productId === product.id);
      const primary = productMediaRows.find((row) => row.role === "primary")?.url ?? "";
      const alternate = productMediaRows.find(
        (row) => row.role === "detail" || row.role === "alternate",
      )?.url ?? null;
      const authoritativeMedia = productMediaRows.flatMap((row): ProductMedia[] => {
        const contentType = row.mimeType as ProductMedia["contentType"] | null;
        if (
          !row.storageKey ||
          !contentType ||
          !PRODUCT_MEDIA_CONTENT_TYPES.has(contentType) ||
          !row.width ||
          !row.height ||
          !row.bytes
        ) {
          return [];
        }
        return [{
          id: row.id,
          type: "image",
          url: this.mediaUrl(row.url),
          alt: row.altText,
          width: row.width,
          height: row.height,
          position: row.sortOrder,
          contentType,
          bytes: row.bytes,
          storageKey: row.storageKey,
        }];
      });
      const variants: ProductVariant[] = variantRows
        .filter((row) => row.productId === product.id)
        .map((variant) => {
          const optionValues = variant.optionValues ?? { size: variant.size };
          return {
            id: variant.id,
            productId: product.id,
            sku: variant.sku,
            size: variant.size,
            optionValues,
            optionSignature: variant.optionSignature ?? optionSignatureFor(optionValues),
            pricePaise: variant.pricePaise,
            compareAtPaise: null,
            active: variant.status === "active" && !variant.deletedAt,
          };
        });

      return {
        id: product.id,
        slug: product.slug,
        name: product.name,
        category: category.slug,
        categoryLabel: metadata.categoryLabel ?? category.name,
        description: product.description,
        specifications,
        commerceMode: jewelleryMetadata?.commerceMode ?? "demo",
        careInstructions:
          jewelleryMetadata?.careInstructions ??
          product.care ??
          "Keep dry, store separately and request professional jewellery care at a Sunaar showroom.",
        image: this.mediaUrl(primary),
        alternateImage: alternate ? this.mediaUrl(alternate) : null,
        ...(authoritativeMedia.length > 0 ? { media: authoritativeMedia } : {}),
        badge: badgeFromDb(product.badge),
        occasions: metadata.occasions ?? decodedTags.occasions,
        tags: metadata.tags ?? decodedTags.tags,
        collectionSlugs:
          metadata.collectionSlugs ??
          membershipRows.filter((row) => row.productId === product.id).map((row) => row.slug),
        status: product.status,
        variants,
        publishedAt: product.publishedAt ? toIso(product.publishedAt) : null,
        createdAt: toIso(product.createdAt),
        updatedAt: toIso(product.updatedAt),
      };
    });
  }

  async listProducts(includeInactive = false): Promise<Product[]> {
    return this.hydrateProducts(includeInactive);
  }

  async getProductById(id: string): Promise<Product | null> {
    return (await this.hydrateProducts(true)).find((product) => product.id === id) ?? null;
  }

  async getProductBySlug(slug: string): Promise<Product | null> {
    return (await this.hydrateProducts(true)).find((product) => product.slug === slug) ?? null;
  }

  async saveProduct(product: Product): Promise<void> {
    await this.database.transaction(async (tx) => {
      const collectionIds = await requireActiveCollections(tx, product.collectionSlugs);
      const [existingCategory] = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.slug, product.category))
        .limit(1);
      const categoryId = existingCategory?.id ?? stableId(`category:${product.category}`);
      const metalPresentation = metalDatabasePresentation[product.specifications.metal];
      await tx
        .insert(categories)
        .values({
          id: categoryId,
          slug: product.category,
          name: product.categoryLabel,
          status: "active",
        })
        .onDuplicateKeyUpdate({
          set: { name: product.categoryLabel, status: "active", deletedAt: null, updatedAt: new Date() },
        });

      await tx
        .insert(products)
        .values({
          id: product.id,
          externalReference: product.id,
          categoryId,
          slug: product.slug,
          name: product.name,
          shortDescription: domainProductMetadata(product),
          description: product.description,
          fabric: `${product.specifications.purity} ${product.specifications.metal}`,
          fit: "Showroom sizing confirmation required",
          care: product.careInstructions,
          metadata: productDatabaseMetadata(product),
          badge: badgeToDb(product.badge),
          status: product.status,
          publishedAt: product.publishedAt
            ? asDate(product.publishedAt)
            : product.status === "active"
              ? asDate(product.updatedAt)
              : null,
          createdAt: asDate(product.createdAt),
          updatedAt: asDate(product.updatedAt),
        })
        .onDuplicateKeyUpdate({
          set: {
            categoryId,
            slug: product.slug,
            name: product.name,
            shortDescription: domainProductMetadata(product),
            description: product.description,
            fabric: `${product.specifications.purity} ${product.specifications.metal}`,
            fit: "Showroom sizing confirmation required",
            care: product.careInstructions,
            metadata: productDatabaseMetadata(product),
            badge: badgeToDb(product.badge),
            status: product.status,
            publishedAt: product.publishedAt
              ? asDate(product.publishedAt)
              : product.status === "active"
                ? asDate(product.updatedAt)
                : null,
            deletedAt: null,
            updatedAt: asDate(product.updatedAt),
          },
        });

      const currentVariantIds = product.variants.map((variant) => variant.id);
      if (currentVariantIds.length) {
        await tx
          .update(productVariants)
          .set({ status: "archived", deletedAt: asDate(product.updatedAt) })
          .where(
            and(
              eq(productVariants.productId, product.id),
              notInArray(productVariants.id, currentVariantIds),
            ),
          );
      } else {
        await tx
          .update(productVariants)
          .set({ status: "archived", deletedAt: asDate(product.updatedAt) })
          .where(eq(productVariants.productId, product.id));
      }
      for (const variant of product.variants) {
        await tx
          .insert(productVariants)
          .values({
            id: variant.id,
            productId: product.id,
            sku: variant.sku,
            title: Object.values(variant.optionValues).join(" / "),
            size: variant.size,
            optionValues: variant.optionValues,
            optionSignature: variant.optionSignature,
            colorCode: metalPresentation.code,
            colorName: product.specifications.metal,
            colorHex: metalPresentation.hex,
            pricePaise: variant.pricePaise,
            compareAtPricePaise: variant.compareAtPaise,
            status: variant.active ? "active" : "archived",
            deletedAt: null,
          })
          .onDuplicateKeyUpdate({
            set: {
              sku: variant.sku,
              title: Object.values(variant.optionValues).join(" / "),
              size: variant.size,
              optionValues: variant.optionValues,
              optionSignature: variant.optionSignature,
              colorCode: metalPresentation.code,
              colorName: product.specifications.metal,
              colorHex: metalPresentation.hex,
              pricePaise: variant.pricePaise,
              compareAtPricePaise: variant.compareAtPaise,
              status: variant.active ? "active" : "archived",
              deletedAt: null,
              updatedAt: asDate(product.updatedAt),
            },
          });
      }

      await tx.delete(productMedia).where(eq(productMedia.productId, product.id));
      const mediaValues = mediaRowsForProduct(product);
      if (mediaValues.length) await tx.insert(productMedia).values(mediaValues);

      await tx.delete(productTags).where(eq(productTags.productId, product.id));
      const tags = encodedProductTags(product);
      if (tags.length) {
        await tx.insert(productTags).values(tags.map((tag) => ({ productId: product.id, tag })));
      }

      await tx.delete(collectionProducts).where(eq(collectionProducts.productId, product.id));
      for (const [sortOrder, slug] of product.collectionSlugs.entries()) {
        const collectionId = collectionIds.get(slug)!;
        await tx.insert(collectionProducts).values({ collectionId, productId: product.id, sortOrder });
      }
    });
  }

  async createProductWithOpeningStock(
    input: CreateProductWithOpeningStockInput,
  ): Promise<{ productId: string; replayed: boolean }> {
    try {
      return await this.database.transaction(async (tx) => {
        if (input.idempotency.resourceId !== input.product.id) {
          throw new DomainError(
            500,
            "IDEMPOTENCY_RESOURCE_INVALID",
            "Product idempotency resource is invalid",
          );
        }
        try {
          await tx.insert(idempotencyKeys).values({
            id: stableId(`idempotency:${input.idempotency.scope}:${input.idempotency.key}`),
            scope: input.idempotency.scope,
            key: input.idempotency.key,
            requestHash: input.idempotency.requestHash,
            status: "processing",
            resourceType: "product",
            resourceId: input.product.id,
            expiresAt: new Date(input.now.getTime() + 7 * 24 * 60 * 60 * 1000),
            createdAt: input.now,
            updatedAt: input.now,
          });
        } catch (error) {
          if (!isMySqlDuplicateKey(error)) throw error;
          await tx.execute(
            sql`select id from idempotency_keys where scope = ${input.idempotency.scope} and \`key\` = ${input.idempotency.key} for update`,
          );
          const [existingClaim] = await tx
            .select()
            .from(idempotencyKeys)
            .where(
              and(
                eq(idempotencyKeys.scope, input.idempotency.scope),
                eq(idempotencyKeys.key, input.idempotency.key),
              ),
            )
            .limit(1);
          if (!existingClaim) {
            throw new DomainError(
              409,
              "IDEMPOTENCY_RACE_UNRESOLVED",
              "Product idempotency key collided but could not be loaded",
            );
          }
          if (existingClaim.expiresAt.getTime() <= input.now.getTime()) {
            await tx
              .update(idempotencyKeys)
              .set({
                requestHash: input.idempotency.requestHash,
                status: "processing",
                responseStatus: null,
                responseBody: null,
                resourceType: "product",
                resourceId: input.product.id,
                expiresAt: new Date(input.now.getTime() + 7 * 24 * 60 * 60 * 1000),
                createdAt: input.now,
                updatedAt: input.now,
              })
              .where(eq(idempotencyKeys.id, existingClaim.id));
          } else {
            if (existingClaim.requestHash !== input.idempotency.requestHash) {
              throw new DomainError(
                409,
                "IDEMPOTENCY_CONFLICT",
                "Idempotency key was reused with different product data",
              );
            }
            const [existingProduct] = existingClaim.resourceId
              ? await tx
                  .select({ id: products.id })
                  .from(products)
                  .where(eq(products.id, existingClaim.resourceId))
                  .limit(1)
              : [];
            if (!existingProduct) {
              throw new DomainError(
                409,
                "REQUEST_IN_PROGRESS",
                "Product creation is still processing",
              );
            }
            return { productId: existingProduct.id, replayed: true };
          }
        }

        const collectionIds = await requireActiveCollections(tx, input.product.collectionSlugs);
        const [slugConflict] = await tx
          .select({ id: products.id })
          .from(products)
          .where(eq(products.slug, input.product.slug))
          .limit(1);
        if (slugConflict) {
          throw new DomainError(
            409,
            "PRODUCT_SLUG_CONFLICT",
            "A product with this slug already exists",
          );
        }

        const submittedSkus = input.product.variants.map((variant) => variant.sku);
        if (submittedSkus.length > 0) {
          const [skuConflict] = await tx
            .select({ sku: productVariants.sku })
            .from(productVariants)
            .where(inArray(productVariants.sku, submittedSkus))
            .limit(1);
          if (skuConflict) {
            throw new DomainError(409, "SKU_CONFLICT", "A variant with this SKU already exists", {
              sku: skuConflict.sku,
            });
          }
        }

        const storageKeys = (input.product.media ?? []).map((media) => media.storageKey);
        if (storageKeys.length > 0) {
          const [attachedMedia] = await tx
            .select({ storageKey: productMedia.storageKey })
            .from(productMedia)
            .where(inArray(productMedia.storageKey, storageKeys))
            .limit(1);
          if (attachedMedia) {
            throw new DomainError(
              409,
              "MEDIA_ALREADY_ATTACHED",
              "An uploaded image is already attached to another product",
              { storageKey: attachedMedia.storageKey },
            );
          }
        }

        const [existingCategory] = await tx
          .select({ id: categories.id })
          .from(categories)
          .where(eq(categories.slug, input.product.category))
          .limit(1);
        const categoryId = existingCategory?.id ?? stableId(`category:${input.product.category}`);
        const metalPresentation =
          metalDatabasePresentation[input.product.specifications.metal];
        await tx
          .insert(categories)
          .values({
            id: categoryId,
            slug: input.product.category,
            name: input.product.categoryLabel,
            status: "active",
          })
          .onDuplicateKeyUpdate({
            set: {
              name: input.product.categoryLabel,
              status: "active",
              deletedAt: null,
              updatedAt: input.now,
            },
          });

        await tx.insert(products).values({
          id: input.product.id,
          externalReference: input.product.id,
          categoryId,
          slug: input.product.slug,
          name: input.product.name,
          shortDescription: domainProductMetadata(input.product),
          description: input.product.description,
          fabric: `${input.product.specifications.purity} ${input.product.specifications.metal}`,
          fit: "Showroom sizing confirmation required",
          care: input.product.careInstructions,
          metadata: productDatabaseMetadata(input.product),
          badge: badgeToDb(input.product.badge),
          status: "draft",
          publishedAt: null,
          createdAt: input.now,
          updatedAt: input.now,
        });

        for (const [sortOrder, variant] of input.product.variants.entries()) {
          const stock = input.openingStock[variant.id];
          if (!Number.isInteger(stock) || stock! < 0 || stock! > 1_000_000) {
            throw new DomainError(400, "VALIDATION_ERROR", "Opening stock is invalid");
          }
          await tx.insert(productVariants).values({
            id: variant.id,
            productId: input.product.id,
            sku: variant.sku,
            title: Object.values(variant.optionValues).join(" / "),
            size: variant.size,
            optionValues: variant.optionValues,
            optionSignature: variant.optionSignature,
            colorCode: metalPresentation.code,
            colorName: input.product.specifications.metal,
            colorHex: metalPresentation.hex,
            pricePaise: variant.pricePaise,
            compareAtPricePaise: variant.compareAtPaise,
            status: variant.active ? "active" : "archived",
            sortOrder,
            deletedAt: null,
            createdAt: input.now,
            updatedAt: input.now,
          });
          await tx.insert(inventory).values({
            id: stableId(`inventory:${variant.id}`),
            variantId: variant.id,
            onHand: stock!,
            reserved: 0,
            version: 1,
            updatedAt: input.now,
          });
          if (stock! > 0) {
            await tx.insert(inventoryMovements).values({
              id: this.nextId("move"),
              variantId: variant.id,
              type: "initial",
              quantityDelta: stock!,
              quantityBefore: 0,
              quantityAfter: stock!,
              referenceType: "product_onboarding",
              referenceId: input.product.id,
              reason: "Opening stock recorded during product onboarding",
              actorAdminUserId: input.actorId,
              metadata: { reasonCode: "initial_stock" },
              createdAt: input.now,
            });
          }
        }

        const mediaValues = mediaRowsForProduct(input.product, input.now);
        if (mediaValues.length > 0) await tx.insert(productMedia).values(mediaValues);

        const tags = encodedProductTags(input.product);
        if (tags.length > 0) {
          await tx.insert(productTags).values(
            tags.map((tag) => ({ productId: input.product.id, tag, createdAt: input.now })),
          );
        }

        for (const [sortOrder, slug] of input.product.collectionSlugs.entries()) {
          const collectionId = collectionIds.get(slug)!;
          await tx.insert(collectionProducts).values({
            collectionId,
            productId: input.product.id,
            sortOrder,
            createdAt: input.now,
          });
        }

        await tx.insert(auditLogs).values({
          id: input.auditLog.id,
          adminUserId: input.auditLog.actorId,
          action: input.auditLog.action,
          entityType: input.auditLog.resourceType,
          entityId: input.auditLog.resourceId,
          requestId: input.auditLog.requestId,
          metadata: input.auditLog.metadata,
          createdAt: input.now,
        });

        await tx
          .update(idempotencyKeys)
          .set({
            status: "completed",
            responseStatus: 201,
            responseBody: {
              id: input.product.id,
              slug: input.product.slug,
              name: input.product.name,
              status: "draft",
            },
            updatedAt: input.now,
          })
          .where(
            and(
              eq(idempotencyKeys.scope, input.idempotency.scope),
              eq(idempotencyKeys.key, input.idempotency.key),
            ),
          );
        return { productId: input.product.id, replayed: false };
      });
    } catch (error) {
      if (error instanceof DomainError) throw error;
      if (isMySqlDuplicateKey(error)) {
        const message = String((error as { message?: unknown }).message ?? error);
        if (message.includes("product_variants_sku_unique")) {
          throw new DomainError(409, "SKU_CONFLICT", "A variant with this SKU already exists");
        }
        if (message.includes("product_variants_option_unique")) {
          throw new DomainError(
            409,
            "DUPLICATE_VARIANT_OPTION",
            "Jewellery option combinations must be unique",
          );
        }
        if (
          message.includes("product_media_storage_key_unique") ||
          (message.includes("product_media") && message.includes("PRIMARY"))
        ) {
          throw new DomainError(
            409,
            "MEDIA_ALREADY_ATTACHED",
            "An uploaded image is already attached to another product",
          );
        }
        if (message.includes("products_slug_unique")) {
          throw new DomainError(
            409,
            "PRODUCT_SLUG_CONFLICT",
            "A product with this slug already exists",
          );
        }
      }
      throw error;
    }
  }

  async listCollections(): Promise<Collection[]> {
    const rows = await this.database.db
      .select()
      .from(collections)
      .where(and(eq(collections.status, "active"), isNull(collections.deletedAt)))
      .orderBy(asc(collections.sortOrder));
    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      description: row.description ?? "",
      image: this.mediaUrl(row.heroMediaUrl ?? ""),
      active: row.status === "active",
    }));
  }

  async getCollectionBySlug(slug: string): Promise<Collection | null> {
    return (await this.listCollections()).find((collection) => collection.slug === slug) ?? null;
  }

  private inventoryRecord(row: typeof inventory.$inferSelect): InventoryRecord {
    return {
      variantId: row.variantId,
      onHand: row.onHand,
      reserved: row.reserved,
      version: row.version,
      updatedAt: toIso(row.updatedAt),
    };
  }

  private reservationRecord(
    row: typeof inventoryReservations.$inferSelect,
  ): InventoryReservation {
    if (!row.orderId) {
      throw new DomainError(
        500,
        "RESERVATION_ORDER_MISSING",
        "An API inventory reservation is missing its order",
      );
    }
    return {
      id: row.id,
      orderId: row.orderId,
      variantId: row.variantId,
      quantity: row.quantity,
      status: row.status as ReservationStatus,
      expiresAt: toIso(row.expiresAt),
      createdAt: toIso(row.createdAt),
      updatedAt: toIso(row.updatedAt),
    };
  }

  async getInventory(variantId: string): Promise<InventoryRecord | null> {
    const [row] = await this.database.db
      .select()
      .from(inventory)
      .where(eq(inventory.variantId, variantId))
      .limit(1);
    return row ? this.inventoryRecord(row) : null;
  }

  async listInventory(): Promise<InventoryRecord[]> {
    const rows = await this.database.db
      .select()
      .from(inventory)
      .orderBy(asc(inventory.variantId));
    return rows.map((row) => this.inventoryRecord(row));
  }

  async adjustInventory(input: {
    variantId: string;
    delta: number;
    expectedVersion?: number;
    auditLog?: AuditLog;
    reason: string;
    reference: string | null;
    note: string | null;
    createdBy: string;
    now: Date;
  }): Promise<{ inventory: InventoryRecord; movement: InventoryMovement }> {
    return this.database.transaction(async (tx) => {
      await tx.execute(
        sql`select variant_id from inventory where variant_id = ${input.variantId} for update`,
      );
      const [current] = await tx
        .select()
        .from(inventory)
        .where(eq(inventory.variantId, input.variantId))
        .limit(1);
      if (!current) {
        throw new DomainError(404, "VARIANT_NOT_FOUND", "Variant inventory was not found");
      }
      if (
        input.expectedVersion !== undefined &&
        current.version !== input.expectedVersion
      ) {
        throw new DomainError(
          409,
          "INVENTORY_VERSION_CONFLICT",
          "Inventory changed after it was loaded",
          { expectedVersion: input.expectedVersion, actualVersion: current.version },
        );
      }
      const nextOnHand = current.onHand + input.delta;
      if (nextOnHand < 0 || nextOnHand < current.reserved) {
        throw new DomainError(
          409,
          "NEGATIVE_STOCK_FORBIDDEN",
          "Adjustment would make stock unavailable for active reservations",
          {
            onHand: current.onHand,
            reserved: current.reserved,
            requestedDelta: input.delta,
          },
        );
      }

      await tx
        .update(inventory)
        .set({ onHand: nextOnHand, version: current.version + 1, updatedAt: input.now })
        .where(eq(inventory.id, current.id));
      const movement: InventoryMovement = {
        id: this.nextId("move"),
        variantId: input.variantId,
        delta: input.delta,
        reason: input.reason,
        reference: input.reference,
        note: input.note,
        createdBy: input.createdBy,
        createdAt: input.now.toISOString(),
      };
      await tx.insert(inventoryMovements).values({
        id: movement.id,
        variantId: movement.variantId,
        type: "adjustment",
        quantityDelta: movement.delta,
        quantityBefore: current.onHand,
        quantityAfter: nextOnHand,
        referenceType: input.reference ? "api_reference" : null,
        referenceId: input.reference && input.reference.length <= 36 ? input.reference : null,
        reason: movement.reason,
        actorAdminUserId: movement.createdBy,
        metadata:
          input.reference || input.note
            ? { ...(input.reference ? { reference: input.reference } : {}), ...(input.note ? { note: input.note } : {}) }
            : null,
        createdAt: input.now,
      });
      if (input.auditLog) {
        await tx.insert(auditLogs).values({
          id: input.auditLog.id,
          adminUserId: input.auditLog.actorId,
          action: input.auditLog.action,
          entityType: input.auditLog.resourceType,
          entityId: input.auditLog.resourceId || input.variantId,
          requestId: input.auditLog.requestId,
          metadata: input.auditLog.metadata,
          createdAt: asDate(input.auditLog.createdAt),
        });
      }
      return {
        inventory: {
          variantId: input.variantId,
          onHand: nextOnHand,
          reserved: current.reserved,
          version: current.version + 1,
          updatedAt: input.now.toISOString(),
        },
        movement,
      };
    });
  }

  async reserveInventory(input: {
    orderId: string;
    lines: Array<{ variantId: string; quantity: number }>;
    expiresAt: Date;
    now: Date;
  }): Promise<InventoryReservation[]> {
    const consolidated = new Map<string, number>();
    for (const line of input.lines) {
      consolidated.set(line.variantId, (consolidated.get(line.variantId) ?? 0) + line.quantity);
    }
    const requested = [...consolidated.entries()].sort(([a], [b]) => a.localeCompare(b));

    return this.database.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(inventoryReservations)
        .where(
          and(
            eq(inventoryReservations.orderId, input.orderId),
            inArray(inventoryReservations.status, ["active", "committed"]),
          ),
        );
      if (existing.length) {
        const existingMap = new Map(existing.map((row) => [row.variantId, row.quantity]));
        const exactReplay =
          existingMap.size === requested.length &&
          requested.every(([variantId, quantity]) => existingMap.get(variantId) === quantity);
        if (!exactReplay) {
          throw new DomainError(
            409,
            "RESERVATION_CONFLICT",
            "Order already has a different inventory reservation",
          );
        }
        return existing.map((row) => this.reservationRecord(row));
      }

      const [order] = await tx
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.id, input.orderId))
        .limit(1);
      if (!order) {
        throw new DomainError(
          404,
          "ORDER_NOT_FOUND",
          "Order must be persisted before inventory can be reserved",
        );
      }

      const locked = new Map<string, typeof inventory.$inferSelect>();
      for (const [variantId] of requested) {
        await tx.execute(
          sql`select variant_id from inventory where variant_id = ${variantId} for update`,
        );
        const [stock] = await tx
          .select()
          .from(inventory)
          .where(eq(inventory.variantId, variantId))
          .limit(1);
        if (stock) locked.set(variantId, stock);
      }

      for (const [variantId, quantity] of requested) {
        const stock = locked.get(variantId);
        const available = stock ? stock.onHand - stock.reserved : 0;
        if (!stock || available < quantity) {
          throw new DomainError(409, "INSUFFICIENT_STOCK", "A selected size is no longer available", {
            variantId,
            requested: quantity,
            available,
          });
        }
      }

      const created: InventoryReservation[] = [];
      for (const [variantId, quantity] of requested) {
        const stock = locked.get(variantId)!;
        await tx
          .update(inventory)
          .set({
            reserved: stock.reserved + quantity,
            version: stock.version + 1,
            updatedAt: input.now,
          })
          .where(eq(inventory.id, stock.id));
        const reservation: InventoryReservation = {
          id: this.nextId("res"),
          orderId: input.orderId,
          variantId,
          quantity,
          status: "active",
          expiresAt: input.expiresAt.toISOString(),
          createdAt: input.now.toISOString(),
          updatedAt: input.now.toISOString(),
        };
        await tx.insert(inventoryReservations).values({
          id: reservation.id,
          orderId: reservation.orderId,
          variantId: reservation.variantId,
          quantity: reservation.quantity,
          status: reservation.status,
          expiresAt: input.expiresAt,
          createdAt: input.now,
          updatedAt: input.now,
        });
        created.push(reservation);
      }
      return created;
    });
  }

  async commitReservations(orderId: string, now: Date): Promise<void> {
    await this.database.transaction(async (tx) => {
      const active = await tx
        .select()
        .from(inventoryReservations)
        .where(
          and(
            eq(inventoryReservations.orderId, orderId),
            eq(inventoryReservations.status, "active"),
          ),
        )
        .orderBy(asc(inventoryReservations.variantId));
      if (!active.length) return;

      for (const reservation of active) {
        await tx.execute(
          sql`select variant_id from inventory where variant_id = ${reservation.variantId} for update`,
        );
      }
      for (const reservation of active) {
        const [stock] = await tx
          .select()
          .from(inventory)
          .where(eq(inventory.variantId, reservation.variantId))
          .limit(1);
        if (
          !stock ||
          stock.onHand < reservation.quantity ||
          stock.reserved < reservation.quantity
        ) {
          throw new DomainError(
            409,
            "INVENTORY_INVARIANT_VIOLATION",
            "Reserved stock cannot be committed",
          );
        }
        const nextOnHand = stock.onHand - reservation.quantity;
        await tx
          .update(inventory)
          .set({
            onHand: nextOnHand,
            reserved: stock.reserved - reservation.quantity,
            version: stock.version + 1,
            updatedAt: now,
          })
          .where(eq(inventory.id, stock.id));
        await tx
          .update(inventoryReservations)
          .set({ status: "committed", committedAt: now, updatedAt: now })
          .where(eq(inventoryReservations.id, reservation.id));
        await tx.insert(inventoryMovements).values({
          id: this.nextId("move"),
          variantId: reservation.variantId,
          type: "sale",
          quantityDelta: -reservation.quantity,
          quantityBefore: stock.onHand,
          quantityAfter: nextOnHand,
          referenceType: "order",
          referenceId: orderId,
          reason: "order_committed",
          actorAdminUserId: "system",
          createdAt: now,
        });
      }
    });
  }

  async releaseReservations(
    orderId: string,
    status: "released" | "expired",
    now: Date,
  ): Promise<void> {
    await this.database.transaction(async (tx) => {
      const active = await tx
        .select()
        .from(inventoryReservations)
        .where(
          and(
            eq(inventoryReservations.orderId, orderId),
            eq(inventoryReservations.status, "active"),
          ),
        )
        .orderBy(asc(inventoryReservations.variantId));
      for (const reservation of active) {
        await tx.execute(
          sql`select variant_id from inventory where variant_id = ${reservation.variantId} for update`,
        );
      }
      for (const reservation of active) {
        const [stock] = await tx
          .select()
          .from(inventory)
          .where(eq(inventory.variantId, reservation.variantId))
          .limit(1);
        if (!stock || stock.reserved < reservation.quantity) {
          throw new DomainError(
            409,
            "INVENTORY_INVARIANT_VIOLATION",
            "Reserved stock cannot be released",
          );
        }
        await tx
          .update(inventory)
          .set({
            reserved: stock.reserved - reservation.quantity,
            version: stock.version + 1,
            updatedAt: now,
          })
          .where(eq(inventory.id, stock.id));
        await tx
          .update(inventoryReservations)
          .set({
            status,
            releasedAt: now,
            releaseReason: status === "expired" ? "reservation_expired" : "order_released",
            updatedAt: now,
          })
          .where(eq(inventoryReservations.id, reservation.id));
      }
    });
  }

  async expireReservations(now: Date): Promise<string[]> {
    const expired = await this.database.db
      .select({ orderId: inventoryReservations.orderId })
      .from(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.status, "active"),
          lte(inventoryReservations.expiresAt, now),
        ),
      );
    const orderIds = [...new Set(expired.map((row) => row.orderId).filter((id): id is string => Boolean(id)))];
    const transitioned: string[] = [];
    for (const orderId of orderIds) {
      const changed = await this.database.transaction(async (tx) => {
        await tx.execute(sql`select id from orders where id = ${orderId} for update`);
        const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
        if (!order || order.status === "cancelled" || order.status === "completed") return false;
        await tx.execute(sql`select id from payments where order_id = ${orderId} for update`);
        const [payment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.orderId, orderId))
          .limit(1);
        if (payment && ["captured", "partially_refunded", "refunded"].includes(payment.status)) {
          return false;
        }
        await tx.execute(
          sql`select id from inventory_reservations where order_id = ${orderId} order by variant_id for update`,
        );
        const due = await tx
          .select()
          .from(inventoryReservations)
          .where(
            and(
              eq(inventoryReservations.orderId, orderId),
              eq(inventoryReservations.status, "active"),
            ),
          )
          .orderBy(asc(inventoryReservations.variantId));
        if (!due.length) return false;
        for (const reservation of due) {
          await tx.execute(
            sql`select variant_id from inventory where variant_id = ${reservation.variantId} for update`,
          );
          const [stock] = await tx
            .select()
            .from(inventory)
            .where(eq(inventory.variantId, reservation.variantId))
            .limit(1);
          if (!stock || stock.reserved < reservation.quantity) {
            throw new DomainError(
              409,
              "INVENTORY_INVARIANT_VIOLATION",
              "Expired reservation cannot be released",
            );
          }
          await tx
            .update(inventory)
            .set({
              reserved: stock.reserved - reservation.quantity,
              version: stock.version + 1,
              updatedAt: now,
            })
            .where(eq(inventory.id, stock.id));
          await tx
            .update(inventoryReservations)
            .set({
              status: "expired",
              releasedAt: now,
              releaseReason: "reservation_expired",
              updatedAt: now,
            })
            .where(eq(inventoryReservations.id, reservation.id));
        }
        const expiredPaymentStatus: PaymentStatus =
          order.paymentMethod === "cod" ? "not_required" : "failed";
        if (payment) {
          await tx
            .update(payments)
            .set({ status: "failed", failedAt: now, updatedAt: now })
            .where(eq(payments.id, payment.id));
        }
        await tx
          .update(orders)
          .set({
            status: "cancelled",
            paymentStatus: expiredPaymentStatus,
            fulfillmentStatus: "cancelled",
            updatedAt: now,
          })
          .where(eq(orders.id, orderId));
        await tx
          .insert(orderStatusHistory)
          .values({
            id: stableId(`order-status:reservation-expired:${orderId}`),
            orderId,
            fromStatus: order.status,
            toStatus: "cancelled",
            reason: "Payment reservation expired",
            actorType: "system",
            metadata: {
              orderStatus: "cancelled",
              paymentStatus: expiredPaymentStatus,
              fulfillmentStatus: "cancelled",
            },
            createdAt: now,
          })
          .onDuplicateKeyUpdate({ set: { reason: "Payment reservation expired" } });
        await this.persistOutbox(tx, {
          id: stableId(`outbox:reservation-expired:${orderId}`),
          topic: "order.reservation_expired",
          recipient: order.customerEmail,
          payload: { orderNumber: order.orderNumber },
          status: "pending",
          attempts: 0,
          nextAttemptAt: now.toISOString(),
          lastError: null,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        });
        return true;
      });
      if (changed) transitioned.push(orderId);
    }
    return transitioned;
  }

  async listReservations(orderId?: string): Promise<InventoryReservation[]> {
    const rows = await this.database.db
      .select()
      .from(inventoryReservations)
      .where(orderId ? eq(inventoryReservations.orderId, orderId) : undefined)
      .orderBy(asc(inventoryReservations.createdAt));
    return rows.filter((row) => row.orderId).map((row) => this.reservationRecord(row));
  }

  async getGuestSessionByToken(token: string): Promise<GuestSession | null> {
    const [row] = await this.database.db
      .select()
      .from(guestSessions)
      .where(eq(guestSessions.tokenHash, sha256(token)))
      .limit(1);
    if (!row) return null;
    const metadata = (row.metadata ?? {}) as JsonRecord;
    const csrfTokenHash = metadata.csrfTokenHash;
    if (typeof csrfTokenHash !== "string") {
      throw new DomainError(
        500,
        "GUEST_SESSION_DATA_INVALID",
        "Guest session is missing its CSRF token hash",
      );
    }
    return {
      id: row.id,
      csrfTokenHash,
      createdAt: toIso(row.createdAt),
      expiresAt: toIso(row.expiresAt),
    };
  }

  async saveGuestSession(session: GuestSession, token: string): Promise<void> {
    await this.database.db
      .insert(guestSessions)
      .values({
        id: session.id,
        tokenHash: sha256(token),
        expiresAt: asDate(session.expiresAt),
        lastSeenAt: new Date(),
        metadata: { csrfTokenHash: session.csrfTokenHash },
        createdAt: asDate(session.createdAt),
      })
      .onDuplicateKeyUpdate({
        set: {
          tokenHash: sha256(token),
          expiresAt: asDate(session.expiresAt),
          lastSeenAt: new Date(),
          metadata: { csrfTokenHash: session.csrfTokenHash },
          updatedAt: new Date(),
        },
      });
  }

  private async loadCart(client: QueryClient, sessionId: string): Promise<Cart | null> {
    const [row] = await client
      .select()
      .from(carts)
      .where(eq(carts.ownerKey, `guest:${sessionId}`))
      .limit(1);
    if (!row) return null;
    const items = await client
      .select()
      .from(cartItems)
      .where(eq(cartItems.cartId, row.id))
      .orderBy(asc(cartItems.createdAt));
    return {
      id: row.id,
      sessionId,
      version: row.version,
      items: items.map((item) => ({
        id: item.id,
        variantId: item.variantId,
        quantity: item.quantity,
        snapshot: item.snapshot ?? undefined,
        createdAt: toIso(item.createdAt),
        updatedAt: toIso(item.updatedAt),
      })),
      updatedAt: toIso(row.updatedAt),
    };
  }

  async getCart(sessionId: string, now: Date): Promise<Cart> {
    const existing = await this.loadCart(this.database.db, sessionId);
    if (existing) return existing;
    return this.database.transaction(async (tx) => {
      await tx
        .insert(carts)
        .values({
          id: this.nextId("cart"),
          ownerKey: `guest:${sessionId}`,
          guestSessionId: sessionId,
          status: "active",
          currency: "INR",
          version: 1,
          createdAt: now,
          updatedAt: now,
        })
        .onDuplicateKeyUpdate({ set: { updatedAt: now } });
      const cart = await this.loadCart(tx, sessionId);
      if (!cart) throw new DomainError(500, "CART_CREATE_FAILED", "Cart could not be created");
      return cart;
    });
  }

  async saveCart(cart: Cart): Promise<void> {
    await this.database.transaction(async (tx) => {
      await tx
        .insert(carts)
        .values({
          id: cart.id,
          ownerKey: `guest:${cart.sessionId}`,
          guestSessionId: cart.sessionId,
          status: "active",
          currency: "INR",
          version: cart.version,
          updatedAt: asDate(cart.updatedAt),
        })
        .onDuplicateKeyUpdate({
          set: {
            status: "active",
            version: cart.version,
            updatedAt: asDate(cart.updatedAt),
          },
        });
      const itemIds = cart.items.map((item) => item.id);
      if (itemIds.length) {
        await tx
          .delete(cartItems)
          .where(and(eq(cartItems.cartId, cart.id), notInArray(cartItems.id, itemIds)));
      } else {
        await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      }
      for (const item of cart.items) {
        await tx
          .insert(cartItems)
          .values({
            id: item.id,
            cartId: cart.id,
            variantId: item.variantId,
            quantity: item.quantity,
            snapshot: item.snapshot ?? null,
            createdAt: asDate(item.createdAt),
            updatedAt: asDate(item.updatedAt),
          })
          .onDuplicateKeyUpdate({
            set: {
              variantId: item.variantId,
              quantity: item.quantity,
              snapshot: item.snapshot ?? null,
              updatedAt: asDate(item.updatedAt),
            },
          });
      }
    });
  }

  async saveCartIfVersion(cart: Cart, expectedVersion: number): Promise<boolean> {
    if (cart.version !== expectedVersion + 1) return false;
    return this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from carts where id = ${cart.id} for update`);
      const [current] = await tx
        .select({ version: carts.version })
        .from(carts)
        .where(eq(carts.id, cart.id))
        .limit(1);
      if (!current || current.version !== expectedVersion) return false;
      await tx
        .update(carts)
        .set({ version: cart.version, updatedAt: asDate(cart.updatedAt) })
        .where(and(eq(carts.id, cart.id), eq(carts.version, expectedVersion)));
      const itemIds = cart.items.map((item) => item.id);
      if (itemIds.length) {
        await tx
          .delete(cartItems)
          .where(and(eq(cartItems.cartId, cart.id), notInArray(cartItems.id, itemIds)));
      } else {
        await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      }
      for (const item of cart.items) {
        await tx
          .insert(cartItems)
          .values({
            id: item.id,
            cartId: cart.id,
            variantId: item.variantId,
            quantity: item.quantity,
            snapshot: item.snapshot ?? null,
            createdAt: asDate(item.createdAt),
            updatedAt: asDate(item.updatedAt),
          })
          .onDuplicateKeyUpdate({
            set: {
              variantId: item.variantId,
              quantity: item.quantity,
              snapshot: item.snapshot ?? null,
              updatedAt: asDate(item.updatedAt),
            },
          });
      }
      return true;
    });
  }

  private async loadWishlist(client: QueryClient, sessionId: string): Promise<Wishlist | null> {
    const [row] = await client
      .select()
      .from(wishlists)
      .where(eq(wishlists.ownerKey, `guest:${sessionId}`))
      .limit(1);
    if (!row) return null;
    const items = await client
      .select({ variantId: wishlistItems.variantId })
      .from(wishlistItems)
      .where(eq(wishlistItems.wishlistId, row.id))
      .orderBy(asc(wishlistItems.createdAt));
    return {
      id: row.id,
      sessionId,
      version: row.version,
      variantIds: items.map((item) => item.variantId),
      updatedAt: toIso(row.updatedAt),
    };
  }

  async getWishlist(sessionId: string, now: Date): Promise<Wishlist> {
    const existing = await this.loadWishlist(this.database.db, sessionId);
    if (existing) return existing;
    return this.database.transaction(async (tx) => {
      await tx
        .insert(wishlists)
        .values({
          id: this.nextId("wish"),
          ownerKey: `guest:${sessionId}`,
          guestSessionId: sessionId,
          version: 1,
          createdAt: now,
          updatedAt: now,
        })
        .onDuplicateKeyUpdate({ set: { updatedAt: now } });
      const wishlist = await this.loadWishlist(tx, sessionId);
      if (!wishlist) {
        throw new DomainError(500, "WISHLIST_CREATE_FAILED", "Wishlist could not be created");
      }
      return wishlist;
    });
  }

  async saveWishlist(wishlist: Wishlist): Promise<void> {
    await this.database.transaction(async (tx) => {
      await tx
        .insert(wishlists)
        .values({
          id: wishlist.id,
          ownerKey: `guest:${wishlist.sessionId}`,
          guestSessionId: wishlist.sessionId,
          version: wishlist.version,
          updatedAt: asDate(wishlist.updatedAt),
        })
        .onDuplicateKeyUpdate({
          set: { version: wishlist.version, updatedAt: asDate(wishlist.updatedAt) },
        });
      await tx.delete(wishlistItems).where(eq(wishlistItems.wishlistId, wishlist.id));
      const variantIds = [...new Set(wishlist.variantIds)];
      if (variantIds.length) {
        await tx.insert(wishlistItems).values(
          variantIds.map((variantId) => ({
            wishlistId: wishlist.id,
            variantId,
            createdAt: asDate(wishlist.updatedAt),
          })),
        );
      }
    });
  }

  async saveWishlistIfVersion(
    wishlist: Wishlist,
    expectedVersion: number,
  ): Promise<boolean> {
    if (wishlist.version !== expectedVersion + 1) return false;
    return this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from wishlists where id = ${wishlist.id} for update`);
      const [current] = await tx
        .select({ version: wishlists.version })
        .from(wishlists)
        .where(eq(wishlists.id, wishlist.id))
        .limit(1);
      if (!current || current.version !== expectedVersion) return false;
      await tx
        .update(wishlists)
        .set({ version: wishlist.version, updatedAt: asDate(wishlist.updatedAt) })
        .where(and(eq(wishlists.id, wishlist.id), eq(wishlists.version, expectedVersion)));
      await tx.delete(wishlistItems).where(eq(wishlistItems.wishlistId, wishlist.id));
      const variantIds = [...new Set(wishlist.variantIds)];
      if (variantIds.length) {
        await tx.insert(wishlistItems).values(
          variantIds.map((variantId) => ({
            wishlistId: wishlist.id,
            variantId,
            createdAt: asDate(wishlist.updatedAt),
          })),
        );
      }
      return true;
    });
  }

  async saveQuote(quote: CheckoutQuote): Promise<void> {
    const lineSnapshot: JsonRecord[] = [
      {
        __sunaarQuote: {
          token: quote.token,
          sessionId: quote.sessionId,
          cartVersion: quote.cartVersion,
          postalCode: quote.postalCode,
          createdAt: quote.createdAt,
        },
      },
      ...quote.lines.map((line) => ({ ...line })),
    ];
    await this.database.db
      .insert(checkoutQuotes)
      .values({
        id: quote.id,
        cartId: quote.cartId,
        fingerprint: quote.token,
        currency: quote.currency,
        subtotalPaise: quote.subtotalPaise,
        discountPaise: 0,
        shippingPaise: quote.shippingPaise,
        taxPaise: 0,
        totalPaise: quote.totalPaise,
        lineSnapshot,
        shippingAddress: toDbAddress(quote.shippingAddress),
        expiresAt: asDate(quote.expiresAt),
        createdAt: asDate(quote.createdAt),
      })
      .onDuplicateKeyUpdate({
        set: {
          cartId: quote.cartId,
          fingerprint: quote.token,
          subtotalPaise: quote.subtotalPaise,
          shippingPaise: quote.shippingPaise,
          totalPaise: quote.totalPaise,
          lineSnapshot,
          shippingAddress: toDbAddress(quote.shippingAddress),
          expiresAt: asDate(quote.expiresAt),
        },
      });
  }

  async getQuote(idOrToken: string): Promise<CheckoutQuote | null> {
    const [row] = await this.database.db
      .select()
      .from(checkoutQuotes)
      .where(or(eq(checkoutQuotes.id, idOrToken), eq(checkoutQuotes.fingerprint, idOrToken)))
      .limit(1);
    if (!row || !row.shippingAddress) return null;
    const snapshot = row.lineSnapshot as JsonRecord[];
    const metaContainer = snapshot[0]?.__sunaarQuote;
    const meta =
      metaContainer && typeof metaContainer === "object"
        ? (metaContainer as JsonRecord)
        : ({} as JsonRecord);
    const [cart] = await this.database.db
      .select({ guestSessionId: carts.guestSessionId, version: carts.version })
      .from(carts)
      .where(eq(carts.id, row.cartId))
      .limit(1);
    const lines = snapshot
      .slice(metaContainer ? 1 : 0)
      .filter((value): value is JsonRecord => Boolean(value && typeof value === "object")) as unknown as QuoteLine[];
    return {
      id: row.id,
      token: typeof meta.token === "string" ? meta.token : row.fingerprint,
      sessionId:
        typeof meta.sessionId === "string" ? meta.sessionId : (cart?.guestSessionId ?? ""),
      cartId: row.cartId,
      cartVersion:
        typeof meta.cartVersion === "number" ? meta.cartVersion : (cart?.version ?? 1),
      lines,
      subtotalPaise: row.subtotalPaise,
      shippingPaise: row.shippingPaise,
      totalPaise: row.totalPaise,
      currency: "INR",
      postalCode:
        typeof meta.postalCode === "string"
          ? meta.postalCode
          : row.shippingAddress.postalCode,
      shippingAddress: fromDbAddress(row.shippingAddress),
      expiresAt: toIso(row.expiresAt),
      createdAt: typeof meta.createdAt === "string" ? meta.createdAt : toIso(row.createdAt),
    };
  }

  async claimIdempotency(
    record: IdempotencyRecord,
  ): Promise<"claimed" | "replay" | "conflict"> {
    const created = asDate(record.createdAt);
    const expiresAt = new Date(created.getTime() + 7 * 24 * 60 * 60 * 1000);
    try {
      await this.database.db.insert(idempotencyKeys).values({
        id: stableId(`idempotency:${record.scope}:${record.key}`),
        scope: record.scope,
        key: record.key,
        requestHash: record.requestHash,
        status: "processing",
        resourceId: record.resourceId,
        expiresAt,
        createdAt: created,
        updatedAt: created,
      });
      return "claimed";
    } catch (error) {
      if (!isMySqlDuplicateKey(error)) throw error;
      return this.database.transaction(async (tx) => {
        await tx.execute(
          sql`select id from idempotency_keys where scope = ${record.scope} and \`key\` = ${record.key} for update`,
        );
        const [current] = await tx
          .select()
          .from(idempotencyKeys)
          .where(and(eq(idempotencyKeys.scope, record.scope), eq(idempotencyKeys.key, record.key)))
          .limit(1);
        if (!current) {
          throw new DomainError(
            409,
            "IDEMPOTENCY_RACE_UNRESOLVED",
            "Idempotency key collided but could not be loaded",
          );
        }
        if (current.expiresAt.getTime() <= created.getTime()) {
          const [liveRefund] = current.resourceId
            ? await tx
                .select({ id: refunds.id })
                .from(refunds)
                .where(
                  and(
                    eq(refunds.id, current.resourceId),
                    inArray(refunds.status, ["created", "pending"]),
                  ),
                )
                .limit(1)
            : [];
          if (liveRefund) {
            await tx
              .update(idempotencyKeys)
              .set({
                expiresAt: new Date(created.getTime() + LIVE_REFUND_IDEMPOTENCY_TTL_MS),
                updatedAt: created,
              })
              .where(eq(idempotencyKeys.id, current.id));
            return current.requestHash === record.requestHash ? "replay" : "conflict";
          }
          await tx
            .update(idempotencyKeys)
            .set({
              requestHash: record.requestHash,
              status: "processing",
              responseStatus: null,
              responseBody: null,
              resourceId: record.resourceId,
              expiresAt,
              createdAt: created,
              updatedAt: created,
            })
            .where(eq(idempotencyKeys.id, current.id));
          return "claimed";
        }
        return current.requestHash === record.requestHash ? "replay" : "conflict";
      });
    }
  }

  async getIdempotency(
    scope: string,
    key: string,
    now: Date = new Date(),
  ): Promise<IdempotencyRecord | null> {
    const [row] = await this.database.db
      .select()
      .from(idempotencyKeys)
      .where(and(eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key)))
      .limit(1);
    if (!row) return null;
    if (row.expiresAt.getTime() <= now.getTime()) {
      const [liveRefund] = row.resourceId
        ? await this.database.db
            .select({ id: refunds.id })
            .from(refunds)
            .where(
              and(
                eq(refunds.id, row.resourceId),
                inArray(refunds.status, ["created", "pending"]),
              ),
            )
            .limit(1)
        : [];
      if (liveRefund) {
        await this.database.db
          .update(idempotencyKeys)
          .set({
            expiresAt: new Date(now.getTime() + LIVE_REFUND_IDEMPOTENCY_TTL_MS),
            updatedAt: now,
          })
          .where(eq(idempotencyKeys.id, row.id));
        return {
          scope: row.scope,
          key: row.key,
          requestHash: row.requestHash,
          resourceId: row.resourceId ?? "",
          createdAt: toIso(row.createdAt),
        };
      }
      await this.database.db
        .delete(idempotencyKeys)
        .where(and(eq(idempotencyKeys.id, row.id), lte(idempotencyKeys.expiresAt, now)));
      return null;
    }
    return {
      scope: row.scope,
      key: row.key,
      requestHash: row.requestHash,
      resourceId: row.resourceId ?? "",
      createdAt: toIso(row.createdAt),
    };
  }

  async deleteIdempotency(scope: string, key: string): Promise<void> {
    await this.database.db
      .delete(idempotencyKeys)
      .where(and(eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key)));
  }

  private async persistOrder(client: QueryClient, order: Order): Promise<void> {
    await client
      .insert(orders)
      .values({
        id: order.id,
        orderNumber: order.publicId,
        guestSessionId: order.sessionId,
        checkoutQuoteId: order.quoteId,
        status: orderStatusToDb(order.orderStatus),
        paymentStatus: paymentStatusToDb(order.paymentStatus),
        fulfillmentStatus: fulfillmentStatusToDb(order.fulfillmentStatus),
        paymentMethod: order.paymentMethod === "razorpay" ? "prepaid" : "cod",
        currency: order.currency,
        subtotalPaise: order.subtotalPaise,
        discountPaise: 0,
        shippingPaise: order.shippingPaise,
        taxPaise: 0,
        totalPaise: order.totalPaise,
        customerEmail: order.customerEmail,
        customerPhone: order.shippingAddress.phone,
        shippingAddress: toDbAddress(order.shippingAddress),
        billingAddress: toDbAddress(order.shippingAddress),
        internalNote: null,
        placedAt: asDate(order.createdAt),
        createdAt: asDate(order.createdAt),
        updatedAt: asDate(order.updatedAt),
      })
      .onDuplicateKeyUpdate({
        set: {
          status: orderStatusToDb(order.orderStatus),
          paymentStatus: paymentStatusToDb(order.paymentStatus),
          fulfillmentStatus: fulfillmentStatusToDb(order.fulfillmentStatus),
          paymentMethod: order.paymentMethod === "razorpay" ? "prepaid" : "cod",
          subtotalPaise: order.subtotalPaise,
          shippingPaise: order.shippingPaise,
          totalPaise: order.totalPaise,
          customerEmail: order.customerEmail,
          customerPhone: order.shippingAddress.phone,
          shippingAddress: toDbAddress(order.shippingAddress),
          billingAddress: toDbAddress(order.shippingAddress),
          internalNote: null,
          updatedAt: asDate(order.updatedAt),
        },
      });

    for (const item of order.items) {
      await client
        .insert(orderItems)
        .values({
          id: item.id,
          orderId: order.id,
          productId: item.productId,
          variantId: item.variantId,
          productName: item.productName,
          productSlug: item.productSlug,
          sku: item.sku,
          variantTitle: Object.values(item.optionValues).join(" / "),
          size: item.size,
          colorName: item.specifications.metal,
          optionValues: item.optionValues,
          optionSignature: item.optionSignature,
          specifications: item.specifications,
          imageUrl: item.image,
          quantity: item.quantity,
          unitPricePaise: item.unitPricePaise,
          discountPaise: 0,
          taxPaise: 0,
          lineTotalPaise: item.lineTotalPaise,
          snapshot: { ...item },
          createdAt: asDate(order.createdAt),
        })
        .onDuplicateKeyUpdate({
          set: {
            productName: item.productName,
            sku: item.sku,
            variantTitle: Object.values(item.optionValues).join(" / "),
            size: item.size,
            colorName: item.specifications.metal,
            optionValues: item.optionValues,
            optionSignature: item.optionSignature,
            specifications: item.specifications,
            imageUrl: item.image,
            quantity: item.quantity,
            unitPricePaise: item.unitPricePaise,
            lineTotalPaise: item.lineTotalPaise,
            snapshot: { ...item },
          },
        });
    }

    for (const event of order.statusHistory) {
      await client
        .insert(orderStatusHistory)
        .values({
          id: event.id,
          orderId: order.id,
          toStatus: orderStatusToDb(event.orderStatus),
          reason: event.note,
          actorType: "system",
          metadata: {
            orderStatus: event.orderStatus,
            paymentStatus: event.paymentStatus,
            fulfillmentStatus: event.fulfillmentStatus,
          },
          createdAt: asDate(event.createdAt),
        })
        .onDuplicateKeyUpdate({
          set: {
            toStatus: orderStatusToDb(event.orderStatus),
            reason: event.note,
            metadata: {
              orderStatus: event.orderStatus,
              paymentStatus: event.paymentStatus,
              fulfillmentStatus: event.fulfillmentStatus,
            },
          },
        });
    }
  }

  async saveOrder(order: Order): Promise<void> {
    await this.database.transaction((tx) => this.persistOrder(tx, order));
  }

  /** Atomic order creation required by the production checkout service. */
  async createOrderWithReservations(input: {
    order: Order;
    lines: Array<{ variantId: string; quantity: number }>;
    expiresAt: Date;
    now: Date;
  }): Promise<void> {
    const { order, lines, expiresAt, now } = input;
    const consolidated = new Map<string, number>();
    for (const line of lines) {
      consolidated.set(line.variantId, (consolidated.get(line.variantId) ?? 0) + line.quantity);
    }
    const requested = [...consolidated.entries()].sort(([a], [b]) => a.localeCompare(b));

    return this.database.transaction(async (tx) => {
      await this.persistOrder(tx, order);
      const existing = await tx
        .select()
        .from(inventoryReservations)
        .where(
          and(
            eq(inventoryReservations.orderId, order.id),
            inArray(inventoryReservations.status, ["active", "committed"]),
          ),
        );
      if (existing.length) {
        const existingMap = new Map(existing.map((row) => [row.variantId, row.quantity]));
        if (
          existingMap.size !== requested.length ||
          !requested.every(([variantId, quantity]) => existingMap.get(variantId) === quantity)
        ) {
          throw new DomainError(
            409,
            "RESERVATION_CONFLICT",
            "Order already has a different inventory reservation",
          );
        }
        await tx
          .update(idempotencyKeys)
          .set({ status: "completed", updatedAt: now })
          .where(eq(idempotencyKeys.resourceId, order.id));
        return;
      }

      const locked = new Map<string, typeof inventory.$inferSelect>();
      for (const [variantId] of requested) {
        await tx.execute(
          sql`select variant_id from inventory where variant_id = ${variantId} for update`,
        );
        const [stock] = await tx
          .select()
          .from(inventory)
          .where(eq(inventory.variantId, variantId))
          .limit(1);
        if (stock) locked.set(variantId, stock);
      }
      for (const [variantId, quantity] of requested) {
        const stock = locked.get(variantId);
        const available = stock ? stock.onHand - stock.reserved : 0;
        if (!stock || available < quantity) {
          throw new DomainError(409, "INSUFFICIENT_STOCK", "A selected size is no longer available", {
            variantId,
            requested: quantity,
            available,
          });
        }
      }

      for (const [variantId, quantity] of requested) {
        const stock = locked.get(variantId)!;
        await tx
          .update(inventory)
          .set({
            reserved: stock.reserved + quantity,
            version: stock.version + 1,
            updatedAt: now,
          })
          .where(eq(inventory.id, stock.id));
        const reservation: InventoryReservation = {
          id: this.nextId("res"),
          orderId: order.id,
          variantId,
          quantity,
          status: "active",
          expiresAt: expiresAt.toISOString(),
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        };
        await tx.insert(inventoryReservations).values({
          id: reservation.id,
          orderId: order.id,
          variantId,
          quantity,
          status: "active",
          expiresAt,
          createdAt: now,
          updatedAt: now,
        });
      }
      await tx
        .update(idempotencyKeys)
        .set({ status: "completed", updatedAt: now })
        .where(eq(idempotencyKeys.resourceId, order.id));
    });
  }

  private async loadOrders(): Promise<Order[]> {
    const orderRows = await this.database.db
      .select()
      .from(orders)
      .orderBy(desc(orders.createdAt));
    if (!orderRows.length) return [];
    const orderIds = orderRows.map((row) => row.id);
    const [itemRows, historyRows] = await Promise.all([
      this.database.db
        .select()
        .from(orderItems)
        .where(inArray(orderItems.orderId, orderIds))
        .orderBy(asc(orderItems.createdAt)),
      this.database.db
        .select()
        .from(orderStatusHistory)
        .where(inArray(orderStatusHistory.orderId, orderIds))
        .orderBy(asc(orderStatusHistory.createdAt)),
    ]);

    return orderRows.map((row) => {
      const paymentMethod: Order["paymentMethod"] =
        row.paymentMethod === "cod" ? "cod" : "razorpay";
      const fallbackOrderStatus: OrderStatus = row.status;
      const fallbackPaymentStatus: PaymentStatus = row.paymentStatus;
      const fallbackFulfillment: FulfillmentStatus = row.fulfillmentStatus;
      const items = itemRows
        .filter((item) => item.orderId === row.id)
        .map((item) => {
          const snapshot = item.snapshot as JsonRecord | null;
          if (snapshot && typeof snapshot.id === "string") {
            const hydrated = snapshot as unknown as Order["items"][number];
            return { ...hydrated, image: this.mediaUrl(hydrated.image) };
          }
          const optionValues = item.optionValues ?? { Size: item.size };
          const specifications = item.specifications ??
            fallbackJewellerySpecifications("set", item.colorName);
          return {
            id: item.id,
            cartItemId: item.id,
            productId: item.productId ?? "",
            productSlug: item.productSlug,
            variantId: item.variantId ?? "",
            sku: item.sku,
            productName: item.productName,
            size: item.size,
            optionValues,
            optionSignature: item.optionSignature ?? optionSignatureFor(optionValues),
            specifications,
            commerceMode: "demo" as const,
            image: this.mediaUrl(item.imageUrl ?? ""),
            unitPricePaise: item.unitPricePaise,
            quantity: item.quantity,
            lineTotalPaise: item.lineTotalPaise,
          };
        });
      const statusHistory: OrderStatusEvent[] = historyRows
        .filter((event) => event.orderId === row.id)
        .map((event) => {
          const eventMetadata = (event.metadata ?? {}) as JsonRecord;
          return {
            id: event.id,
            orderStatus:
              typeof eventMetadata.orderStatus === "string"
                ? (eventMetadata.orderStatus as OrderStatus)
                : fallbackOrderStatus,
            paymentStatus:
              typeof eventMetadata.paymentStatus === "string"
                ? (eventMetadata.paymentStatus as PaymentStatus)
                : fallbackPaymentStatus,
            fulfillmentStatus:
              typeof eventMetadata.fulfillmentStatus === "string"
                ? (eventMetadata.fulfillmentStatus as FulfillmentStatus)
                : fallbackFulfillment,
            note: event.reason ?? "",
            createdAt: toIso(event.createdAt),
          };
        });

      return {
        id: row.id,
        publicId: row.orderNumber,
        sessionId: row.guestSessionId ?? "",
        quoteId: row.checkoutQuoteId ?? "",
        customerEmail: row.customerEmail,
        paymentMethod,
        orderStatus: fallbackOrderStatus,
        paymentStatus: fallbackPaymentStatus,
        fulfillmentStatus: fallbackFulfillment,
        currency: "INR",
        subtotalPaise: row.subtotalPaise,
        shippingPaise: row.shippingPaise,
        totalPaise: row.totalPaise,
        shippingAddress: fromDbAddress(row.shippingAddress),
        items,
        statusHistory,
        createdAt: toIso(row.createdAt),
        updatedAt: toIso(row.updatedAt),
      };
    });
  }

  async getOrderById(id: string): Promise<Order | null> {
    return (await this.loadOrders()).find((order) => order.id === id) ?? null;
  }

  async getOrderByPublicId(publicId: string): Promise<Order | null> {
    return (await this.loadOrders()).find((order) => order.publicId === publicId) ?? null;
  }

  async listOrders(): Promise<Order[]> {
    return this.loadOrders();
  }

  private async persistPayment(client: QueryClient, payment: Payment): Promise<void> {
    const updatedAt = asDate(payment.updatedAt);
    await client
      .insert(payments)
      .values({
        id: payment.id,
        orderId: payment.orderId,
        provider: payment.provider,
        providerOrderId: payment.providerOrderId,
        providerPaymentId: payment.providerPaymentId,
        status: paymentStatusToDb(payment.status),
        currency: "INR",
        amountPaise: payment.amountPaise,
        amountRefundedPaise: payment.refundedPaise,
        authorizedAt: payment.status === "authorized" ? updatedAt : null,
        capturedAt:
          ["captured", "partially_refunded", "refunded"].includes(payment.status)
            ? updatedAt
            : null,
        failedAt: payment.status === "failed" ? updatedAt : null,
        createdAt: asDate(payment.createdAt),
        updatedAt,
      })
      .onDuplicateKeyUpdate({
        set: {
          providerOrderId: payment.providerOrderId,
          providerPaymentId: payment.providerPaymentId,
          status: paymentStatusToDb(payment.status),
          amountPaise: payment.amountPaise,
          amountRefundedPaise: payment.refundedPaise,
          authorizedAt: payment.status === "authorized" ? updatedAt : null,
          capturedAt:
            ["captured", "partially_refunded", "refunded"].includes(payment.status)
              ? updatedAt
              : null,
          failedAt: payment.status === "failed" ? updatedAt : null,
          updatedAt,
        },
      });
  }

  private async persistOutbox(client: QueryClient, message: OutboxMessage): Promise<void> {
    const terminal = ["sent", "failed", "dead_letter"].includes(message.status);
    const databaseStatus = message.status === "dead_letter" ? "dead" : message.status;
    await client
      .insert(outboxMessages)
      .values({
        id: message.id,
        topic: message.topic,
        aggregateType: "notification",
        aggregateId: message.recipient.slice(0, 160),
        payload: { ...message.payload, __recipient: message.recipient },
        status: databaseStatus,
        attempts: message.attempts,
        availableAt: asDate(message.nextAttemptAt),
        lockedAt: message.status === "processing" ? asDate(message.updatedAt) : null,
        lockedBy: null,
        processedAt: message.status === "sent" ? asDate(message.updatedAt) : null,
        lastError: message.lastError,
        createdAt: asDate(message.createdAt),
        updatedAt: asDate(message.updatedAt),
      })
      .onDuplicateKeyUpdate({
        set: {
          topic: message.topic,
          aggregateId: message.recipient.slice(0, 160),
          payload: { ...message.payload, __recipient: message.recipient },
          status: databaseStatus,
          attempts: message.attempts,
          availableAt: asDate(message.nextAttemptAt),
          lockedAt: terminal || message.status === "pending" ? null : asDate(message.updatedAt),
          lockedBy: null,
          processedAt: message.status === "sent" ? asDate(message.updatedAt) : null,
          lastError: message.lastError,
          updatedAt: asDate(message.updatedAt),
        },
      });
  }

  /**
   * Financial audit ids are deterministic for a durable operation and outcome.
   * A provider retry can therefore reach this transaction more than once without
   * manufacturing duplicate audit history. The no-op duplicate update is MySQL's
   * portable insert-ignore equivalent while still participating in the transaction.
   */
  private async persistFinancialAudit(client: QueryClient, log?: AuditLog): Promise<void> {
    if (!log) return;
    await client
      .insert(auditLogs)
      .values({
        id: log.id,
        adminUserId: log.actorId,
        action: log.action,
        entityType: log.resourceType,
        entityId: log.resourceId,
        requestId: log.requestId,
        metadata: log.metadata,
        createdAt: asDate(log.createdAt),
      })
      .onDuplicateKeyUpdate({ set: { id: log.id } });
  }

  private async completeWebhookWithin(
    client: QueryClient,
    webhook: { provider: WebhookEvent["provider"]; externalId: string },
    status: "processed" | "failed",
    now: Date,
    lastError: string | null = null,
  ): Promise<void> {
    await client
      .update(webhookEvents)
      .set({
        status,
        processedAt: status === "processed" ? now : null,
        lastError,
        updatedAt: now,
      })
      .where(
        and(
          eq(webhookEvents.provider, webhook.provider),
          eq(webhookEvents.providerEventId, webhook.externalId),
        ),
      );
  }

  private async clearQuotedCartWithin(
    client: QueryClient,
    cart: Cart,
    order: Order,
    now: Date,
  ): Promise<boolean> {
    await client.execute(sql`select id from carts where id = ${cart.id} for update`);
    const [current] = await client
      .select({ version: carts.version })
      .from(carts)
      .where(and(eq(carts.id, cart.id), eq(carts.guestSessionId, cart.sessionId)))
      .limit(1);
    if (!current || current.version !== cart.version) return false;
    const quotedItemIds = [...new Set(order.items.map((item) => item.cartItemId))];
    if (quotedItemIds.length) {
      await client
        .delete(cartItems)
        .where(and(eq(cartItems.cartId, cart.id), inArray(cartItems.id, quotedItemIds)));
    }
    await client
      .update(carts)
      .set({ version: current.version + 1, updatedAt: now })
      .where(and(eq(carts.id, cart.id), eq(carts.version, current.version)));
    return true;
  }

  private async commitReservationsWithin(
    client: QueryClient,
    orderId: string,
    now: Date,
  ): Promise<"committed" | "already_committed" | "unavailable"> {
    await client.execute(
      sql`select id from inventory_reservations where order_id = ${orderId} order by variant_id for update`,
    );
    const reservations = await client
      .select()
      .from(inventoryReservations)
      .where(eq(inventoryReservations.orderId, orderId))
      .orderBy(asc(inventoryReservations.variantId));
    if (!reservations.length) return "unavailable";
    if (reservations.some((row) => row.status === "released" || row.status === "expired")) {
      return "unavailable";
    }
    const active = reservations.filter((row) => row.status === "active");
    if (!active.length) return "already_committed";
    if (active.some((row) => row.expiresAt.getTime() <= now.getTime())) {
      return "unavailable";
    }

    for (const reservation of active) {
      await client.execute(
        sql`select variant_id from inventory where variant_id = ${reservation.variantId} for update`,
      );
    }
    for (const reservation of active) {
      const [stock] = await client
        .select()
        .from(inventory)
        .where(eq(inventory.variantId, reservation.variantId))
        .limit(1);
      if (!stock || stock.onHand < reservation.quantity || stock.reserved < reservation.quantity) {
        throw new DomainError(
          409,
          "INVENTORY_INVARIANT_VIOLATION",
          "Reserved stock cannot be committed",
        );
      }
      const nextOnHand = stock.onHand - reservation.quantity;
      await client
        .update(inventory)
        .set({
          onHand: nextOnHand,
          reserved: stock.reserved - reservation.quantity,
          version: stock.version + 1,
          updatedAt: now,
        })
        .where(eq(inventory.id, stock.id));
      await client
        .update(inventoryReservations)
        .set({ status: "committed", committedAt: now, updatedAt: now })
        .where(eq(inventoryReservations.id, reservation.id));
      await client.insert(inventoryMovements).values({
        id: stableId(`movement:sale:${reservation.id}`),
        variantId: reservation.variantId,
        type: "sale",
        quantityDelta: -reservation.quantity,
        quantityBefore: stock.onHand,
        quantityAfter: nextOnHand,
        referenceType: "order",
        referenceId: orderId,
        reason: "order_committed",
        actorAdminUserId: "system",
        createdAt: now,
      });
    }
    return "committed";
  }

  private async releaseActiveReservationsWithin(
    client: QueryClient,
    orderId: string,
    now: Date,
  ): Promise<void> {
    await client.execute(
      sql`select id from inventory_reservations where order_id = ${orderId} order by variant_id for update`,
    );
    const active = await client
      .select()
      .from(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.orderId, orderId),
          eq(inventoryReservations.status, "active"),
        ),
      )
      .orderBy(asc(inventoryReservations.variantId));
    for (const reservation of active) {
      await client.execute(
        sql`select variant_id from inventory where variant_id = ${reservation.variantId} for update`,
      );
      const [stock] = await client
        .select()
        .from(inventory)
        .where(eq(inventory.variantId, reservation.variantId))
        .limit(1);
      if (!stock || stock.reserved < reservation.quantity) {
        throw new DomainError(
          409,
          "INVENTORY_INVARIANT_VIOLATION",
          "Reserved stock cannot be released",
        );
      }
      await client
        .update(inventory)
        .set({
          reserved: stock.reserved - reservation.quantity,
          version: stock.version + 1,
          updatedAt: now,
        })
        .where(eq(inventory.id, stock.id));
      await client
        .update(inventoryReservations)
        .set({
          status: "released",
          releasedAt: now,
          releaseReason: "payment_failed",
          updatedAt: now,
        })
        .where(eq(inventoryReservations.id, reservation.id));
    }
  }

  private async restockCommittedReservationsWithin(
    client: QueryClient,
    orderId: string,
    now: Date,
    reference: string,
  ): Promise<boolean> {
    await client.execute(
      sql`select id from inventory_reservations where order_id = ${orderId} order by variant_id for update`,
    );
    const reservationRows = await client
      .select()
      .from(inventoryReservations)
      .where(eq(inventoryReservations.orderId, orderId))
      .orderBy(asc(inventoryReservations.variantId));
    if (
      !reservationRows.length ||
      reservationRows.some((row) => row.status !== "committed" && row.restockedAt === null)
    ) {
      return false;
    }
    const lockedStock = new Map<string, typeof inventory.$inferSelect>();
    for (const variantId of [
      ...new Set(
        reservationRows.filter((row) => !row.restockedAt).map((row) => row.variantId),
      ),
    ]) {
      await client.execute(
        sql`select variant_id from inventory where variant_id = ${variantId} for update`,
      );
      const [stock] = await client
        .select()
        .from(inventory)
        .where(eq(inventory.variantId, variantId))
        .limit(1);
      if (!stock) return false;
      lockedStock.set(variantId, stock);
    }
    for (const reservation of reservationRows) {
      if (reservation.restockedAt) continue;
      const stock = lockedStock.get(reservation.variantId)!;
      const nextOnHand = stock.onHand + reservation.quantity;
      await client
        .update(inventory)
        .set({ onHand: nextOnHand, version: stock.version + 1, updatedAt: now })
        .where(eq(inventory.id, stock.id));
      await client
        .update(inventoryReservations)
        .set({
          status: "released",
          releasedAt: now,
          restockedAt: now,
          releaseReason: "full_refund_restocked",
          updatedAt: now,
        })
        .where(
          and(
            eq(inventoryReservations.id, reservation.id),
            isNull(inventoryReservations.restockedAt),
          ),
        );
      await client.insert(inventoryMovements).values({
        id: stableId(`movement:refund-restock:${reservation.id}`),
        variantId: reservation.variantId,
        type: "return",
        quantityDelta: reservation.quantity,
        quantityBefore: stock.onHand,
        quantityAfter: nextOnHand,
        referenceType: "refund",
        referenceId: reference,
        reason: "full_refund_restocked_pre_shipment",
        actorAdminUserId: "system",
        createdAt: now,
      });
      lockedStock.set(reservation.variantId, {
        ...stock,
        onHand: nextOnHand,
        version: stock.version + 1,
        updatedAt: now,
      });
    }
    return true;
  }

  private paymentRecord(row: typeof payments.$inferSelect): Payment {
    const provider: Payment["provider"] = row.provider === "cod" ? "cod" : "razorpay";
    return {
      id: row.id,
      orderId: row.orderId,
      provider,
      providerOrderId: row.providerOrderId,
      providerPaymentId: row.providerPaymentId,
      amountPaise: row.amountPaise,
      refundedPaise: row.amountRefundedPaise,
      status: row.status,
      createdAt: toIso(row.createdAt),
      updatedAt: toIso(row.updatedAt),
    };
  }

  async savePayment(payment: Payment): Promise<void> {
    await this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from payments where order_id = ${payment.orderId} for update`);
      const [current] = await tx
        .select()
        .from(payments)
        .where(eq(payments.orderId, payment.orderId))
        .limit(1);
      if (current) {
        if (current.id !== payment.id) return;
        const terminal = ["captured", "partially_refunded", "refunded"].includes(current.status);
        const incomingTerminal = ["captured", "partially_refunded", "refunded"].includes(
          payment.status,
        );
        if (terminal && !incomingTerminal) return;
        if (
          (current.status === "authorized" || current.status === "failed") &&
          payment.status === "pending"
        ) {
          return;
        }
        payment = {
          ...payment,
          id: current.id,
          refundedPaise: Math.max(current.amountRefundedPaise, payment.refundedPaise),
        };
      }
      await this.persistPayment(tx, payment);
    });
  }

  async createOrGetActivePayment(input: {
    payment: Payment;
    now: Date;
  }): Promise<{ payment: Payment; created: boolean }> {
    return this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from orders where id = ${input.payment.orderId} for update`);
      const [order] = await tx
        .select({
          id: orders.id,
          status: orders.status,
          paymentStatus: orders.paymentStatus,
          fulfillmentStatus: orders.fulfillmentStatus,
          paymentMethod: orders.paymentMethod,
        })
        .from(orders)
        .where(eq(orders.id, input.payment.orderId))
        .limit(1);
      if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Payment order was not found");
      if (order.paymentMethod !== "prepaid" || input.payment.provider !== "razorpay") {
        throw new DomainError(409, "PAYMENT_METHOD_CONFLICT", "Order is not eligible for Razorpay");
      }
      await tx.execute(
        sql`select id from inventory_reservations where order_id = ${input.payment.orderId} for update`,
      );
      const reservationsForOrder = await tx
        .select()
        .from(inventoryReservations)
        .where(eq(inventoryReservations.orderId, input.payment.orderId));
      const payable =
        order.status === "payment_pending" &&
        ["pending", "authorized"].includes(order.paymentStatus) &&
        order.fulfillmentStatus === "reserved" &&
        reservationsForOrder.length > 0 &&
        reservationsForOrder.every(
          (reservation) =>
            reservation.status === "active" && reservation.expiresAt.getTime() > input.now.getTime(),
        );
      if (!payable) {
        throw new DomainError(409, "ORDER_NOT_PAYABLE", "Order is no longer awaiting payment");
      }

      await tx.execute(
        sql`select id from payments where order_id = ${input.payment.orderId} for update`,
      );
      const [existing] = await tx
        .select()
        .from(payments)
        .where(eq(payments.orderId, input.payment.orderId))
        .limit(1);
      if (!existing) {
        const provisional: Payment = {
          ...input.payment,
          status: "pending",
          updatedAt: input.now.toISOString(),
        };
        await this.persistPayment(tx, provisional);
        return { payment: provisional, created: true };
      }

      const current = this.paymentRecord(existing);
      if (current.provider !== input.payment.provider || current.amountPaise !== input.payment.amountPaise) {
        throw new DomainError(
          409,
          "PAYMENT_CONFLICT",
          "An incompatible payment already exists for this order",
        );
      }
      const staleUnstartedClaim =
        existing.status === "pending" &&
        !existing.providerOrderId &&
        existing.updatedAt.getTime() <= input.now.getTime() - 2 * 60_000;
      if (existing.status === "failed") {
        throw new DomainError(409, "PAYMENT_STATE_CONFLICT", "Failed payment cannot be restarted");
      }
      if (staleUnstartedClaim) {
        const reclaimed: Payment = {
          ...input.payment,
          providerOrderId: null,
          providerPaymentId: null,
          refundedPaise: existing.amountRefundedPaise,
          status: "pending",
          updatedAt: input.now.toISOString(),
        };
        await tx.delete(payments).where(eq(payments.id, existing.id));
        await this.persistPayment(tx, reclaimed);
        return { payment: reclaimed, created: true };
      }
      return { payment: current, created: false };
    });
  }

  async finalizePaymentOrderCreation(input: {
    paymentId: string;
    expectedUpdatedAt: string;
    providerOrderId: string;
    now: Date;
  }): Promise<{ payment: Payment; reservationExpiresAt: string }> {
    return this.database.transaction(async (tx) => {
      const [paymentIdentity] = await tx
        .select({ id: payments.id, orderId: payments.orderId })
        .from(payments)
        .where(eq(payments.id, input.paymentId))
        .limit(1);
      if (!paymentIdentity) {
        throw new DomainError(409, "PAYMENT_CLAIM_LOST", "Payment creation claim is no longer owned");
      }
      await tx.execute(sql`select id from orders where id = ${paymentIdentity.orderId} for update`);
      const [order] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, paymentIdentity.orderId))
        .limit(1);
      if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Payment order was not found");
      await tx.execute(
        sql`select id from inventory_reservations where order_id = ${paymentIdentity.orderId} for update`,
      );
      const reservationsForOrder = await tx
        .select()
        .from(inventoryReservations)
        .where(eq(inventoryReservations.orderId, paymentIdentity.orderId));
      await tx.execute(sql`select id from payments where id = ${input.paymentId} for update`);
      const [paymentRow] = await tx
        .select()
        .from(payments)
        .where(eq(payments.id, input.paymentId))
        .limit(1);
      if (!paymentRow || paymentRow.orderId !== paymentIdentity.orderId) {
        throw new DomainError(409, "PAYMENT_CLAIM_LOST", "Payment creation claim is no longer owned");
      }
      const payable =
        order.paymentMethod === "prepaid" &&
        order.status === "payment_pending" &&
        ["pending", "authorized"].includes(order.paymentStatus) &&
        order.fulfillmentStatus === "reserved" &&
        reservationsForOrder.length > 0 &&
        reservationsForOrder.every(
          (reservation) =>
            reservation.status === "active" && reservation.expiresAt.getTime() > input.now.getTime(),
        );
      if (!payable || paymentRow.status === "failed") {
        throw new DomainError(409, "ORDER_NOT_PAYABLE", "Order is no longer awaiting payment");
      }
      if (paymentRow.providerOrderId && paymentRow.providerOrderId !== input.providerOrderId) {
        throw new DomainError(
          409,
          "PAYMENT_CLAIM_LOST",
          "A different Razorpay order is already attached",
        );
      }
      if (!paymentRow.providerOrderId) {
        if (
          paymentRow.status !== "pending" ||
          paymentRow.updatedAt.getTime() !== Date.parse(input.expectedUpdatedAt)
        ) {
          throw new DomainError(409, "PAYMENT_CLAIM_LOST", "Payment creation claim is no longer owned");
        }
        await tx
          .update(payments)
          .set({ providerOrderId: input.providerOrderId, updatedAt: input.now })
          .where(eq(payments.id, paymentRow.id));
      }
      const payment: Payment = {
        ...this.paymentRecord(paymentRow),
        providerOrderId: paymentRow.providerOrderId ?? input.providerOrderId,
        updatedAt: paymentRow.providerOrderId
          ? toIso(paymentRow.updatedAt)
          : input.now.toISOString(),
      };
      const reservationExpiresAt = reservationsForOrder
        .map((reservation) => reservation.expiresAt.toISOString())
        .sort((left, right) => Date.parse(left) - Date.parse(right))[0]!;
      return { payment, reservationExpiresAt };
    });
  }

  async applyPaymentCapture(input: {
    payment: Payment;
    order: Order;
    cart: Cart;
    outbox: OutboxMessage;
    reconciliationOutbox: OutboxMessage;
    webhook: { provider: WebhookEvent["provider"]; externalId: string };
    now: Date;
  }): Promise<"applied" | "already_applied" | "reconciliation_required"> {
    return this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from orders where id = ${input.order.id} for update`);
      const [currentOrder] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, input.order.id))
        .limit(1);
      if (!currentOrder) throw new DomainError(404, "ORDER_NOT_FOUND", "Payment order was not found");
      await tx.execute(sql`select id from payments where order_id = ${input.order.id} for update`);
      const [currentPayment] = await tx
        .select()
        .from(payments)
        .where(eq(payments.orderId, input.order.id))
        .limit(1);
      if (!currentPayment) throw new DomainError(404, "PAYMENT_NOT_FOUND", "Payment was not found");
      if (
        currentPayment.provider !== input.payment.provider ||
        currentPayment.amountPaise !== input.payment.amountPaise ||
        Boolean(
          currentPayment.providerOrderId &&
            input.payment.providerOrderId &&
            currentPayment.providerOrderId !== input.payment.providerOrderId,
        )
      ) {
        throw new DomainError(409, "PAYMENT_CONFLICT", "Captured payment does not match the order");
      }
      const wasCaptured = ["captured", "partially_refunded", "refunded"].includes(
        currentPayment.status,
      );
      const providerPaymentConflict = Boolean(
        currentPayment.providerPaymentId &&
          input.payment.providerPaymentId &&
          currentPayment.providerPaymentId !== input.payment.providerPaymentId,
      );
      const effectiveStatus: PaymentStatus =
        currentPayment.status === "partially_refunded" || currentPayment.status === "refunded"
          ? currentPayment.status
          : "captured";
      const capturedPayment: Payment = {
        ...input.payment,
        id: currentPayment.id,
        providerOrderId: input.payment.providerOrderId ?? currentPayment.providerOrderId,
        providerPaymentId:
          wasCaptured && providerPaymentConflict
            ? currentPayment.providerPaymentId
            : (input.payment.providerPaymentId ?? currentPayment.providerPaymentId),
        amountPaise: currentPayment.amountPaise,
        refundedPaise: currentPayment.amountRefundedPaise,
        status: effectiveStatus,
        createdAt: toIso(currentPayment.createdAt),
        updatedAt: input.now.toISOString(),
      };

      const reservationResult =
        currentOrder.status === "cancelled"
          ? "unavailable"
          : await this.commitReservationsWithin(tx, input.order.id, input.now);
      if (reservationResult === "unavailable" || (wasCaptured && providerPaymentConflict)) {
        await this.persistPayment(tx, capturedPayment);
        await tx
          .update(orders)
          .set({ paymentStatus: effectiveStatus, updatedAt: input.now })
          .where(eq(orders.id, input.order.id));
        await tx
          .insert(orderStatusHistory)
          .values({
            id: stableId(
              `order-status:payment-reconciliation:${currentPayment.id}`,
            ),
            orderId: input.order.id,
            fromStatus: currentOrder.status,
            toStatus: currentOrder.status,
            reason: "Captured payment requires manual inventory reconciliation",
            actorType: "system",
            metadata: {
              orderStatus: currentOrder.status,
              paymentStatus: effectiveStatus,
              fulfillmentStatus: currentOrder.fulfillmentStatus,
              reconciliationRequired: true,
            },
            createdAt: input.now,
          })
          .onDuplicateKeyUpdate({
            set: { reason: "Captured payment requires manual inventory reconciliation" },
          });
        await this.persistOutbox(tx, {
          ...input.reconciliationOutbox,
          id: stableId(`outbox:payment-reconciliation:${currentPayment.id}`),
          topic: "payment.reconciliation_required",
          payload: {
            ...input.reconciliationOutbox.payload,
            orderId: input.order.id,
            providerPaymentId: capturedPayment.providerPaymentId,
            reason: providerPaymentConflict
              ? "different_provider_payment_already_captured"
              : "reservation_or_order_not_eligible",
          },
        });
        await this.completeWebhookWithin(
          tx,
          input.webhook,
          "processed",
          input.now,
          "PAYMENT_CAPTURE_RECONCILIATION_REQUIRED",
        );
        return "reconciliation_required";
      }

      if (wasCaptured) {
        await this.completeWebhookWithin(tx, input.webhook, "processed", input.now);
        return "already_applied";
      }

      const orderRank: Record<OrderStatus, number> = {
        draft: 0,
        payment_pending: 1,
        confirmed: 2,
        processing: 3,
        completed: 4,
        cancelled: 5,
      };
      const currentOrderStatus = currentOrder.status;
      const effectiveOrderStatus =
        orderRank[currentOrderStatus] > orderRank[input.order.orderStatus]
          ? currentOrderStatus
          : input.order.orderStatus;
      const preserveFulfillment = !["unfulfilled", "reserved"].includes(
        currentOrder.fulfillmentStatus,
      );
      const capturedOrder: Order = {
        ...input.order,
        orderStatus: effectiveOrderStatus,
        paymentStatus: effectiveStatus,
        fulfillmentStatus: preserveFulfillment
          ? currentOrder.fulfillmentStatus
          : input.order.fulfillmentStatus,
        updatedAt: input.now.toISOString(),
      };
      await this.persistPayment(tx, capturedPayment);
      await this.persistOrder(tx, capturedOrder);
      const cleared = await this.clearQuotedCartWithin(tx, input.cart, capturedOrder, input.now);
      if (!cleared) {
        throw new DomainError(
          409,
          "CART_VERSION_CONFLICT",
          "Bag changed while payment capture was being finalized",
        );
      }
      await this.persistOutbox(tx, {
        ...input.outbox,
        id: stableId(`outbox:order-confirmed:${input.order.id}`),
      });
      await this.completeWebhookWithin(tx, input.webhook, "processed", input.now);
      return "applied";
    });
  }

  async applyPaymentNonCapture(input: {
    payment: Payment;
    order: Order;
    releaseReservations: boolean;
    outbox: OutboxMessage | null;
    webhook: { provider: WebhookEvent["provider"]; externalId: string } | null;
    now: Date;
  }): Promise<"applied" | "ignored"> {
    return this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from orders where id = ${input.order.id} for update`);
      const [currentOrder] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, input.order.id))
        .limit(1);
      if (!currentOrder) throw new DomainError(404, "ORDER_NOT_FOUND", "Payment order was not found");
      await tx.execute(sql`select id from payments where order_id = ${input.order.id} for update`);
      const [currentPayment] = await tx
        .select()
        .from(payments)
        .where(eq(payments.orderId, input.order.id))
        .limit(1);
      if (!currentPayment) throw new DomainError(404, "PAYMENT_NOT_FOUND", "Payment was not found");
      if (
        currentPayment.provider !== input.payment.provider ||
        currentPayment.amountPaise !== input.payment.amountPaise ||
        Boolean(
          currentPayment.providerOrderId &&
            input.payment.providerOrderId &&
            currentPayment.providerOrderId !== input.payment.providerOrderId,
        )
      ) {
        throw new DomainError(409, "PAYMENT_CONFLICT", "Payment event does not match the order");
      }

      const terminal = ["captured", "partially_refunded", "refunded"].includes(
        currentPayment.status,
      );
      const providerPaymentConflict = Boolean(
        currentPayment.providerPaymentId &&
          input.payment.providerPaymentId &&
          currentPayment.providerPaymentId !== input.payment.providerPaymentId,
      );
      const authorizationAllowed =
        input.payment.status === "authorized" &&
        currentPayment.status === "pending" &&
        currentOrder.status !== "cancelled";
      const failureAllowed =
        input.payment.status === "failed" &&
        ["pending", "authorized"].includes(currentPayment.status);
      if (terminal || providerPaymentConflict || (!authorizationAllowed && !failureAllowed)) {
        if (input.webhook) {
          await this.completeWebhookWithin(
            tx,
            input.webhook,
            "processed",
            input.now,
            providerPaymentConflict
              ? "PAYMENT_PROVIDER_ID_CONFLICT_IGNORED"
              : "PAYMENT_TRANSITION_IGNORED_MONOTONICALLY",
          );
        }
        return "ignored";
      }

      const nextPayment: Payment = {
        ...input.payment,
        id: currentPayment.id,
        providerOrderId: input.payment.providerOrderId ?? currentPayment.providerOrderId,
        providerPaymentId: input.payment.providerPaymentId ?? currentPayment.providerPaymentId,
        amountPaise: currentPayment.amountPaise,
        refundedPaise: currentPayment.amountRefundedPaise,
        createdAt: toIso(currentPayment.createdAt),
        updatedAt: input.now.toISOString(),
      };
      if (input.releaseReservations) {
        await this.releaseActiveReservationsWithin(tx, input.order.id, input.now);
      }
      await this.persistPayment(tx, nextPayment);
      await this.persistOrder(tx, { ...input.order, updatedAt: input.now.toISOString() });
      if (input.outbox) {
        await this.persistOutbox(tx, {
          ...input.outbox,
          id: stableId(
            `outbox:payment-${input.payment.status}:${input.order.id}`,
          ),
        });
      }
      if (input.webhook) {
        await this.completeWebhookWithin(tx, input.webhook, "processed", input.now);
      }
      return "applied";
    });
  }

  async finalizeCodOrder(input: {
    order: Order;
    cart: Cart;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<void> {
    await this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from orders where id = ${input.order.id} for update`);
      const [currentOrder] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, input.order.id))
        .limit(1);
      if (!currentOrder) throw new DomainError(404, "ORDER_NOT_FOUND", "COD order was not found");
      if (currentOrder.paymentMethod !== "cod") {
        throw new DomainError(409, "PAYMENT_METHOD_CONFLICT", "Order is not a COD order");
      }
      if (currentOrder.status === "cancelled") {
        throw new DomainError(409, "ORDER_CANCELLED", "Cancelled order cannot be finalized");
      }
      const reservationResult = await this.commitReservationsWithin(tx, input.order.id, input.now);
      if (reservationResult === "unavailable") {
        throw new DomainError(409, "RESERVATION_UNAVAILABLE", "COD inventory is no longer reserved");
      }
      await this.persistOrder(tx, { ...input.order, updatedAt: input.now.toISOString() });
      const cleared = await this.clearQuotedCartWithin(tx, input.cart, input.order, input.now);
      if (!cleared) {
        throw new DomainError(409, "CART_VERSION_CONFLICT", "Bag changed during COD finalization");
      }
      await this.persistOutbox(tx, {
        ...input.outbox,
        id: stableId(`outbox:cod-confirmed:${input.order.id}`),
      });
    });
  }

  async getPaymentById(id: string): Promise<Payment | null> {
    const [row] = await this.database.db
      .select()
      .from(payments)
      .where(eq(payments.id, id))
      .limit(1);
    return row ? this.paymentRecord(row) : null;
  }

  async getPaymentByOrderId(orderId: string): Promise<Payment | null> {
    const [row] = await this.database.db
      .select()
      .from(payments)
      .where(eq(payments.orderId, orderId))
      .orderBy(desc(payments.createdAt))
      .limit(1);
    return row ? this.paymentRecord(row) : null;
  }

  async getPaymentByProviderOrderId(providerOrderId: string): Promise<Payment | null> {
    const [row] = await this.database.db
      .select()
      .from(payments)
      .where(eq(payments.providerOrderId, providerOrderId))
      .limit(1);
    return row ? this.paymentRecord(row) : null;
  }

  async saveRefund(refund: Refund): Promise<void> {
    await this.database.transaction(async (tx) => {
      const [payment] = await tx
        .select({ orderId: payments.orderId })
        .from(payments)
        .where(eq(payments.id, refund.paymentId))
        .limit(1);
      if (!payment) throw new DomainError(404, "PAYMENT_NOT_FOUND", "Payment was not found");
      await tx
        .insert(refunds)
        .values({
          id: refund.id,
          orderId: payment.orderId,
          paymentId: refund.paymentId,
          providerRefundId: refund.providerRefundId,
          providerIdempotencyKey: refund.providerIdempotencyKey,
          supersedesRefundId: refund.supersedesRefundId,
          status: refund.status,
          amountPaise: refund.amountPaise,
          reason: refund.reason,
          restockRequested: refund.restockRequested,
          processedAt: refund.status === "processed" ? asDate(refund.updatedAt) : null,
          createdAt: asDate(refund.createdAt),
          updatedAt: asDate(refund.updatedAt),
        })
        .onDuplicateKeyUpdate({
          set: {
            providerRefundId: refund.providerRefundId,
            providerIdempotencyKey: refund.providerIdempotencyKey,
            supersedesRefundId: refund.supersedesRefundId,
            status: refund.status,
            amountPaise: refund.amountPaise,
            reason: refund.reason,
            restockRequested: refund.restockRequested,
            processedAt: refund.status === "processed" ? asDate(refund.updatedAt) : null,
            updatedAt: asDate(refund.updatedAt),
          },
        });
    });
  }

  private refundRecord(row: typeof refunds.$inferSelect): Refund {
    return {
      id: row.id,
      paymentId: row.paymentId,
      providerRefundId: row.providerRefundId,
      providerIdempotencyKey: row.providerIdempotencyKey,
      supersedesRefundId: row.supersedesRefundId,
      status: row.status,
      amountPaise: row.amountPaise,
      reason: row.reason,
      restockRequested: row.restockRequested,
      createdAt: toIso(row.createdAt),
      updatedAt: toIso(row.updatedAt),
    };
  }

  async claimRefund(input: {
    paymentId: string;
    refund: Refund;
    returnId?: string;
    amountPaise: number;
    expectedRefundedPaise: number;
    auditLog?: AuditLog;
    now: Date;
  }): Promise<"claimed" | "existing" | "conflict"> {
    return this.database.transaction(async (tx) => {
      const [paymentLookup] = await tx
        .select({ orderId: payments.orderId })
        .from(payments)
        .where(eq(payments.id, input.paymentId))
        .limit(1);
      if (!paymentLookup) throw new DomainError(404, "PAYMENT_NOT_FOUND", "Payment was not found");
      await tx.execute(sql`select id from orders where id = ${paymentLookup.orderId} for update`);
      await tx.execute(sql`select id from payments where id = ${input.paymentId} for update`);
      const [payment] = await tx
        .select()
        .from(payments)
        .where(eq(payments.id, input.paymentId))
        .limit(1);
      if (!payment) throw new DomainError(404, "PAYMENT_NOT_FOUND", "Payment was not found");
      if (payment.orderId !== paymentLookup.orderId) {
        throw new DomainError(409, "REFUND_ORDER_CONFLICT", "Payment order changed during refund claim");
      }
      const [order] = await tx
        .select({ fulfillmentStatus: orders.fulfillmentStatus })
        .from(orders)
        .where(eq(orders.id, payment.orderId))
        .limit(1);
      if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Refund order was not found");
      await tx.execute(
        sql`select id from refunds where payment_id = ${input.paymentId} order by id for update`,
      );
      const existingRefunds = await tx
        .select()
        .from(refunds)
        .where(eq(refunds.paymentId, input.paymentId));
      const replay = existingRefunds.find((row) => row.id === input.refund.id);
      if (replay) {
        if (replay.amountPaise === input.amountPaise && replay.reason === input.refund.reason) {
          await this.persistFinancialAudit(tx, input.auditLog);
        }
        return replay.amountPaise === input.amountPaise && replay.reason === input.refund.reason
          ? "existing"
          : "conflict";
      }
      if (
        input.refund.providerIdempotencyKey &&
        existingRefunds.some(
          (row) => row.providerIdempotencyKey === input.refund.providerIdempotencyKey,
        )
      ) {
        return "conflict";
      }
      if (
        input.amountPaise <= 0 ||
        input.amountPaise !== input.refund.amountPaise ||
        payment.amountRefundedPaise !== input.expectedRefundedPaise ||
        !["captured", "partially_refunded"].includes(payment.status)
      ) {
        return "conflict";
      }
      const processedTotal = existingRefunds
        .filter((row) => row.status === "processed")
        .reduce((sum, row) => sum + row.amountPaise, 0);
      const pendingTotal = existingRefunds
        .filter((row) => row.status === "created" || row.status === "pending")
        .reduce((sum, row) => sum + row.amountPaise, 0);
      const consumed = Math.max(payment.amountRefundedPaise, processedTotal) + pendingTotal;
      if (consumed + input.amountPaise > payment.amountPaise) return "conflict";
      let supersedesRefundId: string | null = null;
      let linkedReturn: typeof returns.$inferSelect | null = null;
      if (input.returnId) {
        if (input.refund.restockRequested) return "conflict";
        await tx.execute(sql`select id from returns where id = ${input.returnId} for update`);
        const [selectedReturn] = await tx
          .select()
          .from(returns)
          .where(eq(returns.id, input.returnId))
          .limit(1);
        linkedReturn = selectedReturn ?? null;
        if (
          !linkedReturn ||
          linkedReturn.orderId !== payment.orderId ||
          !["inspected", "refund_pending"].includes(linkedReturn.status)
        ) {
          return "conflict";
        }
        if (linkedReturn.refundId && linkedReturn.refundId !== input.refund.id) {
          const previousRefund = existingRefunds.find((row) => row.id === linkedReturn!.refundId);
          if (!previousRefund || previousRefund.status !== "failed") return "conflict";
          if (existingRefunds.some((row) => row.supersedesRefundId === previousRefund.id)) {
            return "conflict";
          }
          supersedesRefundId = previousRefund.id;
        }
        await tx.execute(
          sql`select id from return_items where return_id = ${linkedReturn.id} order by id for update`,
        );
        const stagedItems = await tx
          .select({
            acceptedQuantity: returnItems.acceptedQuantity,
            resolution: returnItems.resolution,
            refundAmountPaise: returnItems.refundAmountPaise,
          })
          .from(returnItems)
          .where(eq(returnItems.returnId, linkedReturn.id));
        const stagedAmount = stagedItems
          .filter((item) => item.resolution === "refund" && item.acceptedQuantity > 0)
          .reduce((sum, item) => sum + item.refundAmountPaise, 0);
        if (!stagedItems.length || stagedAmount <= 0 || stagedAmount !== input.amountPaise) {
          return "conflict";
        }
      }
      if (!supersedesRefundId) {
        const replacementCandidate = existingRefunds
          .filter(
            (row) =>
              row.status === "failed" &&
              row.amountPaise === input.amountPaise &&
              !existingRefunds.some(
                (candidate) => candidate.supersedesRefundId === row.id,
              ),
          )
          .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())[0];
        supersedesRefundId = replacementCandidate?.id ?? null;
      }
      if (input.refund.restockRequested) {
        await tx.execute(
          sql`select id from shipments where order_id = ${payment.orderId} and direction = ${"outbound"} for update`,
        );
        const [outboundShipment] = await tx
          .select({ id: shipments.id })
          .from(shipments)
          .where(
            and(
              eq(shipments.orderId, payment.orderId),
              eq(shipments.direction, "outbound"),
              notInArray(shipments.status, ["cancelled"]),
            ),
          )
          .limit(1);
        if (outboundShipment) {
          throw new DomainError(
            409,
            "SHIPMENT_ALREADY_CLAIMED",
            "Inventory cannot be restocked after outbound shipment creation has started",
          );
        }
      }
      if (
        input.refund.restockRequested &&
        (input.amountPaise !== payment.amountPaise ||
          payment.amountRefundedPaise !== 0 ||
          existingRefunds.some((row) =>
            ["created", "pending", "processed"].includes(row.status),
          ) ||
          !["reserved", "unfulfilled", "picking", "packed"].includes(
            order.fulfillmentStatus,
          ))
      ) {
        return "conflict";
      }
      await tx.insert(refunds).values({
        id: input.refund.id,
        orderId: payment.orderId,
        paymentId: input.paymentId,
        providerRefundId: input.refund.providerRefundId,
        providerIdempotencyKey: input.refund.providerIdempotencyKey,
        supersedesRefundId,
        status: "created",
        amountPaise: input.amountPaise,
        reason: input.refund.reason,
        restockRequested: input.refund.restockRequested,
        createdAt: input.now,
        updatedAt: input.now,
      });
      if (linkedReturn) {
        await tx
          .update(returns)
          .set({ status: "refund_pending", refundId: input.refund.id, updatedAt: input.now })
          .where(eq(returns.id, linkedReturn.id));
      }
      await this.persistFinancialAudit(tx, input.auditLog);
      return "claimed";
    });
  }

  private async finalizeLinkedReturnRefundWithin(
    client: TransactionClient,
    input: {
      refund: typeof refunds.$inferSelect;
      providerStatus: "created" | "pending" | "processed" | "failed";
      aggregateOverflow: boolean;
      order: typeof orders.$inferSelect;
      now: Date;
    },
  ): Promise<{ reconciliationRequired: boolean; restocked: boolean }> {
    await client.execute(
      sql`select id from returns where refund_id = ${input.refund.id} for update`,
    );
    const [linkedReturn] = await client
      .select()
      .from(returns)
      .where(eq(returns.refundId, input.refund.id))
      .limit(1);
    if (!linkedReturn) return { reconciliationRequired: false, restocked: false };
    if (linkedReturn.orderId !== input.order.id) {
      return { reconciliationRequired: true, restocked: false };
    }

    if (input.providerStatus === "created" || input.providerStatus === "pending") {
      if (!["inspected", "refund_pending"].includes(linkedReturn.status)) {
        return { reconciliationRequired: true, restocked: false };
      }
      await client
        .update(returns)
        .set({ status: "refund_pending", updatedAt: input.now })
        .where(eq(returns.id, linkedReturn.id));
      return { reconciliationRequired: false, restocked: false };
    }
    if (input.providerStatus === "failed") {
      if (!["inspected", "refund_pending"].includes(linkedReturn.status)) {
        return { reconciliationRequired: true, restocked: false };
      }
      await client
        .update(returns)
        .set({ status: "inspected", updatedAt: input.now })
        .where(eq(returns.id, linkedReturn.id));
      return { reconciliationRequired: false, restocked: false };
    }
    if (linkedReturn.status === "refunded" || linkedReturn.status === "closed") {
      return {
        reconciliationRequired: false,
        restocked: linkedReturn.restockedAt !== null,
      };
    }
    if (
      input.aggregateOverflow ||
      !["inspected", "refund_pending"].includes(linkedReturn.status)
    ) {
      return { reconciliationRequired: true, restocked: false };
    }

    await client.execute(
      sql`select id from return_items where return_id = ${linkedReturn.id} order by id for update`,
    );
    const linkedItems = await client
      .select()
      .from(returnItems)
      .where(eq(returnItems.returnId, linkedReturn.id))
      .orderBy(asc(returnItems.id));
    const acceptedItems = linkedItems.filter(
      (item) => item.resolution === "refund" && item.acceptedQuantity > 0,
    );
    const stagedAmount = acceptedItems.reduce(
      (sum, item) => sum + item.refundAmountPaise,
      0,
    );
    if (!acceptedItems.length || stagedAmount !== input.refund.amountPaise) {
      return { reconciliationRequired: true, restocked: false };
    }

    const orderItemIds = [...new Set(acceptedItems.map((item) => item.orderItemId))].sort();
    await client.execute(
      sql`select id from order_items where id in (${sql.join(orderItemIds.map((id) => sql`${id}`), sql`, `)}) order by id for update`,
    );
    const purchasedItems = await client
      .select({
        id: orderItems.id,
        orderId: orderItems.orderId,
        variantId: orderItems.variantId,
        quantity: orderItems.quantity,
        refundedQuantity: orderItems.refundedQuantity,
      })
      .from(orderItems)
      .where(inArray(orderItems.id, orderItemIds));
    if (
      purchasedItems.length !== orderItemIds.length ||
      purchasedItems.some((item) => item.orderId !== linkedReturn.orderId)
    ) {
      return { reconciliationRequired: true, restocked: false };
    }
    for (const item of acceptedItems) {
      const purchased = purchasedItems.find((candidate) => candidate.id === item.orderItemId);
      if (
        !purchased ||
        purchased.refundedQuantity + item.acceptedQuantity > purchased.quantity ||
        (item.condition === "resellable" && !purchased.variantId)
      ) {
        return { reconciliationRequired: true, restocked: false };
      }
    }

    const restockVariantIds = [
      ...new Set(
        acceptedItems
          .filter((item) => item.condition === "resellable")
          .map(
            (item) =>
              purchasedItems.find((candidate) => candidate.id === item.orderItemId)!.variantId!,
          ),
      ),
    ].sort();
    const lockedStock = new Map<string, typeof inventory.$inferSelect>();
    if (restockVariantIds.length) {
      await client.execute(
        sql`select variant_id from inventory where variant_id in (${sql.join(restockVariantIds.map((id) => sql`${id}`), sql`, `)}) order by variant_id for update`,
      );
      const stockRows = await client
        .select()
        .from(inventory)
        .where(inArray(inventory.variantId, restockVariantIds));
      if (stockRows.length !== restockVariantIds.length) {
        return { reconciliationRequired: true, restocked: false };
      }
      for (const stock of stockRows) lockedStock.set(stock.variantId, stock);
    }

    let restocked = false;
    for (const item of acceptedItems) {
      const purchased = purchasedItems.find((candidate) => candidate.id === item.orderItemId)!;
      await client
        .update(orderItems)
        .set({ refundedQuantity: purchased.refundedQuantity + item.acceptedQuantity })
        .where(eq(orderItems.id, purchased.id));
      if (item.condition !== "resellable" || !purchased.variantId) continue;
      const stock = lockedStock.get(purchased.variantId)!;
      const nextOnHand = stock.onHand + item.acceptedQuantity;
      await client
        .update(inventory)
        .set({ onHand: nextOnHand, version: stock.version + 1, updatedAt: input.now })
        .where(eq(inventory.id, stock.id));
      await client.insert(inventoryMovements).values({
        id: stableId(`movement:return-restock:${item.id}`),
        variantId: purchased.variantId,
        type: "return",
        quantityDelta: item.acceptedQuantity,
        quantityBefore: stock.onHand,
        quantityAfter: nextOnHand,
        referenceType: "refund",
        referenceId: input.refund.id,
        reason: "return_qc_restock",
        actorAdminUserId: null,
        metadata: {
          returnId: linkedReturn.id,
          returnItemId: item.id,
          condition: item.condition,
          ...(item.inspectionNote ? { note: item.inspectionNote } : {}),
        },
        createdAt: input.now,
      });
      lockedStock.set(purchased.variantId, {
        ...stock,
        onHand: nextOnHand,
        version: stock.version + 1,
        updatedAt: input.now,
      });
      restocked = true;
    }
    await client
      .update(returns)
      .set({
        status: "refunded",
        restockedAt: restocked ? input.now : linkedReturn.restockedAt,
        closedAt: input.now,
        updatedAt: input.now,
      })
      .where(eq(returns.id, linkedReturn.id));
    await this.persistOutbox(client, {
      id: stableId(`outbox:return-refunded:${linkedReturn.id}`),
      topic: "return.refunded",
      recipient: input.order.customerEmail,
      payload: {
        orderNumber: input.order.orderNumber,
        returnId: linkedReturn.id,
        returnNumber: linkedReturn.returnNumber,
        refundId: input.refund.id,
        amountPaise: input.refund.amountPaise,
        restocked,
      },
      status: "pending",
      attempts: 0,
      nextAttemptAt: input.now.toISOString(),
      lastError: null,
      createdAt: input.now.toISOString(),
      updatedAt: input.now.toISOString(),
    });
    return { reconciliationRequired: false, restocked };
  }

  async finalizeRefund(input: {
    payment: Payment;
    refund: Refund;
    providerStatus: "created" | "pending" | "processed" | "failed";
    order: Order;
    auditLog?: AuditLog;
    staleAuditLog?: AuditLog;
    outbox: OutboxMessage | null;
    reconciliationOutbox: OutboxMessage | null;
    webhook: { provider: WebhookEvent["provider"]; externalId: string } | null;
    now: Date;
  }): Promise<"applied" | "already_applied" | "reconciliation_required"> {
    return this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from orders where id = ${input.order.id} for update`);
      const [currentOrder] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, input.order.id))
        .limit(1);
      if (!currentOrder) throw new DomainError(404, "ORDER_NOT_FOUND", "Refund order was not found");
      await tx.execute(sql`select id from payments where id = ${input.payment.id} for update`);
      const [currentPayment] = await tx
        .select()
        .from(payments)
        .where(eq(payments.id, input.payment.id))
        .limit(1);
      if (!currentPayment) throw new DomainError(404, "PAYMENT_NOT_FOUND", "Payment was not found");
      if (currentPayment.orderId !== currentOrder.id) {
        throw new DomainError(409, "REFUND_ORDER_CONFLICT", "Refund payment does not belong to order");
      }
      await tx.execute(sql`select id from refunds where id = ${input.refund.id} for update`);
      const [currentRefund] = await tx
        .select()
        .from(refunds)
        .where(eq(refunds.id, input.refund.id))
        .limit(1);
      if (!currentRefund || currentRefund.paymentId !== currentPayment.id) {
        throw new DomainError(404, "REFUND_NOT_FOUND", "Refund claim was not found");
      }
      if (currentRefund.amountPaise !== input.refund.amountPaise) {
        throw new DomainError(409, "REFUND_CONFLICT", "Refund amount changed after it was claimed");
      }
      const alreadyProcessed = currentRefund.status === "processed";
      await tx.execute(
        sql`select id from refunds where supersedes_refund_id = ${currentRefund.id} for update`,
      );
      const [replacementRefund] = await tx
        .select({ id: refunds.id })
        .from(refunds)
        .where(eq(refunds.supersedesRefundId, currentRefund.id))
        .limit(1);
      const supersededLateProcessed =
        input.providerStatus === "processed" && !alreadyProcessed && replacementRefund !== undefined;
      if (alreadyProcessed && input.providerStatus !== "processed") {
        if (input.webhook) {
          await this.completeWebhookWithin(
            tx,
            input.webhook,
            "processed",
            input.now,
            "REFUND_TRANSITION_IGNORED_MONOTONICALLY",
          );
        }
        await this.persistFinancialAudit(tx, input.staleAuditLog ?? input.auditLog);
        return "already_applied";
      }
      let refundedPaise = currentPayment.amountRefundedPaise;
      let aggregateOverflow = false;
      if (input.providerStatus === "processed" && !alreadyProcessed) {
        const uncappedRefundedPaise = refundedPaise + currentRefund.amountPaise;
        aggregateOverflow = uncappedRefundedPaise > currentPayment.amountPaise;
        refundedPaise = Math.min(currentPayment.amountPaise, uncappedRefundedPaise);
      }
      let restocked = false;
      const pendingProviderMismatch =
        input.providerStatus === "pending" && input.reconciliationOutbox !== null;
      const indeterminateProviderOutcome =
        input.providerStatus === "created" && input.reconciliationOutbox !== null;
      let reconciliationRequired =
        pendingProviderMismatch ||
        indeterminateProviderOutcome ||
        aggregateOverflow ||
        supersededLateProcessed;
      if (
        input.providerStatus === "processed" &&
        !alreadyProcessed &&
        currentRefund.restockRequested
      ) {
        const restockBlocked =
          aggregateOverflow ||
          supersededLateProcessed ||
          currentRefund.amountPaise !== currentPayment.amountPaise ||
          currentPayment.amountRefundedPaise !== 0 ||
          !["reserved", "unfulfilled", "picking", "packed"].includes(
            currentOrder.fulfillmentStatus,
          );
        if (!restockBlocked) {
          restocked = await this.restockCommittedReservationsWithin(
            tx,
            currentPayment.orderId,
            input.now,
            currentRefund.id,
          );
        }
        reconciliationRequired = reconciliationRequired || !restocked;
      }
      const paymentStatus: PaymentStatus =
        input.providerStatus === "processed"
          ? refundedPaise >= currentPayment.amountPaise
            ? "refunded"
            : "partially_refunded"
          : currentPayment.status;
      const nextPayment: Payment = {
        ...input.payment,
        id: currentPayment.id,
        orderId: currentPayment.orderId,
        providerOrderId: currentPayment.providerOrderId,
        providerPaymentId: currentPayment.providerPaymentId,
        amountPaise: currentPayment.amountPaise,
        refundedPaise,
        status: paymentStatus,
        createdAt: toIso(currentPayment.createdAt),
        updatedAt: input.now.toISOString(),
      };
      await tx
        .update(refunds)
        .set({
          providerRefundId: input.refund.providerRefundId ?? currentRefund.providerRefundId,
          status: input.providerStatus,
          reason: input.refund.reason,
          restockRequested: currentRefund.restockRequested || input.refund.restockRequested,
          processedAt: input.providerStatus === "processed" ? input.now : null,
          updatedAt: input.now,
        })
        .where(eq(refunds.id, currentRefund.id));
      if (input.providerStatus === "processed") await this.persistPayment(tx, nextPayment);
      const linkedReturnResult = await this.finalizeLinkedReturnRefundWithin(tx, {
        refund: currentRefund,
        providerStatus: input.providerStatus,
        aggregateOverflow: aggregateOverflow || supersededLateProcessed,
        order: currentOrder,
        now: input.now,
      });
      reconciliationRequired =
        reconciliationRequired || linkedReturnResult.reconciliationRequired;
      const cancelsForFullRestock =
        input.providerStatus === "processed" &&
        !alreadyProcessed &&
        restocked;
      await this.persistOrder(tx, {
        ...input.order,
        orderStatus: cancelsForFullRestock ? "cancelled" : currentOrder.status,
        paymentStatus,
        fulfillmentStatus: cancelsForFullRestock
          ? "cancelled"
          : currentOrder.fulfillmentStatus,
        updatedAt: input.now.toISOString(),
      });
      if (input.outbox && !supersededLateProcessed) {
        await this.persistOutbox(tx, {
          ...input.outbox,
          id: stableId(`outbox:refund-${input.providerStatus}:${input.refund.id}`),
        });
      }
      if (reconciliationRequired) {
        const marker = input.reconciliationOutbox ?? {
          id: stableId(`outbox:refund-reconciliation-fallback:${input.refund.id}`),
          topic: "refund.reconciliation_required",
          recipient: "ops@sunaar.local",
          payload: {},
          status: "pending" as const,
          attempts: 0,
          nextAttemptAt: input.now.toISOString(),
          lastError: null,
          createdAt: input.now.toISOString(),
          updatedAt: input.now.toISOString(),
        };
        await this.persistOutbox(tx, {
          ...marker,
          id: stableId(`outbox:refund-reconciliation:${input.refund.id}`),
          topic: "refund.reconciliation_required",
          payload: {
            ...marker.payload,
            orderId: currentOrder.id,
            refundId: currentRefund.id,
            providerRefundId: input.refund.providerRefundId,
            reason: supersededLateProcessed
              ? "late_refund_processed_after_replacement"
              : aggregateOverflow
              ? "late_refund_processed_after_replacement"
              : linkedReturnResult.reconciliationRequired
                ? "return_refund_inventory_reconciliation_required"
              : indeterminateProviderOutcome
                ? "provider_refund_outcome_indeterminate"
                : pendingProviderMismatch
                  ? "provider_refund_response_mismatch"
                  : "provider_refund_processed_after_restock_window_closed",
            aggregateOverflow,
            supersededByRefundId: replacementRefund?.id ?? null,
            cappedRefundedPaise: refundedPaise,
          },
        });
      }
      if (input.webhook) {
        await this.completeWebhookWithin(
          tx,
          input.webhook,
          "processed",
          input.now,
          reconciliationRequired
            ? supersededLateProcessed
              ? "SUPERSEDED_REFUND_PROCESSED_RECONCILIATION_REQUIRED"
              : aggregateOverflow
              ? "REFUND_AGGREGATE_RECONCILIATION_REQUIRED"
              : linkedReturnResult.reconciliationRequired
                ? "RETURN_REFUND_INVENTORY_RECONCILIATION_REQUIRED"
              : indeterminateProviderOutcome
                ? "REFUND_PROVIDER_OUTCOME_INDETERMINATE"
                : pendingProviderMismatch
                  ? "REFUND_PROVIDER_RESPONSE_RECONCILIATION_REQUIRED"
                  : "REFUND_RESTOCK_RECONCILIATION_REQUIRED"
            : null,
        );
      }
      await tx
        .update(idempotencyKeys)
        .set({
          status:
            input.providerStatus === "failed"
              ? "failed"
              : input.providerStatus === "created" || input.providerStatus === "pending"
                ? "processing"
                : "completed",
          updatedAt: input.now,
          expiresAt: new Date(input.now.getTime() + LIVE_REFUND_IDEMPOTENCY_TTL_MS),
        })
        .where(eq(idempotencyKeys.resourceId, input.refund.id));
      await this.persistFinancialAudit(tx, input.auditLog);
      if (reconciliationRequired) return "reconciliation_required";
      return alreadyProcessed ? "already_applied" : "applied";
    });
  }

  async getRefundByProviderRefundId(providerRefundId: string): Promise<Refund | null> {
    const [row] = await this.database.db
      .select()
      .from(refunds)
      .where(eq(refunds.providerRefundId, providerRefundId))
      .limit(1);
    return row ? this.refundRecord(row) : null;
  }

  async getRefundById(id: string): Promise<Refund | null> {
    const [row] = await this.database.db
      .select()
      .from(refunds)
      .where(eq(refunds.id, id))
      .limit(1);
    return row ? this.refundRecord(row) : null;
  }

  async getRefundReplacement(refundId: string): Promise<Refund | null> {
    const [row] = await this.database.db
      .select()
      .from(refunds)
      .where(eq(refunds.supersedesRefundId, refundId))
      .limit(1);
    return row ? this.refundRecord(row) : null;
  }

  async listRefunds(paymentId: string): Promise<Refund[]> {
    const rows = await this.database.db
      .select()
      .from(refunds)
      .where(eq(refunds.paymentId, paymentId))
      .orderBy(asc(refunds.createdAt));
    return rows.map((row) => this.refundRecord(row));
  }

  async cancelCodOrderAndRestock(input: {
    order: Order;
    outbox: OutboxMessage | null;
    now: Date;
  }): Promise<Order> {
    return this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from orders where id = ${input.order.id} for update`);
      const [currentOrder] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, input.order.id))
        .limit(1);
      if (!currentOrder) throw new DomainError(404, "ORDER_NOT_FOUND", "Order was not found");
      if (currentOrder.paymentMethod !== "cod") {
        throw new DomainError(
          409,
          "PAYMENT_REFUND_REQUIRED",
          "Prepaid orders require a verified refund workflow before cancellation",
        );
      }
      if (currentOrder.status === "cancelled") {
        return {
          ...input.order,
          orderStatus: "cancelled",
          paymentStatus: currentOrder.paymentStatus,
          fulfillmentStatus: "cancelled",
          updatedAt: toIso(currentOrder.updatedAt),
        };
      }
      if (
        !["reserved", "unfulfilled", "picking", "packed"].includes(
          currentOrder.fulfillmentStatus,
        )
      ) {
        throw new DomainError(
          409,
          "ORDER_NOT_CANCELLABLE",
          "Order has already entered shipment or a terminal fulfilment state",
        );
      }
      await tx.execute(
        sql`select id from shipments where order_id = ${input.order.id} and direction = ${"outbound"} for update`,
      );
      const [outboundShipment] = await tx
        .select({ id: shipments.id })
        .from(shipments)
        .where(
          and(
            eq(shipments.orderId, input.order.id),
            eq(shipments.direction, "outbound"),
            notInArray(shipments.status, ["cancelled"]),
          ),
        )
        .limit(1);
      if (outboundShipment) {
        throw new DomainError(
          409,
          "SHIPMENT_ALREADY_CLAIMED",
          "Order cannot be cancelled after outbound shipment creation has started",
        );
      }
      await tx.execute(sql`select id from payments where order_id = ${input.order.id} for update`);
      const [payment] = await tx
        .select()
        .from(payments)
        .where(eq(payments.orderId, input.order.id))
        .limit(1);
      if (payment && ["captured", "partially_refunded", "refunded"].includes(payment.status)) {
        throw new DomainError(
          409,
          "PAYMENT_REFUND_REQUIRED",
          "Captured payment must be refunded before cancellation",
        );
      }

      await tx.execute(
        sql`select id from inventory_reservations where order_id = ${input.order.id} order by variant_id for update`,
      );
      const reservationRows = await tx
        .select()
        .from(inventoryReservations)
        .where(eq(inventoryReservations.orderId, input.order.id))
        .orderBy(asc(inventoryReservations.variantId));
      for (const reservation of reservationRows) {
        if (reservation.status === "active") {
          await tx.execute(
            sql`select variant_id from inventory where variant_id = ${reservation.variantId} for update`,
          );
          const [stock] = await tx
            .select()
            .from(inventory)
            .where(eq(inventory.variantId, reservation.variantId))
            .limit(1);
          if (!stock || stock.reserved < reservation.quantity) {
            throw new DomainError(409, "INVENTORY_INVARIANT_VIOLATION", "Reserved stock is invalid");
          }
          await tx
            .update(inventory)
            .set({
              reserved: stock.reserved - reservation.quantity,
              version: stock.version + 1,
              updatedAt: input.now,
            })
            .where(eq(inventory.id, stock.id));
          await tx
            .update(inventoryReservations)
            .set({
              status: "released",
              releasedAt: input.now,
              releaseReason: "order_cancelled",
              updatedAt: input.now,
            })
            .where(eq(inventoryReservations.id, reservation.id));
        } else if (reservation.status === "committed" && !reservation.restockedAt) {
          await tx.execute(
            sql`select variant_id from inventory where variant_id = ${reservation.variantId} for update`,
          );
          const [stock] = await tx
            .select()
            .from(inventory)
            .where(eq(inventory.variantId, reservation.variantId))
            .limit(1);
          if (!stock) throw new DomainError(404, "INVENTORY_NOT_FOUND", "Inventory was not found");
          const nextOnHand = stock.onHand + reservation.quantity;
          await tx
            .update(inventory)
            .set({ onHand: nextOnHand, version: stock.version + 1, updatedAt: input.now })
            .where(eq(inventory.id, stock.id));
          await tx
            .update(inventoryReservations)
            .set({
              status: "released",
              releasedAt: input.now,
              restockedAt: input.now,
              releaseReason: "order_cancelled_restocked",
              updatedAt: input.now,
            })
            .where(eq(inventoryReservations.id, reservation.id));
          await tx.insert(inventoryMovements).values({
            id: stableId(`movement:cancellation:${reservation.id}`),
            variantId: reservation.variantId,
            type: "cancellation",
            quantityDelta: reservation.quantity,
            quantityBefore: stock.onHand,
            quantityAfter: nextOnHand,
            referenceType: "order",
            referenceId: input.order.id,
            reason: "order_cancelled_restocked",
            actorAdminUserId: "system",
            createdAt: input.now,
          });
        }
      }
      const cancelled: Order = {
        ...input.order,
        orderStatus: "cancelled",
        paymentStatus:
          input.order.paymentStatus === "not_required" ? "not_required" : "failed",
        fulfillmentStatus: "cancelled",
        updatedAt: input.now.toISOString(),
      };
      await this.persistOrder(tx, cancelled);
      if (input.outbox) {
        await this.persistOutbox(tx, {
          ...input.outbox,
          id: stableId(`outbox:order-cancelled:${input.order.id}`),
        });
      }
      return cancelled;
    });
  }

  async cancelUnpaidOrder(input: {
    order: Order;
    payment: Payment | null;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<Order> {
    return this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from orders where id = ${input.order.id} for update`);
      const [currentOrder] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, input.order.id))
        .limit(1);
      if (!currentOrder) throw new DomainError(404, "ORDER_NOT_FOUND", "Order was not found");
      if (currentOrder.paymentMethod !== "prepaid") {
        throw new DomainError(409, "PAYMENT_METHOD_CONFLICT", "Use the COD cancellation workflow");
      }
      await tx.execute(sql`select id from payments where order_id = ${input.order.id} for update`);
      const [currentPayment] = await tx
        .select()
        .from(payments)
        .where(eq(payments.orderId, input.order.id))
        .limit(1);
      if (
        currentPayment &&
        ["captured", "partially_refunded", "refunded"].includes(currentPayment.status)
      ) {
        throw new DomainError(
          409,
          "PAYMENT_REFUND_REQUIRED",
          "Captured payment must be refunded before cancellation",
        );
      }
      await this.releaseActiveReservationsWithin(tx, input.order.id, input.now);
      if (currentPayment) {
        await this.persistPayment(tx, {
          ...(input.payment ?? this.paymentRecord(currentPayment)),
          id: currentPayment.id,
          orderId: currentPayment.orderId,
          providerOrderId: currentPayment.providerOrderId,
          providerPaymentId: currentPayment.providerPaymentId,
          amountPaise: currentPayment.amountPaise,
          refundedPaise: currentPayment.amountRefundedPaise,
          status: "failed",
          createdAt: toIso(currentPayment.createdAt),
          updatedAt: input.now.toISOString(),
        });
      }
      const cancelled: Order = {
        ...input.order,
        orderStatus: "cancelled",
        paymentStatus: "failed",
        fulfillmentStatus: "cancelled",
        updatedAt: input.now.toISOString(),
      };
      await this.persistOrder(tx, cancelled);
      await this.persistOutbox(tx, {
        ...input.outbox,
        id: stableId(`outbox:unpaid-order-cancelled:${input.order.id}`),
      });
      return cancelled;
    });
  }

  async createReturnRequest(input: {
    orderId: string;
    sessionId: string;
    items: Array<{
      orderItemId: string;
      quantity: number;
      reason: string;
      note: string | null;
    }>;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<{
    order: Order;
    returnId: string;
    returnNumber: string;
    replayed: boolean;
  }> {
    const normalizedItems = input.items
      .map((item) => ({
        orderItemId: item.orderItemId,
        quantity: item.quantity,
        reason: item.reason.trim().toLowerCase(),
        note: item.note?.trim() || null,
      }))
      .sort((a, b) => a.orderItemId.localeCompare(b.orderItemId));
    if (
      !normalizedItems.length ||
      new Set(normalizedItems.map((item) => item.orderItemId)).size !== normalizedItems.length ||
      normalizedItems.some(
        (item) => !Number.isInteger(item.quantity) || item.quantity <= 0 || !item.reason,
      )
    ) {
      throw new DomainError(
        400,
        "RETURN_ITEMS_INVALID",
        "Return items must be unique and contain a positive quantity and reason",
      );
    }
    const fingerprint = sha256(
      JSON.stringify({ orderId: input.orderId, sessionId: input.sessionId, items: normalizedItems }),
    );
    const result = await this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from orders where id = ${input.orderId} for update`);
      const [order] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, input.orderId))
        .limit(1);
      if (!order || order.guestSessionId !== input.sessionId) {
        throw new DomainError(404, "ORDER_NOT_FOUND", "Order was not found");
      }
      const [replay] = await tx
        .select({ id: returns.id, returnNumber: returns.returnNumber })
        .from(returns)
        .where(eq(returns.requestFingerprint, fingerprint))
        .limit(1);
      if (replay) {
        return { returnId: replay.id, returnNumber: replay.returnNumber, replayed: true };
      }

      const activeStatuses = [
        "requested",
        "approved",
        "pickup_scheduled",
        "in_transit",
        "received",
        "inspected",
        "refund_pending",
        "refunded",
      ] as const;
      const [activeReturn] = await tx
        .select({ id: returns.id })
        .from(returns)
        .where(
          and(
            eq(returns.orderId, input.orderId),
            inArray(returns.status, [...activeStatuses]),
          ),
        )
        .limit(1);
      if (activeReturn) {
        throw new DomainError(
          409,
          "RETURN_ALREADY_OPEN",
          "This order already has an active return workflow",
        );
      }
      if (order.fulfillmentStatus !== "delivered") {
        throw new DomainError(409, "RETURN_NOT_ALLOWED", "Only delivered orders can be returned");
      }

      const requestedIds = normalizedItems.map((item) => item.orderItemId);
      const ownedItems = await tx
        .select({
          id: orderItems.id,
          quantity: orderItems.quantity,
          refundedQuantity: orderItems.refundedQuantity,
        })
        .from(orderItems)
        .where(
          and(
            eq(orderItems.orderId, input.orderId),
            inArray(orderItems.id, requestedIds),
          ),
        );
      if (ownedItems.length !== requestedIds.length) {
        throw new DomainError(
          409,
          "RETURN_ITEM_NOT_IN_ORDER",
          "One or more return items do not belong to this order",
        );
      }
      const priorActiveRows = await tx
        .select({ orderItemId: returnItems.orderItemId, quantity: returnItems.quantity })
        .from(returnItems)
        .innerJoin(returns, eq(returnItems.returnId, returns.id))
        .where(
          and(
            eq(returns.orderId, input.orderId),
            inArray(returns.status, [...activeStatuses]),
            inArray(returnItems.orderItemId, requestedIds),
          ),
        );
      const previouslyRequested = new Map<string, number>();
      for (const row of priorActiveRows) {
        previouslyRequested.set(
          row.orderItemId,
          (previouslyRequested.get(row.orderItemId) ?? 0) + row.quantity,
        );
      }
      for (const requested of normalizedItems) {
        const ordered = ownedItems.find((item) => item.id === requested.orderItemId)!;
        const remaining =
          ordered.quantity -
          ordered.refundedQuantity -
          (previouslyRequested.get(requested.orderItemId) ?? 0);
        if (requested.quantity > remaining) {
          throw new DomainError(
            409,
            "RETURN_QUANTITY_EXCEEDED",
            "Return quantity exceeds the remaining eligible order quantity",
            { orderItemId: requested.orderItemId, requested: requested.quantity, remaining },
          );
        }
      }

      const returnId = this.nextId("return");
      const numeric = randomBytes(6).readUIntBE(0, 6).toString().padStart(12, "0").slice(-12);
      const returnNumber = `RT-${input.now.getUTCFullYear()}-${numeric}`;
      const distinctReasons = [...new Set(normalizedItems.map((item) => item.reason))];
      await tx.insert(returns).values({
        id: returnId,
        returnNumber,
        requestFingerprint: fingerprint,
        orderId: input.orderId,
        shipmentId: null,
        status: "requested",
        reason: distinctReasons.length === 1 ? distinctReasons[0]! : "multiple_item_reasons",
        customerNote:
          normalizedItems
            .filter((item) => item.note)
            .map((item) => `${item.orderItemId}: ${item.note}`)
            .join("\n") || null,
        requestedAt: input.now,
        createdAt: input.now,
        updatedAt: input.now,
      });
      await tx.insert(returnItems).values(
        normalizedItems.map((item) => ({
          id: stableId(`return-item:${returnId}:${item.orderItemId}`),
          returnId,
          orderItemId: item.orderItemId,
          quantity: item.quantity,
          acceptedQuantity: 0,
          reason: item.reason,
          customerNote: item.note,
          condition: "pending" as const,
          refundAmountPaise: 0,
          createdAt: input.now,
          updatedAt: input.now,
        })),
      );
      await tx
        .update(orders)
        .set({ fulfillmentStatus: "return_requested", updatedAt: input.now })
        .where(eq(orders.id, input.orderId));
      await tx.insert(orderStatusHistory).values({
        id: stableId(`order-status:return-requested:${returnId}`),
        orderId: input.orderId,
        fromStatus: order.status,
        toStatus: order.status,
        reason: "Customer requested a return",
        actorType: "customer",
        metadata: {
          orderStatus: order.status,
          paymentStatus: order.paymentStatus,
          fulfillmentStatus: "return_requested",
          returnId,
          returnNumber,
          requestFingerprint: fingerprint,
        },
        createdAt: input.now,
      });
      await this.persistOutbox(tx, {
        ...input.outbox,
        id: stableId(`outbox:return-requested:${returnId}`),
        payload: {
          ...input.outbox.payload,
          orderNumber: order.orderNumber,
          returnId,
          returnNumber,
        },
      });
      return { returnId, returnNumber, replayed: false };
    });
    const order = await this.getOrderById(input.orderId);
    if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Return order was not found");
    return { order, ...result };
  }

  private async hydrateReturns(
    client: QueryClient,
    rows: Array<typeof returns.$inferSelect>,
  ): Promise<ReturnRequest[]> {
    if (!rows.length) return [];
    const itemRows = await client
      .select()
      .from(returnItems)
      .where(inArray(returnItems.returnId, rows.map((row) => row.id)))
      .orderBy(asc(returnItems.createdAt));
    return rows.map((row) => ({
      id: row.id,
      returnNumber: row.returnNumber,
      orderId: row.orderId,
      shipmentId: row.shipmentId,
      refundId: row.refundId,
      manualPayoutReference: row.manualPayoutReference,
      status: row.status,
      reason: row.reason,
      customerNote: row.customerNote,
      adminNote: row.adminNote,
      items: itemRows
        .filter((item) => item.returnId === row.id)
        .map((item) => ({
          id: item.id,
          orderItemId: item.orderItemId,
          requestedQuantity: item.quantity,
          acceptedQuantity: item.acceptedQuantity,
          reason: item.reason,
          customerNote: item.customerNote,
          condition: item.condition,
          resolution: item.resolution,
          refundAmountPaise: item.refundAmountPaise,
          inspectionNote: item.inspectionNote,
          createdAt: toIso(item.createdAt),
          updatedAt: toIso(item.updatedAt),
        })),
      requestedAt: toIso(row.requestedAt),
      approvedAt: row.approvedAt ? toIso(row.approvedAt) : null,
      receivedAt: row.receivedAt ? toIso(row.receivedAt) : null,
      inspectedAt: row.inspectedAt ? toIso(row.inspectedAt) : null,
      restockedAt: row.restockedAt ? toIso(row.restockedAt) : null,
      payoutConfirmedAt: row.payoutConfirmedAt ? toIso(row.payoutConfirmedAt) : null,
      closedAt: row.closedAt ? toIso(row.closedAt) : null,
      createdAt: toIso(row.createdAt),
      updatedAt: toIso(row.updatedAt),
    }));
  }

  async listReturns(): Promise<ReturnRequest[]> {
    const rows = await this.database.db.select().from(returns).orderBy(desc(returns.requestedAt));
    return this.hydrateReturns(this.database.db, rows);
  }

  async getReturnById(returnId: string): Promise<ReturnRequest | null> {
    const [row] = await this.database.db
      .select()
      .from(returns)
      .where(eq(returns.id, returnId))
      .limit(1);
    if (!row) return null;
    return (await this.hydrateReturns(this.database.db, [row]))[0] ?? null;
  }

  async approveReturn(input: {
    returnId: string;
    adminNote: string | null;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<ReturnRequest> {
    await this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from returns where id = ${input.returnId} for update`);
      const [current] = await tx
        .select()
        .from(returns)
        .where(eq(returns.id, input.returnId))
        .limit(1);
      if (!current) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
      if (current.status !== "requested" && current.status !== "approved") {
        throw new DomainError(
          409,
          "RETURN_NOT_APPROVABLE",
          "Return request cannot be approved in its current state",
        );
      }
      if (current.status === "requested") {
        await tx
          .update(returns)
          .set({
            status: "approved",
            adminNote: input.adminNote ?? current.adminNote,
            approvedAt: input.now,
            updatedAt: input.now,
          })
          .where(eq(returns.id, current.id));
        await this.persistOutbox(tx, {
          ...input.outbox,
          id: stableId(`outbox:return-approved:${current.id}`),
          payload: {
            ...input.outbox.payload,
            returnId: current.id,
            returnNumber: current.returnNumber,
          },
        });
      }
    });
    const result = await this.getReturnById(input.returnId);
    if (!result) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
    return result;
  }

  async receiveReturn(input: {
    returnId: string;
    adminNote: string | null;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<ReturnRequest> {
    await this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from returns where id = ${input.returnId} for update`);
      const [current] = await tx
        .select()
        .from(returns)
        .where(eq(returns.id, input.returnId))
        .limit(1);
      if (!current) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
      if (["received", "inspected", "refund_pending", "refunded", "closed"].includes(current.status)) {
        return;
      }
      if (!current.approvedAt || !current.shipmentId) {
        throw new DomainError(409, "RETURN_NOT_APPROVED", "Return must be approved and linked to a reverse shipment");
      }
      await tx.execute(sql`select id from shipments where id = ${current.shipmentId} for update`);
      const [shipment] = await tx
        .select({ status: shipments.status, direction: shipments.direction })
        .from(shipments)
        .where(eq(shipments.id, current.shipmentId))
        .limit(1);
      if (!shipment || shipment.direction !== "reverse" || shipment.status.toLowerCase() !== "delivered") {
        throw new DomainError(
          409,
          "RETURN_NOT_RECEIVED",
          "The linked reverse shipment must be delivered before receiving the return",
        );
      }
      await tx
        .update(returns)
        .set({
          status: "received",
          adminNote: input.adminNote ?? current.adminNote,
          receivedAt: input.now,
          updatedAt: input.now,
        })
        .where(eq(returns.id, current.id));
      await this.persistOutbox(tx, {
        ...input.outbox,
        id: stableId(`outbox:return-received:${current.id}`),
        payload: {
          ...input.outbox.payload,
          returnId: current.id,
          returnNumber: current.returnNumber,
        },
      });
    });
    const result = await this.getReturnById(input.returnId);
    if (!result) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
    return result;
  }

  async inspectReturn(input: {
    returnId: string;
    adminNote: string | null;
    items: Array<{
      returnItemId: string;
      acceptedQuantity: number;
      condition: "resellable" | "damaged" | "missing";
      resolution: "refund" | "reject";
      note: string | null;
    }>;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<ReturnRequest> {
    await this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from returns where id = ${input.returnId} for update`);
      const [current] = await tx
        .select()
        .from(returns)
        .where(eq(returns.id, input.returnId))
        .limit(1);
      if (!current) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
      await tx.execute(
        sql`select id from return_items where return_id = ${input.returnId} order by id for update`,
      );
      const currentItems = await tx
        .select()
        .from(returnItems)
        .where(eq(returnItems.returnId, input.returnId))
        .orderBy(asc(returnItems.id));
      const submittedById = new Map(input.items.map((item) => [item.returnItemId, item]));
      if (
        input.items.length !== currentItems.length ||
        submittedById.size !== input.items.length ||
        currentItems.some((item) => !submittedById.has(item.id))
      ) {
        throw new DomainError(
          400,
          "RETURN_INSPECTION_INCOMPLETE",
          "Every return item must be inspected exactly once",
        );
      }
      if (["inspected", "refund_pending", "refunded", "closed"].includes(current.status)) {
        const replay = currentItems.every((item) => {
          const submitted = submittedById.get(item.id)!;
          return (
            item.acceptedQuantity === submitted.acceptedQuantity &&
            item.condition === submitted.condition &&
            item.resolution === submitted.resolution &&
            item.inspectionNote === submitted.note
          );
        });
        if (replay) return;
        throw new DomainError(409, "RETURN_ALREADY_INSPECTED", "Return inspection is immutable once recorded");
      }
      if (current.status !== "received") {
        throw new DomainError(409, "RETURN_NOT_RECEIVED", "Return must be received before inspection");
      }
      const orderItemIds = currentItems.map((item) => item.orderItemId);
      await tx.execute(
        sql`select id from order_items where id in (${sql.join(orderItemIds.map((id) => sql`${id}`), sql`, `)}) order by id for update`,
      );
      const purchasedItems = await tx
        .select({
          id: orderItems.id,
          quantity: orderItems.quantity,
          refundedQuantity: orderItems.refundedQuantity,
          lineTotalPaise: orderItems.lineTotalPaise,
        })
        .from(orderItems)
        .where(inArray(orderItems.id, orderItemIds));
      if (purchasedItems.length !== currentItems.length) {
        throw new DomainError(409, "RETURN_ITEM_NOT_IN_ORDER", "Return item no longer belongs to the order");
      }
      for (const item of currentItems) {
        const submitted = submittedById.get(item.id)!;
        const purchased = purchasedItems.find((candidate) => candidate.id === item.orderItemId)!;
        if (
          submitted.acceptedQuantity > item.quantity ||
          purchased.refundedQuantity + submitted.acceptedQuantity > purchased.quantity ||
          (submitted.acceptedQuantity === 0 && submitted.resolution !== "reject") ||
          (submitted.acceptedQuantity > 0 && submitted.resolution !== "refund") ||
          (submitted.condition === "missing" && submitted.acceptedQuantity > 0)
        ) {
          throw new DomainError(
            409,
            "RETURN_INSPECTION_INVALID",
            "Accepted quantity, condition, resolution, or prior refund conflicts",
          );
        }
        const refundAmountPaise =
          submitted.resolution === "refund"
            ? Math.floor((purchased.lineTotalPaise * submitted.acceptedQuantity) / purchased.quantity)
            : 0;
        await tx
          .update(returnItems)
          .set({
            acceptedQuantity: submitted.acceptedQuantity,
            condition: submitted.condition,
            resolution: submitted.resolution,
            refundAmountPaise,
            inspectionNote: submitted.note,
            updatedAt: input.now,
          })
          .where(eq(returnItems.id, item.id));
      }
      await tx
        .update(returns)
        .set({
          status: "inspected",
          adminNote: input.adminNote ?? current.adminNote,
          inspectedAt: input.now,
          updatedAt: input.now,
        })
        .where(eq(returns.id, current.id));
      await this.persistOutbox(tx, {
        ...input.outbox,
        id: stableId(`outbox:return-inspected:${current.id}`),
        payload: {
          ...input.outbox.payload,
          returnId: current.id,
          returnNumber: current.returnNumber,
        },
      });
    });
    const result = await this.getReturnById(input.returnId);
    if (!result) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
    return result;
  }

  async closeRejectedReturn(input: {
    returnId: string;
    adminNote: string | null;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<ReturnRequest> {
    await this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from returns where id = ${input.returnId} for update`);
      const [current] = await tx
        .select()
        .from(returns)
        .where(eq(returns.id, input.returnId))
        .limit(1);
      if (!current) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
      await tx.execute(
        sql`select id from return_items where return_id = ${current.id} order by id for update`,
      );
      const currentItems = await tx
        .select()
        .from(returnItems)
        .where(eq(returnItems.returnId, current.id));
      const allRejected =
        currentItems.length > 0 &&
        currentItems.every(
          (item) =>
            item.acceptedQuantity === 0 &&
            item.resolution === "reject" &&
            item.refundAmountPaise === 0,
        );
      if (current.status === "closed" && allRejected && !current.manualPayoutReference) return;
      if (current.status !== "inspected" || !allRejected) {
        throw new DomainError(
          409,
          "RETURN_REJECTION_CLOSE_FORBIDDEN",
          "Only an inspected return with every item rejected can be closed without payout",
        );
      }
      await tx.execute(sql`select id from orders where id = ${current.orderId} for update`);
      const [order] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, current.orderId))
        .limit(1);
      if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Return order was not found");
      if (
        !["delivered", "return_requested", "return_in_transit", "returned"].includes(
          order.fulfillmentStatus,
        )
      ) {
        throw new DomainError(
          409,
          "RETURN_FULFILLMENT_CONFLICT",
          "Order fulfillment changed before the rejected return could be closed",
        );
      }
      await tx
        .update(returns)
        .set({
          status: "closed",
          adminNote: input.adminNote ?? current.adminNote,
          closedAt: input.now,
          updatedAt: input.now,
        })
        .where(eq(returns.id, current.id));
      await tx
        .update(orders)
        .set({ fulfillmentStatus: "delivered", updatedAt: input.now })
        .where(eq(orders.id, order.id));
      await tx.insert(orderStatusHistory).values({
        id: stableId(`order-status:return-rejected:${current.id}`),
        orderId: order.id,
        fromStatus: order.status,
        toStatus: order.status,
        reason: "Return closed after all inspected items were rejected",
        actorType: "admin",
        metadata: {
          orderStatus: order.status,
          paymentStatus: order.paymentStatus,
          fulfillmentStatus: "delivered",
          returnId: current.id,
          returnNumber: current.returnNumber,
        },
        createdAt: input.now,
      });
      await this.persistOutbox(tx, {
        ...input.outbox,
        id: stableId(`outbox:return-closed:${current.id}`),
        payload: {
          ...input.outbox.payload,
          returnId: current.id,
          returnNumber: current.returnNumber,
          reason: "all_items_rejected",
        },
      });
    });
    const result = await this.getReturnById(input.returnId);
    if (!result) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
    return result;
  }

  async confirmManualReturnPayout(input: {
    returnId: string;
    payoutReference: string;
    idempotencyKeyHash: string;
    adminNote: string | null;
    auditLog?: AuditLog;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<{ return: ReturnRequest; amountPaise: number; replayed: boolean }> {
    let result: { amountPaise: number; replayed: boolean };
    try {
      result = await this.database.transaction(async (tx) => {
        await tx.execute(sql`select id from returns where id = ${input.returnId} for update`);
      const [current] = await tx
        .select()
        .from(returns)
        .where(eq(returns.id, input.returnId))
        .limit(1);
      if (!current) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
      await tx.execute(
        sql`select id from return_items where return_id = ${current.id} order by id for update`,
      );
      const currentItems = await tx
        .select()
        .from(returnItems)
        .where(eq(returnItems.returnId, current.id))
        .orderBy(asc(returnItems.id));
      const acceptedItems = currentItems.filter(
        (item) => item.resolution === "refund" && item.acceptedQuantity > 0,
      );
      const amountPaise = acceptedItems.reduce(
        (sum, item) => sum + item.refundAmountPaise,
        0,
      );
      if (current.status === "refunded" && current.payoutConfirmedAt) {
        if (
          current.manualPayoutReference !== input.payoutReference ||
          current.manualPayoutIdempotencyHash !== input.idempotencyKeyHash
        ) {
          throw new DomainError(
            409,
            "MANUAL_PAYOUT_CONFLICT",
            "Return payout was already confirmed with different details",
          );
        }
        await this.persistFinancialAudit(tx, input.auditLog);
        return { amountPaise, replayed: true };
      }
      if (current.status !== "inspected") {
        throw new DomainError(
          409,
          "RETURN_QC_REQUIRED",
          "COD payout can only be confirmed after return inspection",
        );
      }
      await tx.execute(sql`select id from orders where id = ${current.orderId} for update`);
      const [order] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, current.orderId))
        .limit(1);
      if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Return order was not found");
      await tx.execute(sql`select id from payments where order_id = ${order.id} for update`);
      const [payment] = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(eq(payments.orderId, order.id))
        .limit(1);
      if (order.paymentMethod !== "cod" || payment) {
        throw new DomainError(
          409,
          "MANUAL_PAYOUT_NOT_ALLOWED",
          "Manual payout confirmation is only available for COD orders without a payment record",
        );
      }
      if (
        !["delivered", "return_requested", "return_in_transit", "returned"].includes(
          order.fulfillmentStatus,
        )
      ) {
        throw new DomainError(
          409,
          "RETURN_FULFILLMENT_CONFLICT",
          "Order fulfillment changed before the COD payout could be confirmed",
        );
      }
      await tx.execute(
        sql`select id from returns where manual_payout_reference = ${input.payoutReference} for update`,
      );
      const [referenceOwner] = await tx
        .select({ id: returns.id })
        .from(returns)
        .where(eq(returns.manualPayoutReference, input.payoutReference))
        .limit(1);
      if (referenceOwner && referenceOwner.id !== current.id) {
        throw new DomainError(
          409,
          "MANUAL_PAYOUT_REFERENCE_REUSED",
          "Manual payout reference is already linked to another return",
        );
      }
      if (!acceptedItems.length || amountPaise <= 0) {
        throw new DomainError(
          409,
          "RETURN_NOT_REFUNDABLE",
          "Inspection did not approve any refundable quantity",
        );
      }

      const orderItemIds = [...new Set(acceptedItems.map((item) => item.orderItemId))].sort();
      await tx.execute(
        sql`select id from order_items where id in (${sql.join(orderItemIds.map((id) => sql`${id}`), sql`, `)}) order by id for update`,
      );
      const purchasedItems = await tx
        .select({
          id: orderItems.id,
          orderId: orderItems.orderId,
          variantId: orderItems.variantId,
          quantity: orderItems.quantity,
          refundedQuantity: orderItems.refundedQuantity,
        })
        .from(orderItems)
        .where(inArray(orderItems.id, orderItemIds));
      if (
        purchasedItems.length !== orderItemIds.length ||
        purchasedItems.some((item) => item.orderId !== order.id)
      ) {
        throw new DomainError(
          409,
          "RETURN_INVENTORY_RECONCILIATION_REQUIRED",
          "Return order item snapshots are no longer consistent",
        );
      }
      for (const item of acceptedItems) {
        const purchased = purchasedItems.find((candidate) => candidate.id === item.orderItemId);
        if (
          !purchased ||
          purchased.refundedQuantity + item.acceptedQuantity > purchased.quantity ||
          (item.condition === "resellable" && !purchased.variantId)
        ) {
          throw new DomainError(
            409,
            "RETURN_INVENTORY_RECONCILIATION_REQUIRED",
            "Return quantity or restock inventory changed before payout confirmation",
          );
        }
      }
      const restockVariantIds = [
        ...new Set(
          acceptedItems
            .filter((item) => item.condition === "resellable")
            .map(
              (item) =>
                purchasedItems.find((candidate) => candidate.id === item.orderItemId)!.variantId!,
            ),
        ),
      ].sort();
      const lockedStock = new Map<string, typeof inventory.$inferSelect>();
      if (restockVariantIds.length) {
        await tx.execute(
          sql`select variant_id from inventory where variant_id in (${sql.join(restockVariantIds.map((id) => sql`${id}`), sql`, `)}) order by variant_id for update`,
        );
        const stockRows = await tx
          .select()
          .from(inventory)
          .where(inArray(inventory.variantId, restockVariantIds));
        if (stockRows.length !== restockVariantIds.length) {
          throw new DomainError(
            409,
            "RETURN_INVENTORY_RECONCILIATION_REQUIRED",
            "Return restock inventory is missing",
          );
        }
        for (const stock of stockRows) lockedStock.set(stock.variantId, stock);
      }

      let restocked = false;
      for (const item of acceptedItems) {
        const purchased = purchasedItems.find((candidate) => candidate.id === item.orderItemId)!;
        await tx
          .update(orderItems)
          .set({ refundedQuantity: purchased.refundedQuantity + item.acceptedQuantity })
          .where(eq(orderItems.id, purchased.id));
        if (item.condition !== "resellable" || !purchased.variantId) continue;
        const stock = lockedStock.get(purchased.variantId)!;
        const nextOnHand = stock.onHand + item.acceptedQuantity;
        await tx
          .update(inventory)
          .set({ onHand: nextOnHand, version: stock.version + 1, updatedAt: input.now })
          .where(eq(inventory.id, stock.id));
        await tx.insert(inventoryMovements).values({
          id: stableId(`movement:return-manual-restock:${item.id}`),
          variantId: purchased.variantId,
          type: "return",
          quantityDelta: item.acceptedQuantity,
          quantityBefore: stock.onHand,
          quantityAfter: nextOnHand,
          referenceType: "manual_payout",
          referenceId: current.id,
          reason: "return_qc_restock",
          actorAdminUserId: null,
          metadata: {
            returnId: current.id,
            returnItemId: item.id,
            payoutReference: input.payoutReference,
            condition: item.condition,
            ...(item.inspectionNote ? { note: item.inspectionNote } : {}),
          },
          createdAt: input.now,
        });
        lockedStock.set(purchased.variantId, {
          ...stock,
          onHand: nextOnHand,
          version: stock.version + 1,
          updatedAt: input.now,
        });
        restocked = true;
      }
      await tx
        .update(returns)
        .set({
          status: "refunded",
          manualPayoutReference: input.payoutReference,
          manualPayoutIdempotencyHash: input.idempotencyKeyHash,
          payoutConfirmedAt: input.now,
          restockedAt: restocked ? input.now : current.restockedAt,
          closedAt: input.now,
          adminNote: input.adminNote ?? current.adminNote,
          updatedAt: input.now,
        })
        .where(eq(returns.id, current.id));
      await tx
        .update(orders)
        .set({ fulfillmentStatus: "returned", updatedAt: input.now })
        .where(eq(orders.id, order.id));
      await tx.insert(orderStatusHistory).values({
        id: stableId(`order-status:return-manual-payout:${current.id}`),
        orderId: order.id,
        fromStatus: order.status,
        toStatus: order.status,
        reason: `COD manual payout confirmed: ${input.payoutReference}`,
        actorType: "admin",
        metadata: {
          orderStatus: order.status,
          paymentStatus: order.paymentStatus,
          fulfillmentStatus: "returned",
          returnId: current.id,
          returnNumber: current.returnNumber,
          amountPaise,
          payoutReference: input.payoutReference,
        },
        createdAt: input.now,
      });
      await this.persistOutbox(tx, {
        ...input.outbox,
        id: stableId(`outbox:return-refunded:${current.id}`),
        payload: {
          ...input.outbox.payload,
          returnId: current.id,
          returnNumber: current.returnNumber,
          amountPaise,
          payoutMethod: "manual",
          payoutReference: input.payoutReference,
          restocked,
        },
      });
        await this.persistFinancialAudit(tx, input.auditLog);
        return { amountPaise, replayed: false };
      });
    } catch (error) {
      if (isMySqlDuplicateKey(error)) {
        throw new DomainError(
          409,
          "MANUAL_PAYOUT_REFERENCE_REUSED",
          "Manual payout reference is already linked to another return",
        );
      }
      throw error;
    }
    const returnRequest = await this.getReturnById(input.returnId);
    if (!returnRequest) {
      throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
    }
    return { return: returnRequest, ...result };
  }

  private async persistShipment(client: QueryClient, shipment: Shipment): Promise<void> {
    const [order] = await client
      .select({ shippingAddress: orders.shippingAddress })
      .from(orders)
      .where(eq(orders.id, shipment.orderId))
      .limit(1);
    if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Shipment order was not found");
    const direction = shipment.reverse ? "reverse" : "outbound";
    await client
      .insert(shipments)
      .values({
        id: shipment.id,
        orderId: shipment.orderId,
        provider: "shiprocket",
        direction,
        providerShipmentId: shipment.providerShipmentId || null,
        awb: shipment.awb || null,
        carrier: shipment.courier || null,
        status: shipmentStatusToDb(shipment.status),
        labelUrl: shipment.labelUrl || null,
        shippingAddress: order.shippingAddress,
        weightGrams: 500,
        providerPayload: {
          rawStatus: shipment.status,
          pickupScheduled: shipment.pickupScheduled,
          reverse: shipment.reverse,
        },
        shippedAt: shipment.status.toLowerCase().includes("ship") ? asDate(shipment.updatedAt) : null,
        deliveredAt:
          shipment.status.toLowerCase() === "delivered" ? asDate(shipment.updatedAt) : null,
        createdAt: asDate(shipment.createdAt),
        updatedAt: asDate(shipment.updatedAt),
      })
      .onDuplicateKeyUpdate({
        set: {
          providerShipmentId: shipment.providerShipmentId || null,
          awb: shipment.awb || null,
          carrier: shipment.courier || null,
          status: shipmentStatusToDb(shipment.status),
          labelUrl: shipment.labelUrl || null,
          providerPayload: {
            rawStatus: shipment.status,
            pickupScheduled: shipment.pickupScheduled,
            reverse: shipment.reverse,
          },
          shippedAt: shipment.status.toLowerCase().includes("ship")
            ? asDate(shipment.updatedAt)
            : null,
          deliveredAt:
            shipment.status.toLowerCase() === "delivered"
              ? asDate(shipment.updatedAt)
              : null,
          updatedAt: asDate(shipment.updatedAt),
        },
      });
    for (const event of shipment.events) {
      await client
        .insert(shipmentEvents)
        .values({
          id: event.id,
          shipmentId: shipment.id,
          providerEventId: event.id,
          statusCode: event.status,
          description: event.message,
          location: event.location,
          occurredAt: asDate(event.occurredAt),
          payload: { status: event.status },
          createdAt: asDate(event.occurredAt),
        })
        .onDuplicateKeyUpdate({
          set: {
            statusCode: event.status,
            description: event.message,
            location: event.location,
            occurredAt: asDate(event.occurredAt),
          },
        });
    }
  }

  async saveShipment(shipment: Shipment): Promise<void> {
    await this.database.transaction((tx) => this.persistShipment(tx, shipment));
  }

  async claimShipmentCreation(input: {
    orderId: string;
    reverse: boolean;
    returnId?: string;
    claimId: string;
    now: Date;
  }): Promise<"claimed" | "existing"> {
    return this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from orders where id = ${input.orderId} for update`);
      const [order] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, input.orderId))
        .limit(1);
      if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Shipment order was not found");
      const pendingRefunds = await tx
        .select({ id: refunds.id })
        .from(refunds)
        .where(
          and(
            eq(refunds.orderId, input.orderId),
            inArray(refunds.status, ["created", "pending"]),
          ),
        )
        .limit(1);
      if (pendingRefunds.length) {
        throw new DomainError(
          409,
          "REFUND_IN_PROGRESS",
          "Shipment cannot be created while a refund is in progress",
        );
      }
      let returnRequest: typeof returns.$inferSelect | null = null;
      if (input.reverse) {
        if (!input.returnId) {
          throw new DomainError(400, "RETURN_ID_REQUIRED", "Reverse shipment must be bound to a return request");
        }
        await tx.execute(sql`select id from returns where id = ${input.returnId} for update`);
        const [selectedReturn] = await tx
          .select()
          .from(returns)
          .where(eq(returns.id, input.returnId))
          .limit(1);
        returnRequest = selectedReturn ?? null;
        if (
          !returnRequest ||
          returnRequest.orderId !== input.orderId ||
          !["approved", "pickup_scheduled", "in_transit"].includes(returnRequest.status)
        ) {
          throw new DomainError(409, "RETURN_NOT_READY_TO_SHIP", "Approved return request is required");
        }
        if (!["delivered", "return_requested", "return_in_transit"].includes(order.fulfillmentStatus)) {
          throw new DomainError(409, "RETURN_NOT_READY_TO_SHIP", "Reverse shipment is not eligible");
        }
      } else if (
        !["confirmed", "processing"].includes(order.status) ||
        !["captured", "partially_refunded", "not_required"].includes(order.paymentStatus) ||
        !["reserved", "unfulfilled", "picking", "packed"].includes(
          order.fulfillmentStatus,
        )
      ) {
        throw new DomainError(409, "ORDER_NOT_READY_TO_SHIP", "Order is not ready to ship");
      }

      const direction = input.reverse ? "reverse" : "outbound";
      await tx.execute(
        sql`select id from shipments where order_id = ${input.orderId} and direction = ${direction} for update`,
      );
      const [existing] = await tx
        .select()
        .from(shipments)
        .where(and(eq(shipments.orderId, input.orderId), eq(shipments.direction, direction)))
        .limit(1);
      if (existing && returnRequest) {
        if (returnRequest.shipmentId && returnRequest.shipmentId !== existing.id) {
          throw new DomainError(409, "RETURN_SHIPMENT_CONFLICT", "Return is bound to another reverse shipment");
        }
        await tx
          .update(returns)
          .set({ shipmentId: existing.id, updatedAt: input.now })
          .where(eq(returns.id, returnRequest.id));
      }
      if (existing && existing.status !== "draft") return "existing";
      if (existing) {
        const payload = (existing.providerPayload ?? {}) as JsonRecord;
        const stale = existing.updatedAt.getTime() <= input.now.getTime() - 2 * 60_000;
        if (!stale || payload.claimId === input.claimId) return "existing";
        await tx
          .update(shipments)
          .set({
            id: input.claimId,
            providerPayload: {
              claimId: input.claimId,
              reverse: input.reverse,
              ...(input.returnId ? { returnId: input.returnId } : {}),
            },
            updatedAt: input.now,
          })
          .where(eq(shipments.id, existing.id));
        if (returnRequest) {
          await tx
            .update(returns)
            .set({ shipmentId: input.claimId, updatedAt: input.now })
            .where(eq(returns.id, returnRequest.id));
        }
        return "claimed";
      }
      await tx.insert(shipments).values({
        id: input.claimId,
        orderId: input.orderId,
        provider: "shiprocket",
        direction,
        status: "draft",
        shippingAddress: order.shippingAddress,
        weightGrams: 500,
        providerPayload: {
          claimId: input.claimId,
          reverse: input.reverse,
          ...(input.returnId ? { returnId: input.returnId } : {}),
        },
        createdAt: input.now,
        updatedAt: input.now,
      });
      if (returnRequest) {
        await tx
          .update(returns)
          .set({ shipmentId: input.claimId, updatedAt: input.now })
          .where(eq(returns.id, returnRequest.id));
      }
      return "claimed";
    });
  }

  async finalizeShipment(input: {
    shipment: Shipment;
    order: Order;
    claimId: string | null;
    outbox: OutboxMessage | null;
    webhook: { provider: WebhookEvent["provider"]; externalId: string } | null;
    now: Date;
  }): Promise<void> {
    await this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from orders where id = ${input.order.id} for update`);
      const [currentOrder] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, input.order.id))
        .limit(1);
      if (!currentOrder) throw new DomainError(404, "ORDER_NOT_FOUND", "Shipment order was not found");
      const direction = input.shipment.reverse ? "reverse" : "outbound";
      await tx.execute(
        sql`select id from shipments where order_id = ${input.order.id} and direction = ${direction} for update`,
      );
      const [shipmentClaim] = await tx
        .select()
        .from(shipments)
        .where(
          and(
            eq(shipments.orderId, input.order.id),
            eq(shipments.direction, direction),
          ),
        )
        .limit(1);
      if (!shipmentClaim) {
        throw new DomainError(409, "SHIPMENT_CLAIM_REQUIRED", "Shipment was not claimed");
      }
      let linkedReturn: typeof returns.$inferSelect | null = null;
      if (input.shipment.reverse) {
        await tx.execute(
          sql`select id from returns where shipment_id = ${shipmentClaim.id} for update`,
        );
        const [selectedReturn] = await tx
          .select()
          .from(returns)
          .where(eq(returns.shipmentId, shipmentClaim.id))
          .limit(1);
        linkedReturn = selectedReturn ?? null;
        if (!linkedReturn || linkedReturn.orderId !== input.order.id) {
          throw new DomainError(
            409,
            "RETURN_SHIPMENT_BINDING_REQUIRED",
            "Reverse shipment is not bound to this order's return request",
          );
        }
      }
      const claimPayload = (shipmentClaim.providerPayload ?? {}) as JsonRecord;
      if (input.claimId) {
        if (
          input.shipment.id !== input.claimId ||
          shipmentClaim.status !== "draft" ||
          claimPayload.claimId !== input.claimId
        ) {
          throw new DomainError(
            409,
            "SHIPMENT_CLAIM_LOST",
            "Shipment creation lease is no longer owned by this request",
          );
        }
        const unsettledRefund = await tx
          .select({ id: refunds.id })
          .from(refunds)
          .where(
            and(
              eq(refunds.orderId, input.order.id),
              inArray(refunds.status, ["created", "pending"]),
            ),
          )
          .limit(1);
        if (unsettledRefund.length) {
          throw new DomainError(
            409,
            "REFUND_IN_PROGRESS",
            "Shipment cannot be finalized while a refund is in progress",
          );
        }
        if (input.shipment.reverse) {
          if (!["delivered", "return_requested", "return_in_transit"].includes(currentOrder.fulfillmentStatus)) {
            throw new DomainError(
              409,
              "RETURN_NOT_READY_TO_SHIP",
              "Order is no longer eligible for reverse shipment",
            );
          }
        } else if (
          !["confirmed", "processing"].includes(currentOrder.status) ||
          !["captured", "partially_refunded", "not_required"].includes(currentOrder.paymentStatus) ||
          !["reserved", "unfulfilled", "picking", "packed"].includes(
            currentOrder.fulfillmentStatus,
          )
        ) {
          throw new DomainError(
            409,
            "ORDER_NOT_READY_TO_SHIP",
            "Order changed after shipment creation was claimed",
          );
        }
      } else if (shipmentClaim.status === "draft") {
        throw new DomainError(
          409,
          "SHIPMENT_CLAIM_REQUIRED",
          "Draft shipment requires its creation claim",
        );
      }
      await this.persistShipment(tx, input.shipment);
      if (linkedReturn) {
        const normalizedShipmentStatus = shipmentStatusToDb(input.shipment.status);
        if (
          normalizedShipmentStatus === "delivered" &&
          !["received", "inspected", "refund_pending", "refunded", "closed"].includes(
            linkedReturn.status,
          )
        ) {
          await tx
            .update(returns)
            .set({ status: "received", receivedAt: input.now, updatedAt: input.now })
            .where(eq(returns.id, linkedReturn.id));
          await this.persistOutbox(tx, {
            id: stableId(`outbox:return-received:${linkedReturn.id}`),
            topic: "return.received",
            recipient: currentOrder.customerEmail,
            payload: {
              orderNumber: currentOrder.orderNumber,
              returnId: linkedReturn.id,
              returnNumber: linkedReturn.returnNumber,
            },
            status: "pending",
            attempts: 0,
            nextAttemptAt: input.now.toISOString(),
            lastError: null,
            createdAt: input.now.toISOString(),
            updatedAt: input.now.toISOString(),
          });
        } else if (
          ["picked_up", "in_transit", "out_for_delivery"].includes(normalizedShipmentStatus) &&
          ["approved", "pickup_scheduled"].includes(linkedReturn.status)
        ) {
          await tx
            .update(returns)
            .set({ status: "in_transit", updatedAt: input.now })
            .where(eq(returns.id, linkedReturn.id));
        }
      }
      const orderRank: Record<OrderStatus, number> = {
        draft: 0,
        payment_pending: 1,
        confirmed: 2,
        processing: 3,
        completed: 4,
        cancelled: 5,
      };
      const fulfillmentRank: Record<FulfillmentStatus, number> = {
        unfulfilled: 0,
        reserved: 1,
        picking: 2,
        packed: 3,
        shipped: 4,
        delivered: 5,
        return_requested: 6,
        return_in_transit: 7,
        returned: 8,
        rto: 8,
        cancelled: 9,
      };
      const safeOrder: Order = {
        ...input.order,
        orderStatus:
          orderRank[currentOrder.status] > orderRank[input.order.orderStatus]
            ? currentOrder.status
            : input.order.orderStatus,
        paymentStatus: currentOrder.paymentStatus,
        fulfillmentStatus:
          fulfillmentRank[currentOrder.fulfillmentStatus] >
          fulfillmentRank[input.order.fulfillmentStatus]
            ? currentOrder.fulfillmentStatus
            : input.order.fulfillmentStatus,
        updatedAt: input.now.toISOString(),
      };
      await this.persistOrder(tx, safeOrder);
      if (input.outbox) {
        await this.persistOutbox(tx, {
          ...input.outbox,
          id: stableId(`outbox:shipment:${input.shipment.id}:${input.shipment.status}`),
        });
      }
      if (input.webhook) {
        await this.completeWebhookWithin(tx, input.webhook, "processed", input.now);
      }
    });
  }

  private async loadShipments(): Promise<Shipment[]> {
    const rows = await this.database.db
      .select()
      .from(shipments)
      .where(notInArray(shipments.status, ["draft"]))
      .orderBy(desc(shipments.createdAt));
    if (!rows.length) return [];
    const events = await this.database.db
      .select()
      .from(shipmentEvents)
      .where(inArray(shipmentEvents.shipmentId, rows.map((row) => row.id)))
      .orderBy(asc(shipmentEvents.occurredAt));
    return rows.map((row) => {
      const payload = (row.providerPayload ?? {}) as JsonRecord;
      const shipmentEventsForRow: ShipmentEvent[] = events
        .filter((event) => event.shipmentId === row.id)
        .map((event) => ({
          id: event.id,
          status: event.statusCode,
          location: event.location,
          message: event.description,
          occurredAt: toIso(event.occurredAt),
        }));
      return {
        id: row.id,
        orderId: row.orderId,
        provider: "shiprocket",
        providerShipmentId: row.providerShipmentId ?? "",
        awb: row.awb ?? "",
        courier: row.carrier ?? "",
        labelUrl: row.labelUrl ?? "",
        pickupScheduled: payload.pickupScheduled === true,
        reverse: row.direction === "reverse",
        status: typeof payload.rawStatus === "string" ? payload.rawStatus : row.status,
        events: shipmentEventsForRow,
        createdAt: toIso(row.createdAt),
        updatedAt: toIso(row.updatedAt),
      };
    });
  }

  async getShipmentById(id: string): Promise<Shipment | null> {
    return (await this.loadShipments()).find((shipment) => shipment.id === id) ?? null;
  }

  async getShipmentByOrderId(
    orderId: string,
    direction: "outbound" | "reverse",
  ): Promise<Shipment | null> {
    const reverse = direction === "reverse";
    return (
      (await this.loadShipments()).find(
        (shipment) => shipment.orderId === orderId && shipment.reverse === reverse,
      ) ?? null
    );
  }

  async listShipments(): Promise<Shipment[]> {
    return this.loadShipments();
  }

  private async adminRecord(
    client: QueryClient,
    row: typeof adminUsers.$inferSelect,
  ): Promise<AdminUser> {
    const roleRows = await client
      .select({ key: roles.key })
      .from(adminUserRoles)
      .innerJoin(roles, eq(adminUserRoles.roleId, roles.id))
      .where(eq(adminUserRoles.adminUserId, row.id));
    const password = parseJson<{ salt?: string; hash?: string }>(row.passwordHash, {});
    if (!password.salt || !password.hash || !row.totpSecretEncrypted) {
      throw new DomainError(
        500,
        "ADMIN_CREDENTIAL_DATA_INVALID",
        "Persisted administrator credentials are incomplete",
      );
    }
    return {
      id: row.id,
      email: row.email,
      displayName: row.displayName,
      passwordSalt: password.salt,
      passwordHash: password.hash,
      totpSecret: this.decrypt(row.totpSecretEncrypted),
      roles: roleRows.map((role) => role.key as AdminRole),
      active: row.status === "active",
      failedLoginCount: row.failedLoginCount,
      lockedUntil: row.lockedUntil ? toIso(row.lockedUntil) : null,
      lastLoginAt: row.lastLoginAt ? toIso(row.lastLoginAt) : null,
      createdAt: toIso(row.createdAt),
    };
  }

  async saveAdminUser(user: AdminUser): Promise<void> {
    await this.database.transaction(async (tx) => {
      await tx
        .insert(adminUsers)
        .values({
          id: user.id,
          email: user.email.toLowerCase(),
          displayName: user.displayName,
          passwordHash: JSON.stringify({ salt: user.passwordSalt, hash: user.passwordHash }),
          totpSecretEncrypted: this.encrypt(user.totpSecret),
          status: user.active ? "active" : "disabled",
          totpEnabledAt: user.active ? asDate(user.createdAt) : null,
          failedLoginCount: user.failedLoginCount,
          lockedUntil: user.lockedUntil ? asDate(user.lockedUntil) : null,
          lastLoginAt: user.lastLoginAt ? asDate(user.lastLoginAt) : null,
          createdAt: asDate(user.createdAt),
          updatedAt: asDate(user.createdAt),
        })
        .onDuplicateKeyUpdate({
          set: {
            email: user.email.toLowerCase(),
            displayName: user.displayName,
            passwordHash: JSON.stringify({ salt: user.passwordSalt, hash: user.passwordHash }),
            totpSecretEncrypted: this.encrypt(user.totpSecret),
            status: user.active ? "active" : "disabled",
            failedLoginCount: user.failedLoginCount,
            lockedUntil: user.lockedUntil ? asDate(user.lockedUntil) : null,
            lastLoginAt: user.lastLoginAt ? asDate(user.lastLoginAt) : null,
            deletedAt: null,
            updatedAt: new Date(),
          },
        });
      await tx.delete(adminUserRoles).where(eq(adminUserRoles.adminUserId, user.id));
      for (const role of [...new Set(user.roles)]) {
        const candidateRoleId = stableId(`role:${role}`);
        await tx
          .insert(roles)
          .values({
            id: candidateRoleId,
            key: role,
            name: role.charAt(0).toUpperCase() + role.slice(1),
            description: `Sunaar ${role} role`,
            system: true,
          })
          .onDuplicateKeyUpdate({ set: { name: role.charAt(0).toUpperCase() + role.slice(1) } });
        // Seeded roles deliberately have stable IDs generated by the database
        // package. Never assume this repository's fallback candidate survived
        // a duplicate-key upsert; resolve the authoritative persisted ID.
        const [persistedRole] = await tx
          .select({ id: roles.id })
          .from(roles)
          .where(eq(roles.key, role))
          .limit(1);
        if (!persistedRole) {
          throw new DomainError(500, "ADMIN_ROLE_PERSIST_FAILED", "Admin role was not persisted");
        }
        await tx
          .insert(adminUserRoles)
          .values({ adminUserId: user.id, roleId: persistedRole.id });
      }
    });
  }

  async getAdminUserById(id: string): Promise<AdminUser | null> {
    const [row] = await this.database.db
      .select()
      .from(adminUsers)
      .where(and(eq(adminUsers.id, id), isNull(adminUsers.deletedAt)))
      .limit(1);
    return row ? this.adminRecord(this.database.db, row) : null;
  }

  async getAdminUserByEmail(email: string): Promise<AdminUser | null> {
    const [row] = await this.database.db
      .select()
      .from(adminUsers)
      .where(and(eq(adminUsers.email, email.toLowerCase()), isNull(adminUsers.deletedAt)))
      .limit(1);
    return row ? this.adminRecord(this.database.db, row) : null;
  }

  async saveAdminLoginChallenge(challenge: AdminLoginChallenge, token: string): Promise<void> {
    const tokenHash = sha256(token);
    await this.database.db
      .insert(idempotencyKeys)
      .values({
        id: challenge.id,
        scope: "admin_login_challenge",
        key: tokenHash,
        requestHash: sha256(`${challenge.adminUserId}:${tokenHash}`),
        status: challenge.consumedAt ? "completed" : "processing",
        resourceType: "admin_user",
        resourceId: challenge.adminUserId,
        responseBody: { challenge },
        expiresAt: asDate(challenge.expiresAt),
        createdAt: asDate(challenge.createdAt),
        updatedAt: challenge.consumedAt ? asDate(challenge.consumedAt) : asDate(challenge.createdAt),
      })
      .onDuplicateKeyUpdate({
        set: {
          status: challenge.consumedAt ? "completed" : "processing",
          responseBody: { challenge },
          expiresAt: asDate(challenge.expiresAt),
          updatedAt: challenge.consumedAt
            ? asDate(challenge.consumedAt)
            : asDate(challenge.createdAt),
        },
      });
  }

  async consumeAdminLoginChallenge(
    token: string,
    now: Date,
  ): Promise<AdminLoginChallenge | null> {
    const tokenHash = sha256(token);
    return this.database.transaction(async (tx) => {
      await tx.execute(
        sql`select id from idempotency_keys where scope = 'admin_login_challenge' and \`key\` = ${tokenHash} for update`,
      );
      const [row] = await tx
        .select()
        .from(idempotencyKeys)
        .where(
          and(
            eq(idempotencyKeys.scope, "admin_login_challenge"),
            eq(idempotencyKeys.key, tokenHash),
          ),
        )
        .limit(1);
      if (!row || row.status !== "processing" || row.expiresAt.getTime() <= now.getTime()) {
        return null;
      }
      const body = (row.responseBody ?? {}) as JsonRecord;
      const stored = body.challenge;
      if (!stored || typeof stored !== "object") return null;
      const challenge = stored as AdminLoginChallenge;
      const consumed: AdminLoginChallenge = { ...challenge, consumedAt: now.toISOString() };
      await tx
        .update(idempotencyKeys)
        .set({ status: "completed", responseBody: { challenge: consumed }, updatedAt: now })
        .where(eq(idempotencyKeys.id, row.id));
      return consumed;
    });
  }

  async saveAdminSession(session: AdminSession, token: string): Promise<void> {
    await this.database.db
      .insert(adminSessions)
      .values({
        id: session.id,
        adminUserId: session.adminUserId,
        tokenHash: sha256(token),
        csrfTokenHash: session.csrfTokenHash,
        userAgent: null,
        expiresAt: asDate(session.expiresAt),
        lastSeenAt: asDate(session.lastSeenAt),
        createdAt: asDate(session.createdAt),
      })
      .onDuplicateKeyUpdate({
        set: {
          tokenHash: sha256(token),
          csrfTokenHash: session.csrfTokenHash,
          userAgent: null,
          expiresAt: asDate(session.expiresAt),
          lastSeenAt: asDate(session.lastSeenAt),
          revokedAt: null,
        },
      });
  }

  async getAdminSessionByToken(token: string): Promise<AdminSession | null> {
    const [row] = await this.database.db
      .select()
      .from(adminSessions)
      .where(and(eq(adminSessions.tokenHash, sha256(token)), isNull(adminSessions.revokedAt)))
      .limit(1);
    if (!row) return null;
    return {
      id: row.id,
      adminUserId: row.adminUserId,
      csrfTokenHash: row.csrfTokenHash,
      createdAt: toIso(row.createdAt),
      lastSeenAt: toIso(row.lastSeenAt),
      expiresAt: toIso(row.expiresAt),
    };
  }

  async touchAdminSession(id: string, now: Date): Promise<void> {
    await this.database.db
      .update(adminSessions)
      .set({ lastSeenAt: now })
      .where(and(eq(adminSessions.id, id), isNull(adminSessions.revokedAt)));
  }

  async revokeAdminSession(id: string, now: Date): Promise<void> {
    await this.database.db
      .update(adminSessions)
      .set({ revokedAt: now })
      .where(eq(adminSessions.id, id));
  }

  async recordAdminLoginFailure(
    adminUserId: string,
    now: Date,
    maxAttempts: number,
    lockMinutes: number,
  ): Promise<AdminUser | null> {
    await this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from admin_users where id = ${adminUserId} for update`);
      const [row] = await tx
        .select({ failedLoginCount: adminUsers.failedLoginCount })
        .from(adminUsers)
        .where(eq(adminUsers.id, adminUserId))
        .limit(1);
      if (!row) return;
      const failedLoginCount = row.failedLoginCount + 1;
      await tx
        .update(adminUsers)
        .set({
          failedLoginCount,
          lockedUntil:
            failedLoginCount >= maxAttempts
              ? new Date(now.getTime() + lockMinutes * 60_000)
              : null,
        })
        .where(eq(adminUsers.id, adminUserId));
    });
    return this.getAdminUserById(adminUserId);
  }

  async recordAdminLoginSuccess(adminUserId: string, now: Date): Promise<AdminUser | null> {
    await this.database.db
      .update(adminUsers)
      .set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: now })
      .where(eq(adminUsers.id, adminUserId));
    return this.getAdminUserById(adminUserId);
  }

  async saveAuditLog(log: AuditLog): Promise<void> {
    await this.database.db.insert(auditLogs).values({
      id: log.id,
      adminUserId: log.actorId,
      action: log.action,
      entityType: log.resourceType,
      entityId: log.resourceId,
      requestId: log.requestId,
      metadata: log.metadata,
      createdAt: asDate(log.createdAt),
    });
  }

  async listAuditLogs(): Promise<AuditLog[]> {
    const rows = await this.database.db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt));
    return rows.map((row) => ({
      id: row.id,
      actorId: row.adminUserId ?? "system",
      action: row.action,
      resourceType: row.entityType,
      resourceId: row.entityId ?? "",
      metadata: (row.metadata ?? {}) as JsonRecord,
      requestId: row.requestId ?? "",
      createdAt: toIso(row.createdAt),
    }));
  }

  async hasWebhookEvent(
    provider: WebhookEvent["provider"],
    externalId: string,
  ): Promise<boolean> {
    const [row] = await this.database.db
      .select({ id: webhookEvents.id })
      .from(webhookEvents)
      .where(
        and(
          eq(webhookEvents.provider, provider),
          eq(webhookEvents.providerEventId, externalId),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  /** Atomically owns a webhook event; false means another worker already claimed it. */
  async claimWebhookEvent(event: WebhookEvent, now: Date = new Date()): Promise<boolean> {
    const payloadHash = sha256(JSON.stringify(event.payload));
    try {
      await this.database.db.insert(webhookEvents).values({
        id: event.id,
        provider: event.provider,
        providerEventId: event.externalId,
        eventType: event.eventType,
        payloadHash,
        payload: event.payload,
        status: "processing",
        attempts: 1,
        lastError: null,
        receivedAt: now,
        processedAt: null,
        updatedAt: now,
      });
      return true;
    } catch (error) {
      if (isMySqlDuplicateKey(error)) {
        return this.database.transaction(async (tx) => {
          await tx.execute(
            sql`select id from webhook_events where provider = ${event.provider} and provider_event_id = ${event.externalId} for update`,
          );
          const [current] = await tx
            .select()
            .from(webhookEvents)
            .where(
              and(
                eq(webhookEvents.provider, event.provider),
                eq(webhookEvents.providerEventId, event.externalId),
              ),
            )
            .limit(1);
          if (!current) {
            throw new DomainError(
              409,
              "WEBHOOK_CLAIM_RACE_UNRESOLVED",
              "Webhook claim collided but could not be loaded",
            );
          }
          if (current.payloadHash !== payloadHash) {
            throw new DomainError(
              409,
              "WEBHOOK_PAYLOAD_CONFLICT",
              "Provider event ID was reused with a different payload",
            );
          }
          if (current.status === "processed" || current.status === "ignored") return false;
          const staleProcessing =
            current.status === "processing" &&
            current.updatedAt.getTime() <= now.getTime() - 5 * 60_000;
          if (current.status !== "failed" && !staleProcessing) return false;
          await tx
            .update(webhookEvents)
            .set({
              eventType: event.eventType,
              payload: event.payload,
              status: "processing",
              attempts: current.attempts + 1,
              lastError: null,
              processedAt: null,
              updatedAt: now,
            })
            .where(eq(webhookEvents.id, current.id));
          return true;
        });
      }
      throw error;
    }
  }

  async completeWebhookEvent(
    provider: WebhookEvent["provider"],
    externalId: string,
    outcome: {
      status: "processed" | "failed";
      processedAt: string | null;
      lastError: string | null;
    },
  ): Promise<void> {
    await this.database.db
      .update(webhookEvents)
      .set({
        status: outcome.status,
        processedAt: outcome.processedAt ? asDate(outcome.processedAt) : null,
        lastError: outcome.lastError,
        updatedAt: outcome.processedAt ? asDate(outcome.processedAt) : new Date(),
      })
      .where(
        and(
          eq(webhookEvents.provider, provider),
          eq(webhookEvents.providerEventId, externalId),
        ),
      );
  }

  async saveWebhookEvent(event: WebhookEvent): Promise<void> {
    const occurredAt = event.processedAt ? asDate(event.processedAt) : new Date();
    await this.database.db
      .insert(webhookEvents)
      .values({
        id: event.id,
        provider: event.provider,
        providerEventId: event.externalId,
        eventType: event.eventType,
        payloadHash: sha256(JSON.stringify(event.payload)),
        payload: event.payload,
        status: event.status,
        attempts: 1,
        lastError: event.lastError,
        receivedAt: occurredAt,
        processedAt: event.processedAt ? asDate(event.processedAt) : null,
        updatedAt: occurredAt,
      })
      .onDuplicateKeyUpdate({
        set: {
          eventType: event.eventType,
          payloadHash: sha256(JSON.stringify(event.payload)),
          payload: event.payload,
          status: event.status,
          lastError: event.lastError,
          processedAt: event.processedAt ? asDate(event.processedAt) : null,
          updatedAt: occurredAt,
        },
      });
  }

  async saveOutboxMessage(message: OutboxMessage): Promise<void> {
    await this.persistOutbox(this.database.db, message);
  }

  async claimOutboxMessages(input: {
    workerId: string;
    limit: number;
    now: Date;
    staleBefore: Date;
  }): Promise<OutboxMessage[]> {
    const limit = Math.max(1, Math.min(100, Math.trunc(input.limit)));
    return this.database.transaction(async (tx) => {
      const result = await tx.execute(sql`
        select id
        from outbox_messages
        where (
          (status in ('pending', 'failed') and available_at <= ${input.now})
          or (status = 'processing' and locked_at is not null and locked_at <= ${input.staleBefore})
        )
        order by available_at asc, id asc
        limit ${limit}
        for update skip locked
      `);
      const rawRows = (result as unknown as [Array<{ id: string }>, unknown])[0];
      const ids = Array.isArray(rawRows) ? rawRows.map((row) => row.id) : [];
      if (!ids.length) return [];
      await tx
        .update(outboxMessages)
        .set({
          status: "processing",
          attempts: sql`${outboxMessages.attempts} + 1`,
          lockedAt: input.now,
          lockedBy: input.workerId,
          lastError: null,
          updatedAt: input.now,
        })
        .where(inArray(outboxMessages.id, ids));
      const claimed = await tx
        .select()
        .from(outboxMessages)
        .where(inArray(outboxMessages.id, ids))
        .orderBy(asc(outboxMessages.availableAt), asc(outboxMessages.id));
      return claimed.map((row) => this.outboxRecord(row));
    });
  }

  async completeOutboxMessage(input: {
    id: string;
    workerId: string;
    expectedAttempts: number;
    status: "sent" | "failed" | "dead_letter";
    nextAttemptAt: Date;
    lastError: string | null;
    now: Date;
  }): Promise<boolean> {
    const result = await this.database.db
      .update(outboxMessages)
      .set({
        status: input.status === "dead_letter" ? "dead" : input.status,
        availableAt: input.nextAttemptAt,
        lockedAt: null,
        lockedBy: null,
        processedAt:
          input.status === "sent" || input.status === "dead_letter" ? input.now : null,
        lastError: input.lastError,
        updatedAt: input.now,
      })
      .where(
        and(
          eq(outboxMessages.id, input.id),
          eq(outboxMessages.status, "processing"),
          eq(outboxMessages.lockedBy, input.workerId),
          eq(outboxMessages.attempts, input.expectedAttempts),
        ),
      );
    const header = (result as unknown as [{ affectedRows?: number }, unknown])[0];
    return (header?.affectedRows ?? 0) === 1;
  }

  async retryOutboxMessage(id: string, now: Date): Promise<OutboxMessage | null> {
    return this.database.transaction(async (tx) => {
      await tx.execute(sql`select id from outbox_messages where id = ${id} for update`);
      const [row] = await tx
        .select()
        .from(outboxMessages)
        .where(eq(outboxMessages.id, id))
        .limit(1);
      if (!row) return null;
      if (row.status === "sent") {
        throw new DomainError(409, "OUTBOX_ALREADY_SENT", "A sent notification cannot be queued again");
      }
      if (row.status === "processing") {
        throw new DomainError(409, "OUTBOX_IN_PROGRESS", "Notification is currently being delivered");
      }
      const current = this.outboxRecord(row);
      if (row.status === "pending") return current;
      await tx
        .update(outboxMessages)
        .set({
          status: "pending",
          attempts: row.status === "dead" ? 0 : row.attempts,
          availableAt: now,
          lockedAt: null,
          lockedBy: null,
          processedAt: null,
          lastError: null,
          updatedAt: now,
        })
        .where(eq(outboxMessages.id, id));
      return {
        ...current,
        status: "pending",
        attempts: row.status === "dead" ? 0 : current.attempts,
        nextAttemptAt: now.toISOString(),
        lastError: null,
        updatedAt: now.toISOString(),
      };
    });
  }

  private outboxRecord(row: typeof outboxMessages.$inferSelect): OutboxMessage {
    const payload = { ...(row.payload as JsonRecord) };
    const recipient =
      typeof payload.__recipient === "string" ? payload.__recipient : row.aggregateId;
    delete payload.__recipient;
    return {
      id: row.id,
      topic: row.topic,
      recipient,
      payload,
      status: row.status === "dead" ? "dead_letter" : row.status,
      attempts: row.attempts,
      nextAttemptAt: toIso(row.availableAt),
      lastError: row.lastError,
      createdAt: toIso(row.createdAt),
      updatedAt: toIso(row.updatedAt),
    };
  }

  async getOutboxMessage(id: string): Promise<OutboxMessage | null> {
    const [row] = await this.database.db
      .select()
      .from(outboxMessages)
      .where(eq(outboxMessages.id, id))
      .limit(1);
    return row ? this.outboxRecord(row) : null;
  }

  async listOutboxMessages(): Promise<OutboxMessage[]> {
    const rows = await this.database.db
      .select()
      .from(outboxMessages)
      .orderBy(asc(outboxMessages.availableAt));
    return rows.map((row) => this.outboxRecord(row));
  }

  async cleanupExpiredData(input: {
    now: Date;
    webhookRetentionBefore: Date;
    revokedSessionRetentionBefore: Date;
  }): Promise<CleanupResult> {
    const affectedRows = (value: unknown): number => {
      const header = (value as [{ affectedRows?: number }, unknown])[0];
      return header?.affectedRows ?? 0;
    };

    const expiredChallenges = await this.database.db
      .select({ id: idempotencyKeys.id })
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.scope, "admin_login_challenge"),
          lte(idempotencyKeys.expiresAt, input.now),
        ),
      );
    const guestResult = await this.database.db
      .delete(guestSessions)
      .where(lte(guestSessions.expiresAt, input.now));
    const adminResult = await this.database.db
      .delete(adminSessions)
      .where(
        or(
          lte(adminSessions.expiresAt, input.now),
          and(
            isNotNull(adminSessions.revokedAt),
            lte(adminSessions.revokedAt, input.revokedSessionRetentionBefore),
          ),
        ),
      );
    const idempotencyResult = await this.database.db
      .delete(idempotencyKeys)
      .where(lte(idempotencyKeys.expiresAt, input.now));
    const webhookResult = await this.database.db
      .delete(webhookEvents)
      .where(
        and(
          inArray(webhookEvents.status, ["processed", "ignored"]),
          isNotNull(webhookEvents.processedAt),
          lte(webhookEvents.processedAt, input.webhookRetentionBefore),
        ),
      );
    const removedIdempotency = affectedRows(idempotencyResult);

    return {
      guestSessions: affectedRows(guestResult),
      adminSessions: affectedRows(adminResult),
      loginChallenges: expiredChallenges.length,
      idempotencyKeys: Math.max(0, removedIdempotency - expiredChallenges.length),
      webhookEvents: affectedRows(webhookResult),
    };
  }
}

export const createMySqlCommerceRepository = (
  options: MySqlCommerceRepositoryOptions = {},
): MySqlCommerceRepository => new MySqlCommerceRepository(options);

/**
 * Schema-contract notes kept executable and close to the adapter:
 * - Checkout, payment/refund, cancellation, shipment, webhook and outbox transitions expose
 *   transaction-scoped primitives and must not be decomposed into sequential service writes.
 * - ADMIN_DATA_ENCRYPTION_KEY is mandatory (32+ chars) for recoverable TOTP/CSRF fields.
 * - Quotes and login challenges use reserved JSON envelopes because the current schema has
 *   no first-class token/cartVersion or challenge table; mappings are lossless.
 */
export const MYSQL_REPOSITORY_CONTRACT_VERSION = 2;
