import {
  DomainError,
  type AdminLoginChallenge,
  type AdminSession,
  type AdminUser,
  type AuditLog,
  type Cart,
  type CheckoutQuote,
  type Collection,
  type GuestSession,
  type IdempotencyRecord,
  type InventoryMovement,
  type InventoryRecord,
  type InventoryReservation,
  type Order,
  type OutboxMessage,
  type Payment,
  type Product,
  type Refund,
  type ReturnRequest,
  type Shipment,
  type WebhookEvent,
  type Wishlist,
} from "./domain.js";
import type {
  CleanupResult,
  CommerceRepository,
  CreateProductWithOpeningStockInput,
} from "./repository.js";
import { sha256 } from "./security.js";
import {
  seedCatalogCollections as seedCollections,
  seedCatalogProducts as seedProducts,
  seedCatalogStock as seedStock,
} from "./seed-catalog.js";

const clone = <T>(value: T): T => structuredClone(value);
const IDEMPOTENCY_TTL_MS = 7 * 24 * 60 * 60_000;
const REFUND_IDEMPOTENCY_TTL_MS = 30 * 24 * 60 * 60_000;

export class InMemoryCommerceRepository implements CommerceRepository {
  readonly driver = "memory" as const;
  private sequence = 0;
  private orderSequence = 0;
  private readonly products = new Map<string, Product>();
  private readonly collections = new Map<string, Collection>();
  private readonly inventory = new Map<string, InventoryRecord>();
  private readonly movements = new Map<string, InventoryMovement>();
  private readonly reservations = new Map<string, InventoryReservation>();
  private readonly guestSessions = new Map<string, GuestSession>();
  private readonly guestSessionTokens = new Map<string, string>();
  private readonly carts = new Map<string, Cart>();
  private readonly wishlists = new Map<string, Wishlist>();
  private readonly quotes = new Map<string, CheckoutQuote>();
  private readonly idempotency = new Map<string, IdempotencyRecord>();
  private readonly orders = new Map<string, Order>();
  private readonly payments = new Map<string, Payment>();
  private readonly refunds = new Map<string, Refund>();
  private readonly refundedQuantities = new Map<string, number>();
  private readonly returnRequests = new Map<
    string,
    ReturnRequest & {
      sessionId: string;
      fingerprint: string;
      manualPayoutIdempotencyHash: string | null;
    }
  >();
  private returnSequence = 0;
  private readonly shipments = new Map<string, Shipment>();
  private readonly shipmentClaims = new Map<string, { claimId: string; createdAt: string }>();
  private readonly admins = new Map<string, AdminUser>();
  private readonly loginChallenges = new Map<string, AdminLoginChallenge>();
  private readonly adminSessions = new Map<string, AdminSession>();
  private readonly adminSessionTokens = new Map<string, string>();
  private readonly auditLogs = new Map<string, AuditLog>();
  private readonly webhookEvents = new Map<string, WebhookEvent>();
  private readonly webhookClaimedAt = new Map<string, string>();
  private readonly outbox = new Map<string, OutboxMessage>();
  private readonly outboxLeaseOwners = new Map<string, string>();

  constructor() {
    for (const item of seedProducts) this.products.set(item.id, clone(item));
    for (const item of seedCollections) this.collections.set(item.id, clone(item));
    for (const [variantId, onHand] of Object.entries(seedStock)) {
      this.inventory.set(variantId, {
        variantId,
        onHand,
        reserved: 0,
        version: 1,
        updatedAt: "2026-08-01T00:00:00.000Z",
      });
    }
  }

  async ping(): Promise<void> {}

  async close(): Promise<void> {}

  nextId(prefix: string): string {
    this.sequence += 1;
    void prefix;
    return `00000000-0000-4000-8000-${this.sequence.toString(16).padStart(12, "0")}`;
  }

  nextOrderNumber(now: Date): string {
    this.orderSequence += 1;
    return `SUN-${now.getUTCFullYear()}-${this.orderSequence.toString().padStart(6, "0")}`;
  }

  async listProducts(includeInactive = false): Promise<Product[]> {
    return [...this.products.values()]
      .filter((item) => includeInactive || item.status === "active")
      .map(clone);
  }

  async getProductById(id: string): Promise<Product | null> {
    const product = this.products.get(id);
    return product ? clone(product) : null;
  }

  async getProductBySlug(slug: string): Promise<Product | null> {
    const product = [...this.products.values()].find((item) => item.slug === slug);
    return product ? clone(product) : null;
  }

  private assertActiveCollections(collectionSlugs: readonly string[]): void {
    const missing = [...new Set(collectionSlugs)].filter((slug) => {
      const collection = [...this.collections.values()].find((item) => item.slug === slug);
      return !collection?.active;
    });
    if (missing.length > 0) {
      throw new DomainError(
        400,
        "COLLECTION_NOT_FOUND",
        "Every product collection must already exist and be active",
        { collectionSlugs: missing },
      );
    }
  }

  private assertMediaAvailable(product: Product): void {
    const storageKeys = (product.media ?? []).map((media) => media.storageKey);
    if (new Set(storageKeys).size !== storageKeys.length) {
      throw new DomainError(
        409,
        "MEDIA_ALREADY_ATTACHED",
        "An uploaded image cannot be attached more than once",
      );
    }
    const existingKeys = new Set(
      [...this.products.values()]
        .filter((item) => item.id !== product.id)
        .flatMap((item) => (item.media ?? []).map((media) => media.storageKey)),
    );
    const conflict = storageKeys.find((storageKey) => existingKeys.has(storageKey));
    if (conflict) {
      throw new DomainError(
        409,
        "MEDIA_ALREADY_ATTACHED",
        "An uploaded image is already attached to another product",
        { storageKey: conflict },
      );
    }
  }

  async saveProduct(product: Product): Promise<void> {
    this.assertActiveCollections(product.collectionSlugs);
    this.assertMediaAvailable(product);
    this.products.set(product.id, clone(product));
  }

  private liveIdempotency(
    scope: string,
    key: string,
    now?: Date,
  ): IdempotencyRecord | null {
    const mapKey = `${scope}:${key}`;
    let record = this.idempotency.get(mapKey);
    const linkedRefund = record ? this.refunds.get(record.resourceId) : undefined;
    const currentTtl = linkedRefund ? REFUND_IDEMPOTENCY_TTL_MS : IDEMPOTENCY_TTL_MS;
    if (record && now && Date.parse(record.createdAt) <= now.getTime() - currentTtl) {
      if (linkedRefund && (linkedRefund.status === "created" || linkedRefund.status === "pending")) {
        record = { ...record, createdAt: now.toISOString() };
        this.idempotency.set(mapKey, record);
      } else {
        this.idempotency.delete(mapKey);
        return null;
      }
    }
    return record ? clone(record) : null;
  }

  async createProductWithOpeningStock(
    input: CreateProductWithOpeningStockInput,
  ): Promise<{ productId: string; replayed: boolean }> {
    // No await is allowed before this read and the final claim/product commit:
    // an async yield would let two requests observe the same key as absent.
    const existingClaim = this.liveIdempotency(
      input.idempotency.scope,
      input.idempotency.key,
      input.now,
    );
    if (existingClaim) {
      if (existingClaim.requestHash !== input.idempotency.requestHash) {
        throw new DomainError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "Idempotency key was reused with different product data",
        );
      }
      if (!this.products.has(existingClaim.resourceId)) {
        throw new DomainError(409, "REQUEST_IN_PROGRESS", "Product creation is still processing");
      }
      return { productId: existingClaim.resourceId, replayed: true };
    }
    if (input.idempotency.resourceId !== input.product.id) {
      throw new DomainError(500, "IDEMPOTENCY_RESOURCE_INVALID", "Product idempotency resource is invalid");
    }
    this.assertActiveCollections(input.product.collectionSlugs);
    if ([...this.products.values()].some((item) => item.slug === input.product.slug)) {
      throw new DomainError(409, "PRODUCT_SLUG_CONFLICT", "A product with this slug already exists");
    }
    const existingSkus = new Set(
      [...this.products.values()].flatMap((product) => product.variants.map((variant) => variant.sku)),
    );
    const submittedSkus = new Set<string>();
    const submittedOptions = new Set<string>();
    for (const variant of input.product.variants) {
      if (existingSkus.has(variant.sku) || submittedSkus.has(variant.sku)) {
        throw new DomainError(409, "SKU_CONFLICT", "A variant with this SKU already exists", {
          sku: variant.sku,
        });
      }
      submittedSkus.add(variant.sku);
      const option = variant.optionSignature;
      if (submittedOptions.has(option)) {
        throw new DomainError(
          409,
          "DUPLICATE_VARIANT_OPTION",
          "Jewellery option combinations must be unique",
        );
      }
      submittedOptions.add(option);
      const stock = input.openingStock[variant.id];
      if (stock === undefined || !Number.isInteger(stock) || stock < 0 || stock > 1_000_000) {
        throw new DomainError(400, "VALIDATION_ERROR", "Opening stock is invalid");
      }
    }
    this.assertMediaAvailable(input.product);

    const timestamp = input.now.toISOString();
    const inventoryRecords = input.product.variants.map((variant) => ({
      variantId: variant.id,
      onHand: input.openingStock[variant.id]!,
      reserved: 0,
      version: 1,
      updatedAt: timestamp,
    }));
    const movements = inventoryRecords
      .filter((item) => item.onHand > 0)
      .map((item) => ({
        id: this.nextId("move"),
        variantId: item.variantId,
        delta: item.onHand,
        reason: "initial_stock",
        reference: input.product.id,
        note: "Opening stock recorded during product onboarding",
        createdBy: input.actorId,
        createdAt: timestamp,
      }));

    this.products.set(input.product.id, clone(input.product));
    for (const item of inventoryRecords) this.inventory.set(item.variantId, clone(item));
    for (const movement of movements) this.movements.set(movement.id, clone(movement));
    this.auditLogs.set(input.auditLog.id, clone(input.auditLog));
    this.idempotency.set(
      `${input.idempotency.scope}:${input.idempotency.key}`,
      clone(input.idempotency),
    );
    return { productId: input.product.id, replayed: false };
  }

  async listCollections(): Promise<Collection[]> {
    return [...this.collections.values()].filter((item) => item.active).map(clone);
  }

  async getCollectionBySlug(slug: string): Promise<Collection | null> {
    const collection = [...this.collections.values()].find((item) => item.slug === slug);
    return collection ? clone(collection) : null;
  }

  async getInventory(variantId: string): Promise<InventoryRecord | null> {
    const item = this.inventory.get(variantId);
    return item ? clone(item) : null;
  }

  async listInventory(): Promise<InventoryRecord[]> {
    return [...this.inventory.values()].map(clone);
  }

  async adjustInventory(input: {
    variantId: string;
    delta: number;
    reason: string;
    reference: string | null;
    note: string | null;
    createdBy: string;
    expectedVersion?: number;
    auditLog?: AuditLog;
    now: Date;
  }): Promise<{ inventory: InventoryRecord; movement: InventoryMovement }> {
    const current = this.inventory.get(input.variantId);
    if (!current) throw new DomainError(404, "VARIANT_NOT_FOUND", "Variant inventory was not found");
    if (input.expectedVersion !== undefined && current.version !== input.expectedVersion) {
      throw new DomainError(409, "INVENTORY_VERSION_CONFLICT", "Inventory changed since it was loaded");
    }
    const nextOnHand = current.onHand + input.delta;
    if (nextOnHand < 0 || nextOnHand < current.reserved) {
      throw new DomainError(409, "NEGATIVE_STOCK_FORBIDDEN", "Adjustment would make stock unavailable for active reservations", {
        onHand: current.onHand,
        reserved: current.reserved,
        requestedDelta: input.delta,
      });
    }
    const now = input.now.toISOString();
    const next: InventoryRecord = {
      ...current,
      onHand: nextOnHand,
      version: current.version + 1,
      updatedAt: now,
    };
    const movement: InventoryMovement = {
      id: this.nextId("move"),
      variantId: input.variantId,
      delta: input.delta,
      reason: input.reason,
      reference: input.reference,
      note: input.note,
      createdBy: input.createdBy,
      createdAt: now,
    };
    this.inventory.set(input.variantId, next);
    this.movements.set(movement.id, movement);
    if (input.auditLog) this.auditLogs.set(input.auditLog.id, clone(input.auditLog));
    return { inventory: clone(next), movement: clone(movement) };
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
    for (const [variantId, quantity] of consolidated) {
      const stock = this.inventory.get(variantId);
      if (!stock || stock.onHand - stock.reserved < quantity) {
        throw new DomainError(409, "INSUFFICIENT_STOCK", "A selected size is no longer available", {
          variantId,
          requested: quantity,
          available: stock ? stock.onHand - stock.reserved : 0,
        });
      }
    }
    const now = input.now.toISOString();
    const reservations: InventoryReservation[] = [];
    for (const [variantId, quantity] of consolidated) {
      const stock = this.inventory.get(variantId)!;
      this.inventory.set(variantId, {
        ...stock,
        reserved: stock.reserved + quantity,
        version: stock.version + 1,
        updatedAt: now,
      });
      const reservation: InventoryReservation = {
        id: this.nextId("res"),
        orderId: input.orderId,
        variantId,
        quantity,
        status: "active",
        expiresAt: input.expiresAt.toISOString(),
        createdAt: now,
        updatedAt: now,
      };
      this.reservations.set(reservation.id, reservation);
      reservations.push(clone(reservation));
    }
    return reservations;
  }

  async createOrderWithReservations(input: {
    order: Order;
    lines: Array<{ variantId: string; quantity: number }>;
    expiresAt: Date;
    now: Date;
  }): Promise<void> {
    if (this.orders.has(input.order.id)) {
      throw new DomainError(409, "ORDER_ALREADY_EXISTS", "Order already exists");
    }
    const consolidated = new Map<string, number>();
    for (const line of input.lines) {
      consolidated.set(line.variantId, (consolidated.get(line.variantId) ?? 0) + line.quantity);
    }
    for (const [variantId, quantity] of consolidated) {
      const stock = this.inventory.get(variantId);
      if (!stock || stock.onHand - stock.reserved < quantity) {
        throw new DomainError(409, "INSUFFICIENT_STOCK", "A selected size is no longer available", {
          variantId,
          requested: quantity,
          available: stock ? stock.onHand - stock.reserved : 0,
        });
      }
    }
    const inventorySnapshot = new Map<string, InventoryRecord>();
    for (const variantId of consolidated.keys()) {
      inventorySnapshot.set(variantId, clone(this.inventory.get(variantId)!));
    }
    const createdReservationIds: string[] = [];
    try {
      const now = input.now.toISOString();
      for (const [variantId, quantity] of consolidated) {
        const stock = this.inventory.get(variantId)!;
        this.inventory.set(variantId, {
          ...stock,
          reserved: stock.reserved + quantity,
          version: stock.version + 1,
          updatedAt: now,
        });
        const reservation: InventoryReservation = {
          id: this.nextId("res"),
          orderId: input.order.id,
          variantId,
          quantity,
          status: "active",
          expiresAt: input.expiresAt.toISOString(),
          createdAt: now,
          updatedAt: now,
        };
        createdReservationIds.push(reservation.id);
        this.reservations.set(reservation.id, reservation);
      }
      this.orders.set(input.order.id, clone(input.order));
    } catch (error) {
      for (const [variantId, inventory] of inventorySnapshot) this.inventory.set(variantId, inventory);
      for (const id of createdReservationIds) this.reservations.delete(id);
      this.orders.delete(input.order.id);
      throw error;
    }
  }

  async commitReservations(orderId: string, nowDate: Date): Promise<void> {
    const active = [...this.reservations.values()].filter(
      (reservation) => reservation.orderId === orderId && reservation.status === "active",
    );
    if (active.length === 0) return;
    const now = nowDate.toISOString();
    for (const reservation of active) {
      const stock = this.inventory.get(reservation.variantId);
      if (!stock || stock.onHand < reservation.quantity || stock.reserved < reservation.quantity) {
        throw new DomainError(409, "INVENTORY_INVARIANT_VIOLATION", "Reserved stock cannot be committed");
      }
    }
    for (const reservation of active) {
      const stock = this.inventory.get(reservation.variantId)!;
      this.inventory.set(reservation.variantId, {
        ...stock,
        onHand: stock.onHand - reservation.quantity,
        reserved: stock.reserved - reservation.quantity,
        version: stock.version + 1,
        updatedAt: now,
      });
      this.reservations.set(reservation.id, {
        ...reservation,
        status: "committed",
        updatedAt: now,
      });
      const movement: InventoryMovement = {
        id: this.nextId("move"),
        variantId: reservation.variantId,
        delta: -reservation.quantity,
        reason: "order_committed",
        reference: orderId,
        note: null,
        createdBy: "system",
        createdAt: now,
      };
      this.movements.set(movement.id, movement);
    }
  }

  async releaseReservations(
    orderId: string,
    status: "released" | "expired",
    nowDate: Date,
  ): Promise<void> {
    const now = nowDate.toISOString();
    const active = [...this.reservations.values()].filter(
      (reservation) => reservation.orderId === orderId && reservation.status === "active",
    );
    for (const reservation of active) {
      const stock = this.inventory.get(reservation.variantId);
      if (stock) {
        this.inventory.set(reservation.variantId, {
          ...stock,
          reserved: Math.max(0, stock.reserved - reservation.quantity),
          version: stock.version + 1,
          updatedAt: now,
        });
      }
      this.reservations.set(reservation.id, { ...reservation, status, updatedAt: now });
    }
  }

  async expireReservations(now: Date): Promise<string[]> {
    const orderIds = new Set<string>();
    for (const reservation of this.reservations.values()) {
      if (reservation.status === "active" && Date.parse(reservation.expiresAt) <= now.getTime()) {
        orderIds.add(reservation.orderId);
      }
    }
    const expired: string[] = [];
    for (const orderId of orderIds) {
      const order = this.orders.get(orderId);
      const payment = [...this.payments.values()].find((item) => item.orderId === orderId);
      const terminal =
        (payment && ["captured", "partially_refunded", "refunded"].includes(payment.status)) ||
        (order && ["captured", "partially_refunded", "refunded"].includes(order.paymentStatus));
      if (terminal) continue;
      await this.releaseReservations(orderId, "expired", now);
      if (payment && ["pending", "authorized"].includes(payment.status)) {
        this.payments.set(payment.id, {
          ...payment,
          status: "failed",
          updatedAt: now.toISOString(),
        });
      }
      if (order && order.orderStatus === "payment_pending") {
        const cancelled: Order = {
          ...order,
          orderStatus: "cancelled",
          paymentStatus: "failed",
          fulfillmentStatus: "cancelled",
          updatedAt: now.toISOString(),
          statusHistory: [
            ...order.statusHistory,
            {
              id: this.nextId("status"),
              orderStatus: "cancelled",
              paymentStatus: "failed",
              fulfillmentStatus: "cancelled",
              note: "Payment reservation expired",
              createdAt: now.toISOString(),
            },
          ],
        };
        this.orders.set(order.id, cancelled);
      }
      expired.push(orderId);
    }
    return expired;
  }

  async listReservations(orderId?: string): Promise<InventoryReservation[]> {
    return [...this.reservations.values()]
      .filter((item) => !orderId || item.orderId === orderId)
      .map(clone);
  }

  async getGuestSessionByToken(token: string): Promise<GuestSession | null> {
    const id = this.guestSessionTokens.get(sha256(token));
    const session = id ? this.guestSessions.get(id) : undefined;
    return session ? clone(session) : null;
  }

  async saveGuestSession(session: GuestSession, token: string): Promise<void> {
    this.guestSessions.set(session.id, clone(session));
    this.guestSessionTokens.set(sha256(token), session.id);
  }

  async getCart(sessionId: string, now: Date): Promise<Cart> {
    const existing = this.carts.get(sessionId);
    if (existing) return clone(existing);
    const cart: Cart = {
      id: this.nextId("cart"),
      sessionId,
      version: 1,
      items: [],
      updatedAt: now.toISOString(),
    };
    this.carts.set(sessionId, cart);
    return clone(cart);
  }

  async saveCart(cart: Cart): Promise<void> {
    this.carts.set(cart.sessionId, clone(cart));
  }

  async saveCartIfVersion(cart: Cart, expectedVersion: number): Promise<boolean> {
    const current = this.carts.get(cart.sessionId);
    if (!current || current.version !== expectedVersion || cart.version !== expectedVersion + 1) {
      return false;
    }
    this.carts.set(cart.sessionId, clone(cart));
    return true;
  }

  async getWishlist(sessionId: string, now: Date): Promise<Wishlist> {
    const existing = this.wishlists.get(sessionId);
    if (existing) return clone(existing);
    const wishlist: Wishlist = {
      id: this.nextId("wish"),
      sessionId,
      version: 1,
      variantIds: [],
      updatedAt: now.toISOString(),
    };
    this.wishlists.set(sessionId, wishlist);
    return clone(wishlist);
  }

  async saveWishlist(wishlist: Wishlist): Promise<void> {
    this.wishlists.set(wishlist.sessionId, clone(wishlist));
  }

  async saveWishlistIfVersion(wishlist: Wishlist, expectedVersion: number): Promise<boolean> {
    const current = this.wishlists.get(wishlist.sessionId);
    if (!current || current.version !== expectedVersion || wishlist.version !== expectedVersion + 1) {
      return false;
    }
    this.wishlists.set(wishlist.sessionId, clone(wishlist));
    return true;
  }

  async saveQuote(quote: CheckoutQuote): Promise<void> {
    this.quotes.set(quote.id, clone(quote));
    this.quotes.set(quote.token, clone(quote));
  }

  async getQuote(idOrToken: string): Promise<CheckoutQuote | null> {
    const quote = this.quotes.get(idOrToken);
    return quote ? clone(quote) : null;
  }

  async claimIdempotency(record: IdempotencyRecord): Promise<"claimed" | "replay" | "conflict"> {
    const key = `${record.scope}:${record.key}`;
    let current = this.idempotency.get(key);
    const linkedRefund = current ? this.refunds.get(current.resourceId) : undefined;
    const currentTtl = linkedRefund ? REFUND_IDEMPOTENCY_TTL_MS : IDEMPOTENCY_TTL_MS;
    if (current && Date.parse(current.createdAt) <= Date.parse(record.createdAt) - currentTtl) {
      const liveRefund = linkedRefund;
      if (liveRefund && (liveRefund.status === "created" || liveRefund.status === "pending")) {
        current = { ...current, createdAt: record.createdAt };
        this.idempotency.set(key, current);
      } else {
        this.idempotency.delete(key);
        current = undefined;
      }
    }
    if (!current) {
      this.idempotency.set(key, clone(record));
      return "claimed";
    }
    return current.requestHash === record.requestHash ? "replay" : "conflict";
  }

  async getIdempotency(scope: string, key: string, now?: Date): Promise<IdempotencyRecord | null> {
    return this.liveIdempotency(scope, key, now);
  }

  async deleteIdempotency(scope: string, key: string): Promise<void> {
    this.idempotency.delete(`${scope}:${key}`);
  }

  async saveOrder(order: Order): Promise<void> {
    this.orders.set(order.id, clone(order));
  }

  async getOrderById(id: string): Promise<Order | null> {
    const order = this.orders.get(id);
    return order ? clone(order) : null;
  }

  async getOrderByPublicId(publicId: string): Promise<Order | null> {
    const order = [...this.orders.values()].find((item) => item.publicId === publicId);
    return order ? clone(order) : null;
  }

  async listOrders(): Promise<Order[]> {
    return [...this.orders.values()].map(clone);
  }

  async savePayment(payment: Payment): Promise<void> {
    const current = [...this.payments.values()].find((item) => item.orderId === payment.orderId);
    if (current) {
      if (current.id !== payment.id) return;
      const currentTerminal = ["captured", "partially_refunded", "refunded"].includes(
        current.status,
      );
      const incomingTerminal = ["captured", "partially_refunded", "refunded"].includes(
        payment.status,
      );
      if (currentTerminal && !incomingTerminal) return;
      if (
        (current.status === "authorized" || current.status === "failed") &&
        payment.status === "pending"
      ) {
        return;
      }
      payment = {
        ...payment,
        refundedPaise: Math.max(current.refundedPaise, payment.refundedPaise),
      };
    }
    this.payments.set(payment.id, clone(payment));
  }

  async createOrGetActivePayment(input: {
    payment: Payment;
    now: Date;
  }): Promise<{ payment: Payment; created: boolean }> {
    const order = this.orders.get(input.payment.orderId);
    const reservations = [...this.reservations.values()].filter(
      (reservation) => reservation.orderId === input.payment.orderId,
    );
    const payable =
      order?.paymentMethod === "razorpay" &&
      order.orderStatus === "payment_pending" &&
      ["pending", "authorized"].includes(order.paymentStatus) &&
      order.fulfillmentStatus === "reserved" &&
      reservations.length > 0 &&
      reservations.every(
        (reservation) =>
          reservation.status === "active" &&
          Date.parse(reservation.expiresAt) > input.now.getTime(),
      );
    if (!payable) {
      throw new DomainError(409, "ORDER_NOT_PAYABLE", "Order is no longer awaiting payment");
    }
    const existing = [...this.payments.values()].find((item) => item.orderId === input.payment.orderId);
    const staleCreation =
      existing?.status === "pending" &&
      existing.providerOrderId === null &&
      Date.parse(existing.updatedAt) <= input.now.getTime() - 2 * 60_000;
    if (existing?.status === "failed") {
      throw new DomainError(409, "PAYMENT_STATE_CONFLICT", "Failed payment cannot be restarted");
    }
    if (existing && !staleCreation) {
      return { payment: clone(existing), created: false };
    }
    if (existing) this.payments.delete(existing.id);
    this.payments.set(input.payment.id, clone(input.payment));
    return { payment: clone(input.payment), created: true };
  }

  async finalizePaymentOrderCreation(input: {
    paymentId: string;
    expectedUpdatedAt: string;
    providerOrderId: string;
    now: Date;
  }): Promise<{ payment: Payment; reservationExpiresAt: string }> {
    const current = this.payments.get(input.paymentId);
    if (!current) {
      throw new DomainError(409, "PAYMENT_CLAIM_LOST", "Payment creation claim is no longer owned");
    }
    const order = this.orders.get(current.orderId);
    const reservations = [...this.reservations.values()].filter(
      (reservation) => reservation.orderId === current.orderId,
    );
    const payable =
      order?.paymentMethod === "razorpay" &&
      order.orderStatus === "payment_pending" &&
      ["pending", "authorized"].includes(order.paymentStatus) &&
      order.fulfillmentStatus === "reserved" &&
      reservations.length > 0 &&
      reservations.every(
        (reservation) =>
          reservation.status === "active" &&
          Date.parse(reservation.expiresAt) > input.now.getTime(),
      );
    if (!payable || current.status === "failed") {
      throw new DomainError(409, "ORDER_NOT_PAYABLE", "Order is no longer awaiting payment");
    }
    if (current.providerOrderId && current.providerOrderId !== input.providerOrderId) {
      throw new DomainError(
        409,
        "PAYMENT_CLAIM_LOST",
        "A different Razorpay order is already attached",
      );
    }
    if (!current.providerOrderId) {
      if (current.status !== "pending" || current.updatedAt !== input.expectedUpdatedAt) {
        throw new DomainError(409, "PAYMENT_CLAIM_LOST", "Payment creation claim is no longer owned");
      }
      current.providerOrderId = input.providerOrderId;
      current.updatedAt = input.now.toISOString();
      this.payments.set(current.id, clone(current));
    }
    const reservationExpiresAt = reservations
      .map((reservation) => reservation.expiresAt)
      .sort((left, right) => Date.parse(left) - Date.parse(right))[0]!;
    return { payment: clone(current), reservationExpiresAt };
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
    const currentPayment = this.payments.get(input.payment.id);
    const currentOrder = this.orders.get(input.order.id);
    if (!currentPayment || !currentOrder) {
      throw new DomainError(404, "PAYMENT_NOT_FOUND", "Payment capture target was not found");
    }
    const webhookKey = `${input.webhook.provider}:${input.webhook.externalId}`;
    const webhook = this.webhookEvents.get(webhookKey);
    const reservations = [...this.reservations.values()].filter(
      (reservation) => reservation.orderId === input.order.id,
    );
    const currentCart = this.carts.get(input.cart.sessionId);
    if (!currentCart || currentCart.version !== input.cart.version) {
      throw new DomainError(409, "CART_CONFLICT", "Bag changed while payment was being captured");
    }
    const terminal = ["captured", "partially_refunded", "refunded"].includes(currentPayment.status);
    if (terminal && reservations.some((reservation) => reservation.status === "committed")) {
      if (webhook) {
        this.webhookEvents.set(webhookKey, {
          ...webhook,
          status: "processed",
          processedAt: input.now.toISOString(),
          lastError: null,
        });
      }
      return "already_applied";
    }
    if (terminal) {
      if (webhook) {
        this.webhookEvents.set(webhookKey, {
          ...webhook,
          status: "processed",
          processedAt: input.now.toISOString(),
          lastError: "Captured payment remains in reconciliation",
        });
      }
      return "reconciliation_required";
    }
    if (
      currentOrder.orderStatus !== "payment_pending" ||
      currentOrder.fulfillmentStatus !== "reserved" ||
      !["pending", "authorized"].includes(currentPayment.status) ||
      reservations.length === 0 ||
      reservations.some(
        (reservation) =>
          reservation.status !== "active" ||
          Date.parse(reservation.expiresAt) <= input.now.getTime(),
      )
    ) {
      const reconciledOrder = clone(currentOrder);
      reconciledOrder.paymentStatus = "captured";
      reconciledOrder.updatedAt = input.now.toISOString();
      reconciledOrder.statusHistory.push({
        id: this.nextId("status"),
        orderStatus: reconciledOrder.orderStatus,
        paymentStatus: "captured",
        fulfillmentStatus: reconciledOrder.fulfillmentStatus,
        note: "Captured after inventory reservation became unavailable; reconciliation required",
        createdAt: input.now.toISOString(),
      });
      this.payments.set(input.payment.id, clone(input.payment));
      this.orders.set(reconciledOrder.id, reconciledOrder);
      this.outbox.set(input.reconciliationOutbox.id, clone(input.reconciliationOutbox));
      if (webhook) {
        this.webhookEvents.set(webhookKey, {
          ...webhook,
          status: "processed",
          processedAt: input.now.toISOString(),
          lastError: "Captured payment requires manual refund or inventory reconciliation",
        });
      }
      return "reconciliation_required";
    }
    await this.commitReservations(input.order.id, input.now);
    const purchasedItemIds = new Set(input.order.items.map((item) => item.cartItemId));
    this.payments.set(input.payment.id, clone(input.payment));
    this.orders.set(input.order.id, clone(input.order));
    this.carts.set(input.cart.sessionId, {
      ...clone(currentCart),
      version: currentCart.version + 1,
      items: currentCart.items.filter((item) => !purchasedItemIds.has(item.id)),
      updatedAt: input.now.toISOString(),
    });
    this.outbox.set(input.outbox.id, clone(input.outbox));
    if (webhook) {
      this.webhookEvents.set(webhookKey, {
        ...webhook,
        status: "processed",
        processedAt: input.now.toISOString(),
        lastError: null,
      });
    }
    return "applied";
  }

  async applyPaymentNonCapture(input: {
    payment: Payment;
    order: Order;
    releaseReservations: boolean;
    outbox: OutboxMessage | null;
    webhook: { provider: WebhookEvent["provider"]; externalId: string };
    now: Date;
  }): Promise<"applied" | "ignored"> {
    const currentPayment = this.payments.get(input.payment.id);
    const currentOrder = this.orders.get(input.order.id);
    if (!currentPayment || !currentOrder) {
      throw new DomainError(404, "PAYMENT_NOT_FOUND", "Webhook payment target was not found");
    }
    const terminal = ["captured", "partially_refunded", "refunded"].includes(currentPayment.status);
    const allowed =
      input.payment.status === "authorized"
        ? currentPayment.status === "pending" && currentOrder.orderStatus === "payment_pending"
        : input.payment.status === "failed"
          ? ["pending", "authorized"].includes(currentPayment.status) &&
            currentOrder.orderStatus === "payment_pending"
          : false;
    const webhookKey = `${input.webhook.provider}:${input.webhook.externalId}`;
    const webhook = this.webhookEvents.get(webhookKey);
    if (!terminal && allowed) {
      if (input.releaseReservations) {
        await this.releaseReservations(input.order.id, "released", input.now);
      }
      this.payments.set(input.payment.id, clone(input.payment));
      this.orders.set(input.order.id, clone(input.order));
      if (input.outbox) this.outbox.set(input.outbox.id, clone(input.outbox));
    }
    if (webhook) {
      this.webhookEvents.set(webhookKey, {
        ...webhook,
        status: "processed",
        processedAt: input.now.toISOString(),
        lastError: null,
      });
    }
    return terminal || !allowed ? "ignored" : "applied";
  }

  async finalizeCodOrder(input: {
    order: Order;
    cart: Cart;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<void> {
    const current = this.orders.get(input.order.id);
    if (!current) throw new DomainError(404, "ORDER_NOT_FOUND", "COD order was not found");
    const reservations = [...this.reservations.values()].filter(
      (reservation) => reservation.orderId === input.order.id,
    );
    const currentCart = this.carts.get(input.cart.sessionId);
    if (!currentCart || currentCart.version !== input.cart.version) {
      throw new DomainError(409, "CART_CONFLICT", "Bag changed while the COD order was being finalized");
    }
    if (reservations.some((reservation) => reservation.status === "active")) {
      await this.commitReservations(input.order.id, input.now);
    } else if (!reservations.some((reservation) => reservation.status === "committed")) {
      throw new DomainError(409, "INVENTORY_RESERVATION_MISSING", "COD inventory reservation is unavailable");
    }
    const purchasedItemIds = new Set(input.order.items.map((item) => item.cartItemId));
    this.orders.set(input.order.id, clone(input.order));
    this.carts.set(input.cart.sessionId, {
      ...clone(currentCart),
      version: currentCart.version + 1,
      items: currentCart.items.filter((item) => !purchasedItemIds.has(item.id)),
      updatedAt: input.now.toISOString(),
    });
    this.outbox.set(input.outbox.id, clone(input.outbox));
  }

  async getPaymentById(id: string): Promise<Payment | null> {
    const payment = this.payments.get(id);
    return payment ? clone(payment) : null;
  }

  async getPaymentByOrderId(orderId: string): Promise<Payment | null> {
    const payment = [...this.payments.values()].find((item) => item.orderId === orderId);
    return payment ? clone(payment) : null;
  }

  async getPaymentByProviderOrderId(providerOrderId: string): Promise<Payment | null> {
    const payment = [...this.payments.values()].find(
      (item) => item.providerOrderId === providerOrderId,
    );
    return payment ? clone(payment) : null;
  }

  async saveRefund(refund: Refund): Promise<void> {
    this.refunds.set(refund.id, clone(refund));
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
    if (this.refunds.has(input.refund.id)) {
      if (input.auditLog) this.auditLogs.set(input.auditLog.id, clone(input.auditLog));
      return "existing";
    }
    if (
      input.refund.providerIdempotencyKey &&
      [...this.refunds.values()].some(
        (refund) => refund.providerIdempotencyKey === input.refund.providerIdempotencyKey,
      )
    ) {
      return "conflict";
    }
    const payment = this.payments.get(input.paymentId);
    if (!payment || payment.refundedPaise !== input.expectedRefundedPaise) return "conflict";
    if (input.refund.restockRequested) {
      const order = this.orders.get(payment.orderId);
      const outboundClaim = this.shipmentClaims.get(`${payment.orderId}:outbound`);
      const outboundShipment = [...this.shipments.values()].some(
        (shipment) =>
          shipment.orderId === payment.orderId &&
          !shipment.reverse &&
          shipment.status !== "cancelled",
      );
      if (outboundClaim || outboundShipment) {
        throw new DomainError(
          409,
          "SHIPMENT_ALREADY_CLAIMED",
          "Inventory cannot be restocked after outbound shipment creation has started",
        );
      }
      if (
        !order ||
        input.amountPaise !== payment.amountPaise ||
        payment.refundedPaise !== 0 ||
        !["reserved", "unfulfilled", "picking", "packed"].includes(order.fulfillmentStatus)
      ) {
        return "conflict";
      }
    }
    const reservedPaise = [...this.refunds.values()]
      .filter(
        (refund) =>
          refund.paymentId === input.paymentId &&
          (refund.status === "created" || refund.status === "pending"),
      )
      .reduce((sum, refund) => sum + refund.amountPaise, 0);
    if (input.amountPaise > payment.amountPaise - payment.refundedPaise - reservedPaise) {
      return "conflict";
    }
    let supersedesRefundId: string | null = null;
    let linkedReturn:
      | (ReturnRequest & {
          sessionId: string;
          fingerprint: string;
          manualPayoutIdempotencyHash: string | null;
        })
      | null = null;
    if (input.returnId) {
      if (input.refund.restockRequested) return "conflict";
      linkedReturn = this.returnRequests.get(input.returnId) ?? null;
      if (
        !linkedReturn ||
        linkedReturn.orderId !== payment.orderId ||
        !["inspected", "refund_pending"].includes(linkedReturn.status)
      ) {
        return "conflict";
      }
      if (linkedReturn.refundId && linkedReturn.refundId !== input.refund.id) {
        const previousRefund = this.refunds.get(linkedReturn.refundId);
        if (!previousRefund || previousRefund.status !== "failed") return "conflict";
        if (
          [...this.refunds.values()].some(
            (refund) => refund.supersedesRefundId === previousRefund.id,
          )
        ) {
          return "conflict";
        }
        supersedesRefundId = previousRefund.id;
      }
      const stagedAmount = linkedReturn.items
        .filter((item) => item.resolution === "refund" && item.acceptedQuantity > 0)
        .reduce((sum, item) => sum + item.refundAmountPaise, 0);
      if (!linkedReturn.items.length || stagedAmount <= 0 || stagedAmount !== input.amountPaise) {
        return "conflict";
      }
    }
    if (!supersedesRefundId) {
      const replacementCandidate = [...this.refunds.values()]
        .filter(
          (refund) =>
            refund.paymentId === input.paymentId &&
            refund.status === "failed" &&
            refund.amountPaise === input.amountPaise &&
            ![...this.refunds.values()].some(
              (candidate) => candidate.supersedesRefundId === refund.id,
            ),
        )
        .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))[0];
      supersedesRefundId = replacementCandidate?.id ?? null;
    }
    this.refunds.set(
      input.refund.id,
      clone({ ...input.refund, supersedesRefundId }),
    );
    if (linkedReturn) {
      this.returnRequests.set(linkedReturn.id, {
        ...linkedReturn,
        status: "refund_pending",
        refundId: input.refund.id,
        updatedAt: input.now.toISOString(),
      });
    }
    if (input.auditLog) this.auditLogs.set(input.auditLog.id, clone(input.auditLog));
    return "claimed";
  }

  private finalizeLinkedReturnRefund(input: {
    refund: Refund;
    providerStatus: "created" | "pending" | "processed" | "failed";
    aggregateOverflow: boolean;
    order: Order;
    now: Date;
  }): { reconciliationRequired: boolean; restocked: boolean } {
    const linkedReturn = [...this.returnRequests.values()].find(
      (request) => request.refundId === input.refund.id,
    );
    if (!linkedReturn) return { reconciliationRequired: false, restocked: false };

    const timestamp = input.now.toISOString();
    if (input.providerStatus === "created" || input.providerStatus === "pending") {
      if (!["inspected", "refund_pending"].includes(linkedReturn.status)) {
        return { reconciliationRequired: true, restocked: false };
      }
      this.returnRequests.set(linkedReturn.id, {
        ...linkedReturn,
        status: "refund_pending",
        updatedAt: timestamp,
      });
      return { reconciliationRequired: false, restocked: false };
    }
    if (input.providerStatus === "failed") {
      if (!["inspected", "refund_pending"].includes(linkedReturn.status)) {
        return { reconciliationRequired: true, restocked: false };
      }
      this.returnRequests.set(linkedReturn.id, {
        ...linkedReturn,
        status: "inspected",
        updatedAt: timestamp,
      });
      return { reconciliationRequired: false, restocked: false };
    }
    if (linkedReturn.status === "refunded" || linkedReturn.status === "closed") {
      return { reconciliationRequired: false, restocked: linkedReturn.restockedAt !== null };
    }
    if (
      input.aggregateOverflow ||
      !["inspected", "refund_pending"].includes(linkedReturn.status)
    ) {
      return { reconciliationRequired: true, restocked: false };
    }

    const acceptedItems = linkedReturn.items.filter(
      (item) => item.resolution === "refund" && item.acceptedQuantity > 0,
    );
    const stagedAmount = acceptedItems.reduce(
      (sum, item) => sum + item.refundAmountPaise,
      0,
    );
    if (!acceptedItems.length || stagedAmount !== input.refund.amountPaise) {
      return { reconciliationRequired: true, restocked: false };
    }
    const staged = acceptedItems.map((item) => {
      const orderItem = input.order.items.find((candidate) => candidate.id === item.orderItemId);
      const refundedQuantity = this.refundedQuantities.get(item.orderItemId) ?? 0;
      if (
        !orderItem ||
        refundedQuantity + item.acceptedQuantity > orderItem.quantity
      ) {
        return null;
      }
      const stock =
        item.condition === "resellable"
          ? this.inventory.get(orderItem.variantId) ?? null
          : null;
      if (item.condition === "resellable" && !stock) return null;
      return { item, orderItem, refundedQuantity, stock };
    });
    if (staged.some((entry) => entry === null)) {
      return { reconciliationRequired: true, restocked: false };
    }

    let restocked = false;
    for (const entry of staged) {
      if (!entry) continue;
      this.refundedQuantities.set(
        entry.item.orderItemId,
        entry.refundedQuantity + entry.item.acceptedQuantity,
      );
      if (entry.item.condition !== "resellable" || !entry.stock) continue;
      const currentStock = this.inventory.get(entry.orderItem.variantId);
      if (!currentStock) {
        return { reconciliationRequired: true, restocked };
      }
      const nextStock: InventoryRecord = {
        ...currentStock,
        onHand: currentStock.onHand + entry.item.acceptedQuantity,
        version: currentStock.version + 1,
        updatedAt: timestamp,
      };
      this.inventory.set(entry.orderItem.variantId, nextStock);
      const movement: InventoryMovement = {
        id: this.nextId("move"),
        variantId: entry.orderItem.variantId,
        delta: entry.item.acceptedQuantity,
        reason: "return_qc_restock",
        reference: input.refund.id,
        note: entry.item.inspectionNote,
        createdBy: "system",
        createdAt: timestamp,
      };
      this.movements.set(movement.id, movement);
      restocked = true;
    }
    this.returnRequests.set(linkedReturn.id, {
      ...linkedReturn,
      status: "refunded",
      restockedAt: restocked ? timestamp : linkedReturn.restockedAt,
      closedAt: timestamp,
      updatedAt: timestamp,
    });
    const messageId = this.nextId("outbox");
    this.outbox.set(messageId, {
      id: messageId,
      topic: "return.refunded",
      recipient: input.order.customerEmail,
      payload: {
        orderNumber: input.order.publicId,
        returnId: linkedReturn.id,
        returnNumber: linkedReturn.returnNumber,
        refundId: input.refund.id,
        amountPaise: input.refund.amountPaise,
        restocked,
      },
      status: "pending",
      attempts: 0,
      nextAttemptAt: timestamp,
      lastError: null,
      createdAt: timestamp,
      updatedAt: timestamp,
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
    const currentRefund = this.refunds.get(input.refund.id);
    const currentPayment = this.payments.get(input.payment.id);
    const currentOrder = this.orders.get(input.order.id);
    if (!currentRefund || !currentPayment || !currentOrder) {
      throw new DomainError(404, "REFUND_TARGET_NOT_FOUND", "Refund target was not found");
    }
    const replacementRefund = [...this.refunds.values()].find(
      (refund) => refund.supersedesRefundId === currentRefund.id,
    );
    const supersededLateProcessed =
      input.providerStatus === "processed" &&
      currentRefund.status !== "processed" &&
      replacementRefund !== undefined;
    const completeWebhook = (lastError: string | null = null) => {
      if (!input.webhook) return;
      const key = `${input.webhook.provider}:${input.webhook.externalId}`;
      const event = this.webhookEvents.get(key);
      if (event) {
        this.webhookEvents.set(key, {
          ...event,
          status: "processed",
          processedAt: input.now.toISOString(),
          lastError,
        });
      }
    };
    if (currentRefund.status === "processed") {
      if (input.providerStatus !== "processed") {
        completeWebhook("REFUND_TRANSITION_IGNORED_MONOTONICALLY");
        const ignoredAudit = input.staleAuditLog ?? input.auditLog;
        if (ignoredAudit) this.auditLogs.set(ignoredAudit.id, clone(ignoredAudit));
        return "already_applied";
      }
      const linkedResult = this.finalizeLinkedReturnRefund({
        refund: currentRefund,
        providerStatus: "processed",
        aggregateOverflow: false,
        order: currentOrder,
        now: input.now,
      });
      completeWebhook(
        linkedResult.reconciliationRequired
          ? "RETURN_REFUND_INVENTORY_RECONCILIATION_REQUIRED"
          : null,
      );
      if (input.auditLog) this.auditLogs.set(input.auditLog.id, clone(input.auditLog));
      return linkedResult.reconciliationRequired
        ? "reconciliation_required"
        : "already_applied";
    }
    const timestamp = input.now.toISOString();
    const refund: Refund = {
      ...clone(input.refund),
      providerIdempotencyKey: currentRefund.providerIdempotencyKey,
      supersedesRefundId: currentRefund.supersedesRefundId,
      status: input.providerStatus,
      updatedAt: timestamp,
    };
    if (input.providerStatus === "processed") {
      const uncappedRefundedPaise = currentPayment.refundedPaise + currentRefund.amountPaise;
      const aggregateOverflow = uncappedRefundedPaise > currentPayment.amountPaise;
      const refundedPaise = Math.min(currentPayment.amountPaise, uncappedRefundedPaise);
      const payment: Payment = {
        ...clone(input.payment),
        refundedPaise,
        status: refundedPaise === currentPayment.amountPaise ? "refunded" : "partially_refunded",
        updatedAt: timestamp,
      };
      const order: Order = {
        ...clone(input.order),
        paymentStatus: payment.status,
        updatedAt: timestamp,
      };
      const linkedResult = this.finalizeLinkedReturnRefund({
        refund: currentRefund,
        providerStatus: "processed",
        aggregateOverflow,
        order: currentOrder,
        now: input.now,
      });
      let reconciliationRequired =
        aggregateOverflow || supersededLateProcessed || linkedResult.reconciliationRequired;
      if (aggregateOverflow || supersededLateProcessed) {
        order.orderStatus = currentOrder.orderStatus;
        order.fulfillmentStatus = currentOrder.fulfillmentStatus;
      } else if (refund.restockRequested) {
        if (refundedPaise !== currentPayment.amountPaise || currentRefund.amountPaise !== currentPayment.amountPaise) {
          throw new DomainError(
            409,
            "PARTIAL_REFUND_RESTOCK_FORBIDDEN",
            "Inventory can only be restored by a single full refund",
          );
        }
        if (!["reserved", "unfulfilled", "picking", "packed"].includes(currentOrder.fulfillmentStatus)) {
          reconciliationRequired = true;
          order.orderStatus = currentOrder.orderStatus;
          order.fulfillmentStatus = currentOrder.fulfillmentStatus;
          order.statusHistory = [
            ...currentOrder.statusHistory,
            {
              id: this.nextId("status"),
              orderStatus: currentOrder.orderStatus,
              paymentStatus: payment.status,
              fulfillmentStatus: currentOrder.fulfillmentStatus,
              note: "Refund processed after fulfilment advanced; restock requires reconciliation",
              createdAt: timestamp,
            },
          ];
        } else {
          const restored = this.restoreCommittedReservations(order.id, input.now, refund.id);
          if (restored) {
            order.orderStatus = "cancelled";
            order.fulfillmentStatus = "cancelled";
          } else {
            reconciliationRequired = true;
            order.orderStatus = currentOrder.orderStatus;
            order.fulfillmentStatus = currentOrder.fulfillmentStatus;
            order.statusHistory = [
              ...currentOrder.statusHistory,
              {
                id: this.nextId("status"),
                orderStatus: currentOrder.orderStatus,
                paymentStatus: payment.status,
                fulfillmentStatus: currentOrder.fulfillmentStatus,
                note: "Refund processed but committed inventory reservations were unavailable",
                createdAt: timestamp,
              },
            ];
          }
        }
      }
      this.payments.set(payment.id, payment);
      this.orders.set(order.id, order);
      this.refunds.set(refund.id, refund);
      for (const [key, record] of this.idempotency) {
        if (record.resourceId === currentRefund.id) {
          this.idempotency.set(key, { ...record, createdAt: input.now.toISOString() });
        }
      }
      if (input.outbox && !supersededLateProcessed) {
        this.outbox.set(input.outbox.id, clone(input.outbox));
      }
      if (reconciliationRequired) {
        const marker = input.reconciliationOutbox ?? {
          id: this.nextId("outbox"),
          topic: "refund.reconciliation_required",
          recipient: "ops@sunaar.local",
          payload: {
            orderId: currentOrder.id,
            refundId: currentRefund.id,
            reason: supersededLateProcessed
              ? "late_refund_processed_after_replacement"
              : aggregateOverflow
              ? "late_refund_processed_after_replacement"
              : linkedResult.reconciliationRequired
                ? "return_refund_inventory_reconciliation_required"
              : "refund_processed_after_restock_window_closed",
          },
          status: "pending" as const,
          attempts: 0,
          nextAttemptAt: timestamp,
          lastError: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        this.outbox.set(marker.id, clone(marker));
      }
      completeWebhook(
        reconciliationRequired
          ? supersededLateProcessed
            ? "SUPERSEDED_REFUND_PROCESSED_RECONCILIATION_REQUIRED"
            : aggregateOverflow
            ? "REFUND_AGGREGATE_RECONCILIATION_REQUIRED"
            : linkedResult.reconciliationRequired
              ? "RETURN_REFUND_INVENTORY_RECONCILIATION_REQUIRED"
            : "REFUND_RESTOCK_RECONCILIATION_REQUIRED"
          : null,
      );
      if (input.auditLog) this.auditLogs.set(input.auditLog.id, clone(input.auditLog));
      return reconciliationRequired ? "reconciliation_required" : "applied";
    }
    const linkedResult = this.finalizeLinkedReturnRefund({
      refund: currentRefund,
      providerStatus: input.providerStatus,
      aggregateOverflow: false,
      order: currentOrder,
      now: input.now,
    });
    this.refunds.set(refund.id, refund);
    for (const [key, record] of this.idempotency) {
      if (record.resourceId === currentRefund.id) {
        this.idempotency.set(key, { ...record, createdAt: input.now.toISOString() });
      }
    }
    if (input.outbox) this.outbox.set(input.outbox.id, clone(input.outbox));
    if (input.reconciliationOutbox || linkedResult.reconciliationRequired) {
      const marker = input.reconciliationOutbox ?? {
        id: this.nextId("outbox"),
        topic: "refund.reconciliation_required",
        recipient: "ops@sunaar.local",
        payload: {
          orderId: currentOrder.id,
          refundId: currentRefund.id,
          reason: "return_refund_state_reconciliation_required",
        },
        status: "pending" as const,
        attempts: 0,
        nextAttemptAt: timestamp,
        lastError: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      this.outbox.set(marker.id, clone(marker));
      completeWebhook(
        linkedResult.reconciliationRequired
          ? "RETURN_REFUND_STATE_RECONCILIATION_REQUIRED"
          : null,
      );
      if (input.auditLog) this.auditLogs.set(input.auditLog.id, clone(input.auditLog));
      return "reconciliation_required";
    }
    completeWebhook();
    if (input.auditLog) this.auditLogs.set(input.auditLog.id, clone(input.auditLog));
    return "applied";
  }

  async getRefundByProviderRefundId(providerRefundId: string): Promise<Refund | null> {
    const refund = [...this.refunds.values()].find(
      (item) => item.providerRefundId === providerRefundId,
    );
    return refund ? clone(refund) : null;
  }

  async getRefundById(id: string): Promise<Refund | null> {
    const refund = this.refunds.get(id);
    return refund ? clone(refund) : null;
  }

  async getRefundReplacement(refundId: string): Promise<Refund | null> {
    const replacement = [...this.refunds.values()].find(
      (refund) => refund.supersedesRefundId === refundId,
    );
    return replacement ? clone(replacement) : null;
  }

  async listRefunds(paymentId: string): Promise<Refund[]> {
    return [...this.refunds.values()].filter((item) => item.paymentId === paymentId).map(clone);
  }

  private restoreCommittedReservations(orderId: string, nowDate: Date, reference: string): boolean {
    const committed = [...this.reservations.values()].filter(
      (reservation) => reservation.orderId === orderId && reservation.status === "committed",
    );
    if (committed.length === 0) return false;
    const timestamp = nowDate.toISOString();
    for (const reservation of committed) {
      const stock = this.inventory.get(reservation.variantId);
      if (!stock) throw new DomainError(404, "VARIANT_NOT_FOUND", "Restock inventory was not found");
      this.inventory.set(reservation.variantId, {
        ...stock,
        onHand: stock.onHand + reservation.quantity,
        version: stock.version + 1,
        updatedAt: timestamp,
      });
      this.reservations.set(reservation.id, {
        ...reservation,
        status: "released",
        updatedAt: timestamp,
      });
      const movement: InventoryMovement = {
        id: this.nextId("move"),
        variantId: reservation.variantId,
        delta: reservation.quantity,
        reason: "order_cancel_restock",
        reference,
        note: null,
        createdBy: "system",
        createdAt: timestamp,
      };
      this.movements.set(movement.id, movement);
    }
    return true;
  }

  async cancelCodOrderAndRestock(input: {
    order: Order;
    outbox: OutboxMessage | null;
    now: Date;
  }): Promise<Order> {
    const current = this.orders.get(input.order.id);
    if (!current) throw new DomainError(404, "ORDER_NOT_FOUND", "COD order was not found");
    if (current.paymentMethod !== "cod") {
      throw new DomainError(409, "REFUND_REQUIRED", "Captured prepaid orders require a refund workflow");
    }
    if (current.orderStatus === "cancelled") return clone(current);
    const outboundClaim = this.shipmentClaims.get(`${current.id}:outbound`);
    const outboundShipment = [...this.shipments.values()].some(
      (shipment) =>
        shipment.orderId === current.id && !shipment.reverse && shipment.status !== "cancelled",
    );
    if (outboundClaim || outboundShipment) {
      throw new DomainError(
        409,
        "SHIPMENT_ALREADY_CLAIMED",
        "Order cannot be cancelled after outbound shipment creation has started",
      );
    }
    if (!["reserved", "unfulfilled", "picking", "packed"].includes(current.fulfillmentStatus)) {
      throw new DomainError(409, "ORDER_NOT_CANCELLABLE", "Order is no longer cancellable");
    }
    this.restoreCommittedReservations(current.id, input.now, current.id);
    this.orders.set(input.order.id, clone(input.order));
    if (input.outbox) this.outbox.set(input.outbox.id, clone(input.outbox));
    return clone(input.order);
  }

  async cancelUnpaidOrder(input: {
    order: Order;
    payment: Payment | null;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<Order> {
    const currentOrder = this.orders.get(input.order.id);
    const currentPayment = input.payment ? this.payments.get(input.payment.id) : null;
    if (!currentOrder) throw new DomainError(404, "ORDER_NOT_FOUND", "Unpaid order was not found");
    if (
      ["captured", "partially_refunded", "refunded"].includes(currentOrder.paymentStatus) ||
      (currentPayment !== null && currentPayment !== undefined &&
        ["captured", "partially_refunded", "refunded"].includes(currentPayment.status))
    ) {
      throw new DomainError(409, "REFUND_REQUIRED", "Captured payment cannot be cancelled as unpaid");
    }
    if (currentOrder.orderStatus === "cancelled") return clone(currentOrder);
    await this.releaseReservations(currentOrder.id, "released", input.now);
    if (input.payment && currentPayment) this.payments.set(input.payment.id, clone(input.payment));
    this.orders.set(input.order.id, clone(input.order));
    this.outbox.set(input.outbox.id, clone(input.outbox));
    return clone(input.order);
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
      normalizedItems.length === 0 ||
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
    const current = this.orders.get(input.orderId);
    if (!current || current.sessionId !== input.sessionId) {
      throw new DomainError(404, "ORDER_NOT_FOUND", "Order was not found");
    }
    const fingerprint = JSON.stringify({
      orderId: input.orderId,
      sessionId: input.sessionId,
      items: normalizedItems,
    });
    const replay = [...this.returnRequests.values()].find(
      (request) => request.fingerprint === fingerprint,
    );
    if (replay) {
      return {
        order: clone(current),
        returnId: replay.id,
        returnNumber: replay.returnNumber,
        replayed: true,
      };
    }
    const activeStatuses = new Set([
      "requested",
      "approved",
      "pickup_scheduled",
      "in_transit",
      "received",
      "inspected",
      "refund_pending",
      "refunded",
    ]);
    if (
      [...this.returnRequests.values()].some(
        (request) => request.orderId === input.orderId && activeStatuses.has(request.status),
      )
    ) {
      throw new DomainError(409, "RETURN_ALREADY_OPEN", "This order already has an active return workflow");
    }
    if (current.fulfillmentStatus !== "delivered") {
      throw new DomainError(409, "RETURN_NOT_ALLOWED", "Only delivered orders can be returned");
    }
    for (const requested of normalizedItems) {
      const ordered = current.items.find((item) => item.id === requested.orderItemId);
      if (!ordered) {
        throw new DomainError(
          409,
          "RETURN_ITEM_NOT_IN_ORDER",
          "One or more return items do not belong to this order",
        );
      }
      const remaining = ordered.quantity - (this.refundedQuantities.get(ordered.id) ?? 0);
      if (requested.quantity > remaining) {
        throw new DomainError(
          409,
          "RETURN_QUANTITY_EXCEEDED",
          "Return quantity exceeds the remaining eligible order quantity",
          {
            orderItemId: requested.orderItemId,
            requested: requested.quantity,
            remaining,
          },
        );
      }
    }

    this.returnSequence += 1;
    const returnId = this.nextId("return");
    const returnNumber = `RT-${input.now.getUTCFullYear()}-${this.returnSequence
      .toString()
      .padStart(12, "0")}`;
    const timestamp = input.now.toISOString();
    const order: Order = {
      ...clone(current),
      fulfillmentStatus: "return_requested",
      updatedAt: timestamp,
      statusHistory: [
        ...current.statusHistory,
        {
          id: this.nextId("status"),
          orderStatus: current.orderStatus,
          paymentStatus: current.paymentStatus,
          fulfillmentStatus: "return_requested",
          note: "Customer requested a return",
          createdAt: timestamp,
        },
      ],
    };
    this.returnRequests.set(returnId, {
      id: returnId,
      orderId: input.orderId,
      sessionId: input.sessionId,
      fingerprint,
      returnNumber,
      shipmentId: null,
      refundId: null,
      manualPayoutReference: null,
      manualPayoutIdempotencyHash: null,
      status: "requested",
      reason:
        new Set(normalizedItems.map((item) => item.reason)).size === 1
          ? normalizedItems[0]!.reason
          : "multiple_item_reasons",
      customerNote:
        normalizedItems
          .filter((item) => item.note)
          .map((item) => `${item.orderItemId}: ${item.note}`)
          .join("\n") || null,
      adminNote: null,
      items: normalizedItems.map((item) => ({
        id: this.nextId("return_item"),
        orderItemId: item.orderItemId,
        requestedQuantity: item.quantity,
        acceptedQuantity: 0,
        reason: item.reason,
        customerNote: item.note,
        condition: "pending",
        resolution: null,
        refundAmountPaise: 0,
        inspectionNote: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
      requestedAt: timestamp,
      approvedAt: null,
      receivedAt: null,
      inspectedAt: null,
      restockedAt: null,
      payoutConfirmedAt: null,
      closedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    this.orders.set(order.id, order);
    this.outbox.set(input.outbox.id, {
      ...clone(input.outbox),
      payload: {
        ...input.outbox.payload,
        orderNumber: order.publicId,
        returnId,
        returnNumber,
      },
    });
    return { order: clone(order), returnId, returnNumber, replayed: false };
  }

  private presentReturn(
    stored: ReturnRequest & {
      sessionId: string;
      fingerprint: string;
      manualPayoutIdempotencyHash: string | null;
    },
  ): ReturnRequest {
    const record = clone(stored) as ReturnRequest & {
      sessionId?: string;
      fingerprint?: string;
      manualPayoutIdempotencyHash?: string | null;
    };
    delete record.sessionId;
    delete record.fingerprint;
    delete record.manualPayoutIdempotencyHash;
    return record;
  }

  async listReturns(): Promise<ReturnRequest[]> {
    return [...this.returnRequests.values()]
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt))
      .map((item) => this.presentReturn(item));
  }

  async getReturnById(returnId: string): Promise<ReturnRequest | null> {
    const item = this.returnRequests.get(returnId);
    return item ? this.presentReturn(item) : null;
  }

  async approveReturn(input: {
    returnId: string;
    adminNote: string | null;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<ReturnRequest> {
    const current = this.returnRequests.get(input.returnId);
    if (!current) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
    if (current.status === "approved" && current.shipmentId) return this.presentReturn(current);
    if (current.status !== "requested" && current.status !== "approved") {
      throw new DomainError(409, "RETURN_NOT_APPROVABLE", "Return request cannot be approved in its current state");
    }
    const updated = {
      ...current,
      status: "approved" as const,
      adminNote: input.adminNote ?? current.adminNote,
      approvedAt: current.approvedAt ?? input.now.toISOString(),
      updatedAt: input.now.toISOString(),
    };
    this.returnRequests.set(current.id, updated);
    this.outbox.set(input.outbox.id, clone(input.outbox));
    return this.presentReturn(updated);
  }

  async receiveReturn(input: {
    returnId: string;
    adminNote: string | null;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<ReturnRequest> {
    const current = this.returnRequests.get(input.returnId);
    if (!current) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
    if (current.status === "received" || current.status === "inspected" || current.status === "refund_pending" || current.status === "refunded") {
      return this.presentReturn(current);
    }
    const shipment = current.shipmentId ? this.shipments.get(current.shipmentId) : null;
    if (!shipment || shipment.status.toLowerCase() !== "delivered") {
      throw new DomainError(
        409,
        "RETURN_NOT_RECEIVED",
        "The linked reverse shipment must be delivered before receiving the return",
      );
    }
    if (!current.approvedAt) {
      throw new DomainError(409, "RETURN_NOT_APPROVED", "Return request must be approved first");
    }
    const updated = {
      ...current,
      status: "received" as const,
      adminNote: input.adminNote ?? current.adminNote,
      receivedAt: input.now.toISOString(),
      updatedAt: input.now.toISOString(),
    };
    this.returnRequests.set(current.id, updated);
    this.outbox.set(input.outbox.id, clone(input.outbox));
    return this.presentReturn(updated);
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
    const current = this.returnRequests.get(input.returnId);
    if (!current) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
    if (["inspected", "refund_pending", "refunded"].includes(current.status)) {
      const replay = current.items.every((item) => {
        const submitted = input.items.find((entry) => entry.returnItemId === item.id);
        return Boolean(
          submitted &&
            submitted.acceptedQuantity === item.acceptedQuantity &&
            submitted.condition === item.condition &&
            submitted.resolution === item.resolution &&
            submitted.note === item.inspectionNote,
        );
      });
      if (replay && input.items.length === current.items.length) return this.presentReturn(current);
      throw new DomainError(409, "RETURN_ALREADY_INSPECTED", "Return inspection is immutable once recorded");
    }
    if (current.status !== "received") {
      throw new DomainError(409, "RETURN_NOT_RECEIVED", "Return must be received before inspection");
    }
    if (
      input.items.length !== current.items.length ||
      new Set(input.items.map((item) => item.returnItemId)).size !== input.items.length
    ) {
      throw new DomainError(400, "RETURN_INSPECTION_INCOMPLETE", "Every return item must be inspected exactly once");
    }
    const order = this.orders.get(current.orderId);
    if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Return order was not found");
    const inspectedItems = current.items.map((item) => {
      const submitted = input.items.find((entry) => entry.returnItemId === item.id);
      if (!submitted) {
        throw new DomainError(400, "RETURN_INSPECTION_INCOMPLETE", "Every return item must be inspected exactly once");
      }
      if (
        submitted.acceptedQuantity > item.requestedQuantity ||
        (submitted.acceptedQuantity === 0 && submitted.resolution !== "reject") ||
        (submitted.acceptedQuantity > 0 && submitted.resolution !== "refund") ||
        (submitted.condition === "missing" && submitted.acceptedQuantity > 0)
      ) {
        throw new DomainError(409, "RETURN_INSPECTION_INVALID", "Accepted quantity, condition, and resolution conflict");
      }
      const orderItem = order.items.find((candidate) => candidate.id === item.orderItemId);
      if (!orderItem) throw new DomainError(409, "RETURN_ITEM_NOT_IN_ORDER", "Return item no longer belongs to the order");
      const refundAmountPaise =
        submitted.resolution === "refund"
          ? Math.floor((orderItem.lineTotalPaise * submitted.acceptedQuantity) / orderItem.quantity)
          : 0;
      return {
        ...item,
        acceptedQuantity: submitted.acceptedQuantity,
        condition: submitted.condition,
        resolution: submitted.resolution,
        refundAmountPaise,
        inspectionNote: submitted.note,
        updatedAt: input.now.toISOString(),
      };
    });
    const updated = {
      ...current,
      status: "inspected" as const,
      adminNote: input.adminNote ?? current.adminNote,
      items: inspectedItems,
      inspectedAt: input.now.toISOString(),
      updatedAt: input.now.toISOString(),
    };
    this.returnRequests.set(current.id, updated);
    this.outbox.set(input.outbox.id, clone(input.outbox));
    return this.presentReturn(updated);
  }

  async closeRejectedReturn(input: {
    returnId: string;
    adminNote: string | null;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<ReturnRequest> {
    const current = this.returnRequests.get(input.returnId);
    if (!current) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
    const allRejected = current.items.every(
      (item) =>
        item.acceptedQuantity === 0 &&
        item.resolution === "reject" &&
        item.refundAmountPaise === 0,
    );
    if (current.status === "closed" && allRejected && !current.manualPayoutReference) {
      return this.presentReturn(current);
    }
    if (current.status !== "inspected" || !allRejected) {
      throw new DomainError(
        409,
        "RETURN_REJECTION_CLOSE_FORBIDDEN",
        "Only an inspected return with every item rejected can be closed without payout",
      );
    }
    const order = this.orders.get(current.orderId);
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
    const timestamp = input.now.toISOString();
    const closed = {
      ...current,
      status: "closed" as const,
      adminNote: input.adminNote ?? current.adminNote,
      closedAt: timestamp,
      updatedAt: timestamp,
    };
    this.returnRequests.set(current.id, closed);
    this.orders.set(order.id, {
      ...order,
      fulfillmentStatus: "delivered",
      updatedAt: timestamp,
      statusHistory: [
        ...order.statusHistory,
        {
          id: this.nextId("status"),
          orderStatus: order.orderStatus,
          paymentStatus: order.paymentStatus,
          fulfillmentStatus: "delivered",
          note: "Return closed after all inspected items were rejected",
          createdAt: timestamp,
        },
      ],
    });
    this.outbox.set(input.outbox.id, {
      ...clone(input.outbox),
      payload: {
        ...input.outbox.payload,
        returnId: current.id,
        returnNumber: current.returnNumber,
        reason: "all_items_rejected",
      },
    });
    return this.presentReturn(closed);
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
    const current = this.returnRequests.get(input.returnId);
    if (!current) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
    const amountPaise = current.items
      .filter((item) => item.resolution === "refund" && item.acceptedQuantity > 0)
      .reduce((sum, item) => sum + item.refundAmountPaise, 0);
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
      if (input.auditLog) this.auditLogs.set(input.auditLog.id, clone(input.auditLog));
      return { return: this.presentReturn(current), amountPaise, replayed: true };
    }
    if (current.status !== "inspected") {
      throw new DomainError(
        409,
        "RETURN_QC_REQUIRED",
        "COD payout can only be confirmed after return inspection",
      );
    }
    const order = this.orders.get(current.orderId);
    if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Return order was not found");
    if (
      order.paymentMethod !== "cod" ||
      [...this.payments.values()].some((payment) => payment.orderId === order.id)
    ) {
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
    if (
      [...this.returnRequests.values()].some(
        (request) =>
          request.id !== current.id &&
          request.manualPayoutReference === input.payoutReference,
      )
    ) {
      throw new DomainError(
        409,
        "MANUAL_PAYOUT_REFERENCE_REUSED",
        "Manual payout reference is already linked to another return",
      );
    }
    const acceptedItems = current.items.filter(
      (item) => item.resolution === "refund" && item.acceptedQuantity > 0,
    );
    if (!acceptedItems.length || amountPaise <= 0) {
      throw new DomainError(
        409,
        "RETURN_NOT_REFUNDABLE",
        "Inspection did not approve any refundable quantity",
      );
    }
    const staged = acceptedItems.map((item) => {
      const orderItem = order.items.find((candidate) => candidate.id === item.orderItemId);
      const refundedQuantity = this.refundedQuantities.get(item.orderItemId) ?? 0;
      if (
        !orderItem ||
        refundedQuantity + item.acceptedQuantity > orderItem.quantity
      ) {
        return null;
      }
      const stock =
        item.condition === "resellable"
          ? this.inventory.get(orderItem.variantId) ?? null
          : null;
      if (item.condition === "resellable" && !stock) return null;
      return { item, orderItem, refundedQuantity };
    });
    if (staged.some((entry) => entry === null)) {
      throw new DomainError(
        409,
        "RETURN_INVENTORY_RECONCILIATION_REQUIRED",
        "Return quantities or restock inventory changed before payout confirmation",
      );
    }

    const timestamp = input.now.toISOString();
    let restocked = false;
    for (const entry of staged) {
      if (!entry) continue;
      this.refundedQuantities.set(
        entry.item.orderItemId,
        entry.refundedQuantity + entry.item.acceptedQuantity,
      );
      if (entry.item.condition !== "resellable") continue;
      const stock = this.inventory.get(entry.orderItem.variantId)!;
      this.inventory.set(entry.orderItem.variantId, {
        ...stock,
        onHand: stock.onHand + entry.item.acceptedQuantity,
        version: stock.version + 1,
        updatedAt: timestamp,
      });
      const movement: InventoryMovement = {
        id: this.nextId("move"),
        variantId: entry.orderItem.variantId,
        delta: entry.item.acceptedQuantity,
        reason: "return_qc_restock",
        reference: current.id,
        note: entry.item.inspectionNote,
        createdBy: "system",
        createdAt: timestamp,
      };
      this.movements.set(movement.id, movement);
      restocked = true;
    }
    const refunded = {
      ...current,
      status: "refunded" as const,
      manualPayoutReference: input.payoutReference,
      manualPayoutIdempotencyHash: input.idempotencyKeyHash,
      payoutConfirmedAt: timestamp,
      restockedAt: restocked ? timestamp : current.restockedAt,
      closedAt: timestamp,
      adminNote: input.adminNote ?? current.adminNote,
      updatedAt: timestamp,
    };
    this.returnRequests.set(current.id, refunded);
    this.orders.set(order.id, {
      ...order,
      fulfillmentStatus: "returned",
      updatedAt: timestamp,
      statusHistory: [
        ...order.statusHistory,
        {
          id: this.nextId("status"),
          orderStatus: order.orderStatus,
          paymentStatus: order.paymentStatus,
          fulfillmentStatus: "returned",
          note: `COD manual payout confirmed: ${input.payoutReference}`,
          createdAt: timestamp,
        },
      ],
    });
    this.outbox.set(input.outbox.id, {
      ...clone(input.outbox),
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
    if (input.auditLog) this.auditLogs.set(input.auditLog.id, clone(input.auditLog));
    return { return: this.presentReturn(refunded), amountPaise, replayed: false };
  }

  async saveShipment(shipment: Shipment): Promise<void> {
    this.shipments.set(shipment.id, clone(shipment));
  }

  async claimShipmentCreation(input: {
    orderId: string;
    reverse: boolean;
    returnId?: string;
    claimId: string;
    now: Date;
  }): Promise<"claimed" | "existing"> {
    const order = this.orders.get(input.orderId);
    if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Shipment order was not found");
    const unsettledRefund = [...this.refunds.values()].some(
      (refund) =>
        refund.paymentId === [...this.payments.values()].find(
          (payment) => payment.orderId === input.orderId,
        )?.id &&
        (refund.status === "created" || refund.status === "pending"),
    );
    if (unsettledRefund) {
      throw new DomainError(
        409,
        "REFUND_IN_PROGRESS",
        "Shipment cannot be created while a refund is in progress",
      );
    }
    if (input.reverse) {
      if (!input.returnId) {
        throw new DomainError(400, "RETURN_ID_REQUIRED", "Reverse shipment must be bound to a return request");
      }
      const returnRequest = this.returnRequests.get(input.returnId);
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
      !["confirmed", "processing"].includes(order.orderStatus) ||
      !["captured", "partially_refunded", "not_required"].includes(order.paymentStatus) ||
      !["reserved", "unfulfilled", "picking", "packed"].includes(order.fulfillmentStatus)
    ) {
      throw new DomainError(409, "ORDER_NOT_READY_TO_SHIP", "Order is not ready to ship");
    }
    const key = `${input.orderId}:${input.reverse ? "reverse" : "outbound"}`;
    const existingClaim = this.shipmentClaims.get(key);
    const existingShipment = [...this.shipments.values()].find(
      (shipment) => shipment.orderId === input.orderId && shipment.reverse === input.reverse,
    );
    if (input.reverse && input.returnId && existingShipment) {
      const returnRequest = this.returnRequests.get(input.returnId)!;
      if (returnRequest.shipmentId && returnRequest.shipmentId !== existingShipment.id) {
        throw new DomainError(409, "RETURN_SHIPMENT_CONFLICT", "Return is bound to another reverse shipment");
      }
      this.returnRequests.set(input.returnId, {
        ...returnRequest,
        shipmentId: existingShipment.id,
        updatedAt: input.now.toISOString(),
      });
    }
    if (
      (existingClaim && Date.parse(existingClaim.createdAt) > input.now.getTime() - 2 * 60_000) ||
      existingShipment
    ) {
      return "existing";
    }
    this.shipmentClaims.set(key, { claimId: input.claimId, createdAt: input.now.toISOString() });
    if (input.reverse && input.returnId) {
      const returnRequest = this.returnRequests.get(input.returnId)!;
      if (returnRequest.shipmentId && returnRequest.shipmentId !== input.claimId) {
        throw new DomainError(409, "RETURN_SHIPMENT_CONFLICT", "Return is bound to another reverse shipment");
      }
      this.returnRequests.set(input.returnId, {
        ...returnRequest,
        shipmentId: input.claimId,
        updatedAt: input.now.toISOString(),
      });
    }
    return "claimed";
  }

  async finalizeShipment(input: {
    shipment: Shipment;
    order: Order;
    outbox: OutboxMessage | null;
    claimId: string | null;
    webhook: { provider: WebhookEvent["provider"]; externalId: string } | null;
    now: Date;
  }): Promise<void> {
    const linkedReturn = input.shipment.reverse
      ? [...this.returnRequests.values()].find(
          (returnRequest) => returnRequest.shipmentId === input.shipment.id,
        )
      : null;
    if (input.shipment.reverse && !linkedReturn) {
      throw new DomainError(
        409,
        "RETURN_SHIPMENT_BINDING_REQUIRED",
        "Reverse shipment is not bound to a return request",
      );
    }
    if (input.claimId) {
      const key = `${input.shipment.orderId}:${input.shipment.reverse ? "reverse" : "outbound"}`;
      const claim = this.shipmentClaims.get(key);
      const currentOrder = this.orders.get(input.order.id);
      if (!claim || claim.claimId !== input.claimId || input.shipment.id !== input.claimId) {
        throw new DomainError(409, "SHIPMENT_CLAIM_LOST", "Shipment creation lease is no longer owned");
      }
      const payment = [...this.payments.values()].find(
        (candidate) => candidate.orderId === input.order.id,
      );
      const unsettledRefund = [...this.refunds.values()].some(
        (refund) =>
          refund.paymentId === payment?.id &&
          (refund.status === "created" || refund.status === "pending"),
      );
      if (unsettledRefund) {
        throw new DomainError(
          409,
          "REFUND_IN_PROGRESS",
          "Shipment cannot be finalized while a refund is in progress",
        );
      }
      const eligible = input.shipment.reverse
        ? currentOrder && ["delivered", "return_requested"].includes(currentOrder.fulfillmentStatus)
        : currentOrder &&
          ["confirmed", "processing"].includes(currentOrder.orderStatus) &&
          ["captured", "partially_refunded", "not_required"].includes(
            currentOrder.paymentStatus,
          ) &&
          ["reserved", "unfulfilled", "picking", "packed"].includes(
            currentOrder.fulfillmentStatus,
          );
      if (!eligible) {
        throw new DomainError(409, "ORDER_NOT_READY_TO_SHIP", "Order changed while shipment was being created");
      }
    }
    this.shipments.set(input.shipment.id, clone(input.shipment));
    this.orders.set(input.order.id, clone(input.order));
    if (linkedReturn) {
      const normalizedStatus = input.shipment.status.toLowerCase().replace(/[ -]+/g, "_");
      if (
        normalizedStatus === "delivered" &&
        !["received", "inspected", "refund_pending", "refunded", "closed"].includes(
          linkedReturn.status,
        )
      ) {
        const timestamp = input.now.toISOString();
        this.returnRequests.set(linkedReturn.id, {
          ...linkedReturn,
          status: "received",
          receivedAt: timestamp,
          updatedAt: timestamp,
        });
        const notificationId = this.nextId("outbox");
        this.outbox.set(notificationId, {
          id: notificationId,
          topic: "return.received",
          recipient: input.order.customerEmail,
          payload: {
            orderNumber: input.order.publicId,
            returnId: linkedReturn.id,
            returnNumber: linkedReturn.returnNumber,
          },
          status: "pending",
          attempts: 0,
          nextAttemptAt: timestamp,
          lastError: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        });
      } else if (
        ["picked_up", "in_transit", "out_for_delivery"].includes(normalizedStatus) &&
        ["approved", "pickup_scheduled"].includes(linkedReturn.status)
      ) {
        this.returnRequests.set(linkedReturn.id, {
          ...linkedReturn,
          status: "in_transit",
          updatedAt: input.now.toISOString(),
        });
      }
    }
    if (input.outbox) this.outbox.set(input.outbox.id, clone(input.outbox));
    if (input.webhook) {
      const key = `${input.webhook.provider}:${input.webhook.externalId}`;
      const event = this.webhookEvents.get(key);
      if (event) {
        this.webhookEvents.set(key, {
          ...event,
          status: "processed",
          processedAt: input.now.toISOString(),
          lastError: null,
        });
      }
    }
  }

  async getShipmentById(id: string): Promise<Shipment | null> {
    const shipment = this.shipments.get(id);
    return shipment ? clone(shipment) : null;
  }

  async getShipmentByOrderId(
    orderId: string,
    direction: "outbound" | "reverse",
  ): Promise<Shipment | null> {
    const reverse = direction === "reverse";
    const shipment = [...this.shipments.values()].find(
      (item) => item.orderId === orderId && item.reverse === reverse,
    );
    return shipment ? clone(shipment) : null;
  }

  async listShipments(): Promise<Shipment[]> {
    return [...this.shipments.values()].map(clone);
  }

  async saveAdminUser(user: AdminUser): Promise<void> {
    this.admins.set(user.id, clone(user));
  }

  async getAdminUserById(id: string): Promise<AdminUser | null> {
    const admin = this.admins.get(id);
    return admin ? clone(admin) : null;
  }

  async getAdminUserByEmail(email: string): Promise<AdminUser | null> {
    const admin = [...this.admins.values()].find((item) => item.email === email.toLowerCase());
    return admin ? clone(admin) : null;
  }

  async saveAdminLoginChallenge(challenge: AdminLoginChallenge, token: string): Promise<void> {
    this.loginChallenges.set(sha256(token), clone(challenge));
  }

  async consumeAdminLoginChallenge(token: string, now: Date): Promise<AdminLoginChallenge | null> {
    const tokenHash = sha256(token);
    const challenge = this.loginChallenges.get(tokenHash);
    if (!challenge || challenge.consumedAt || Date.parse(challenge.expiresAt) <= now.getTime()) return null;
    const consumed = { ...challenge, consumedAt: now.toISOString() };
    this.loginChallenges.set(tokenHash, consumed);
    return clone(consumed);
  }

  async saveAdminSession(session: AdminSession, token: string): Promise<void> {
    this.adminSessions.set(session.id, clone(session));
    this.adminSessionTokens.set(sha256(token), session.id);
  }

  async getAdminSessionByToken(token: string): Promise<AdminSession | null> {
    const id = this.adminSessionTokens.get(sha256(token));
    const session = id ? this.adminSessions.get(id) : undefined;
    return session ? clone(session) : null;
  }

  async touchAdminSession(id: string, now: Date): Promise<void> {
    const session = this.adminSessions.get(id);
    if (session) this.adminSessions.set(id, { ...session, lastSeenAt: now.toISOString() });
  }

  async revokeAdminSession(id: string): Promise<void> {
    this.adminSessions.delete(id);
    for (const [tokenHash, sessionId] of this.adminSessionTokens) {
      if (sessionId === id) this.adminSessionTokens.delete(tokenHash);
    }
  }

  async recordAdminLoginFailure(
    adminUserId: string,
    now: Date,
    maxAttempts: number,
    lockMinutes: number,
  ): Promise<AdminUser | null> {
    const user = this.admins.get(adminUserId);
    if (!user) return null;
    const failedLoginCount = user.failedLoginCount + 1;
    const lockedUntil =
      failedLoginCount >= maxAttempts
        ? new Date(now.getTime() + lockMinutes * 60_000).toISOString()
        : user.lockedUntil;
    const updated = { ...user, failedLoginCount, lockedUntil };
    this.admins.set(adminUserId, updated);
    return clone(updated);
  }

  async recordAdminLoginSuccess(adminUserId: string, now: Date): Promise<AdminUser | null> {
    const user = this.admins.get(adminUserId);
    if (!user) return null;
    const updated = {
      ...user,
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: now.toISOString(),
    };
    this.admins.set(adminUserId, updated);
    return clone(updated);
  }

  async saveAuditLog(log: AuditLog): Promise<void> {
    this.auditLogs.set(log.id, clone(log));
  }

  async listAuditLogs(): Promise<AuditLog[]> {
    return [...this.auditLogs.values()].map(clone).reverse();
  }

  async claimWebhookEvent(event: WebhookEvent, now: Date = new Date()): Promise<boolean> {
    const key = `${event.provider}:${event.externalId}`;
    const existing = this.webhookEvents.get(key);
    const claimedAt = this.webhookClaimedAt.get(key);
    const staleProcessing =
      existing?.status === "processing" &&
      claimedAt !== undefined &&
      Date.parse(claimedAt) <= now.getTime() - 5 * 60_000;
    if (existing && existing.status !== "failed" && !staleProcessing) return false;
    this.webhookEvents.set(key, clone({ ...event, status: "processing", processedAt: null }));
    this.webhookClaimedAt.set(key, now.toISOString());
    return true;
  }

  async completeWebhookEvent(
    provider: WebhookEvent["provider"],
    externalId: string,
    outcome: { status: "processed" | "failed"; processedAt: string | null; lastError: string | null },
  ): Promise<void> {
    const key = `${provider}:${externalId}`;
    const existing = this.webhookEvents.get(key);
    if (!existing) throw new DomainError(404, "WEBHOOK_EVENT_NOT_FOUND", "Webhook event was not claimed");
    this.webhookEvents.set(key, clone({ ...existing, ...outcome }));
  }

  async saveOutboxMessage(message: OutboxMessage): Promise<void> {
    this.outbox.set(message.id, clone(message));
  }

  async claimOutboxMessages(input: {
    workerId: string;
    limit: number;
    now: Date;
    staleBefore: Date;
  }): Promise<OutboxMessage[]> {
    void input.workerId;
    const claimed: OutboxMessage[] = [];
    for (const message of this.outbox.values()) {
      const due =
        (message.status === "pending" || message.status === "failed") &&
        Date.parse(message.nextAttemptAt) <= input.now.getTime();
      const stale =
        message.status === "processing" &&
        Date.parse(message.updatedAt) <= input.staleBefore.getTime();
      if (!due && !stale) continue;
      const processing: OutboxMessage = {
        ...message,
        status: "processing",
        attempts: message.attempts + 1,
        updatedAt: input.now.toISOString(),
      };
      this.outbox.set(processing.id, processing);
      this.outboxLeaseOwners.set(processing.id, input.workerId);
      claimed.push(clone(processing));
      if (claimed.length >= input.limit) break;
    }
    return claimed;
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
    const message = this.outbox.get(input.id);
    if (
      !message ||
      message.status !== "processing" ||
      message.attempts !== input.expectedAttempts ||
      this.outboxLeaseOwners.get(input.id) !== input.workerId
    ) {
      return false;
    }
    this.outbox.set(input.id, {
      ...message,
      status: input.status,
      nextAttemptAt: input.nextAttemptAt.toISOString(),
      lastError: input.lastError,
      updatedAt: input.now.toISOString(),
    });
    this.outboxLeaseOwners.delete(input.id);
    return true;
  }

  async retryOutboxMessage(id: string, now: Date): Promise<OutboxMessage | null> {
    const message = this.outbox.get(id);
    if (!message) return null;
    if (message.status === "sent") {
      throw new DomainError(409, "OUTBOX_ALREADY_SENT", "A sent notification cannot be queued again");
    }
    if (message.status === "processing") {
      throw new DomainError(409, "OUTBOX_IN_PROGRESS", "Notification is currently being delivered");
    }
    if (message.status === "pending") return clone(message);
    const updated: OutboxMessage = {
      ...message,
      status: "pending",
      attempts: message.status === "dead_letter" ? 0 : message.attempts,
      nextAttemptAt: now.toISOString(),
      lastError: null,
      updatedAt: now.toISOString(),
    };
    this.outbox.set(id, updated);
    this.outboxLeaseOwners.delete(id);
    return clone(updated);
  }

  async getOutboxMessage(id: string): Promise<OutboxMessage | null> {
    const message = this.outbox.get(id);
    return message ? clone(message) : null;
  }

  async listOutboxMessages(): Promise<OutboxMessage[]> {
    return [...this.outbox.values()].map(clone);
  }

  async cleanupExpiredData(input: {
    now: Date;
    webhookRetentionBefore: Date;
    revokedSessionRetentionBefore: Date;
  }): Promise<CleanupResult> {
    void input.revokedSessionRetentionBefore;
    const result: CleanupResult = {
      guestSessions: 0,
      adminSessions: 0,
      loginChallenges: 0,
      idempotencyKeys: 0,
      webhookEvents: 0,
    };

    for (const [id, session] of this.guestSessions) {
      if (Date.parse(session.expiresAt) > input.now.getTime()) continue;
      this.guestSessions.delete(id);
      for (const [tokenHash, sessionId] of this.guestSessionTokens) {
        if (sessionId === id) this.guestSessionTokens.delete(tokenHash);
      }
      result.guestSessions += 1;
    }
    for (const [id, session] of this.adminSessions) {
      if (Date.parse(session.expiresAt) > input.now.getTime()) continue;
      this.adminSessions.delete(id);
      for (const [tokenHash, sessionId] of this.adminSessionTokens) {
        if (sessionId === id) this.adminSessionTokens.delete(tokenHash);
      }
      result.adminSessions += 1;
    }
    for (const [tokenHash, challenge] of this.loginChallenges) {
      if (Date.parse(challenge.expiresAt) > input.now.getTime()) continue;
      this.loginChallenges.delete(tokenHash);
      result.loginChallenges += 1;
    }
    for (const [key, record] of this.idempotency) {
      const ttl = key.startsWith("refund:") ? REFUND_IDEMPOTENCY_TTL_MS : IDEMPOTENCY_TTL_MS;
      if (Date.parse(record.createdAt) + ttl > input.now.getTime()) continue;
      this.idempotency.delete(key);
      result.idempotencyKeys += 1;
    }
    for (const [key, event] of this.webhookEvents) {
      if (
        event.status !== "processed" ||
        event.processedAt === null ||
        Date.parse(event.processedAt) > input.webhookRetentionBefore.getTime()
      ) {
        continue;
      }
      this.webhookEvents.delete(key);
      this.webhookClaimedAt.delete(key);
      result.webhookEvents += 1;
    }
    return result;
  }
}
