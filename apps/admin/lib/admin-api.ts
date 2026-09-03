"use client";

import type {
  AdminCreateProductRequest,
  AdminPermission as ContractAdminPermission,
  AdminRole as ContractAdminRole,
  JewellerySpecifications,
  UpdateProductRequest,
} from "@sunaar/contracts";
import {
  isLocalNetworkHostname,
  resolveLocalApiBase,
  type LocalBrowserLocation,
} from "../../../lib/local-network-origin";

export { isLocalNetworkHostname };

export type AdminRole = ContractAdminRole;
export type AdminPermission = ContractAdminPermission;

export type AdminSession = {
  id: string;
  user: {
    id: string;
    email: string;
    displayName: string;
    roles: AdminRole[];
    permissions: AdminPermission[];
    twoFactorEnabled: boolean;
    active: boolean;
    lastLoginAt: string | null;
    createdAt: string;
    updatedAt: string;
  };
  expiresAt: string;
  idleExpiresAt: string;
};

export type AdminLoginChallenge = {
  challengeToken: string;
  expiresAt: string;
  method: "totp";
};

export type AdminProductStatus = "draft" | "active" | "archived";

export type AdminUploadedMedia = {
  id: string;
  url: string;
  contentType: "image/jpeg" | "image/png" | "image/webp" | "image/avif";
  width: number;
  height: number;
  bytes: number;
  originalFilename: string;
};

export type AdminCreateProductInput = AdminCreateProductRequest;

export type AdminCreatedProduct = {
  id: string;
  slug: string;
  name: string;
  status: AdminProductStatus;
};

export type AdminProduct = {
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
  badge: "New" | "Bestseller" | "Limited" | null;
  occasions: Array<"everyday" | "work" | "brunch" | "evening" | "festive" | "wedding" | "vacation">;
  tags: string[];
  collectionSlugs: string[];
  status: AdminProductStatus;
  variants: Array<{
    id: string;
    productId: string;
    sku: string;
    size: string;
    optionValues: Record<string, string>;
    optionSignature: string;
    pricePaise: number;
    compareAtPaise: number | null;
    active: boolean;
  }>;
  createdAt: string;
  updatedAt: string;
};

export type AdminInventoryRecord = {
  variantId: string;
  onHand: number;
  reserved: number;
  available: number;
  version: number;
  updatedAt: string;
};

export type AdminInventoryMovement = {
  id: string;
  variantId: string;
  delta: number;
  reason: string;
  reference: string | null;
  note: string | null;
  createdBy: string;
  createdAt: string;
};

export type AdminInventoryAdjustment = {
  inventory: Omit<AdminInventoryRecord, "available">;
  movement: AdminInventoryMovement;
};

export type AdminInventoryAdjustmentReason =
  | "initial_stock"
  | "purchase_receipt"
  | "manual_correction"
  | "damage"
  | "loss"
  | "return_restock"
  | "order_commit"
  | "order_release";

export type AdminOrderStatus = "draft" | "payment_pending" | "confirmed" | "processing" | "completed" | "cancelled";
export type AdminPaymentStatus = "not_required" | "pending" | "authorized" | "captured" | "failed" | "partially_refunded" | "refunded";
export type AdminFulfilmentStatus =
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

export type AdminOrder = {
  id: string;
  publicId: string;
  sessionId: string;
  quoteId: string;
  customerEmail: string;
  paymentMethod: "razorpay" | "cod";
  orderStatus: AdminOrderStatus;
  paymentStatus: AdminPaymentStatus;
  fulfillmentStatus: AdminFulfilmentStatus;
  currency: "INR";
  subtotalPaise: number;
  shippingPaise: number;
  totalPaise: number;
  shippingAddress: {
    fullName: string;
    phone: string;
    line1: string;
    line2: string | null;
    city: string;
    state: string;
    postalCode: string;
    country: "IN";
  };
  items: Array<{
    id: string;
    cartItemId: string;
    productId: string;
    productSlug: string;
    variantId: string;
    sku: string;
    productName: string;
    size: string;
    optionValues: Record<string, string>;
    optionSignature: string;
    specifications: JewellerySpecifications;
    commerceMode: "demo";
    image: string;
    unitPricePaise: number;
    quantity: number;
    lineTotalPaise: number;
  }>;
  statusHistory: Array<{
    id: string;
    orderStatus: AdminOrderStatus;
    paymentStatus: AdminPaymentStatus;
    fulfillmentStatus: AdminFulfilmentStatus;
    note: string;
    createdAt: string;
  }>;
  createdAt: string;
  updatedAt: string;
};

export type AdminPayment = {
  id: string;
  orderId: string;
  provider: "razorpay" | "cod";
  providerOrderId: string | null;
  providerPaymentId: string | null;
  amountPaise: number;
  refundedPaise: number;
  status: AdminPaymentStatus;
  createdAt: string;
  updatedAt: string;
};

export type AdminShipment = {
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
  events: Array<{
    id: string;
    status: string;
    location: string | null;
    message: string;
    occurredAt: string;
  }>;
  createdAt: string;
  updatedAt: string;
};

export type AdminOrderDetail = {
  order: AdminOrder;
  payment: AdminPayment | null;
  shipment: AdminShipment | null;
  reverseShipment: AdminShipment | null;
};

export type AdminReturnStatus =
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

export type AdminReturnItemCondition = "pending" | "resellable" | "damaged" | "missing";
export type AdminReturnItemResolution = "refund" | "replacement" | "store_credit" | "reject";

export type AdminReturn = {
  id: string;
  returnNumber: string;
  orderId: string;
  shipmentId: string | null;
  refundId: string | null;
  manualPayoutReference: string | null;
  status: AdminReturnStatus;
  reason: string;
  customerNote: string | null;
  adminNote: string | null;
  items: Array<{
    id: string;
    orderItemId: string;
    requestedQuantity: number;
    acceptedQuantity: number;
    reason: string;
    customerNote: string | null;
    condition: AdminReturnItemCondition;
    resolution: AdminReturnItemResolution | null;
    refundAmountPaise: number;
    inspectionNote: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
  requestedAt: string;
  approvedAt: string | null;
  receivedAt: string | null;
  inspectedAt: string | null;
  restockedAt: string | null;
  payoutConfirmedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminAuditLog = {
  id: string;
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  requestId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type AdminOutboxMessage = {
  id: string;
  topic: string;
  recipient: string;
  payload: Record<string, unknown>;
  status: "pending" | "processing" | "sent" | "failed" | "dead_letter";
  attempts: number;
  nextAttemptAt: string;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminRefund = {
  id: string;
  paymentId: string;
  providerRefundId: string | null;
  status: "created" | "pending" | "processed" | "failed";
  amountPaise: number;
  reason: string;
  createdAt: string;
  updatedAt: string;
};

type ApiEnvelope<T> = {
  ok: boolean;
  data?: T;
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
  requestId?: string;
};

const configuredApiBase = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/$/u, "");

export function resolveAdminApiBase(
  configuredBase: string,
  browserLocation?: LocalBrowserLocation,
): string {
  return resolveLocalApiBase(configuredBase, browserLocation);
}

export class AdminApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code = "ADMIN_REQUEST_FAILED",
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "AdminApiError";
  }
}

export function adminApiBase(): string {
  return resolveAdminApiBase(
    configuredApiBase,
    typeof window === "undefined" ? undefined : window.location,
  );
}

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const prefix = `${encodeURIComponent(name)}=`;
  const entry = document.cookie.split("; ").find((item) => item.startsWith(prefix));
  return entry ? decodeURIComponent(entry.slice(prefix.length)) : null;
}

async function adminRequest<T>(
  path: string,
  init: RequestInit = {},
  options: { mutation?: boolean } = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  if (options.mutation) {
    const csrf = readCookie("sunaar_admin_csrf");
    if (!csrf) {
      throw new AdminApiError("Your secure admin session has expired. Sign in again.", 401, "ADMIN_CSRF_MISSING");
    }
    headers.set("x-sunaar-admin-csrf", csrf);
  }

  let response: Response;
  try {
    response = await fetch(`${adminApiBase()}${path}`, {
      ...init,
      headers,
      credentials: "include",
      cache: "no-store",
    });
  } catch {
    throw new AdminApiError("The Sunaar API is unavailable. Check System status and retry.", 503);
  }

  let payload: ApiEnvelope<T> | null = null;
  try {
    payload = (await response.json()) as ApiEnvelope<T>;
  } catch {
    throw new AdminApiError("The API returned an unreadable response.", response.status);
  }

  if (!response.ok || !payload.ok || payload.data === undefined) {
    throw new AdminApiError(
      payload.error?.message ?? `Admin request failed with HTTP ${response.status}.`,
      response.status,
      payload.error?.code,
      payload.requestId,
    );
  }
  return payload.data;
}

export function beginAdminLogin(email: string, password: string): Promise<AdminLoginChallenge> {
  return adminRequest<AdminLoginChallenge>("/admin/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function verifyAdminTwoFactor(challengeToken: string, code: string): Promise<AdminSession> {
  return adminRequest<AdminSession>("/admin/auth/2fa/verify", {
    method: "POST",
    body: JSON.stringify({ challengeToken, code }),
  });
}

export function readAdminSession(): Promise<AdminSession> {
  return adminRequest<AdminSession>("/admin/auth/session");
}

export function logoutAdmin(): Promise<{ loggedOut: true }> {
  return adminRequest<{ loggedOut: true }>(
    "/admin/auth/logout",
    { method: "POST" },
    { mutation: true },
  );
}

export function listAdminProducts(): Promise<AdminProduct[]> {
  return adminRequest<AdminProduct[]>("/admin/products");
}

function fileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      const value = typeof reader.result === "string" ? reader.result : "";
      const separator = value.indexOf(",");
      if (separator < 0) {
        reject(new AdminApiError("The selected image could not be read.", 400, "INVALID_IMAGE_DATA"));
        return;
      }
      resolve(value.slice(separator + 1));
    });
    reader.addEventListener("error", () => {
      reject(new AdminApiError("The selected image could not be read.", 400, "INVALID_IMAGE_DATA"));
    });
    reader.readAsDataURL(file);
  });
}

export async function uploadAdminProductMedia(file: File): Promise<AdminUploadedMedia> {
  const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);
  if (!allowedTypes.has(file.type)) {
    throw new AdminApiError(
      "Choose a JPEG, PNG, WebP or AVIF product image.",
      400,
      "UNSUPPORTED_MEDIA_TYPE",
    );
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new AdminApiError(
      "Product images must be 12 MB or smaller.",
      413,
      "IMAGE_TOO_LARGE",
    );
  }
  const dataBase64 = await fileAsBase64(file);
  return adminRequest<AdminUploadedMedia>(
    "/admin/media/uploads",
    {
      method: "POST",
      body: JSON.stringify({
        fileName: file.name,
        contentType: file.type,
        dataBase64,
      }),
    },
    { mutation: true },
  );
}

export function createAdminProduct(
  input: AdminCreateProductInput,
  idempotencyKey: string,
): Promise<AdminCreatedProduct> {
  if (idempotencyKey.length < 16 || idempotencyKey.length > 180) {
    throw new AdminApiError("The product draft key is invalid. Start a fresh product draft.", 400, "INVALID_IDEMPOTENCY_KEY");
  }
  return adminRequest<AdminCreatedProduct>(
    "/admin/products",
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify(input),
    },
    { mutation: true },
  );
}

export function updateAdminProduct(
  productId: string,
  patch: UpdateProductRequest,
): Promise<AdminProduct> {
  return adminRequest<AdminProduct>(
    `/admin/products/${encodeURIComponent(productId)}`,
    { method: "PATCH", body: JSON.stringify(patch) },
    { mutation: true },
  );
}

export function publishAdminProduct(productId: string): Promise<AdminProduct> {
  return adminRequest<AdminProduct>(
    `/admin/products/${encodeURIComponent(productId)}/publish`,
    { method: "POST", body: JSON.stringify({}) },
    { mutation: true },
  );
}

export function listAdminInventory(): Promise<AdminInventoryRecord[]> {
  return adminRequest<AdminInventoryRecord[]>("/admin/inventory");
}

export function adjustAdminInventory(input: {
  variantId: string;
  delta: number;
  reason: AdminInventoryAdjustmentReason;
  reference?: string;
  note?: string;
  expectedVersion: number;
}): Promise<AdminInventoryAdjustment> {
  return adminRequest<AdminInventoryAdjustment>(
    "/admin/inventory/adjustments",
    { method: "POST", body: JSON.stringify(input) },
    { mutation: true },
  );
}

export function listAdminOrders(): Promise<AdminOrder[]> {
  return adminRequest<AdminOrder[]>("/admin/orders");
}

export function getAdminOrder(orderId: string): Promise<AdminOrderDetail> {
  return adminRequest<AdminOrderDetail>(`/admin/orders/${encodeURIComponent(orderId)}`);
}

export function createAdminShipment(orderId: string): Promise<AdminShipment> {
  return adminRequest<AdminShipment>(
    `/admin/orders/${encodeURIComponent(orderId)}/shipment`,
    { method: "POST", body: JSON.stringify({}) },
    { mutation: true },
  );
}

export function scheduleAdminShipmentPickup(shipmentId: string): Promise<AdminShipment> {
  return adminRequest<AdminShipment>(
    `/admin/shipments/${encodeURIComponent(shipmentId)}/pickup`,
    { method: "POST", body: JSON.stringify({}) },
    { mutation: true },
  );
}

export function refreshAdminShipmentTracking(shipmentId: string): Promise<AdminShipment> {
  return adminRequest<AdminShipment>(
    `/admin/shipments/${encodeURIComponent(shipmentId)}/refresh-tracking`,
    { method: "POST", body: JSON.stringify({}) },
    { mutation: true },
  );
}

export function listAdminReturns(): Promise<AdminReturn[]> {
  return adminRequest<AdminReturn[]>("/admin/returns");
}

export function approveAdminReturn(returnId: string, note?: string): Promise<{ return: AdminReturn; shipment: AdminShipment }> {
  return adminRequest<{ return: AdminReturn; shipment: AdminShipment }>(
    `/admin/returns/${encodeURIComponent(returnId)}/approve`,
    { method: "POST", body: JSON.stringify(note ? { note } : {}) },
    { mutation: true },
  );
}

export function receiveAdminReturn(returnId: string, note?: string): Promise<AdminReturn> {
  return adminRequest<AdminReturn>(
    `/admin/returns/${encodeURIComponent(returnId)}/receive`,
    { method: "POST", body: JSON.stringify(note ? { note } : {}) },
    { mutation: true },
  );
}

export function inspectAdminReturn(input: {
  returnId: string;
  note?: string;
  items: Array<{
    returnItemId: string;
    acceptedQuantity: number;
    condition: Exclude<AdminReturnItemCondition, "pending">;
    resolution: "refund" | "reject";
    note?: string;
  }>;
}): Promise<AdminReturn> {
  return adminRequest<AdminReturn>(
    `/admin/returns/${encodeURIComponent(input.returnId)}/inspect`,
    { method: "POST", body: JSON.stringify({ items: input.items, ...(input.note ? { note: input.note } : {}) }) },
    { mutation: true },
  );
}

export function refundAdminReturn(returnId: string, idempotencyKey: string): Promise<{
  return: AdminReturn;
  refund: AdminRefund;
  payment: AdminPayment;
  replayed: boolean;
}> {
  return adminRequest(
    `/admin/returns/${encodeURIComponent(returnId)}/refund`,
    { method: "POST", body: JSON.stringify({ idempotencyKey }) },
    { mutation: true },
  );
}

export function confirmAdminReturnManualPayout(input: {
  returnId: string;
  idempotencyKey: string;
  payoutReference: string;
  note?: string;
}): Promise<{ return: AdminReturn; amountPaise: number; replayed: boolean }> {
  return adminRequest(
    `/admin/returns/${encodeURIComponent(input.returnId)}/manual-payout`,
    {
      method: "POST",
      body: JSON.stringify({
        idempotencyKey: input.idempotencyKey,
        payoutReference: input.payoutReference,
        ...(input.note ? { note: input.note } : {}),
      }),
    },
    { mutation: true },
  );
}

export function closeAdminReturn(returnId: string, note?: string): Promise<AdminReturn> {
  return adminRequest<AdminReturn>(
    `/admin/returns/${encodeURIComponent(returnId)}/close`,
    { method: "POST", body: JSON.stringify(note ? { note } : {}) },
    { mutation: true },
  );
}

export function listAdminAudit(): Promise<AdminAuditLog[]> {
  return adminRequest<AdminAuditLog[]>("/admin/audit");
}

export function listAdminOutbox(): Promise<AdminOutboxMessage[]> {
  return adminRequest<AdminOutboxMessage[]>("/admin/outbox");
}

export function retryAdminOutboxMessage(messageId: string): Promise<AdminOutboxMessage> {
  return adminRequest<AdminOutboxMessage>(
    `/admin/outbox/${encodeURIComponent(messageId)}/retry`,
    { method: "POST", body: JSON.stringify({}) },
    { mutation: true },
  );
}

export function adminMediaUrl(value: string): string {
  if (/^https?:\/\//u.test(value)) {
    try {
      const url = new URL(value);
      if (
        typeof window !== "undefined" &&
        url.pathname.startsWith("/v1/media/") &&
        isLocalNetworkHostname(url.hostname)
      ) {
        const apiUrl = new URL(adminApiBase());
        url.protocol = apiUrl.protocol;
        url.host = apiUrl.host;
      }
      return url.toString();
    } catch {
      return value;
    }
  }
  if (typeof window === "undefined") return value;
  const normalized = value.startsWith("/") ? value : `/${value}`;
  if (normalized.startsWith("/v1/media/")) {
    return new URL(normalized, new URL(adminApiBase()).origin).toString();
  }
  return `${window.location.protocol}//${window.location.hostname}:3200${normalized}`;
}

export function adminStorefrontProductUrl(slug: string): string {
  if (typeof window === "undefined") return `/product/${slug}`;
  return `${window.location.protocol}//${window.location.hostname}:3200/product/${encodeURIComponent(slug)}`;
}
