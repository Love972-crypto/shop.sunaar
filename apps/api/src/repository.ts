import type {
  AdminLoginChallenge,
  AdminSession,
  AdminUser,
  AuditLog,
  Cart,
  CheckoutQuote,
  Collection,
  GuestSession,
  IdempotencyRecord,
  InventoryMovement,
  InventoryRecord,
  InventoryReservation,
  Order,
  OutboxMessage,
  Payment,
  Product,
  Refund,
  ReturnRequest,
  Shipment,
  WebhookEvent,
  Wishlist,
} from "./domain.js";
import type { AppConfig } from "./config.js";

export type CleanupResult = {
  guestSessions: number;
  adminSessions: number;
  loginChallenges: number;
  idempotencyKeys: number;
  webhookEvents: number;
};

export type ShipmentDirection = "outbound" | "reverse";

export type CreateProductWithOpeningStockInput = {
  product: Product;
  openingStock: Readonly<Record<string, number>>;
  actorId: string;
  auditLog: AuditLog;
  idempotency: IdempotencyRecord;
  now: Date;
};

export type CreateProductWithOpeningStockResult = {
  productId: string;
  replayed: boolean;
};

export interface CommerceRepository {
  readonly driver: "memory" | "mysql";
  ping(): Promise<void>;
  close(): Promise<void>;
  nextId(prefix: string): string;
  nextOrderNumber(now: Date): string;

  listProducts(includeInactive?: boolean): Promise<Product[]>;
  getProductById(id: string): Promise<Product | null>;
  getProductBySlug(slug: string): Promise<Product | null>;
  saveProduct(product: Product): Promise<void>;
  createProductWithOpeningStock(
    input: CreateProductWithOpeningStockInput,
  ): Promise<CreateProductWithOpeningStockResult>;
  listCollections(): Promise<Collection[]>;
  getCollectionBySlug(slug: string): Promise<Collection | null>;

  getInventory(variantId: string): Promise<InventoryRecord | null>;
  listInventory(): Promise<InventoryRecord[]>;
  adjustInventory(input: {
    variantId: string;
    delta: number;
    expectedVersion?: number;
    auditLog?: AuditLog;
    reason: string;
    reference: string | null;
    note: string | null;
    createdBy: string;
    now: Date;
  }): Promise<{ inventory: InventoryRecord; movement: InventoryMovement }>;
  reserveInventory(input: {
    orderId: string;
    lines: Array<{ variantId: string; quantity: number }>;
    expiresAt: Date;
    now: Date;
  }): Promise<InventoryReservation[]>;
  createOrderWithReservations(input: {
    order: Order;
    lines: Array<{ variantId: string; quantity: number }>;
    expiresAt: Date;
    now: Date;
  }): Promise<void>;
  commitReservations(orderId: string, now: Date): Promise<void>;
  releaseReservations(orderId: string, status: "released" | "expired", now: Date): Promise<void>;
  expireReservations(now: Date): Promise<string[]>;
  listReservations(orderId?: string): Promise<InventoryReservation[]>;

  getGuestSessionByToken(token: string): Promise<GuestSession | null>;
  saveGuestSession(session: GuestSession, token: string): Promise<void>;
  getCart(sessionId: string, now: Date): Promise<Cart>;
  saveCart(cart: Cart): Promise<void>;
  saveCartIfVersion(cart: Cart, expectedVersion: number): Promise<boolean>;
  getWishlist(sessionId: string, now: Date): Promise<Wishlist>;
  saveWishlist(wishlist: Wishlist): Promise<void>;
  saveWishlistIfVersion(wishlist: Wishlist, expectedVersion: number): Promise<boolean>;

  saveQuote(quote: CheckoutQuote): Promise<void>;
  getQuote(idOrToken: string): Promise<CheckoutQuote | null>;
  claimIdempotency(record: IdempotencyRecord): Promise<"claimed" | "replay" | "conflict">;
  getIdempotency(scope: string, key: string, now?: Date): Promise<IdempotencyRecord | null>;
  deleteIdempotency(scope: string, key: string): Promise<void>;

  saveOrder(order: Order): Promise<void>;
  getOrderById(id: string): Promise<Order | null>;
  getOrderByPublicId(publicId: string): Promise<Order | null>;
  listOrders(): Promise<Order[]>;
  savePayment(payment: Payment): Promise<void>;
  createOrGetActivePayment(input: {
    payment: Payment;
    now: Date;
  }): Promise<{ payment: Payment; created: boolean }>;
  finalizePaymentOrderCreation(input: {
    paymentId: string;
    expectedUpdatedAt: string;
    providerOrderId: string;
    now: Date;
  }): Promise<{ payment: Payment; reservationExpiresAt: string }>;
  applyPaymentCapture(input: {
    payment: Payment;
    order: Order;
    cart: Cart;
    outbox: OutboxMessage;
    reconciliationOutbox: OutboxMessage;
    webhook: { provider: WebhookEvent["provider"]; externalId: string };
    now: Date;
  }): Promise<"applied" | "already_applied" | "reconciliation_required">;
  applyPaymentNonCapture(input: {
    payment: Payment;
    order: Order;
    releaseReservations: boolean;
    outbox: OutboxMessage | null;
    webhook: { provider: WebhookEvent["provider"]; externalId: string } | null;
    now: Date;
  }): Promise<"applied" | "ignored">;
  finalizeCodOrder(input: {
    order: Order;
    cart: Cart;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<void>;
  getPaymentById(id: string): Promise<Payment | null>;
  getPaymentByOrderId(orderId: string): Promise<Payment | null>;
  getPaymentByProviderOrderId(providerOrderId: string): Promise<Payment | null>;
  saveRefund(refund: Refund): Promise<void>;
  claimRefund(input: {
    paymentId: string;
    refund: Refund;
    returnId?: string;
    amountPaise: number;
    expectedRefundedPaise: number;
    auditLog?: AuditLog;
    now: Date;
  }): Promise<"claimed" | "existing" | "conflict">;
  finalizeRefund(input: {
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
  }): Promise<"applied" | "already_applied" | "reconciliation_required">;
  getRefundById(id: string): Promise<Refund | null>;
  getRefundByProviderRefundId(providerRefundId: string): Promise<Refund | null>;
  getRefundReplacement(refundId: string): Promise<Refund | null>;
  listRefunds(paymentId: string): Promise<Refund[]>;
  cancelCodOrderAndRestock(input: {
    order: Order;
    outbox: OutboxMessage | null;
    now: Date;
  }): Promise<Order>;
  cancelUnpaidOrder(input: {
    order: Order;
    payment: Payment | null;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<Order>;

  createReturnRequest(input: {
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
  }>;
  listReturns(): Promise<ReturnRequest[]>;
  getReturnById(returnId: string): Promise<ReturnRequest | null>;
  approveReturn(input: {
    returnId: string;
    adminNote: string | null;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<ReturnRequest>;
  receiveReturn(input: {
    returnId: string;
    adminNote: string | null;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<ReturnRequest>;
  inspectReturn(input: {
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
  }): Promise<ReturnRequest>;
  closeRejectedReturn(input: {
    returnId: string;
    adminNote: string | null;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<ReturnRequest>;
  confirmManualReturnPayout(input: {
    returnId: string;
    payoutReference: string;
    idempotencyKeyHash: string;
    adminNote: string | null;
    auditLog?: AuditLog;
    outbox: OutboxMessage;
    now: Date;
  }): Promise<{ return: ReturnRequest; amountPaise: number; replayed: boolean }>;

  saveShipment(shipment: Shipment): Promise<void>;
  claimShipmentCreation(input: {
    orderId: string;
    reverse: boolean;
    returnId?: string;
    claimId: string;
    now: Date;
  }): Promise<"claimed" | "existing">;
  finalizeShipment(input: {
    shipment: Shipment;
    order: Order;
    claimId: string | null;
    outbox: OutboxMessage | null;
    webhook: { provider: WebhookEvent["provider"]; externalId: string } | null;
    now: Date;
  }): Promise<void>;
  getShipmentById(id: string): Promise<Shipment | null>;
  getShipmentByOrderId(
    orderId: string,
    direction: ShipmentDirection,
  ): Promise<Shipment | null>;
  listShipments(): Promise<Shipment[]>;

  saveAdminUser(user: AdminUser): Promise<void>;
  getAdminUserById(id: string): Promise<AdminUser | null>;
  getAdminUserByEmail(email: string): Promise<AdminUser | null>;
  saveAdminLoginChallenge(challenge: AdminLoginChallenge, token: string): Promise<void>;
  consumeAdminLoginChallenge(token: string, now: Date): Promise<AdminLoginChallenge | null>;
  saveAdminSession(session: AdminSession, token: string): Promise<void>;
  getAdminSessionByToken(token: string): Promise<AdminSession | null>;
  touchAdminSession(id: string, now: Date): Promise<void>;
  revokeAdminSession(id: string, now: Date): Promise<void>;
  recordAdminLoginFailure(
    adminUserId: string,
    now: Date,
    maxAttempts: number,
    lockMinutes: number,
  ): Promise<AdminUser | null>;
  recordAdminLoginSuccess(adminUserId: string, now: Date): Promise<AdminUser | null>;
  saveAuditLog(log: AuditLog): Promise<void>;
  listAuditLogs(): Promise<AuditLog[]>;

  claimWebhookEvent(event: WebhookEvent, now?: Date): Promise<boolean>;
  completeWebhookEvent(
    provider: WebhookEvent["provider"],
    externalId: string,
    outcome: { status: "processed" | "failed"; processedAt: string | null; lastError: string | null },
  ): Promise<void>;
  saveOutboxMessage(message: OutboxMessage): Promise<void>;
  claimOutboxMessages(input: {
    workerId: string;
    limit: number;
    now: Date;
    staleBefore: Date;
  }): Promise<OutboxMessage[]>;
  completeOutboxMessage(input: {
    id: string;
    workerId: string;
    expectedAttempts: number;
    status: "sent" | "failed" | "dead_letter";
    nextAttemptAt: Date;
    lastError: string | null;
    now: Date;
  }): Promise<boolean>;
  retryOutboxMessage(id: string, now: Date): Promise<OutboxMessage | null>;
  getOutboxMessage(id: string): Promise<OutboxMessage | null>;
  listOutboxMessages(): Promise<OutboxMessage[]>;
  cleanupExpiredData(input: {
    now: Date;
    webhookRetentionBefore: Date;
    revokedSessionRetentionBefore: Date;
  }): Promise<CleanupResult>;
}

export const createRepository = async (config: AppConfig): Promise<CommerceRepository> => {
  if (config.storeDriver === "memory") {
    const { InMemoryCommerceRepository } = await import("./repository-memory.js");
    return new InMemoryCommerceRepository();
  }

  const { createMySqlCommerceRepository } = await import("./repository-mysql.js");
  return createMySqlCommerceRepository({
    databaseUrl: config.databaseUrl,
    encryptionKey: config.adminDataEncryptionKey || config.cookieSecret,
    mediaOrigin: config.mediaOrigin,
  });
};
