import { z } from "zod";
import {
  AdminAuditLogSchema,
  AdminLoginChallengeSchema,
  AdminLoginRequestSchema,
  AdminSessionSchema,
  AdminUserSchema,
  AdminVerifyTwoFactorRequestSchema,
} from "./admin.js";
import {
  AdminCreateProductRequestSchema,
  AdminProductCreateResultSchema,
  AdminProductMediaUploadRequestSchema,
  AdminProductMediaUploadSchema,
  CollectionSummarySchema,
  CreateProductRequestSchema,
  ProductDetailSchema,
  ProductListSchema,
  ProductSearchQuerySchema,
  ProductSummarySchema,
  ProductVariantSchema,
  UpdateProductRequestSchema,
} from "./catalogue.js";
import {
  AddressInputSchema,
  AdminApproveReturnRequestSchema,
  AdminCloseReturnRequestSchema,
  AdminConfirmManualReturnPayoutRequestSchema,
  AdminCreateReverseShipmentRequestSchema,
  AdminInspectReturnRequestSchema,
  AdminOrderTransitionRequestSchema,
  AdminReceiveReturnRequestSchema,
  AdminRefundRequestSchema,
  AdminRefundReturnRequestSchema,
  AdminResolveRefundRequestSchema,
  CancelOrderRequestSchema,
  CheckoutQuoteRequestSchema,
  CheckoutQuoteSchema,
  CreateOrderRequestSchema,
  CreateRazorpayOrderRequestSchema,
  CreateReturnRequestSchema,
  OrderSchema,
  ReturnItemSchema,
  ReturnListSchema,
  ReturnRequestRecordSchema,
  ShippingServiceabilityRequestSchema,
  ShippingServiceabilityResponseSchema,
  VerifyRazorpayPaymentRequestSchema,
} from "./commerce.js";
import {
  ApiErrorEnvelopeSchema,
  PageInfoSchema,
  PaginationQuerySchema,
} from "./envelopes.js";
import {
  CreateInventoryReservationRequestSchema,
  InventoryAdjustmentRequestSchema,
  InventoryReservationSchema,
  InventorySnapshotSchema,
} from "./inventory.js";
import { NotificationEventSchema } from "./notifications.js";
import { API_PATHS, type ApiPath } from "./paths.js";
import {
  AddCartItemRequestSchema,
  AddWishlistItemRequestSchema,
  CartSchema,
  CreateGuestSessionRequestSchema,
  GuestSessionSchema,
  UpdateCartItemRequestSchema,
  WishlistSchema,
} from "./shopping.js";
import {
  RazorpayWebhookHeadersSchema,
  RazorpayWebhookSchema,
  ShiprocketWebhookHeadersSchema,
  ShiprocketWebhookSchema,
} from "./webhooks.js";

/** Stable component names consumed by the OpenAPI generator. */
export const OPENAPI_COMPONENT_SCHEMAS = {
  ApiErrorEnvelope: ApiErrorEnvelopeSchema,
  PageInfo: PageInfoSchema,
  PaginationQuery: PaginationQuerySchema,
  ProductSearchQuery: ProductSearchQuerySchema,
  ProductSummary: ProductSummarySchema,
  ProductVariant: ProductVariantSchema,
  ProductDetail: ProductDetailSchema,
  ProductList: ProductListSchema,
  CollectionSummary: CollectionSummarySchema,
  CollectionList: z.array(CollectionSummarySchema).max(1_000),
  CreateProductRequest: CreateProductRequestSchema,
  AdminCreateProductRequest: AdminCreateProductRequestSchema,
  AdminProductMediaUploadRequest: AdminProductMediaUploadRequestSchema,
  AdminProductMediaUpload: AdminProductMediaUploadSchema,
  AdminProductCreateResult: AdminProductCreateResultSchema,
  UpdateProductRequest: UpdateProductRequestSchema,
  InventorySnapshot: InventorySnapshotSchema,
  InventoryAdjustmentRequest: InventoryAdjustmentRequestSchema,
  CreateInventoryReservationRequest: CreateInventoryReservationRequestSchema,
  InventoryReservation: InventoryReservationSchema,
  CreateGuestSessionRequest: CreateGuestSessionRequestSchema,
  GuestSession: GuestSessionSchema,
  AddCartItemRequest: AddCartItemRequestSchema,
  UpdateCartItemRequest: UpdateCartItemRequestSchema,
  Cart: CartSchema,
  AddWishlistItemRequest: AddWishlistItemRequestSchema,
  Wishlist: WishlistSchema,
  AddressInput: AddressInputSchema,
  CheckoutQuoteRequest: CheckoutQuoteRequestSchema,
  CheckoutQuote: CheckoutQuoteSchema,
  ShippingServiceabilityRequest: ShippingServiceabilityRequestSchema,
  ShippingServiceabilityResponse: ShippingServiceabilityResponseSchema,
  CreateOrderRequest: CreateOrderRequestSchema,
  Order: OrderSchema,
  ReturnItem: ReturnItemSchema,
  ReturnRequestRecord: ReturnRequestRecordSchema,
  ReturnList: ReturnListSchema,
  CancelOrderRequest: CancelOrderRequestSchema,
  CreateReturnRequest: CreateReturnRequestSchema,
  AdminApproveReturnRequest: AdminApproveReturnRequestSchema,
  AdminCloseReturnRequest: AdminCloseReturnRequestSchema,
  AdminConfirmManualReturnPayoutRequest: AdminConfirmManualReturnPayoutRequestSchema,
  AdminCreateReverseShipmentRequest: AdminCreateReverseShipmentRequestSchema,
  AdminReceiveReturnRequest: AdminReceiveReturnRequestSchema,
  AdminInspectReturnRequest: AdminInspectReturnRequestSchema,
  AdminRefundReturnRequest: AdminRefundReturnRequestSchema,
  CreateRazorpayOrderRequest: CreateRazorpayOrderRequestSchema,
  VerifyRazorpayPaymentRequest: VerifyRazorpayPaymentRequestSchema,
  AdminOrderTransitionRequest: AdminOrderTransitionRequestSchema,
  AdminRefundRequest: AdminRefundRequestSchema,
  AdminResolveRefundRequest: AdminResolveRefundRequestSchema,
  AdminLoginRequest: AdminLoginRequestSchema,
  AdminLoginChallenge: AdminLoginChallengeSchema,
  AdminVerifyTwoFactorRequest: AdminVerifyTwoFactorRequestSchema,
  AdminSession: AdminSessionSchema,
  AdminUser: AdminUserSchema,
  AdminAuditLog: AdminAuditLogSchema,
  AdminAuditLogList: z.array(AdminAuditLogSchema).max(10_000),
  RazorpayWebhookHeaders: RazorpayWebhookHeadersSchema,
  RazorpayWebhook: RazorpayWebhookSchema,
  ShiprocketWebhookHeaders: ShiprocketWebhookHeadersSchema,
  ShiprocketWebhook: ShiprocketWebhookSchema,
  NotificationEvent: NotificationEventSchema,
} as const satisfies Record<string, z.ZodType>;

export type OpenApiComponentName = keyof typeof OPENAPI_COMPONENT_SCHEMAS;
export type ApiHttpMethod = "GET" | "POST" | "PATCH" | "DELETE";
export type ApiRouteAccess = "public" | "guest" | "admin" | "webhook" | "internal";

type OpenApiEndpointOptions = {
  requestSchema?: OpenApiComponentName;
  responseSchema?: OpenApiComponentName;
  querySchema?: OpenApiComponentName;
};

function endpoint(
  method: ApiHttpMethod,
  path: ApiPath,
  operationId: string,
  tag: string,
  access: ApiRouteAccess,
  options: OpenApiEndpointOptions = {},
) {
  return { method, path, operationId, tags: [tag], access, ...options } as const;
}

/**
 * Canonical Day 1-10 API route manifest. Every versioned Fastify route must
 * have exactly one method/path entry here; parity is enforced in contract tests.
 */
export const OPENAPI_ENDPOINTS = {
  getHealth: endpoint("GET", API_PATHS.health, "getHealth", "Health", "public"),
  getReadiness: endpoint("GET", API_PATHS.ready, "getReadiness", "Health", "public"),
  getLegacyGuestSession: endpoint("GET", API_PATHS.legacyGuestSession, "getLegacyGuestSession", "Shopping", "guest", { responseSchema: "GuestSession" }),
  getGuestSession: endpoint("GET", API_PATHS.guestSession, "getGuestSession", "Shopping", "guest", { responseSchema: "GuestSession" }),
  createGuestSession: endpoint("POST", API_PATHS.guestSession, "createGuestSession", "Shopping", "guest", { requestSchema: "CreateGuestSessionRequest", responseSchema: "GuestSession" }),

  listProducts: endpoint("GET", API_PATHS.products, "listProducts", "Catalogue", "guest", { querySchema: "ProductSearchQuery", responseSchema: "ProductList" }),
  searchProducts: endpoint("GET", API_PATHS.search, "searchProducts", "Catalogue", "guest", { querySchema: "ProductSearchQuery", responseSchema: "ProductList" }),
  getProduct: endpoint("GET", API_PATHS.productBySlug, "getProductBySlug", "Catalogue", "guest", { responseSchema: "ProductDetail" }),
  listCollections: endpoint("GET", API_PATHS.collections, "listCollections", "Catalogue", "guest", { responseSchema: "CollectionList" }),
  getCollection: endpoint("GET", API_PATHS.collectionBySlug, "getCollectionBySlug", "Catalogue", "guest", { querySchema: "ProductSearchQuery" }),

  getCart: endpoint("GET", API_PATHS.cart, "getCart", "Shopping", "guest", { responseSchema: "Cart" }),
  addCartItem: endpoint("POST", API_PATHS.cartItems, "addCartItem", "Shopping", "guest", { requestSchema: "AddCartItemRequest", responseSchema: "Cart" }),
  updateCartItem: endpoint("PATCH", API_PATHS.cartItemById, "updateCartItem", "Shopping", "guest", { requestSchema: "UpdateCartItemRequest", responseSchema: "Cart" }),
  removeCartItem: endpoint("DELETE", API_PATHS.cartItemById, "removeCartItem", "Shopping", "guest", { responseSchema: "Cart" }),
  getWishlist: endpoint("GET", API_PATHS.wishlist, "getWishlist", "Shopping", "guest", { responseSchema: "Wishlist" }),
  addWishlistItem: endpoint("POST", API_PATHS.wishlistItems, "addWishlistItem", "Shopping", "guest", { requestSchema: "AddWishlistItemRequest", responseSchema: "Wishlist" }),
  removeWishlistItem: endpoint("DELETE", API_PATHS.wishlistItemByVariantId, "removeWishlistItem", "Shopping", "guest", { responseSchema: "Wishlist" }),

  createCheckoutQuote: endpoint("POST", API_PATHS.checkoutQuote, "createCheckoutQuote", "Checkout", "guest", { requestSchema: "CheckoutQuoteRequest", responseSchema: "CheckoutQuote" }),
  createOrder: endpoint("POST", API_PATHS.orders, "createOrder", "Orders", "guest", { requestSchema: "CreateOrderRequest", responseSchema: "Order" }),
  getOrder: endpoint("GET", API_PATHS.orderByNumber, "getOrderByNumber", "Orders", "guest", { responseSchema: "Order" }),
  trackOrder: endpoint("GET", API_PATHS.orderTracking, "trackOrder", "Orders", "guest"),
  cancelOrder: endpoint("POST", API_PATHS.orderCancellation, "cancelOrder", "Orders", "guest", { requestSchema: "CancelOrderRequest" }),
  createReturn: endpoint("POST", API_PATHS.orderReturns, "createReturn", "Returns", "guest", { requestSchema: "CreateReturnRequest" }),

  createRazorpayOrder: endpoint("POST", API_PATHS.razorpayOrder, "createRazorpayOrder", "Payments", "guest", { requestSchema: "CreateRazorpayOrderRequest" }),
  verifyRazorpayPayment: endpoint("POST", API_PATHS.razorpayVerify, "verifyRazorpayPayment", "Payments", "guest", { requestSchema: "VerifyRazorpayPaymentRequest" }),
  checkShippingServiceability: endpoint("POST", API_PATHS.serviceability, "checkShippingServiceability", "Shipping", "guest", { requestSchema: "ShippingServiceabilityRequest", responseSchema: "ShippingServiceabilityResponse" }),
  razorpayWebhook: endpoint("POST", API_PATHS.razorpayWebhook, "receiveRazorpayWebhook", "Webhooks", "webhook", { requestSchema: "RazorpayWebhook" }),
  shiprocketWebhook: endpoint("POST", API_PATHS.shiprocketWebhook, "receiveShiprocketWebhook", "Webhooks", "webhook", { requestSchema: "ShiprocketWebhook" }),

  adminLogin: endpoint("POST", API_PATHS.adminLogin, "adminLogin", "Admin Auth", "public", { requestSchema: "AdminLoginRequest", responseSchema: "AdminLoginChallenge" }),
  adminVerifyTwoFactor: endpoint("POST", API_PATHS.adminTwoFactorVerify, "adminVerifyTwoFactor", "Admin Auth", "public", { requestSchema: "AdminVerifyTwoFactorRequest", responseSchema: "AdminSession" }),
  getAdminSession: endpoint("GET", API_PATHS.adminSession, "getAdminSession", "Admin Auth", "admin", { responseSchema: "AdminSession" }),
  adminLogout: endpoint("POST", API_PATHS.adminLogout, "adminLogout", "Admin Auth", "admin"),

  listAdminProducts: endpoint("GET", API_PATHS.adminProducts, "listAdminProducts", "Admin Catalogue", "admin", { querySchema: "ProductSearchQuery", responseSchema: "ProductList" }),
  createAdminProduct: endpoint("POST", API_PATHS.adminProducts, "createAdminProduct", "Admin Catalogue", "admin", { requestSchema: "AdminCreateProductRequest", responseSchema: "AdminProductCreateResult" }),
  uploadAdminProductMedia: endpoint("POST", API_PATHS.adminMediaUploads, "uploadAdminProductMedia", "Admin Catalogue", "admin", { requestSchema: "AdminProductMediaUploadRequest", responseSchema: "AdminProductMediaUpload" }),
  getProductMediaUpload: endpoint("GET", API_PATHS.mediaUploadByFileName, "getProductMediaUpload", "Catalogue Media", "public"),
  updateAdminProduct: endpoint("PATCH", API_PATHS.adminProductById, "updateAdminProduct", "Admin Catalogue", "admin", { requestSchema: "UpdateProductRequest", responseSchema: "ProductDetail" }),
  publishAdminProduct: endpoint("POST", API_PATHS.adminProductPublish, "publishAdminProduct", "Admin Catalogue", "admin"),
  listAdminInventory: endpoint("GET", API_PATHS.adminInventory, "listAdminInventory", "Admin Inventory", "admin"),
  adjustInventory: endpoint("POST", API_PATHS.adminInventoryAdjustment, "adjustInventory", "Admin Inventory", "admin", { requestSchema: "InventoryAdjustmentRequest", responseSchema: "InventorySnapshot" }),
  listAdminOrders: endpoint("GET", API_PATHS.adminOrders, "listAdminOrders", "Admin Orders", "admin"),
  getAdminOrder: endpoint("GET", API_PATHS.adminOrderById, "getAdminOrder", "Admin Orders", "admin", { responseSchema: "Order" }),
  createAdminShipment: endpoint("POST", API_PATHS.adminOrderShipment, "createAdminShipment", "Admin Shipping", "admin"),
  refundAdminOrder: endpoint("POST", API_PATHS.adminOrderRefund, "refundAdminOrder", "Admin Payments", "admin", { requestSchema: "AdminRefundRequest" }),
  resolveAdminRefund: endpoint("POST", API_PATHS.adminRefundResolve, "resolveAdminRefund", "Admin Payments", "admin", { requestSchema: "AdminResolveRefundRequest" }),
  createAdminReverseShipment: endpoint("POST", API_PATHS.adminOrderReverseShipment, "createAdminReverseShipment", "Admin Shipping", "admin", { requestSchema: "AdminCreateReverseShipmentRequest" }),
  scheduleAdminShipmentPickup: endpoint("POST", API_PATHS.adminShipmentPickup, "scheduleAdminShipmentPickup", "Admin Shipping", "admin"),
  refreshAdminShipmentTracking: endpoint("POST", API_PATHS.adminShipmentRefreshTracking, "refreshAdminShipmentTracking", "Admin Shipping", "admin"),

  listAdminReturns: endpoint("GET", API_PATHS.adminReturns, "listAdminReturns", "Admin Returns", "admin", { responseSchema: "ReturnList" }),
  approveAdminReturn: endpoint("POST", API_PATHS.adminReturnApprove, "approveAdminReturn", "Admin Returns", "admin", { requestSchema: "AdminApproveReturnRequest" }),
  receiveAdminReturn: endpoint("POST", API_PATHS.adminReturnReceive, "receiveAdminReturn", "Admin Returns", "admin", { requestSchema: "AdminReceiveReturnRequest", responseSchema: "ReturnRequestRecord" }),
  inspectAdminReturn: endpoint("POST", API_PATHS.adminReturnInspect, "inspectAdminReturn", "Admin Returns", "admin", { requestSchema: "AdminInspectReturnRequest", responseSchema: "ReturnRequestRecord" }),
  refundAdminReturn: endpoint("POST", API_PATHS.adminReturnRefund, "refundAdminReturn", "Admin Returns", "admin", { requestSchema: "AdminRefundReturnRequest" }),
  confirmAdminReturnManualPayout: endpoint("POST", API_PATHS.adminReturnManualPayout, "confirmAdminReturnManualPayout", "Admin Returns", "admin", { requestSchema: "AdminConfirmManualReturnPayoutRequest" }),
  closeAdminReturn: endpoint("POST", API_PATHS.adminReturnClose, "closeAdminReturn", "Admin Returns", "admin", { requestSchema: "AdminCloseReturnRequest", responseSchema: "ReturnRequestRecord" }),

  listAdminAudit: endpoint("GET", API_PATHS.adminAudit, "listAdminAudit", "Admin Audit", "admin", { responseSchema: "AdminAuditLogList" }),
  listAdminOutbox: endpoint("GET", API_PATHS.adminOutbox, "listAdminOutbox", "Admin Operations", "admin"),
  retryAdminOutboxMessage: endpoint("POST", API_PATHS.adminOutboxRetry, "retryAdminOutboxMessage", "Admin Operations", "admin"),
  expireReservationsJob: endpoint("POST", API_PATHS.internalReservationsExpire, "expireReservationsJob", "Internal Jobs", "internal"),
  processOutboxJob: endpoint("POST", API_PATHS.internalOutboxProcess, "processOutboxJob", "Internal Jobs", "internal"),
} as const satisfies Record<string, ReturnType<typeof endpoint>>;

export const API_ROUTE_SIGNATURES = Object.freeze(
  Object.values(OPENAPI_ENDPOINTS).map(({ method, path }) => `${method} ${path}`),
);
