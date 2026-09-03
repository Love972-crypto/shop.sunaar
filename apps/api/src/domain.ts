import type {
  JewellerySpecifications,
  ProductOptionValues,
} from "@sunaar/contracts";

export type ISODateTime = string;

export type ProductStatus = "draft" | "active" | "archived";
export type ReservationStatus = "active" | "committed" | "released" | "expired";
export type OrderStatus =
  | "draft"
  | "payment_pending"
  | "confirmed"
  | "processing"
  | "completed"
  | "cancelled";
export type PaymentStatus =
  | "not_required"
  | "pending"
  | "authorized"
  | "captured"
  | "failed"
  | "partially_refunded"
  | "refunded";
export type FulfillmentStatus =
  | "unfulfilled"
  | "reserved"
  | "picking"
  | "packed"
  | "shipped"
  | "delivered"
  | "cancelled"
  | "return_requested"
  | "return_in_transit"
  | "returned"
  | "rto";

export type ProductVariant = {
  id: string;
  productId: string;
  sku: string;
  size: string;
  optionValues: ProductOptionValues;
  optionSignature: string;
  pricePaise: number;
  compareAtPaise: number | null;
  active: boolean;
};

/**
 * Media metadata is authoritative only after LocalProductMediaStorage has
 * re-read the uploaded bytes. Seeded legacy products may omit this field and
 * continue to use the presentation fallback below the repository boundary.
 */
export type ProductMedia = {
  id: string;
  type: "image";
  url: string;
  alt: string;
  width: number;
  height: number;
  position: number;
  contentType: "image/jpeg" | "image/png" | "image/webp" | "image/avif";
  bytes: number;
  storageKey: string;
};

export type Product = {
  id: string;
  slug: string;
  name: string;
  category: string;
  categoryLabel: string;
  description: string;
  specifications: JewellerySpecifications;
  commerceMode: "demo";
  careInstructions: string;
  image: string;
  alternateImage: string | null;
  media?: ProductMedia[];
  badge: "New" | "Bestseller" | "Limited" | null;
  occasions: string[];
  tags: string[];
  collectionSlugs: string[];
  status: ProductStatus;
  variants: ProductVariant[];
  publishedAt?: ISODateTime | null;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
};

export type Collection = {
  id: string;
  slug: string;
  name: string;
  description: string;
  image: string;
  active: boolean;
};

export type InventoryRecord = {
  variantId: string;
  onHand: number;
  reserved: number;
  version: number;
  updatedAt: ISODateTime;
};

export type InventoryMovement = {
  id: string;
  variantId: string;
  delta: number;
  reason: string;
  reference: string | null;
  note: string | null;
  createdBy: string;
  createdAt: ISODateTime;
};

export type InventoryReservation = {
  id: string;
  orderId: string;
  variantId: string;
  quantity: number;
  status: ReservationStatus;
  expiresAt: ISODateTime;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
};

export type GuestSession = {
  id: string;
  csrfTokenHash: string;
  createdAt: ISODateTime;
  expiresAt: ISODateTime;
};

export type CartItem = {
  id: string;
  variantId: string;
  quantity: number;
  snapshot?: {
    optionValues: ProductOptionValues;
    optionSignature: string;
    specifications: JewellerySpecifications;
    commerceMode: "demo";
  };
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
};

export type Cart = {
  id: string;
  sessionId: string;
  version: number;
  items: CartItem[];
  updatedAt: ISODateTime;
};

export type Wishlist = {
  id: string;
  sessionId: string;
  version: number;
  variantIds: string[];
  updatedAt: ISODateTime;
};

export type Address = {
  fullName: string;
  phone: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: "IN";
};

export type QuoteLine = {
  cartItemId: string;
  productId: string;
  productSlug: string;
  variantId: string;
  sku: string;
  productName: string;
  size: string;
  optionValues: ProductOptionValues;
  optionSignature: string;
  specifications: JewellerySpecifications;
  commerceMode: "demo";
  image: string;
  unitPricePaise: number;
  quantity: number;
  lineTotalPaise: number;
};

export type CheckoutQuote = {
  id: string;
  token: string;
  sessionId: string;
  cartId: string;
  cartVersion: number;
  lines: QuoteLine[];
  subtotalPaise: number;
  shippingPaise: number;
  totalPaise: number;
  currency: "INR";
  postalCode: string;
  shippingAddress: Address;
  expiresAt: ISODateTime;
  createdAt: ISODateTime;
};

export type OrderItemSnapshot = QuoteLine & {
  id: string;
};

export type OrderStatusEvent = {
  id: string;
  orderStatus: OrderStatus;
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  note: string;
  createdAt: ISODateTime;
};

export type Order = {
  id: string;
  publicId: string;
  sessionId: string;
  quoteId: string;
  customerEmail: string;
  paymentMethod: "razorpay" | "cod";
  orderStatus: OrderStatus;
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  currency: "INR";
  subtotalPaise: number;
  shippingPaise: number;
  totalPaise: number;
  shippingAddress: Address;
  items: OrderItemSnapshot[];
  statusHistory: OrderStatusEvent[];
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
};

export type Payment = {
  id: string;
  orderId: string;
  provider: "razorpay" | "cod";
  providerOrderId: string | null;
  providerPaymentId: string | null;
  amountPaise: number;
  refundedPaise: number;
  status: PaymentStatus;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
};

export type Refund = {
  id: string;
  paymentId: string;
  providerRefundId: string | null;
  providerIdempotencyKey: string | null;
  supersedesRefundId: string | null;
  status: "created" | "pending" | "processed" | "failed";
  amountPaise: number;
  reason: string;
  restockRequested: boolean;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
};

export type ReturnStatus =
  | "requested"
  | "approved"
  | "rejected"
  | "pickup_scheduled"
  | "in_transit"
  | "received"
  | "inspected"
  | "refund_pending"
  | "refunded"
  | "closed"
  | "cancelled";

export type ReturnItemCondition = "pending" | "resellable" | "damaged" | "missing";
export type ReturnItemResolution = "refund" | "replacement" | "store_credit" | "reject";

export type ReturnItem = {
  id: string;
  orderItemId: string;
  requestedQuantity: number;
  acceptedQuantity: number;
  reason: string;
  customerNote: string | null;
  condition: ReturnItemCondition;
  resolution: ReturnItemResolution | null;
  refundAmountPaise: number;
  inspectionNote: string | null;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
};

export type ReturnRequest = {
  id: string;
  returnNumber: string;
  orderId: string;
  shipmentId: string | null;
  refundId: string | null;
  manualPayoutReference: string | null;
  status: ReturnStatus;
  reason: string;
  customerNote: string | null;
  adminNote: string | null;
  items: ReturnItem[];
  requestedAt: ISODateTime;
  approvedAt: ISODateTime | null;
  receivedAt: ISODateTime | null;
  inspectedAt: ISODateTime | null;
  restockedAt: ISODateTime | null;
  payoutConfirmedAt: ISODateTime | null;
  closedAt: ISODateTime | null;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
};

export type ShipmentEvent = {
  id: string;
  status: string;
  location: string | null;
  message: string;
  occurredAt: ISODateTime;
};

export type Shipment = {
  id: string;
  orderId: string;
  provider: "shiprocket";
  providerShipmentId: string;
  awb: string;
  courier: string;
  labelUrl: string;
  pickupScheduled: boolean;
  reverse: boolean;
  status: string;
  events: ShipmentEvent[];
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
};

export type AdminRole =
  | "owner"
  | "manager"
  | "catalogue"
  | "fulfilment"
  | "support"
  | "analyst";
export type AdminPermission =
  | "admin.users.read"
  | "admin.users.write"
  | "catalogue.read"
  | "catalogue.write"
  | "catalogue.publish"
  | "inventory.read"
  | "inventory.adjust"
  | "orders.read"
  | "orders.manage"
  | "payments.read"
  | "payments.refund"
  | "shipments.read"
  | "shipments.manage"
  | "returns.read"
  | "returns.manage"
  | "reports.read"
  | "audit.read"
  | "settings.read"
  | "settings.write";

export type AdminUser = {
  id: string;
  email: string;
  displayName: string;
  passwordSalt: string;
  passwordHash: string;
  totpSecret: string;
  roles: AdminRole[];
  active: boolean;
  failedLoginCount: number;
  lockedUntil: ISODateTime | null;
  lastLoginAt: ISODateTime | null;
  createdAt: ISODateTime;
};

export type AdminSession = {
  id: string;
  adminUserId: string;
  csrfTokenHash: string;
  createdAt: ISODateTime;
  lastSeenAt: ISODateTime;
  expiresAt: ISODateTime;
};

export type AdminLoginChallenge = {
  id: string;
  adminUserId: string;
  createdAt: ISODateTime;
  expiresAt: ISODateTime;
  consumedAt: ISODateTime | null;
};

export type AuditLog = {
  id: string;
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata: Record<string, unknown>;
  requestId: string;
  createdAt: ISODateTime;
};

export type WebhookEvent = {
  id: string;
  provider: "razorpay" | "shiprocket";
  externalId: string;
  eventType: string;
  payload: Record<string, unknown>;
  status: "processing" | "processed" | "failed";
  processedAt: ISODateTime | null;
  lastError: string | null;
};

export type OutboxMessage = {
  id: string;
  topic: string;
  recipient: string;
  payload: Record<string, unknown>;
  status: "pending" | "processing" | "sent" | "failed" | "dead_letter";
  attempts: number;
  nextAttemptAt: ISODateTime;
  lastError: string | null;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
};

export type IdempotencyRecord = {
  scope: string;
  key: string;
  requestHash: string;
  resourceId: string;
  createdAt: ISODateTime;
};

export class DomainError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details: unknown;

  constructor(statusCode: number, code: string, message: string, details: unknown = null) {
    super(message);
    this.name = "DomainError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const assertPositiveInteger = (value: unknown, field: string): number => {
  if (!Number.isInteger(value) || Number(value) <= 0) {
    throw new DomainError(400, "VALIDATION_ERROR", `${field} must be a positive integer`, { field });
  }
  return Number(value);
};

export const assertNonNegativeInteger = (value: unknown, field: string): number => {
  if (!Number.isInteger(value) || Number(value) < 0) {
    throw new DomainError(400, "VALIDATION_ERROR", `${field} must be a non-negative integer`, { field });
  }
  return Number(value);
};

export const requireString = (value: unknown, field: string, minLength = 1): string => {
  if (typeof value !== "string" || value.trim().length < minLength) {
    throw new DomainError(400, "VALIDATION_ERROR", `${field} is required`, { field });
  }
  return value.trim();
};

export const asRecord = (value: unknown, field = "body"): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new DomainError(400, "VALIDATION_ERROR", `${field} must be an object`, { field });
  }
  return value as Record<string, unknown>;
};
