export const API_V1_PREFIX = "/v1" as const;

/** OpenAPI template paths. Use apiPathBuilders for concrete URLs. */
export const API_PATHS = {
  health: "/v1/health",
  ready: "/v1/ready",
  legacyGuestSession: "/v1/session",
  guestSession: "/v1/sessions/guest",
  products: "/v1/products",
  productBySlug: "/v1/products/{slug}",
  collections: "/v1/collections",
  collectionBySlug: "/v1/collections/{slug}",
  search: "/v1/search",
  cart: "/v1/cart",
  cartItems: "/v1/cart/items",
  cartItemById: "/v1/cart/items/{itemId}",
  wishlist: "/v1/wishlist",
  wishlistItems: "/v1/wishlist/items",
  wishlistItemByVariantId: "/v1/wishlist/items/{variantId}",
  checkoutQuote: "/v1/checkout/quote",
  orders: "/v1/orders",
  orderByNumber: "/v1/orders/{orderNumber}",
  orderTracking: "/v1/orders/{orderNumber}/track",
  orderCancellation: "/v1/orders/{orderNumber}/cancel",
  orderReturns: "/v1/orders/{orderNumber}/returns",
  razorpayOrder: "/v1/payments/razorpay/order",
  razorpayVerify: "/v1/payments/razorpay/verify",
  serviceability: "/v1/shipping/serviceability",
  razorpayWebhook: "/v1/webhooks/razorpay",
  shiprocketWebhook: "/v1/webhooks/shiprocket",
  adminLogin: "/v1/admin/auth/login",
  adminTwoFactorVerify: "/v1/admin/auth/2fa/verify",
  adminSession: "/v1/admin/auth/session",
  adminLogout: "/v1/admin/auth/logout",
  adminProducts: "/v1/admin/products",
  adminMediaUploads: "/v1/admin/media/uploads",
  mediaUploadByFileName: "/v1/media/uploads/{fileName}",
  adminProductById: "/v1/admin/products/{productId}",
  adminProductPublish: "/v1/admin/products/{productId}/publish",
  adminInventory: "/v1/admin/inventory",
  adminInventoryAdjustment: "/v1/admin/inventory/adjustments",
  adminOrders: "/v1/admin/orders",
  adminOrderById: "/v1/admin/orders/{orderId}",
  adminOrderShipment: "/v1/admin/orders/{orderId}/shipment",
  adminOrderReverseShipment: "/v1/admin/orders/{orderId}/reverse-shipment",
  adminOrderRefund: "/v1/admin/orders/{orderId}/refund",
  adminRefundResolve: "/v1/admin/refunds/{refundId}/resolve",
  adminShipmentPickup: "/v1/admin/shipments/{shipmentId}/pickup",
  adminShipmentRefreshTracking: "/v1/admin/shipments/{shipmentId}/refresh-tracking",
  adminReturns: "/v1/admin/returns",
  adminReturnApprove: "/v1/admin/returns/{returnId}/approve",
  adminReturnReceive: "/v1/admin/returns/{returnId}/receive",
  adminReturnInspect: "/v1/admin/returns/{returnId}/inspect",
  adminReturnRefund: "/v1/admin/returns/{returnId}/refund",
  adminReturnManualPayout: "/v1/admin/returns/{returnId}/manual-payout",
  adminReturnClose: "/v1/admin/returns/{returnId}/close",
  adminAudit: "/v1/admin/audit",
  adminOutbox: "/v1/admin/outbox",
  adminOutboxRetry: "/v1/admin/outbox/{messageId}/retry",
  internalReservationsExpire: "/v1/internal/reservations/expire",
  internalOutboxProcess: "/v1/internal/outbox/process",
} as const;

const segment = (value: string) => encodeURIComponent(value);

export const apiPathBuilders = {
  productBySlug: (slug: string) => "/v1/products/" + segment(slug),
  collectionBySlug: (slug: string) => "/v1/collections/" + segment(slug),
  cartItemById: (itemId: string) => "/v1/cart/items/" + segment(itemId),
  wishlistItemByVariantId: (variantId: string) =>
    "/v1/wishlist/items/" + segment(variantId),
  orderByNumber: (orderNumber: string) => "/v1/orders/" + segment(orderNumber),
  orderTracking: (orderNumber: string) =>
    "/v1/orders/" + segment(orderNumber) + "/track",
  orderCancellation: (orderNumber: string) =>
    "/v1/orders/" + segment(orderNumber) + "/cancel",
  orderReturns: (orderNumber: string) =>
    "/v1/orders/" + segment(orderNumber) + "/returns",
  adminProductById: (productId: string) =>
    "/v1/admin/products/" + segment(productId),
  adminProductPublish: (productId: string) =>
    "/v1/admin/products/" + segment(productId) + "/publish",
  mediaUploadByFileName: (fileName: string) =>
    "/v1/media/uploads/" + segment(fileName),
  adminOrderById: (orderId: string) =>
    "/v1/admin/orders/" + segment(orderId),
  adminOrderShipment: (orderId: string) =>
    "/v1/admin/orders/" + segment(orderId) + "/shipment",
  adminOrderReverseShipment: (orderId: string) =>
    "/v1/admin/orders/" + segment(orderId) + "/reverse-shipment",
  adminOrderRefund: (orderId: string) =>
    "/v1/admin/orders/" + segment(orderId) + "/refund",
  adminRefundResolve: (refundId: string) =>
    "/v1/admin/refunds/" + segment(refundId) + "/resolve",
  adminShipmentPickup: (shipmentId: string) =>
    "/v1/admin/shipments/" + segment(shipmentId) + "/pickup",
  adminShipmentRefreshTracking: (shipmentId: string) =>
    "/v1/admin/shipments/" + segment(shipmentId) + "/refresh-tracking",
  adminReturnApprove: (returnId: string) =>
    "/v1/admin/returns/" + segment(returnId) + "/approve",
  adminReturnReceive: (returnId: string) =>
    "/v1/admin/returns/" + segment(returnId) + "/receive",
  adminReturnInspect: (returnId: string) =>
    "/v1/admin/returns/" + segment(returnId) + "/inspect",
  adminReturnRefund: (returnId: string) =>
    "/v1/admin/returns/" + segment(returnId) + "/refund",
  adminReturnManualPayout: (returnId: string) =>
    "/v1/admin/returns/" + segment(returnId) + "/manual-payout",
  adminReturnClose: (returnId: string) =>
    "/v1/admin/returns/" + segment(returnId) + "/close",
  adminOutboxRetry: (messageId: string) =>
    "/v1/admin/outbox/" + segment(messageId) + "/retry",
} as const;

export type ApiPath = (typeof API_PATHS)[keyof typeof API_PATHS];
