import type { AppConfig } from "./config.js";
import {
  EntityIdSchema,
  IsoDateTimeSchema,
  JewellerySpecificationsSchema,
  MoneyPaiseSchema,
  OptionSignatureSchema,
  ProductMediaSchema,
  ProductOptionValuesSchema,
  SizeCodeSchema,
  SkuSchema,
  SlugSchema,
  optionSignatureFor,
  type AdminCreateProductRequest,
  type UpdateProductRequest,
} from "@sunaar/contracts";
import {
  DomainError,
  type Address,
  type AuditLog,
  type Cart,
  type CheckoutQuote,
  type Order,
  type Payment,
  type Product,
  type ProductMedia,
  type ProductStatus,
  type Refund,
  type ReturnRequest,
  type Shipment,
} from "./domain.js";
import type { CommerceRepository } from "./repository.js";
import {
  razorpayRefundIdempotencyKey,
  type PaymentProvider,
} from "./adapters/payment.js";
import type { CreatedShipment, ShippingProvider } from "./adapters/shipping.js";
import { OutboxProcessor } from "./adapters/notification.js";
import { hashRequest, randomToken } from "./security.js";

export const SHIPPING_THRESHOLD_PAISE = 299_900;
export const STANDARD_SHIPPING_PAISE = 14_900;

type CatalogueQuery = {
  q?: string;
  category?: string;
  collection?: string;
  productType?: string;
  metal?: string;
  purity?: string;
  stone?: string;
  occasion?: string;
  size?: string;
  minPricePaise?: number;
  maxPricePaise?: number;
  inStock?: boolean;
  sort?: string;
  page?: number;
  pageSize?: number;
};

type VerifiedAdminCreateProductRequest = Omit<AdminCreateProductRequest, "media"> & {
  media: ProductMedia[];
};

/** Request actor data plus a replay-stable operation key supplied by an admin route. */
export type FinancialAuditContext = {
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  requestId: string;
  operationId: string;
  metadata: Record<string, unknown>;
};

const deterministicAuditId = (operation: string): string => {
  const hash = hashRequest({ scope: "sunaar-financial-audit-v1", operation });
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
};

const normalize = (value: string): string => value.trim().toLowerCase();

const normalizeSearchText = (value: string): string =>
  value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, " ")
    .trim();

const validateCreatedShipment = (value: unknown): CreatedShipment => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new DomainError(
      502,
      "SHIPPING_PROVIDER_RESPONSE_INVALID",
      "Shipping provider returned an invalid shipment response",
    );
  }
  const shipment = value as Record<string, unknown>;
  const fieldErrors: Record<string, string[]> = {};
  const requireText = (field: keyof CreatedShipment, maxLength: number): string => {
    const candidate = shipment[field];
    if (typeof candidate !== "string" || !candidate.trim() || candidate.length > maxLength) {
      fieldErrors[field] = ["Expected a non-empty provider string within the supported length"];
      return "";
    }
    return candidate.trim();
  };
  const providerShipmentId = requireText("providerShipmentId", 160);
  const awb = requireText("awb", 120);
  const courier = requireText("courier", 160);
  const labelUrl = requireText("labelUrl", 1024);
  try {
    const parsed = new URL(labelUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      fieldErrors.labelUrl = ["Expected an HTTP(S) label URL"];
    }
  } catch {
    fieldErrors.labelUrl = ["Expected an absolute HTTP(S) label URL"];
  }
  if (Object.keys(fieldErrors).length > 0) {
    throw new DomainError(
      502,
      "SHIPPING_PROVIDER_RESPONSE_INVALID",
      "Shipping provider returned an invalid shipment response",
      { fieldErrors },
    );
  }
  return { providerShipmentId, awb, courier, labelUrl };
};

export class CommerceService {
  constructor(
    readonly repository: CommerceRepository,
    readonly config: AppConfig,
    readonly paymentProvider: PaymentProvider,
    readonly shippingProvider: ShippingProvider,
    readonly outbox: OutboxProcessor,
    readonly now: () => Date,
  ) {}

  private assertProductReadyForPublication(product: Product): void {
    const issues: Array<{ field: string; message: string }> = [];
    const bounded = (
      field: string,
      value: string,
      minimum: number,
      maximum: number,
      nullableWhenEmpty = false,
    ) => {
      const normalized = value.trim();
      if (nullableWhenEmpty && value.length === 0) return;
      if (normalized.length < minimum || normalized.length > maximum) {
        issues.push({ field, message: `Must contain ${minimum}-${maximum} characters` });
      }
    };
    const schemaCheck = (
      field: string,
      value: unknown,
      schema: { safeParse(candidate: unknown): { success: boolean } },
    ) => {
      if (!schema.safeParse(value).success) issues.push({ field, message: "Invalid value" });
    };
    const absoluteUrl = (field: string, value: string | null) => {
      if (value === null) return;
      try {
        const parsed = new URL(value);
        if (
          (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
          value.length > 2_048
        ) {
          throw new Error("unsupported URL");
        }
      } catch {
        issues.push({ field, message: "Must be an absolute HTTP(S) URL" });
      }
    };

    schemaCheck("id", product.id, EntityIdSchema);
    schemaCheck("slug", product.slug, SlugSchema);
    schemaCheck("category", product.category, SlugSchema);
    schemaCheck("createdAt", product.createdAt, IsoDateTimeSchema);
    schemaCheck("updatedAt", product.updatedAt, IsoDateTimeSchema);
    if (product.publishedAt) schemaCheck("publishedAt", product.publishedAt, IsoDateTimeSchema);
    bounded("name", product.name, 1, 160);
    bounded("categoryLabel", product.categoryLabel, 1, 100);
    bounded("description", product.description, 1, 10_000);
    schemaCheck("specifications", product.specifications, JewellerySpecificationsSchema);
    bounded("careInstructions", product.careInstructions, 1, 2_000);
    if (product.commerceMode !== "demo") {
      issues.push({ field: "commerceMode", message: "Sunaar catalogue products must remain demo-only" });
    }
    absoluteUrl("image", product.image);
    absoluteUrl("alternateImage", product.alternateImage);
    if (product.collectionSlugs.length > 20) {
      issues.push({ field: "collectionSlugs", message: "At most 20 collections are supported" });
    }
    for (const [index, slug] of product.collectionSlugs.entries()) {
      schemaCheck(`collectionSlugs.${index}`, slug, SlugSchema);
    }

    const authoritativeMedia = [...(product.media ?? [])].sort(
      (left, right) => left.position - right.position,
    );
    for (const [index, media] of authoritativeMedia.entries()) {
      schemaCheck(`media.${index}`, {
        id: media.id,
        type: media.type,
        url: media.url,
        alt: media.alt,
        width: media.width,
        height: media.height,
        position: media.position,
      }, ProductMediaSchema);
    }

    const activeVariants = product.variants.filter((variant) => variant.active);
    if (activeVariants.length < 1 || activeVariants.length > 200) {
      issues.push({ field: "variants", message: "Must contain 1-200 active variants" });
    }
    const activeSizes = new Set(activeVariants.map((variant) => variant.size));
    if (activeSizes.size > 19) {
      issues.push({ field: "variants", message: "At most 19 active jewellery sizes or lengths are supported" });
    }
    for (const [index, variant] of activeVariants.entries()) {
      schemaCheck(`variants.${index}.id`, variant.id, EntityIdSchema);
      schemaCheck(`variants.${index}.productId`, variant.productId, EntityIdSchema);
      if (variant.productId !== product.id) {
        issues.push({ field: `variants.${index}.productId`, message: "Must match product id" });
      }
      schemaCheck(`variants.${index}.sku`, variant.sku, SkuSchema);
      schemaCheck(`variants.${index}.size`, variant.size, SizeCodeSchema);
      schemaCheck(`variants.${index}.optionValues`, variant.optionValues, ProductOptionValuesSchema);
      schemaCheck(`variants.${index}.optionSignature`, variant.optionSignature, OptionSignatureSchema);
      if (variant.optionValues.size !== variant.size) {
        issues.push({
          field: `variants.${index}.optionValues.size`,
          message: "Must match the canonical variant size",
        });
      }
      if (variant.optionSignature !== optionSignatureFor(variant.optionValues)) {
        issues.push({
          field: `variants.${index}.optionSignature`,
          message: "Must match the canonical option values",
        });
      }
      schemaCheck(`variants.${index}.pricePaise`, variant.pricePaise, MoneyPaiseSchema);
      if (variant.compareAtPaise !== null) {
        issues.push({
          field: `variants.${index}.compareAtPricePaise`,
          message: "Demo catalogue products cannot publish compare-at pricing",
        });
      }
    }

    if (issues.length > 0) {
      throw new DomainError(
        409,
        "PRODUCT_NOT_READY",
        "Product cannot be published because its public catalogue data is invalid",
        { issues },
      );
    }
  }

  private financialAudit(
    context: FinancialAuditContext | undefined,
    outcome: string,
    now: Date,
    metadata: Record<string, unknown>,
  ): AuditLog | undefined {
    if (!context) return undefined;
    return {
      id: deterministicAuditId(`${context.operationId}:${outcome}`),
      actorId: context.actorId,
      action: context.action,
      resourceType: context.resourceType,
      resourceId: context.resourceId,
      requestId: context.requestId,
      metadata: {
        ...context.metadata,
        ...metadata,
        financialOperationId: context.operationId,
        outcome,
      },
      createdAt: now.toISOString(),
    };
  }

  private async findVariant(variantId: string) {
    for (const product of await this.repository.listProducts(true)) {
      const variant = product.variants.find((item) => item.id === variantId);
      if (variant) return { product, variant };
    }
    throw new DomainError(404, "VARIANT_NOT_FOUND", "The selected product variant was not found");
  }

  private async availableQuantity(variantId: string): Promise<number> {
    const inventory = await this.repository.getInventory(variantId);
    return inventory ? Math.max(0, inventory.onHand - inventory.reserved) : 0;
  }

  private async saveCartMutation(cart: Cart, expectedVersion: number): Promise<void> {
    if (!(await this.repository.saveCartIfVersion(cart, expectedVersion))) {
      throw new DomainError(409, "CART_CONFLICT", "Bag changed in another request; refresh and try again");
    }
  }

  private async presentProduct(product: Product) {
    const variants = await Promise.all(
      product.variants
        .filter((variant) => variant.active)
        .map(async (variant) => {
          const availableQuantity = await this.availableQuantity(variant.id);
          return { ...variant, availableQuantity, inStock: availableQuantity > 0 };
        }),
    );
    const prices = variants.map((variant) => variant.pricePaise);
    const availableOptions: Record<string, string[]> = {};
    for (const variant of variants) {
      for (const [key, value] of Object.entries(variant.optionValues)) {
        const values = availableOptions[key] ?? [];
        if (!values.includes(value)) values.push(value);
        availableOptions[key] = values;
      }
    }
    return {
      ...product,
      variants,
      startingPricePaise: prices.length > 0 ? Math.min(...prices) : 0,
      inStock: variants.some((variant) => variant.inStock),
      availableOptions,
      sizes: [...new Set(variants.map((variant) => variant.size))],
    };
  }

  async listProducts(query: CatalogueQuery) {
    await this.expireReservations();
    let items = await Promise.all((await this.repository.listProducts()).map((item) => this.presentProduct(item)));
    if (query.q) {
      const tokens = normalizeSearchText(query.q).split(/\s+/u).filter(Boolean);
      items = items.filter((product) => {
        const searchable = normalizeSearchText([
          product.name,
          product.description,
          product.category,
          product.categoryLabel,
          product.specifications.productType,
          product.specifications.metal,
          product.specifications.purity,
          product.specifications.stoneType,
          product.careInstructions,
          ...product.tags,
          ...product.occasions,
          ...product.occasions.flatMap((value) => {
            const normalized = value.toLowerCase();
            return [
              ...(normalized.includes("night") || normalized.includes("party") ? ["evening"] : []),
              ...(normalized.includes("wedding") ? ["wedding"] : []),
            ];
          }),
          ...product.collectionSlugs,
          ...product.variants.flatMap((variant) => Object.values(variant.optionValues)),
        ].join(" "));
        return tokens.every((token) => searchable.includes(token));
      });
    }
    if (query.productType) {
      items = items.filter((item) => item.specifications.productType === query.productType);
    }
    if (query.metal) {
      const metal = normalize(query.metal);
      items = items.filter((item) => normalize(item.specifications.metal) === metal);
    }
    if (query.purity) {
      const purity = normalize(query.purity);
      items = items.filter((item) => normalize(item.specifications.purity) === purity);
    }
    if (query.stone) {
      const stone = normalize(query.stone);
      items = items.filter((item) => normalize(item.specifications.stoneType).includes(stone));
    }
    if (query.category) items = items.filter((item) => item.category === query.category);
    if (query.collection) {
      items = items.filter((item) => item.collectionSlugs.includes(query.collection!));
    }
    if (query.occasion) {
      const occasion = normalize(query.occasion);
      items = items.filter((item) => item.occasions.some((value) => normalize(value) === occasion));
    }
    if (query.size) items = items.filter((item) => item.sizes.includes(query.size!));
    if (query.minPricePaise !== undefined) {
      items = items.filter((item) => item.startingPricePaise >= query.minPricePaise!);
    }
    if (query.maxPricePaise !== undefined) {
      items = items.filter((item) => item.startingPricePaise <= query.maxPricePaise!);
    }
    if (query.inStock !== undefined) items = items.filter((item) => item.inStock === query.inStock);

    switch (query.sort) {
      case "price_asc":
        items.sort((a, b) => a.startingPricePaise - b.startingPricePaise);
        break;
      case "price_desc":
        items.sort((a, b) => b.startingPricePaise - a.startingPricePaise);
        break;
      case "name_asc":
        items.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case "newest":
        items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        break;
      default:
        break;
    }

    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 24));
    const totalItems = items.length;
    const totalPages = Math.ceil(totalItems / pageSize);
    return {
      items: items.slice((page - 1) * pageSize, page * pageSize),
      pageInfo: {
        page,
        pageSize,
        totalItems,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    };
  }

  async getProduct(slug: string) {
    await this.expireReservations();
    const product = await this.repository.getProductBySlug(slug);
    if (!product || product.status !== "active") {
      throw new DomainError(404, "PRODUCT_NOT_FOUND", "Product was not found");
    }
    return this.presentProduct(product);
  }

  async listCollections() {
    const collections = await this.repository.listCollections();
    const products = await this.repository.listProducts();
    return collections.map((collection) => ({
      ...collection,
      productCount: products.filter((product) => product.collectionSlugs.includes(collection.slug)).length,
    }));
  }

  async getCollection(slug: string, query: CatalogueQuery) {
    const collection = await this.repository.getCollectionBySlug(slug);
    if (!collection || !collection.active) {
      throw new DomainError(404, "COLLECTION_NOT_FOUND", "Collection was not found");
    }
    return { collection, products: await this.listProducts({ ...query, collection: slug }) };
  }

  async presentCart(sessionId: string) {
    await this.expireReservations();
    const cart = await this.repository.getCart(sessionId, this.now());
    const items = await Promise.all(
      cart.items.map(async (item) => {
        const { product, variant } = await this.findVariant(item.variantId);
        const availableQuantity = await this.availableQuantity(variant.id);
        return {
          ...item,
          productSlug: product.slug,
          productName: product.name,
          sku: variant.sku,
          size: variant.size,
          optionValues: variant.optionValues,
          optionSignature: variant.optionSignature,
          specifications: product.specifications,
          commerceMode: product.commerceMode,
          imageUrl: product.image,
          unitPricePaise: variant.pricePaise,
          lineTotalPaise: variant.pricePaise * item.quantity,
          inStock: availableQuantity >= item.quantity,
          availableQuantity,
        };
      }),
    );
    return {
      id: cart.id,
      sessionId,
      version: cart.version,
      items,
      itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
      subtotalPaise: items.reduce((sum, item) => sum + item.lineTotalPaise, 0),
      currency: "INR" as const,
      updatedAt: cart.updatedAt,
    };
  }

  async addCartItem(sessionId: string, variantId: string, quantity: number) {
    await this.expireReservations();
    const { product, variant } = await this.findVariant(variantId);
    if (product.status !== "active" || !variant.active) {
      throw new DomainError(409, "VARIANT_UNAVAILABLE", "The selected variant is unavailable");
    }
    const cart = await this.repository.getCart(sessionId, this.now());
    const expectedVersion = cart.version;
    const existing = cart.items.find((item) => item.variantId === variantId);
    const requested = (existing?.quantity ?? 0) + quantity;
    const available = await this.availableQuantity(variantId);
    if (requested > available) {
      throw new DomainError(409, "INSUFFICIENT_STOCK", "Requested quantity is unavailable", {
        variantId,
        requested,
        available,
      });
    }
    const timestamp = this.now().toISOString();
    const snapshot = {
      optionValues: variant.optionValues,
      optionSignature: variant.optionSignature,
      specifications: product.specifications,
      commerceMode: product.commerceMode,
    } as const;
    if (existing) {
      existing.quantity = requested;
      existing.snapshot = snapshot;
      existing.updatedAt = timestamp;
    } else {
      cart.items.push({
        id: this.repository.nextId("cart_item"),
        variantId,
        quantity,
        snapshot,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    }
    cart.version += 1;
    cart.updatedAt = timestamp;
    await this.saveCartMutation(cart, expectedVersion);
    return this.presentCart(sessionId);
  }

  async updateCartItem(
    sessionId: string,
    itemId: string,
    patch: { quantity?: number; variantId?: string },
  ) {
    await this.expireReservations();
    const cart = await this.repository.getCart(sessionId, this.now());
    const expectedVersion = cart.version;
    const item = cart.items.find((candidate) => candidate.id === itemId);
    if (!item) throw new DomainError(404, "CART_ITEM_NOT_FOUND", "Bag item was not found");
    const targetVariantId = patch.variantId ?? item.variantId;
    const targetQuantity = patch.quantity ?? item.quantity;
    const { product, variant } = await this.findVariant(targetVariantId);
    const available = await this.availableQuantity(targetVariantId);
    if (product.status !== "active" || !variant.active || targetQuantity > available) {
      throw new DomainError(409, "INSUFFICIENT_STOCK", "The selected option or quantity is unavailable", {
        targetVariantId,
        targetQuantity,
        available,
      });
    }
    const duplicate = cart.items.find(
      (candidate) => candidate.id !== itemId && candidate.variantId === targetVariantId,
    );
    if (duplicate) {
      const combined = duplicate.quantity + targetQuantity;
      if (combined > available) {
        throw new DomainError(409, "INSUFFICIENT_STOCK", "Combined Bag quantity exceeds stock");
      }
      duplicate.quantity = combined;
      duplicate.snapshot = {
        optionValues: variant.optionValues,
        optionSignature: variant.optionSignature,
        specifications: product.specifications,
        commerceMode: product.commerceMode,
      };
      duplicate.updatedAt = this.now().toISOString();
      cart.items = cart.items.filter((candidate) => candidate.id !== itemId);
    } else {
      item.variantId = targetVariantId;
      item.quantity = targetQuantity;
      item.snapshot = {
        optionValues: variant.optionValues,
        optionSignature: variant.optionSignature,
        specifications: product.specifications,
        commerceMode: product.commerceMode,
      };
      item.updatedAt = this.now().toISOString();
    }
    cart.version += 1;
    cart.updatedAt = this.now().toISOString();
    await this.saveCartMutation(cart, expectedVersion);
    return this.presentCart(sessionId);
  }

  async removeCartItem(sessionId: string, itemId: string) {
    const cart = await this.repository.getCart(sessionId, this.now());
    const expectedVersion = cart.version;
    if (!cart.items.some((item) => item.id === itemId)) {
      throw new DomainError(404, "CART_ITEM_NOT_FOUND", "Bag item was not found");
    }
    cart.items = cart.items.filter((item) => item.id !== itemId);
    cart.version += 1;
    cart.updatedAt = this.now().toISOString();
    await this.saveCartMutation(cart, expectedVersion);
    return this.presentCart(sessionId);
  }

  async clearCart(sessionId: string): Promise<void> {
    const cart = await this.repository.getCart(sessionId, this.now());
    const expectedVersion = cart.version;
    cart.items = [];
    cart.version += 1;
    cart.updatedAt = this.now().toISOString();
    await this.saveCartMutation(cart, expectedVersion);
  }

  async presentWishlist(sessionId: string) {
    await this.expireReservations();
    const wishlist = await this.repository.getWishlist(sessionId, this.now());
    const items = await Promise.all(
      wishlist.variantIds.map(async (variantId) => {
        const { product, variant } = await this.findVariant(variantId);
        const available = await this.availableQuantity(variantId);
        return {
          id: variantId,
          variantId,
          productSlug: product.slug,
          productName: product.name,
          size: variant.size,
          optionValues: variant.optionValues,
          optionSignature: variant.optionSignature,
          specifications: product.specifications,
          commerceMode: product.commerceMode,
          imageUrl: product.image,
          pricePaise: variant.pricePaise,
          inStock: available > 0,
          addedAt: wishlist.updatedAt,
        };
      }),
    );
    return { id: wishlist.id, sessionId, items, updatedAt: wishlist.updatedAt };
  }

  async addWishlistItem(sessionId: string, variantId: string) {
    await this.findVariant(variantId);
    const wishlist = await this.repository.getWishlist(sessionId, this.now());
    if (wishlist.variantIds.includes(variantId)) return this.presentWishlist(sessionId);
    const expectedVersion = wishlist.version;
    wishlist.variantIds.push(variantId);
    wishlist.version += 1;
    wishlist.updatedAt = this.now().toISOString();
    if (!(await this.repository.saveWishlistIfVersion(wishlist, expectedVersion))) {
      throw new DomainError(409, "WISHLIST_CONFLICT", "Wishlist changed in another request; refresh and try again");
    }
    return this.presentWishlist(sessionId);
  }

  async removeWishlistItem(sessionId: string, variantId: string) {
    const wishlist = await this.repository.getWishlist(sessionId, this.now());
    if (!wishlist.variantIds.includes(variantId)) return this.presentWishlist(sessionId);
    const expectedVersion = wishlist.version;
    wishlist.variantIds = wishlist.variantIds.filter((item) => item !== variantId);
    wishlist.version += 1;
    wishlist.updatedAt = this.now().toISOString();
    if (!(await this.repository.saveWishlistIfVersion(wishlist, expectedVersion))) {
      throw new DomainError(409, "WISHLIST_CONFLICT", "Wishlist changed in another request; refresh and try again");
    }
    return this.presentWishlist(sessionId);
  }

  async createQuote(sessionId: string, address: Address, cartId?: string): Promise<CheckoutQuote> {
    if (!this.config.checkoutEnabled) {
      throw new DomainError(503, "CHECKOUT_DISABLED", "Checkout is temporarily unavailable");
    }
    await this.expireReservations();
    const cartView = await this.presentCart(sessionId);
    if (cartId && cartId !== cartView.id) {
      throw new DomainError(403, "CART_OWNERSHIP_MISMATCH", "Bag does not belong to this session");
    }
    if (cartView.items.length === 0) throw new DomainError(409, "EMPTY_CART", "Bag is empty");
    const unavailable = cartView.items.find((item) => !item.inStock);
    if (unavailable) {
      throw new DomainError(409, "INSUFFICIENT_STOCK", "A Bag item is no longer available", {
        variantId: unavailable.variantId,
      });
    }
    const now = this.now();
    const subtotalPaise = cartView.subtotalPaise;
    const shippingPaise = this.config.shippingMode === "threshold" && subtotalPaise < this.config.shippingThresholdPaise
      ? this.config.shippingFeePaise
      : 0;
    const quote: CheckoutQuote = {
      id: this.repository.nextId("quote"),
      token: randomToken(32),
      sessionId,
      cartId: cartView.id,
      cartVersion: cartView.version,
      lines: cartView.items.map((item) => ({
        cartItemId: item.id,
        productId: "pending",
        productSlug: item.productSlug,
        variantId: item.variantId,
        sku: item.sku,
        productName: item.productName,
        size: item.size,
        optionValues: item.optionValues,
        optionSignature: item.optionSignature,
        specifications: item.specifications,
        commerceMode: item.commerceMode,
        image: item.imageUrl,
        unitPricePaise: item.unitPricePaise,
        quantity: item.quantity,
        lineTotalPaise: item.lineTotalPaise,
      })),
      subtotalPaise,
      shippingPaise,
      totalPaise: subtotalPaise + shippingPaise,
      currency: "INR",
      postalCode: address.postalCode,
      shippingAddress: structuredClone(address),
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + this.config.quoteMinutes * 60_000).toISOString(),
    };
    // Replace the placeholder product lookup without trusting a browser-supplied id.
    for (const line of quote.lines) {
      line.productId = (await this.findVariant(line.variantId)).product.id;
    }
    await this.repository.saveQuote(quote);
    return quote;
  }

  async createOrder(input: {
    sessionId: string;
    idempotencyKey: string;
    quoteToken: string;
    cartId: string;
    customerEmail: string;
    shippingAddress: Address;
    paymentMethod: "razorpay" | "cod";
  }): Promise<{ order: Order; replayed: boolean }> {
    if (!this.config.checkoutEnabled) {
      throw new DomainError(503, "CHECKOUT_DISABLED", "Checkout is temporarily unavailable");
    }
    await this.expireReservations();
    const requestHash = hashRequest({
      quoteToken: input.quoteToken,
      cartId: input.cartId,
      customerEmail: input.customerEmail.toLowerCase(),
      shippingAddress: input.shippingAddress,
      paymentMethod: input.paymentMethod,
    });
    const scope = `order:${input.sessionId}`;
    const existingIdempotency = await this.repository.getIdempotency(
      scope,
      input.idempotencyKey,
      this.now(),
    );
    if (existingIdempotency) {
      if (existingIdempotency.requestHash !== requestHash) {
        throw new DomainError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "Idempotency key was reused with different order data",
        );
      }
      const existingOrder = await this.repository.getOrderById(existingIdempotency.resourceId);
      if (!existingOrder) {
        throw new DomainError(409, "REQUEST_IN_PROGRESS", "The original request is still processing");
      }
      if (existingOrder.paymentMethod === "cod" && existingOrder.fulfillmentStatus === "reserved") {
        await this.finalizeCodCheckout(
          existingOrder,
          await this.repository.getCart(input.sessionId, this.now()),
          this.now(),
        );
      }
      return { order: existingOrder, replayed: true };
    }
    const quote = await this.repository.getQuote(input.quoteToken);
    if (!quote || quote.sessionId !== input.sessionId || quote.cartId !== input.cartId) {
      throw new DomainError(404, "QUOTE_NOT_FOUND", "Checkout quote was not found");
    }
    if (Date.parse(quote.expiresAt) <= this.now().getTime()) {
      throw new DomainError(409, "QUOTE_EXPIRED", "Checkout quote has expired");
    }
    const cart = await this.repository.getCart(input.sessionId, this.now());
    if (cart.version !== quote.cartVersion) {
      throw new DomainError(409, "CART_CHANGED", "Bag changed after the quote was created");
    }
    if (JSON.stringify(quote.shippingAddress) !== JSON.stringify(input.shippingAddress)) {
      throw new DomainError(409, "ADDRESS_CHANGED", "Shipping address changed after quoting");
    }
    const provisionalOrderId = this.repository.nextId("order");
    const claim = await this.repository.claimIdempotency({
      scope,
      key: input.idempotencyKey,
      requestHash,
      resourceId: provisionalOrderId,
      createdAt: this.now().toISOString(),
    });
    if (claim === "conflict") {
      throw new DomainError(409, "IDEMPOTENCY_CONFLICT", "Idempotency key was reused with different order data");
    }
    if (claim === "replay") {
      const record = await this.repository.getIdempotency(scope, input.idempotencyKey, this.now());
      const existing = record ? await this.repository.getOrderById(record.resourceId) : null;
      if (!existing) throw new DomainError(409, "REQUEST_IN_PROGRESS", "The original request is still processing");
      if (existing.paymentMethod === "cod" && existing.fulfillmentStatus === "reserved") {
        await this.finalizeCodCheckout(
          existing,
          await this.repository.getCart(input.sessionId, this.now()),
          this.now(),
        );
      }
      return { order: existing, replayed: true };
    }

    const now = this.now();
    try {
      const orderStatus = input.paymentMethod === "cod" ? "confirmed" : "payment_pending";
      const paymentStatus = input.paymentMethod === "cod" ? "not_required" : "pending";
      const order: Order = {
        id: provisionalOrderId,
        publicId: this.repository.nextOrderNumber(now),
        sessionId: input.sessionId,
        quoteId: quote.id,
        customerEmail: input.customerEmail.toLowerCase(),
        paymentMethod: input.paymentMethod,
        orderStatus,
        paymentStatus,
        fulfillmentStatus: "reserved",
        currency: "INR",
        subtotalPaise: quote.subtotalPaise,
        shippingPaise: quote.shippingPaise,
        totalPaise: quote.totalPaise,
        shippingAddress: structuredClone(input.shippingAddress),
        items: quote.lines.map((line) => ({
          ...structuredClone(line),
          id: this.repository.nextId("order_item"),
        })),
        statusHistory: [
          {
            id: this.repository.nextId("status"),
            orderStatus,
            paymentStatus,
            fulfillmentStatus: "reserved",
            note: input.paymentMethod === "cod" ? "COD order confirmed" : "Awaiting verified payment",
            createdAt: now.toISOString(),
          },
        ],
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };
      await this.repository.createOrderWithReservations({
        order,
        lines: quote.lines.map((line) => ({ variantId: line.variantId, quantity: line.quantity })),
        expiresAt: new Date(now.getTime() + this.config.reservationMinutes * 60_000),
        now,
      });
      if (input.paymentMethod === "cod") {
        await this.finalizeCodCheckout(order, cart, now);
      }
      return { order, replayed: false };
    } catch (error) {
      if (!(await this.repository.getOrderById(provisionalOrderId))) {
        await this.repository.releaseReservations(provisionalOrderId, "released", this.now());
        await this.repository.deleteIdempotency(scope, input.idempotencyKey);
      }
      throw error;
    }
  }

  private async finalizeCodCheckout(order: Order, cart: Cart, now: Date): Promise<void> {
    order.fulfillmentStatus = "unfulfilled";
    order.updatedAt = now.toISOString();
    order.statusHistory.push(this.statusEvent(order, "COD inventory committed"));
    await this.repository.finalizeCodOrder({
      order,
      cart,
      outbox: this.outbox.prepare("order.confirmed", order.customerEmail, {
        orderNumber: order.publicId,
        paymentMethod: "cod",
      }),
      now,
    });
  }

  private statusEvent(order: Order, note: string) {
    return {
      id: this.repository.nextId("status"),
      orderStatus: order.orderStatus,
      paymentStatus: order.paymentStatus,
      fulfillmentStatus: order.fulfillmentStatus,
      note,
      createdAt: this.now().toISOString(),
    };
  }

  async getCustomerOrder(sessionId: string, publicId: string): Promise<Order> {
    const order = await this.repository.getOrderByPublicId(publicId);
    if (!order || order.sessionId !== sessionId) {
      throw new DomainError(404, "ORDER_NOT_FOUND", "Order was not found");
    }
    return order;
  }

  async cancelCustomerOrder(sessionId: string, publicId: string, reason: string): Promise<Order> {
    const order = await this.getCustomerOrder(sessionId, publicId);
    if (order.orderStatus === "cancelled") return order;
    if (["shipped", "delivered", "returned"].includes(order.fulfillmentStatus)) {
      throw new DomainError(409, "ORDER_NOT_CANCELLABLE", "This order can no longer be cancelled");
    }
    const payment = await this.repository.getPaymentByOrderId(order.id);
    if (
      order.paymentMethod === "razorpay" &&
      (["captured", "partially_refunded", "refunded"].includes(order.paymentStatus) ||
        (payment !== null && ["captured", "partially_refunded", "refunded"].includes(payment.status)))
    ) {
      throw new DomainError(
        409,
        "REFUND_REQUIRED",
        "Captured prepaid orders must be cancelled through the refund and restock workflow",
      );
    }
    const now = this.now();
    order.orderStatus = "cancelled";
    order.fulfillmentStatus = "cancelled";
    if (["pending", "authorized"].includes(order.paymentStatus)) order.paymentStatus = "failed";
    order.updatedAt = now.toISOString();
    order.statusHistory.push(this.statusEvent(order, `Customer cancellation: ${reason}`));
    const outbox = this.outbox.prepare("order.cancelled", order.customerEmail, {
      orderNumber: order.publicId,
      reason,
    });
    if (order.paymentMethod === "cod") {
      return this.repository.cancelCodOrderAndRestock({ order, outbox, now });
    }
    if (payment && ["pending", "authorized"].includes(payment.status)) {
      payment.status = "failed";
      payment.updatedAt = now.toISOString();
    }
    return this.repository.cancelUnpaidOrder({ order, payment, outbox, now });
  }

  async createRazorpayOrder(sessionId: string, orderId: string) {
    await this.expireReservations();
    const order = await this.repository.getOrderById(orderId);
    if (!order || order.sessionId !== sessionId) throw new DomainError(404, "ORDER_NOT_FOUND", "Order was not found");
    if (order.paymentMethod !== "razorpay") {
      throw new DomainError(409, "PAYMENT_METHOD_MISMATCH", "Order does not require Razorpay");
    }
    if (order.orderStatus !== "payment_pending" || order.fulfillmentStatus !== "reserved") {
      throw new DomainError(409, "ORDER_NOT_PAYABLE", "Order is no longer awaiting payment");
    }
    const createdAt = this.now().toISOString();
    const claimed = await this.repository.createOrGetActivePayment({
      payment: {
        id: this.repository.nextId("payment"),
        orderId: order.id,
        provider: "razorpay",
        providerOrderId: null,
        providerPaymentId: null,
        amountPaise: order.totalPaise,
        refundedPaise: 0,
        status: "pending",
        createdAt,
        updatedAt: createdAt,
      },
      now: this.now(),
    });
    const payment = claimed.payment;
    let providerOrderId = payment.providerOrderId;
    if (claimed.created) {
      try {
        const providerOrder = await this.paymentProvider.createOrder({
          amountPaise: order.totalPaise,
          receipt: order.publicId,
          notes: { sunaarOrderId: order.id },
        });
        if (
          !/^order_[A-Za-z0-9]+$/u.test(providerOrder.id) ||
          providerOrder.receipt !== order.publicId ||
          providerOrder.amountPaise !== order.totalPaise ||
          providerOrder.currency !== "INR"
        ) {
          throw new DomainError(502, "PAYMENT_PROVIDER_MISMATCH", "Razorpay returned a mismatched order amount");
        }
        providerOrderId = providerOrder.id;
      } catch (error) {
        payment.status = "failed";
        payment.updatedAt = this.now().toISOString();
        await this.repository.savePayment(payment);
        throw error;
      }
    } else if (!payment.providerOrderId) {
      throw new DomainError(409, "PAYMENT_CREATION_IN_PROGRESS", "Razorpay order creation is already in progress");
    }
    if (!providerOrderId) {
      throw new DomainError(409, "PAYMENT_CREATION_IN_PROGRESS", "Razorpay order creation is already in progress");
    }
    const finalized = await this.repository.finalizePaymentOrderCreation({
      paymentId: payment.id,
      expectedUpdatedAt: payment.updatedAt,
      providerOrderId,
      now: this.now(),
    });
    return {
      orderId: order.id,
      providerOrderId: finalized.payment.providerOrderId,
      amountPaise: finalized.payment.amountPaise,
      currency: "INR" as const,
      publicKeyId: this.paymentProvider.publicKeyId,
      customerEmail: order.customerEmail,
      customerPhone: order.shippingAddress.phone,
      expiresAt: finalized.reservationExpiresAt,
    };
  }

  async markPaymentAuthorized(input: {
    sessionId: string;
    orderId: string;
    providerOrderId: string;
    providerPaymentId: string;
  }): Promise<{ payment: Payment; order: Order }> {
    await this.expireReservations();
    const order = await this.repository.getOrderById(input.orderId);
    if (!order || order.sessionId !== input.sessionId) throw new DomainError(404, "ORDER_NOT_FOUND", "Order was not found");
    const payment = await this.repository.getPaymentByOrderId(order.id);
    if (!payment || payment.providerOrderId !== input.providerOrderId) {
      throw new DomainError(409, "PAYMENT_ORDER_MISMATCH", "Payment does not belong to this order");
    }
    if (["captured", "partially_refunded", "refunded"].includes(payment.status)) {
      return { payment, order };
    }
    if (order.orderStatus === "cancelled" || payment.status === "failed") {
      throw new DomainError(409, "PAYMENT_STATE_CONFLICT", "Payment is no longer authorizable");
    }
    if (payment.providerPaymentId && payment.providerPaymentId !== input.providerPaymentId) {
      throw new DomainError(409, "PAYMENT_ATTEMPT_CONFLICT", "A different payment attempt is already attached");
    }
    if (payment.status === "authorized") return { payment, order };
    payment.providerPaymentId = input.providerPaymentId;
    payment.status = "authorized";
    payment.updatedAt = this.now().toISOString();
    order.paymentStatus = "authorized";
    order.updatedAt = this.now().toISOString();
    order.statusHistory.push(this.statusEvent(order, "Checkout signature verified; awaiting capture webhook"));
    const transitionId = `checkout-verify:${input.providerPaymentId}`;
    const claimed = await this.repository.claimWebhookEvent({
      id: this.repository.nextId("transition"),
      provider: "razorpay",
      externalId: transitionId,
      eventType: "checkout.signature_verified",
      payload: { orderId: order.id, providerPaymentId: input.providerPaymentId },
      status: "processing",
      processedAt: null,
      lastError: null,
    }, this.now());
    if (claimed) {
      await this.repository.applyPaymentNonCapture({
        payment,
        order,
        releaseReservations: false,
        outbox: null,
        webhook: { provider: "razorpay", externalId: transitionId },
        now: this.now(),
      });
    }
    return {
      payment: (await this.repository.getPaymentById(payment.id)) ?? payment,
      order: (await this.repository.getOrderById(order.id)) ?? order,
    };
  }

  async processRazorpayWebhook(input: {
    externalId: string;
    eventType: string;
    payload: Record<string, unknown>;
  }): Promise<{ duplicate: boolean; orderId: string | null; reconciliationRequired?: boolean }> {
    await this.expireReservations();
    const claimed = await this.repository.claimWebhookEvent({
      id: this.repository.nextId("webhook"),
      provider: "razorpay",
      externalId: input.externalId,
      eventType: input.eventType,
      payload: structuredClone(input.payload),
      status: "processing",
      processedAt: null,
      lastError: null,
    }, this.now());
    if (!claimed) {
      return { duplicate: true, orderId: null };
    }
    try {
      if (input.eventType === "refund.processed" || input.eventType === "refund.failed") {
        return await this.processRazorpayRefundWebhook(input);
      }
      const entityType = input.eventType === "order.paid" ? "order" : "payment";
      const entity = this.extractRazorpayEntity(input.payload, entityType);
      const providerOrderId =
        input.eventType === "order.paid"
          ? String(entity.id ?? "")
          : typeof entity.order_id === "string"
            ? entity.order_id
            : "";
      const payment = providerOrderId
        ? await this.repository.getPaymentByProviderOrderId(providerOrderId)
        : null;
      if (!payment) throw new DomainError(404, "PAYMENT_NOT_FOUND", "Webhook payment order was not found");
      const order = await this.repository.getOrderById(payment.orderId);
      if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Webhook order was not found");
      const amount = Number(entity.amount);
      if (Number.isFinite(amount) && amount !== payment.amountPaise) {
        throw new DomainError(409, "PAYMENT_AMOUNT_MISMATCH", "Captured amount does not match server order total");
      }

      if (input.eventType === "order.paid") {
        await this.repository.completeWebhookEvent("razorpay", input.externalId, {
          status: "processed",
          processedAt: this.now().toISOString(),
          lastError: null,
        });
        return { duplicate: false, orderId: order.id };
      }

      if (input.eventType === "payment.captured") {
        const now = this.now();
        const nextPayment: Payment = {
          ...payment,
          providerPaymentId: String(entity.id || payment.providerPaymentId || ""),
          status: "captured",
          updatedAt: now.toISOString(),
        };
        const nextOrder: Order = structuredClone(order);
        nextOrder.orderStatus = "confirmed";
        nextOrder.paymentStatus = "captured";
        nextOrder.fulfillmentStatus = "unfulfilled";
        nextOrder.updatedAt = now.toISOString();
        nextOrder.statusHistory.push(this.statusEvent(nextOrder, "Razorpay capture webhook verified"));
        const cart = await this.repository.getCart(order.sessionId, now);
        const result = await this.repository.applyPaymentCapture({
          payment: nextPayment,
          order: nextOrder,
          cart,
          outbox: this.outbox.prepare("order.confirmed", order.customerEmail, {
            orderNumber: order.publicId,
            paymentMethod: "razorpay",
          }),
          reconciliationOutbox: this.outbox.prepare(
            "payment.reconciliation_required",
            this.config.adminBootstrapEmail,
            {
              orderNumber: order.publicId,
              providerPaymentId: nextPayment.providerPaymentId,
              reason: "captured_without_active_inventory_reservation",
            },
          ),
          webhook: { provider: "razorpay", externalId: input.externalId },
          now,
        });
        return {
          duplicate: false,
          orderId: order.id,
          ...(result === "reconciliation_required" ? { reconciliationRequired: true } : {}),
        };
      } else if (input.eventType === "payment.authorized") {
        if (payment.status === "failed" || order.orderStatus === "cancelled") {
          await this.repository.completeWebhookEvent("razorpay", input.externalId, {
            status: "processed",
            processedAt: this.now().toISOString(),
            lastError: "Ignored late authorization for a terminal order",
          });
          return { duplicate: false, orderId: order.id };
        }
        const now = this.now();
        payment.providerPaymentId = String(entity.id || payment.providerPaymentId || "");
        payment.status = "authorized";
        payment.updatedAt = now.toISOString();
        order.paymentStatus = "authorized";
        order.updatedAt = now.toISOString();
        await this.repository.applyPaymentNonCapture({
          payment,
          order,
          releaseReservations: false,
          outbox: null,
          webhook: { provider: "razorpay", externalId: input.externalId },
          now,
        });
        return { duplicate: false, orderId: order.id };
      } else if (input.eventType === "payment.failed") {
        if (payment.status === "failed" || order.orderStatus === "cancelled") {
          await this.repository.completeWebhookEvent("razorpay", input.externalId, {
            status: "processed",
            processedAt: this.now().toISOString(),
            lastError: null,
          });
          return { duplicate: false, orderId: order.id };
        }
        const now = this.now();
        payment.status = "failed";
        payment.updatedAt = now.toISOString();
        order.paymentStatus = "failed";
        order.orderStatus = "cancelled";
        order.fulfillmentStatus = "cancelled";
        order.updatedAt = now.toISOString();
        order.statusHistory.push(this.statusEvent(order, "Razorpay reported payment failure"));
        await this.repository.applyPaymentNonCapture({
          payment,
          order,
          releaseReservations: true,
          outbox: this.outbox.prepare("payment.failed", order.customerEmail, {
            orderNumber: order.publicId,
          }),
          webhook: { provider: "razorpay", externalId: input.externalId },
          now,
        });
        return { duplicate: false, orderId: order.id };
      } else {
        throw new DomainError(400, "UNSUPPORTED_WEBHOOK_EVENT", "Webhook event is not supported");
      }
    } catch (error) {
      await this.repository.completeWebhookEvent("razorpay", input.externalId, {
        status: "failed",
        processedAt: null,
        lastError: error instanceof Error ? error.message : "Unknown webhook error",
      });
      throw error;
    }
  }

  private async processRazorpayRefundWebhook(input: {
    externalId: string;
    eventType: string;
    payload: Record<string, unknown>;
  }): Promise<{ duplicate: false; orderId: string }> {
    const entity = this.extractRazorpayEntity(input.payload, "refund");
    const providerRefundId = String(entity.id ?? "");
    const refund = await this.repository.getRefundByProviderRefundId(providerRefundId);
    if (!refund) throw new DomainError(404, "REFUND_NOT_FOUND", "Webhook refund was not found");
    const payment = await this.repository.getPaymentById(refund.paymentId);
    if (!payment) throw new DomainError(404, "PAYMENT_NOT_FOUND", "Webhook refund payment was not found");
    const order = await this.repository.getOrderById(payment.orderId);
    if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Webhook refund order was not found");
    if (String(entity.payment_id ?? "") !== payment.providerPaymentId) {
      throw new DomainError(409, "REFUND_PAYMENT_MISMATCH", "Refund does not belong to this provider payment");
    }
    if (Number(entity.amount) !== refund.amountPaise) {
      throw new DomainError(409, "REFUND_AMOUNT_MISMATCH", "Refund amount does not match the claimed refund");
    }
    const now = this.now();
    const providerStatus = input.eventType === "refund.processed" ? "processed" : "failed";
    const replacementRefund = await this.repository.getRefundReplacement(refund.id);
    const supersededLateProcessed =
      providerStatus === "processed" &&
      refund.status !== "processed" &&
      replacementRefund !== null;
    const nextRefund: Refund = {
      ...refund,
      status: providerStatus,
      updatedAt: now.toISOString(),
    };
    const nextPayment: Payment = structuredClone(payment);
    const nextOrder: Order = structuredClone(order);
    let outbox = null;
    const aggregateOverflow =
      providerStatus === "processed" &&
      refund.status !== "processed" &&
      payment.refundedPaise + refund.amountPaise > payment.amountPaise;
    if (providerStatus === "processed" && refund.status !== "processed") {
      nextPayment.refundedPaise = Math.min(
        nextPayment.amountPaise,
        nextPayment.refundedPaise + refund.amountPaise,
      );
      nextPayment.status =
        nextPayment.refundedPaise === nextPayment.amountPaise ? "refunded" : "partially_refunded";
      nextPayment.updatedAt = now.toISOString();
      nextOrder.paymentStatus = nextPayment.status;
      nextOrder.updatedAt = now.toISOString();
      if (refund.restockRequested && !aggregateOverflow && !supersededLateProcessed) {
        nextOrder.orderStatus = "cancelled";
        nextOrder.fulfillmentStatus = "cancelled";
      }
      nextOrder.statusHistory.push(
        this.statusEvent(
          nextOrder,
          supersededLateProcessed
            ? "Superseded refund processed; provider reconciliation required"
            : aggregateOverflow
            ? "Late refund processed after replacement; provider reconciliation required"
            : `Refund webhook processed: ${refund.amountPaise} paise`,
        ),
      );
      if (!aggregateOverflow && !supersededLateProcessed) {
        outbox = this.outbox.prepare("payment.refunded", order.customerEmail, {
          orderNumber: order.publicId,
          amountPaise: refund.amountPaise,
          restockRequested: refund.restockRequested,
        });
      }
    }
    await this.repository.finalizeRefund({
      payment: nextPayment,
      refund: nextRefund,
      providerStatus,
      order: nextOrder,
      outbox,
      reconciliationOutbox:
        providerStatus === "processed" &&
        (refund.restockRequested || aggregateOverflow || supersededLateProcessed)
          ? this.outbox.prepare(
              "refund.reconciliation_required",
              this.config.adminBootstrapEmail,
              {
                orderNumber: order.publicId,
                providerRefundId: refund.providerRefundId,
                reason: supersededLateProcessed
                  ? "late_refund_processed_after_replacement"
                  : aggregateOverflow
                  ? "late_refund_processed_after_replacement"
                  : "refund_processed_after_fulfilment_advanced",
                aggregateOverflow,
                supersededByRefundId: replacementRefund?.id ?? null,
                cappedRefundedPaise: nextPayment.refundedPaise,
              },
            )
          : null,
      webhook: { provider: "razorpay", externalId: input.externalId },
      now,
    });
    return { duplicate: false, orderId: order.id };
  }

  private extractRazorpayEntity(
    payload: Record<string, unknown>,
    entityType: "payment" | "order" | "refund",
  ): Record<string, unknown> {
    const payloadNode = payload.payload;
    if (!payloadNode || typeof payloadNode !== "object") {
      throw new DomainError(400, "INVALID_WEBHOOK", "Razorpay payload is missing");
    }
    const entityNode = (payloadNode as Record<string, unknown>)[entityType];
    if (!entityNode || typeof entityNode !== "object") {
      throw new DomainError(400, "INVALID_WEBHOOK", `Razorpay ${entityType} entity is missing`);
    }
    const entity = (entityNode as Record<string, unknown>).entity;
    if (!entity || typeof entity !== "object") {
      throw new DomainError(400, "INVALID_WEBHOOK", `Razorpay ${entityType} entity is missing`);
    }
    return entity as Record<string, unknown>;
  }

  async refundOrder(input: {
    orderId: string;
    amountPaise?: number;
    reason: string;
    idempotencyKey: string;
    restock: boolean;
    returnId?: string;
    audit?: FinancialAuditContext;
  }): Promise<{ refund: Refund; payment: Payment; replayed: boolean }> {
    const order = await this.repository.getOrderById(input.orderId);
    if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Order was not found");
    const payment = await this.repository.getPaymentByOrderId(order.id);
    if (!payment || payment.status !== "captured" && payment.status !== "partially_refunded") {
      throw new DomainError(409, "PAYMENT_NOT_REFUNDABLE", "Order has no captured refundable payment");
    }
    if (!payment.providerPaymentId) throw new DomainError(409, "PAYMENT_NOT_REFUNDABLE", "Provider payment id is missing");
    const remaining = payment.amountPaise - payment.refundedPaise;
    const amountPaise = input.amountPaise ?? remaining;
    if (amountPaise <= 0 || amountPaise > remaining) {
      throw new DomainError(400, "INVALID_REFUND_AMOUNT", "Refund amount exceeds the refundable balance", {
        refundablePaise: remaining,
      });
    }
    if (input.restock && (payment.refundedPaise !== 0 || amountPaise !== payment.amountPaise)) {
      throw new DomainError(
        409,
        "PARTIAL_REFUND_RESTOCK_FORBIDDEN",
        "Restocking requires one full refund for the complete captured payment",
      );
    }
    if (
      input.restock &&
      !["reserved", "unfulfilled", "picking", "packed"].includes(order.fulfillmentStatus)
    ) {
      throw new DomainError(
        409,
        "RETURN_QC_REQUIRED",
        "Shipped or returned goods can only be restocked after return quality control",
      );
    }
    const scope = `refund:${payment.id}`;
    const provisionalId = this.repository.nextId("refund");
    const requestHash = hashRequest({
      amountPaise,
      reason: input.reason,
      restock: input.restock,
      returnId: input.returnId ?? null,
    });
    const claim = await this.repository.claimIdempotency({
      scope,
      key: input.idempotencyKey,
      requestHash,
      resourceId: provisionalId,
      createdAt: this.now().toISOString(),
    });
    if (claim === "conflict") throw new DomainError(409, "IDEMPOTENCY_CONFLICT", "Refund key was reused");
    let resumed = false;
    let claimedRefund: Refund | null = null;
    if (claim === "replay") {
      const refunds = await this.repository.listRefunds(payment.id);
      const record = await this.repository.getIdempotency(scope, input.idempotencyKey, this.now());
      const replay = refunds.find((item) => item.id === record?.resourceId);
      if (!replay) throw new DomainError(409, "REQUEST_IN_PROGRESS", "Refund is still processing");
      if (replay.status !== "created") {
        return {
          refund: replay,
          payment: (await this.repository.getPaymentById(payment.id)) ?? payment,
          replayed: true,
        };
      }
      resumed = true;
      claimedRefund = replay;
    }
    const claimNow = this.now();
    const timestamp = claimNow.toISOString();
    let refund: Refund = claimedRefund ?? {
      id: provisionalId,
      paymentId: payment.id,
      providerRefundId: null,
      providerIdempotencyKey: razorpayRefundIdempotencyKey(
        payment.providerPaymentId,
        input.idempotencyKey,
      ),
      supersedesRefundId: null,
      status: "created",
      amountPaise,
      reason: input.reason,
      restockRequested: input.restock,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    if (!claimedRefund) {
      const refundClaim = await this.repository.claimRefund({
        paymentId: payment.id,
        refund,
        ...(input.returnId ? { returnId: input.returnId } : {}),
        amountPaise,
        expectedRefundedPaise: payment.refundedPaise,
        auditLog: this.financialAudit(input.audit, "initiated", claimNow, {
          orderId: order.id,
          paymentId: payment.id,
          refundId: refund.id,
          returnId: input.returnId ?? null,
          amountPaise,
          restockRequested: input.restock,
          providerStatus: "not_requested",
        }),
        now: claimNow,
      });
      if (refundClaim === "conflict") {
        await this.repository.deleteIdempotency(scope, input.idempotencyKey);
        throw new DomainError(
          409,
          "REFUND_BALANCE_CONFLICT",
          "Refundable balance changed or is reserved by another refund",
        );
      }
      if (refundClaim === "existing") {
        const existing = (await this.repository.listRefunds(payment.id)).find((item) => item.id === provisionalId);
        if (!existing) throw new DomainError(409, "REQUEST_IN_PROGRESS", "Refund is still processing");
        return { refund: existing, payment, replayed: true };
      }
    }
    let providerCompleted = false;
    try {
      const providerRefund = await this.paymentProvider.refund({
        paymentId: payment.providerPaymentId,
        amountPaise,
        reason: input.reason,
        idempotencyKey: input.idempotencyKey,
      });
      providerCompleted = true;
      if (
        !/^rfnd_[A-Za-z0-9]+$/u.test(providerRefund.id) ||
        providerRefund.paymentId !== payment.providerPaymentId ||
        providerRefund.amountPaise !== amountPaise
      ) {
        refund = {
          ...refund,
          providerRefundId: /^rfnd_[A-Za-z0-9]+$/u.test(providerRefund.id)
            ? providerRefund.id
            : null,
          status: "pending",
          updatedAt: this.now().toISOString(),
        };
        const finalizationNow = this.now();
        await this.repository.finalizeRefund({
          payment,
          refund,
          providerStatus: "pending",
          order,
          auditLog: this.financialAudit(
            input.audit,
            "provider_response_mismatch",
            finalizationNow,
            {
              orderId: order.id,
              paymentId: payment.id,
              refundId: refund.id,
              returnId: input.returnId ?? null,
              amountPaise,
              providerStatus: "pending",
              providerRefundId: refund.providerRefundId,
              reconciliationRequired: true,
            },
          ),
          staleAuditLog: this.financialAudit(
            input.audit,
            "stale_provider_result_ignored",
            finalizationNow,
            {
              orderId: order.id,
              paymentId: payment.id,
              refundId: refund.id,
              returnId: input.returnId ?? null,
              attemptedProviderStatus: "pending",
              preservedProviderStatus: "processed",
            },
          ),
          outbox: null,
          reconciliationOutbox: this.outbox.prepare(
            "refund.reconciliation_required",
            this.config.adminBootstrapEmail,
            {
              orderNumber: order.publicId,
              providerRefundId: providerRefund.id,
              expectedPaymentId: payment.providerPaymentId,
              returnedPaymentId: providerRefund.paymentId,
              expectedAmountPaise: amountPaise,
              returnedAmountPaise: providerRefund.amountPaise,
            },
          ),
          webhook: null,
          now: finalizationNow,
        });
        throw new DomainError(
          502,
          "REFUND_RECONCILIATION_REQUIRED",
          "Razorpay created a refund with mismatched payment or amount data",
          { providerRefundId: providerRefund.id },
        );
      }
      refund = {
        ...refund,
        providerRefundId: providerRefund.id,
        status: providerRefund.status,
        updatedAt: this.now().toISOString(),
      };
      const nextPayment: Payment = structuredClone(payment);
      const nextOrder: Order = structuredClone(order);
      let outbox = null;
      if (providerRefund.status === "processed") {
        nextPayment.refundedPaise += amountPaise;
        nextPayment.status =
          nextPayment.refundedPaise === nextPayment.amountPaise ? "refunded" : "partially_refunded";
        nextPayment.updatedAt = this.now().toISOString();
        nextOrder.paymentStatus = nextPayment.status;
        nextOrder.updatedAt = this.now().toISOString();
        if (input.restock) {
          nextOrder.orderStatus = "cancelled";
          nextOrder.fulfillmentStatus = "cancelled";
        }
        nextOrder.statusHistory.push(this.statusEvent(nextOrder, `Refund processed: ${amountPaise} paise`));
        outbox = this.outbox.prepare("payment.refunded", order.customerEmail, {
          orderNumber: order.publicId,
          amountPaise,
          restockRequested: input.restock,
        });
      }
      const finalizationNow = this.now();
      await this.repository.finalizeRefund({
        payment: nextPayment,
        refund,
        providerStatus: providerRefund.status,
        order: nextOrder,
        auditLog: this.financialAudit(
          input.audit,
          `provider_${providerRefund.status}`,
          finalizationNow,
          {
            orderId: order.id,
            paymentId: payment.id,
            refundId: refund.id,
            returnId: input.returnId ?? null,
            amountPaise,
            providerStatus: providerRefund.status,
            providerRefundId: providerRefund.id,
            restockRequested: input.restock,
          },
        ),
        staleAuditLog: this.financialAudit(
          input.audit,
          "stale_provider_result_ignored",
          finalizationNow,
          {
            orderId: order.id,
            paymentId: payment.id,
            refundId: refund.id,
            returnId: input.returnId ?? null,
            attemptedProviderStatus: providerRefund.status,
            preservedProviderStatus: "processed",
          },
        ),
        outbox,
        reconciliationOutbox:
          providerRefund.status === "processed" && input.restock
            ? this.outbox.prepare(
                "refund.reconciliation_required",
                this.config.adminBootstrapEmail,
                {
                  orderNumber: order.publicId,
                  providerRefundId: refund.providerRefundId,
                  reason: "refund_processed_after_fulfilment_advanced",
                },
              )
            : null,
        webhook: null,
        now: finalizationNow,
      });
      return {
        refund: (await this.repository.listRefunds(payment.id)).find((item) => item.id === refund.id) ?? refund,
        payment: (await this.repository.getPaymentById(payment.id)) ?? nextPayment,
        replayed: resumed,
      };
    } catch (error) {
      if (providerCompleted) throw error;
      const providerStatus =
        error instanceof DomainError &&
        error.code === "PAYMENT_PROVIDER_ERROR" &&
        error.details &&
        typeof error.details === "object"
          ? Number((error.details as Record<string, unknown>).providerStatus)
          : Number.NaN;
      const definitivelyRejected =
        Number.isInteger(providerStatus) &&
        providerStatus >= 400 &&
        providerStatus < 500 &&
        ![408, 409, 425, 429].includes(providerStatus);
      if (!definitivelyRejected) {
        // A timeout, malformed success response, or retryable provider response may have
        // created the refund. Keep the durable claim and provider idempotency key so the
        // same request can safely resume instead of issuing an unrelated second refund.
        refund.updatedAt = this.now().toISOString();
        const finalizationNow = this.now();
        await this.repository.finalizeRefund({
          payment,
          refund,
          providerStatus: "created",
          order,
          auditLog: this.financialAudit(
            input.audit,
            "provider_outcome_indeterminate",
            finalizationNow,
            {
              orderId: order.id,
              paymentId: payment.id,
              refundId: refund.id,
              returnId: input.returnId ?? null,
              amountPaise,
              providerStatus: "created",
              providerRefundId: refund.providerRefundId,
              reconciliationRequired: true,
            },
          ),
          staleAuditLog: this.financialAudit(
            input.audit,
            "stale_provider_result_ignored",
            finalizationNow,
            {
              orderId: order.id,
              paymentId: payment.id,
              refundId: refund.id,
              returnId: input.returnId ?? null,
              attemptedProviderStatus: "created",
              preservedProviderStatus: "processed",
            },
          ),
          outbox: null,
          reconciliationOutbox: this.outbox.prepare(
            "refund.reconciliation_required",
            this.config.adminBootstrapEmail,
            {
              orderNumber: order.publicId,
              refundId: refund.id,
              providerRefundId: refund.providerRefundId,
              reason: "provider_refund_outcome_indeterminate",
              providerError:
                error instanceof DomainError ? error.code : error instanceof Error ? error.name : "unknown",
            },
          ),
          webhook: null,
          now: finalizationNow,
        });
        throw error;
      }
      refund.status = "failed";
      refund.updatedAt = this.now().toISOString();
      const finalizationNow = this.now();
      await this.repository.finalizeRefund({
        payment,
        refund,
        providerStatus: "failed",
        order,
        auditLog: this.financialAudit(input.audit, "provider_failed", finalizationNow, {
          orderId: order.id,
          paymentId: payment.id,
          refundId: refund.id,
          returnId: input.returnId ?? null,
          amountPaise,
          providerStatus: "failed",
          providerRefundId: refund.providerRefundId,
          restockRequested: input.restock,
        }),
        staleAuditLog: this.financialAudit(
          input.audit,
          "stale_provider_result_ignored",
          finalizationNow,
          {
            orderId: order.id,
            paymentId: payment.id,
            refundId: refund.id,
            returnId: input.returnId ?? null,
            attemptedProviderStatus: "failed",
            preservedProviderStatus: "processed",
          },
        ),
        outbox: null,
        reconciliationOutbox: null,
        webhook: null,
        now: finalizationNow,
      });
      await this.repository.deleteIdempotency(scope, input.idempotencyKey);
      throw error;
    }
  }

  async resolveRefund(refundId: string, audit?: FinancialAuditContext): Promise<{
    refund: Refund;
    payment: Payment;
    replayed: boolean;
  }> {
    const refund = await this.repository.getRefundById(refundId);
    if (!refund) throw new DomainError(404, "REFUND_NOT_FOUND", "Refund was not found");
    const payment = await this.repository.getPaymentById(refund.paymentId);
    if (!payment) throw new DomainError(404, "PAYMENT_NOT_FOUND", "Refund payment was not found");
    const order = await this.repository.getOrderById(payment.orderId);
    if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Refund order was not found");
    if (
      refund.status === "processed" ||
      (refund.status === "failed" && refund.providerRefundId === null)
    ) {
      return { refund, payment, replayed: true };
    }
    if (!payment.providerPaymentId || !refund.providerIdempotencyKey) {
      throw new DomainError(
        409,
        "REFUND_RESOLUTION_DATA_MISSING",
        "Refund does not have the durable provider data required for safe resolution",
      );
    }

    let providerCompleted = false;
    try {
      const providerRefund = await this.paymentProvider.resolveRefund({
        paymentId: payment.providerPaymentId,
        amountPaise: refund.amountPaise,
        reason: refund.reason,
        providerIdempotencyKey: refund.providerIdempotencyKey,
        providerRefundId: refund.providerRefundId,
      });
      providerCompleted = true;
      if (
        !/^rfnd_[A-Za-z0-9]+$/u.test(providerRefund.id) ||
        providerRefund.paymentId !== payment.providerPaymentId ||
        providerRefund.amountPaise !== refund.amountPaise
      ) {
        const now = this.now();
        await this.repository.finalizeRefund({
          payment,
          refund: {
            ...refund,
            providerRefundId: /^rfnd_[A-Za-z0-9]+$/u.test(providerRefund.id)
              ? providerRefund.id
              : refund.providerRefundId,
            status: "pending",
            updatedAt: now.toISOString(),
          },
          providerStatus: "pending",
          order,
          auditLog: this.financialAudit(audit, "provider_response_mismatch", now, {
            orderId: order.id,
            paymentId: payment.id,
            refundId: refund.id,
            amountPaise: refund.amountPaise,
            providerStatus: "pending",
            providerRefundId: providerRefund.id,
            reconciliationRequired: true,
          }),
          staleAuditLog: this.financialAudit(audit, "stale_provider_result_ignored", now, {
            orderId: order.id,
            paymentId: payment.id,
            refundId: refund.id,
            attemptedProviderStatus: "pending",
            preservedProviderStatus: "processed",
          }),
          outbox: null,
          reconciliationOutbox: this.outbox.prepare(
            "refund.reconciliation_required",
            this.config.adminBootstrapEmail,
            {
              orderNumber: order.publicId,
              refundId: refund.id,
              providerRefundId: providerRefund.id,
              reason: "provider_refund_resolution_mismatch",
              expectedPaymentId: payment.providerPaymentId,
              returnedPaymentId: providerRefund.paymentId,
              expectedAmountPaise: refund.amountPaise,
              returnedAmountPaise: providerRefund.amountPaise,
            },
          ),
          webhook: null,
          now,
        });
        throw new DomainError(
          502,
          "REFUND_RECONCILIATION_REQUIRED",
          "Resolved provider refund does not match its durable claim",
          { providerRefundId: providerRefund.id },
        );
      }

      const now = this.now();
      const nextRefund: Refund = {
        ...refund,
        providerRefundId: providerRefund.id,
        status: providerRefund.status,
        updatedAt: now.toISOString(),
      };
      const nextPayment: Payment = structuredClone(payment);
      const nextOrder: Order = structuredClone(order);
      let outbox = null;
      const replacementRefund = await this.repository.getRefundReplacement(refund.id);
      const supersededLateProcessed =
        providerRefund.status === "processed" && replacementRefund !== null;
      const aggregateOverflow =
        providerRefund.status === "processed" &&
        payment.refundedPaise + refund.amountPaise > payment.amountPaise;
      if (providerRefund.status === "processed") {
        nextPayment.refundedPaise = Math.min(
          nextPayment.amountPaise,
          nextPayment.refundedPaise + refund.amountPaise,
        );
        nextPayment.status =
          nextPayment.refundedPaise === nextPayment.amountPaise
            ? "refunded"
            : "partially_refunded";
        nextPayment.updatedAt = now.toISOString();
        nextOrder.paymentStatus = nextPayment.status;
        nextOrder.updatedAt = now.toISOString();
        nextOrder.statusHistory.push(
          this.statusEvent(
            nextOrder,
            supersededLateProcessed
              ? "Superseded refund resolved as processed; provider reconciliation required"
              : aggregateOverflow
                ? "Refund resolved after replacement; provider reconciliation required"
                : `Refund resolved with provider: ${refund.amountPaise} paise`,
          ),
        );
        if (!aggregateOverflow && !supersededLateProcessed) {
          outbox = this.outbox.prepare("payment.refunded", order.customerEmail, {
            orderNumber: order.publicId,
            amountPaise: refund.amountPaise,
            restockRequested: refund.restockRequested,
          });
        }
      }
      await this.repository.finalizeRefund({
        payment: nextPayment,
        refund: nextRefund,
        providerStatus: providerRefund.status,
        order: nextOrder,
        auditLog: this.financialAudit(audit, `provider_${providerRefund.status}`, now, {
          orderId: order.id,
          paymentId: payment.id,
          refundId: refund.id,
          amountPaise: refund.amountPaise,
          providerStatus: providerRefund.status,
          providerRefundId: providerRefund.id,
          supersededLateProcessed,
          aggregateOverflow,
        }),
        staleAuditLog: this.financialAudit(audit, "stale_provider_result_ignored", now, {
          orderId: order.id,
          paymentId: payment.id,
          refundId: refund.id,
          attemptedProviderStatus: providerRefund.status,
          preservedProviderStatus: "processed",
        }),
        outbox,
        reconciliationOutbox:
          providerRefund.status === "processed" &&
          (refund.restockRequested || aggregateOverflow || supersededLateProcessed)
            ? this.outbox.prepare(
                "refund.reconciliation_required",
                this.config.adminBootstrapEmail,
                {
                  orderNumber: order.publicId,
                  refundId: refund.id,
                  providerRefundId: providerRefund.id,
                  reason: supersededLateProcessed
                    ? "late_refund_processed_after_replacement"
                    : aggregateOverflow
                      ? "late_refund_processed_after_replacement"
                      : "refund_processed_after_fulfilment_advanced",
                  aggregateOverflow,
                  supersededByRefundId: replacementRefund?.id ?? null,
                  cappedRefundedPaise: nextPayment.refundedPaise,
                },
              )
            : null,
        webhook: null,
        now,
      });
      return {
        refund: (await this.repository.getRefundById(refund.id)) ?? nextRefund,
        payment: (await this.repository.getPaymentById(payment.id)) ?? nextPayment,
        replayed: false,
      };
    } catch (error) {
      if (providerCompleted) throw error;
      const now = this.now();
      await this.repository.finalizeRefund({
        payment,
        refund: { ...refund, updatedAt: now.toISOString() },
        providerStatus: refund.status,
        order,
        auditLog: this.financialAudit(audit, "provider_outcome_indeterminate", now, {
          orderId: order.id,
          paymentId: payment.id,
          refundId: refund.id,
          amountPaise: refund.amountPaise,
          providerStatus: refund.status,
          providerRefundId: refund.providerRefundId,
          reconciliationRequired: true,
        }),
        staleAuditLog: this.financialAudit(audit, "stale_provider_result_ignored", now, {
          orderId: order.id,
          paymentId: payment.id,
          refundId: refund.id,
          attemptedProviderStatus: refund.status,
          preservedProviderStatus: "processed",
        }),
        outbox: null,
        reconciliationOutbox: this.outbox.prepare(
          "refund.reconciliation_required",
          this.config.adminBootstrapEmail,
          {
            orderNumber: order.publicId,
            refundId: refund.id,
            providerRefundId: refund.providerRefundId,
            reason: "provider_refund_resolution_still_indeterminate",
            providerError:
              error instanceof DomainError
                ? error.code
                : error instanceof Error
                  ? error.name
                  : "unknown",
          },
        ),
        webhook: null,
        now,
      });
      throw error;
    }
  }

  async refundReturn(
    returnId: string,
    idempotencyKey: string,
    audit?: FinancialAuditContext,
  ): Promise<{
    return: ReturnRequest;
    refund: Refund;
    payment: Payment;
    replayed: boolean;
  }> {
    const returnRequest = await this.repository.getReturnById(returnId);
    if (!returnRequest) {
      throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
    }
    const payment = await this.repository.getPaymentByOrderId(returnRequest.orderId);
    if (!payment) {
      throw new DomainError(
        409,
        "PAYMENT_NOT_REFUNDABLE",
        "Return order has no captured refundable payment",
      );
    }
    if (returnRequest.status === "refunded") {
      const existingRefund = returnRequest.refundId
        ? (await this.repository.listRefunds(payment.id)).find(
            (refund) => refund.id === returnRequest.refundId,
          )
        : null;
      if (!existingRefund || existingRefund.status !== "processed") {
        throw new DomainError(
          409,
          "RETURN_REFUND_RECONCILIATION_REQUIRED",
          "Return is marked refunded without a processed provider refund",
        );
      }
      const replayClaim = await this.repository.getIdempotency(
        `refund:${payment.id}`,
        idempotencyKey,
        this.now(),
      );
      if (!replayClaim || replayClaim.resourceId !== existingRefund.id) {
        throw new DomainError(
          409,
          "RETURN_ALREADY_REFUNDED",
          "Return has already been refunded with a different request key",
        );
      }
      return {
        return: returnRequest,
        refund: existingRefund,
        payment,
        replayed: true,
      };
    }
    if (!["inspected", "refund_pending"].includes(returnRequest.status)) {
      throw new DomainError(
        409,
        "RETURN_QC_REQUIRED",
        "Return must be received and inspected before a refund can start",
      );
    }
    const amountPaise = returnRequest.items
      .filter((item) => item.resolution === "refund" && item.acceptedQuantity > 0)
      .reduce((sum, item) => sum + item.refundAmountPaise, 0);
    if (amountPaise <= 0) {
      throw new DomainError(
        409,
        "RETURN_NOT_REFUNDABLE",
        "Inspection did not approve any refundable quantity",
      );
    }
    const result = await this.refundOrder({
      orderId: returnRequest.orderId,
      amountPaise,
      reason: `Return ${returnRequest.returnNumber} after QC`,
      idempotencyKey,
      restock: false,
      returnId: returnRequest.id,
      audit,
    });
    const updatedReturn = await this.repository.getReturnById(returnRequest.id);
    if (!updatedReturn) {
      throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
    }
    return { return: updatedReturn, ...result };
  }

  async confirmManualReturnPayout(input: {
    returnId: string;
    payoutReference: string;
    idempotencyKey: string;
    note: string | null;
    audit?: FinancialAuditContext;
  }): Promise<{ return: ReturnRequest; amountPaise: number; replayed: boolean }> {
    const returnRequest = await this.repository.getReturnById(input.returnId);
    if (!returnRequest) {
      throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
    }
    const order = await this.repository.getOrderById(returnRequest.orderId);
    if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Return order was not found");
    if (order.paymentMethod !== "cod") {
      throw new DomainError(
        409,
        "MANUAL_PAYOUT_NOT_ALLOWED",
        "Prepaid returns must use their payment provider refund workflow",
      );
    }
    const payoutNow = this.now();
    const amountPaise = returnRequest.items
      .filter((item) => item.resolution === "refund" && item.acceptedQuantity > 0)
      .reduce((sum, item) => sum + item.refundAmountPaise, 0);
    return this.repository.confirmManualReturnPayout({
      returnId: returnRequest.id,
      payoutReference: input.payoutReference,
      idempotencyKeyHash: hashRequest({
        scope: `return-manual-payout:${returnRequest.id}`,
        key: input.idempotencyKey,
      }),
      adminNote: input.note,
      auditLog: this.financialAudit(input.audit, "confirmed", payoutNow, {
        orderId: order.id,
        returnId: returnRequest.id,
        amountPaise,
        payoutReference: input.payoutReference,
        payoutMethod: "manual",
      }),
      outbox: this.outbox.prepare("return.refunded", order.customerEmail, {
        orderNumber: order.publicId,
        returnId: returnRequest.id,
        returnNumber: returnRequest.returnNumber,
        payoutMethod: "manual",
        payoutReference: input.payoutReference,
      }),
      now: payoutNow,
    });
  }

  async createShipment(orderId: string, reverse = false, returnId?: string): Promise<Shipment> {
    if (!this.config.shipmentCreationEnabled) {
      throw new DomainError(503, "SHIPMENT_CREATION_DISABLED", "Shipment creation is temporarily disabled");
    }
    const order = await this.repository.getOrderById(orderId);
    if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Order was not found");
    const returnRequest = reverse && returnId ? await this.repository.getReturnById(returnId) : null;
    if (reverse) {
      if (
        !returnId ||
        !returnRequest ||
        returnRequest.orderId !== orderId ||
        !["approved", "pickup_scheduled", "in_transit"].includes(returnRequest.status)
      ) {
        throw new DomainError(
          409,
          "RETURN_NOT_READY_TO_SHIP",
          "Reverse shipment requires the approved return request id",
        );
      }
    }
    const direction = reverse ? "reverse" : "outbound";
    const existingShipment = await this.repository.getShipmentByOrderId(orderId, direction);
    if (existingShipment) {
      if (returnRequest?.shipmentId && returnRequest.shipmentId !== existingShipment.id) {
        throw new DomainError(409, "RETURN_SHIPMENT_CONFLICT", "Return is bound to another reverse shipment");
      }
      return existingShipment;
    }
    const orderPayment = await this.repository.getPaymentByOrderId(orderId);
    if (orderPayment) {
      const unsettledRefund = (await this.repository.listRefunds(orderPayment.id)).some(
        (refund) => refund.status === "created" || refund.status === "pending",
      );
      if (unsettledRefund) {
        throw new DomainError(409, "REFUND_IN_PROGRESS", "Shipment is blocked while a refund is pending");
      }
    }
    if (reverse) {
      if (!["delivered", "return_requested", "return_in_transit"].includes(order.fulfillmentStatus)) {
        throw new DomainError(
          409,
          "RETURN_NOT_READY_TO_SHIP",
          "Reverse shipment requires a delivered order or an approved return request",
        );
      }
    } else {
      if (
        order.orderStatus !== "confirmed" ||
        !["captured", "partially_refunded", "not_required"].includes(order.paymentStatus)
      ) {
        throw new DomainError(409, "ORDER_NOT_READY_TO_SHIP", "Payment or COD confirmation is incomplete");
      }
      if (["cancelled", "shipped", "delivered", "returned", "rto"].includes(order.fulfillmentStatus)) {
        throw new DomainError(409, "ORDER_NOT_READY_TO_SHIP", "Order is in a terminal fulfilment state");
      }
    }
    const claimId = this.repository.nextId(reverse ? "reverse_claim" : "shipment_claim");
    const claim = await this.repository.claimShipmentCreation({
      orderId,
      reverse,
      ...(returnId ? { returnId } : {}),
      claimId,
      now: this.now(),
    });
    if (claim === "existing") {
      const existing = await this.repository.getShipmentByOrderId(orderId, direction);
      if (existing) return existing;
      throw new DomainError(409, "SHIPMENT_CREATION_IN_PROGRESS", "Shipment creation is already in progress");
    }
    const providerContext = {
      claimId,
      idempotencyKey: `sunaar_${direction}_${hashRequest({
        orderId,
        direction,
        ...(returnId ? { returnId } : {}),
      }).slice(0, 40)}`,
    };
    const created = validateCreatedShipment(
      reverse
        ? await this.shippingProvider.createReverseShipment(order, providerContext)
        : await this.shippingProvider.createShipment(order, providerContext),
    );
    const now = this.now().toISOString();
    const shipment: Shipment = {
      id: claimId,
      orderId,
      provider: "shiprocket",
      providerShipmentId: created.providerShipmentId,
      awb: created.awb,
      courier: created.courier,
      labelUrl: created.labelUrl,
      pickupScheduled: false,
      reverse,
      status: reverse ? "return_created" : "created",
      events: [],
      createdAt: now,
      updatedAt: now,
    };
    if (reverse) {
      order.fulfillmentStatus = "return_in_transit";
    } else {
      order.orderStatus = "processing";
      order.fulfillmentStatus = "picking";
    }
    order.updatedAt = now;
    order.statusHistory.push(this.statusEvent(order, reverse ? "Reverse shipment created" : "Shipment created"));
    await this.repository.finalizeShipment({
      shipment,
      order,
      outbox: null,
      claimId,
      webhook: null,
      now: this.now(),
    });
    return shipment;
  }

  async schedulePickup(shipmentId: string): Promise<Shipment> {
    const shipment = await this.repository.getShipmentById(shipmentId);
    if (!shipment) throw new DomainError(404, "SHIPMENT_NOT_FOUND", "Shipment was not found");
    await this.shippingProvider.schedulePickup(shipment.providerShipmentId);
    shipment.pickupScheduled = true;
    shipment.status = "pickup_scheduled";
    shipment.updatedAt = this.now().toISOString();
    await this.repository.saveShipment(shipment);
    return shipment;
  }

  async refreshTracking(shipmentId: string): Promise<Shipment> {
    const shipment = await this.repository.getShipmentById(shipmentId);
    if (!shipment) throw new DomainError(404, "SHIPMENT_NOT_FOUND", "Shipment was not found");
    const events = await this.shippingProvider.track(shipment.awb);
    shipment.events = events;
    shipment.status = events.at(-1)?.status ?? shipment.status;
    shipment.updatedAt = this.now().toISOString();
    const order = await this.repository.getOrderById(shipment.orderId);
    let outbox = null;
    if (order && shipment.status === "in_transit" && !shipment.reverse) {
      const wasShipped = order.fulfillmentStatus === "shipped";
      order.fulfillmentStatus = "shipped";
      order.updatedAt = this.now().toISOString();
      order.statusHistory.push(this.statusEvent(order, "Shipment is in transit"));
      if (!wasShipped) {
        outbox = this.outbox.prepare("order.shipped", order.customerEmail, {
          orderNumber: order.publicId,
          awb: shipment.awb,
        });
      }
    }
    if (order) {
      await this.repository.finalizeShipment({
        shipment,
        order,
        outbox,
        claimId: null,
        webhook: null,
        now: this.now(),
      });
    } else {
      await this.repository.saveShipment(shipment);
    }
    return shipment;
  }

  async expireReservations(): Promise<string[]> {
    return this.repository.expireReservations(this.now());
  }

  async updateProduct(
    productId: string,
    patch: Omit<UpdateProductRequest, "status"> & { status?: ProductStatus },
  ) {
    const product = await this.repository.getProductById(productId);
    if (!product) throw new DomainError(404, "PRODUCT_NOT_FOUND", "Product was not found");
    if (patch.name !== undefined) product.name = patch.name;
    if (patch.description !== undefined) product.description = patch.description;
    if (patch.collectionSlugs !== undefined) product.collectionSlugs = [...new Set(patch.collectionSlugs)];
    if (patch.occasions !== undefined) product.occasions = [...new Set(patch.occasions)];
    product.specifications = {
      ...product.specifications,
      ...(patch.productType !== undefined ? { productType: patch.productType } : {}),
      ...(patch.metal !== undefined ? { metal: patch.metal } : {}),
      ...(patch.purity !== undefined ? { purity: patch.purity } : {}),
      ...(patch.stoneType !== undefined ? { stoneType: patch.stoneType } : {}),
      ...(patch.grossWeightGrams !== undefined
        ? { grossWeightGrams: patch.grossWeightGrams }
        : {}),
      ...(patch.netMetalWeightGrams !== undefined
        ? { netMetalWeightGrams: patch.netMetalWeightGrams }
        : {}),
      ...(patch.stoneCarat !== undefined ? { stoneCarat: patch.stoneCarat } : {}),
      ...(patch.certificationStatus !== undefined
        ? { certificationStatus: patch.certificationStatus }
        : {}),
      ...(patch.specificationStatus !== undefined
        ? { specificationStatus: patch.specificationStatus }
        : {}),
    };
    if (
      patch.status !== "active" &&
      product.specifications.netMetalWeightGrams > product.specifications.grossWeightGrams
    ) {
      throw new DomainError(
        400,
        "INVALID_JEWELLERY_WEIGHT",
        "Net metal weight cannot exceed gross weight",
      );
    }
    if (patch.commerceMode !== undefined) product.commerceMode = patch.commerceMode;
    if (patch.careInstructions !== undefined) product.careInstructions = patch.careInstructions;
    if (patch.badge !== undefined) {
      product.badge = patch.badge === "new"
        ? "New"
        : patch.badge === "bestseller"
          ? "Bestseller"
          : patch.badge === "limited"
            ? "Limited"
            : null;
    }
    const updatedAt = this.now().toISOString();
    if (patch.status === "active") {
      this.assertProductReadyForPublication(product);
      if (product.status !== "active" || !product.publishedAt) {
        product.publishedAt = updatedAt;
      }
    }
    if (patch.status !== undefined) product.status = patch.status;
    if (product.status === "active") this.assertProductReadyForPublication(product);
    product.updatedAt = updatedAt;
    await this.repository.saveProduct(product);
    return product;
  }

  async createProduct(
    input: VerifiedAdminCreateProductRequest,
    actor: { adminUserId: string; requestId: string; idempotencyKey: string },
  ) {
    const timestamp = this.now();
    const createdAt = timestamp.toISOString();
    const productId = this.repository.nextId("product");
    const sortedMedia = [...input.media].sort((left, right) => left.position - right.position);
    const openingStock: Record<string, number> = {};
    const variants = input.variants.map((variant) => {
      const variantId = this.repository.nextId("variant");
      openingStock[variantId] = variant.openingStock;
      return {
        id: variantId,
        productId,
        sku: variant.sku,
        size: variant.size,
        optionValues: variant.optionValues,
        optionSignature: optionSignatureFor(variant.optionValues),
        pricePaise: variant.pricePaise,
        compareAtPaise: null,
        active: variant.active,
      };
    });
    const product: Product = {
      id: productId,
      slug: input.slug,
      name: input.name,
      category: input.categorySlug,
      categoryLabel: input.categoryName,
      description: input.description,
      specifications: {
        productType: input.productType,
        metal: input.metal,
        purity: input.purity,
        stoneType: input.stoneType,
        grossWeightGrams: input.grossWeightGrams,
        netMetalWeightGrams: input.netMetalWeightGrams,
        stoneCarat: input.stoneCarat,
        certificationStatus: input.certificationStatus,
        specificationStatus: input.specificationStatus,
      },
      commerceMode: input.commerceMode,
      careInstructions: input.careInstructions,
      image: sortedMedia[0]!.url,
      alternateImage: sortedMedia[1]?.url ?? null,
      media: sortedMedia,
      badge:
        input.badge === "new"
          ? "New"
          : input.badge === "bestseller"
            ? "Bestseller"
            : input.badge === "limited"
              ? "Limited"
              : null,
      occasions: input.occasions,
      tags: [...new Set(input.tags)],
      collectionSlugs: [...new Set(input.collectionSlugs)],
      status: "draft",
      variants,
      publishedAt: null,
      createdAt,
      updatedAt: createdAt,
    };
    const creation = await this.repository.createProductWithOpeningStock({
      product,
      openingStock,
      actorId: actor.adminUserId,
      auditLog: {
        id: this.repository.nextId("audit"),
        actorId: actor.adminUserId,
        action: "product.create",
        resourceType: "product",
        resourceId: productId,
        requestId: actor.requestId,
        metadata: {
          slug: product.slug,
          status: "draft",
          variantCount: variants.length,
          mediaCount: sortedMedia.length,
          openingStock: Object.values(openingStock).reduce((total, stock) => total + stock, 0),
        },
        createdAt,
      },
      idempotency: {
        scope: `admin-product-create:${actor.adminUserId}`,
        key: actor.idempotencyKey,
        requestHash: hashRequest(input),
        resourceId: productId,
        createdAt,
      },
      now: timestamp,
    });
    return {
      product: await this.getAdminProduct(creation.productId),
      replayed: creation.replayed,
    };
  }

  async getAdminProduct(productId: string) {
    const product = await this.repository.getProductById(productId);
    if (!product) throw new DomainError(404, "PRODUCT_NOT_FOUND", "Product was not found");
    return this.presentProduct(product);
  }

  async audit(input: Omit<AuditLog, "id" | "createdAt">): Promise<void> {
    await this.repository.saveAuditLog({
      ...input,
      id: this.repository.nextId("audit"),
      createdAt: this.now().toISOString(),
    });
  }
}
