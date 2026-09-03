import { randomUUID } from "node:crypto";
import Fastify, {
  type FastifyInstance,
  type FastifyRequest,
} from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import {
  AddCartItemRequestSchema,
  AddWishlistItemRequestSchema,
  AdminCreateProductRequestSchema,
  AdminProductCreateResultSchema,
  AdminProductMediaUploadRequestSchema,
  AdminProductMediaUploadSchema,
  AdminApproveReturnRequestSchema,
  AdminCloseReturnRequestSchema,
  AdminConfirmManualReturnPayoutRequestSchema,
  AdminCreateReverseShipmentRequestSchema,
  AdminInspectReturnRequestSchema,
  AdminLoginRequestSchema,
  AdminReceiveReturnRequestSchema,
  AdminRefundRequestSchema,
  AdminRefundReturnRequestSchema,
  AdminResolveRefundRequestSchema,
  AdminSessionSchema,
  AdminTwoFactorCodeSchema,
  AdminVerifyTwoFactorRequestSchema,
  CancelOrderRequestSchema,
  CartSchema,
  CheckoutQuoteRequestSchema,
  CheckoutQuoteSchema,
  CollectionSummarySchema,
  CreateGuestSessionRequestSchema,
  CreateOrderRequestSchema,
  CreateRazorpayOrderRequestSchema,
  CreateReturnRequestSchema,
  GuestSessionSchema,
  InventoryAdjustmentRequestSchema,
  optionSignatureFor,
  OrderSchema,
  ProductDetailSchema,
  ProductListSchema,
  RazorpayCheckoutSessionSchema,
  RazorpayWebhookHeadersSchema,
  RazorpayWebhookSchema,
  ShiprocketWebhookHeadersSchema,
  ShiprocketWebhookSchema,
  ShippingServiceabilityRequestSchema,
  ShippingServiceabilityResponseSchema,
  UpdateCartItemRequestSchema,
  UpdateProductRequestSchema,
  VerifyRazorpayPaymentRequestSchema,
  WishlistSchema,
} from "@sunaar/contracts";
import {
  asRecord,
  assertPositiveInteger,
  DomainError,
  requireString,
  type Address,
  type AdminPermission,
  type GuestSession,
  type Order,
  type ShipmentEvent,
} from "./domain.js";
import { loadConfig, type AppConfig } from "./config.js";
import { createRepository, type CommerceRepository } from "./repository.js";
import {
  createPaymentProvider,
  type PaymentProvider,
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
} from "./adapters/payment.js";
import { createShippingProvider, type ShippingProvider } from "./adapters/shipping.js";
import {
  createNotificationProvider,
  type NotificationProvider,
  OutboxProcessor,
} from "./adapters/notification.js";
import { CommerceService, type FinancialAuditContext } from "./service.js";
import { AdminAuthService, permissionsFor } from "./auth.js";
import { LocalProductMediaStorage } from "./media-storage.js";
import { hashRequest, hmacSha256, randomToken, safeEqualHex, sha256 } from "./security.js";
import {
  CLOSURE_SHUTDOWN_HEADER,
  CLOSURE_SHUTDOWN_PATH,
  closureSecretMatches,
  isLoopbackAddress,
} from "./closure-control.js";

export type BuildAppOptions = {
  config?: Partial<AppConfig>;
  repository?: CommerceRepository;
  paymentProvider?: PaymentProvider;
  shippingProvider?: ShippingProvider;
  notificationProvider?: NotificationProvider;
  now?: () => Date;
  logger?: boolean;
  requestShutdown?: () => void;
};

const toInteger = (value: unknown, fallback: number): number => {
  if (typeof value !== "string" && typeof value !== "number") return fallback;
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const toOptionalInteger = (value: unknown, field: string): number | undefined => {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new DomainError(400, "VALIDATION_ERROR", `${field} must be a non-negative integer`);
  }
  return parsed;
};

const toBoolean = (value: unknown): boolean | undefined => {
  if (value === undefined) return undefined;
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  throw new DomainError(400, "VALIDATION_ERROR", "Boolean query value is invalid");
};

const optionalString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

const parseAddress = (value: unknown): Address => {
  const body = asRecord(value, "shippingAddress");
  const phone = requireString(body.phone, "shippingAddress.phone");
  const postalCode = requireString(body.postalCode, "shippingAddress.postalCode");
  if (!/^(?:\+91)?[6-9]\d{9}$/u.test(phone.replace(/[\s-]/gu, ""))) {
    throw new DomainError(400, "VALIDATION_ERROR", "A valid Indian mobile number is required", {
      field: "shippingAddress.phone",
    });
  }
  if (!/^[1-9]\d{5}$/u.test(postalCode)) {
    throw new DomainError(400, "VALIDATION_ERROR", "A valid Indian PIN code is required", {
      field: "shippingAddress.postalCode",
    });
  }
  if (body.country !== "IN") {
    throw new DomainError(400, "VALIDATION_ERROR", "Only Indian shipping addresses are supported", {
      field: "shippingAddress.country",
    });
  }
  return {
    fullName: requireString(body.fullName, "shippingAddress.fullName", 2),
    phone: phone.replace(/[\s-]/gu, ""),
    line1: requireString(body.line1, "shippingAddress.line1", 3),
    line2: typeof body.line2 === "string" && body.line2.trim() ? body.line2.trim() : null,
    city: requireString(body.city, "shippingAddress.city", 2),
    state: requireString(body.state, "shippingAddress.state", 2),
    postalCode,
    country: "IN",
  };
};

const strictRecord = (value: unknown, allowed: readonly string[], field = "body") => {
  const record = asRecord(value ?? {}, field);
  const extra = Object.keys(record).filter((key) => !allowed.includes(key));
  if (extra.length > 0) {
    throw new DomainError(400, "VALIDATION_FAILED", "Request contains unsupported fields", {
      fieldErrors: Object.fromEntries(extra.map((key) => [key, ["Unrecognized key"]])),
    });
  }
  return record;
};

type SchemaLike<T> = {
  safeParse(value: unknown):
    | { success: true; data: T }
    | { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } };
};

const parseContract = <T>(schema: SchemaLike<T>, value: unknown): T => {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const field = issue.path.length > 0 ? issue.path.join(".") : "body";
    (fieldErrors[field] ??= []).push(issue.message);
  }
  throw new DomainError(400, "VALIDATION_FAILED", "Request validation failed", { fieldErrors });
};

const normalizeShipmentStatus = (value: string): string =>
  value.trim().toLowerCase().replace(/[\s-]+/gu, "_");

const shipmentEventAdvancesState = (
  shipment: { status: string; events: ShipmentEvent[] },
  event: ShipmentEvent,
): boolean => {
  const current = normalizeShipmentStatus(shipment.status);
  const incoming = normalizeShipmentStatus(event.status);
  const currentIsTerminal =
    current === "delivered" ||
    current === "cancelled" ||
    current === "rto_delivered" ||
    current === "returned" ||
    current === "rto";
  if (currentIsTerminal) return current === incoming;

  const rank: Record<string, number> = {
    draft: 0,
    created: 10,
    return_created: 10,
    pickup_scheduled: 20,
    picked_up: 30,
    in_transit: 40,
    out_for_delivery: 50,
    delivery_failed: 50,
    rto_in_transit: 60,
    rto: 60,
    delivered: 70,
    rto_delivered: 70,
    cancelled: 70,
  };
  const currentRank = rank[current];
  const incomingRank = rank[incoming];
  if (currentRank !== undefined && incomingRank !== undefined) {
    return incomingRank >= currentRank;
  }

  const incomingTime = Date.parse(event.occurredAt);
  const latestKnownTime = shipment.events.reduce((latest, existing) => {
    const timestamp = Date.parse(existing.occurredAt);
    return Number.isFinite(timestamp) ? Math.max(latest, timestamp) : latest;
  }, Number.NEGATIVE_INFINITY);
  return incomingTime >= latestKnownTime;
};

const validateResponse = <T>(schema: SchemaLike<T>, value: unknown): T => {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new DomainError(500, "RESPONSE_CONTRACT_VIOLATION", "API response does not match its contract", {
    issues: result.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
  });
};

type InternalProduct = Awaited<ReturnType<CommerceService["getProduct"]>>;

const mediaId = (productId: string, alternate = false): string =>
  `${alternate ? "40000001" : "40000000"}-0000-4000-8000-${productId.slice(-12)}`;

const media = (product: InternalProduct, alternate = false) => {
  const authoritative = [...(product.media ?? [])]
    .sort((left, right) => left.position - right.position)
    .at(alternate ? 1 : 0);
  if (authoritative) {
    return {
      id: authoritative.id,
      type: authoritative.type,
      url: authoritative.url,
      alt: authoritative.alt,
      width: authoritative.width,
      height: authoritative.height,
      position: authoritative.position,
    };
  }
  const url = alternate ? product.alternateImage : product.image;
  if (!url) return null;
  return {
    id: mediaId(product.id, alternate),
    type: "image" as const,
    url,
    alt: `${product.name}${alternate ? " — same-source detail crop" : " — full piece"}`,
    width: 1600,
    height: 2000,
    position: alternate ? 1 : 0,
  };
};

const occasion = (value: string) => {
  const normalized = value.toLowerCase();
  if (normalized.includes("wedding")) return "wedding" as const;
  if (normalized.includes("festive")) return "festive" as const;
  if (
    normalized.includes("evening") ||
    normalized.includes("party") ||
    normalized.includes("cocktail")
  ) return "evening" as const;
  if (normalized.includes("work")) return "work" as const;
  if (normalized.includes("brunch")) return "brunch" as const;
  if (normalized.includes("vacation")) return "vacation" as const;
  return "everyday" as const;
};

const occasionSearchTerms = (values: string[]) => values.flatMap((value) => {
  const normalized = value.toLowerCase();
  return [
    value,
    ...(normalized.includes("night") || normalized.includes("party") ? ["evening"] : []),
    ...(normalized.includes("wedding") ? ["wedding"] : []),
  ];
});

const productSummary = (product: InternalProduct) => {
  return {
    id: product.id,
    slug: product.slug,
    name: product.name,
    categorySlug: product.category,
    categoryName: product.categoryLabel,
    tagline: `${product.specifications.purity} ${product.specifications.metal} · synthetic demo specification`,
    startingPricePaise: product.startingPricePaise,
    compareAtPricePaise: null,
    badge: product.badge ? product.badge.toLowerCase() : null,
    ...product.specifications,
    commerceMode: product.commerceMode,
    availableOptions: product.availableOptions,
    sizes: product.sizes,
    searchTerms: [...new Set([
      product.specifications.productType,
      product.specifications.metal,
      product.specifications.purity,
      product.specifications.stoneType,
      ...occasionSearchTerms(product.occasions),
      ...product.tags,
      ...product.collectionSlugs,
      ...product.variants.flatMap((variant) => Object.values(variant.optionValues)),
    ].filter(Boolean))],
    primaryMedia: media(product)!,
    hoverMedia: media(product, true),
    inStock: product.inStock,
    publishedAt:
      product.status === "active" ? product.publishedAt ?? product.updatedAt : null,
  };
};

const productDetail = (product: InternalProduct) => ({
  ...productSummary(product),
  description: product.description,
  story: null,
  careInstructions: product.careInstructions,
  occasions: [...new Set(product.occasions.map(occasion))],
  collectionSlugs: product.collectionSlugs,
  media: [media(product), media(product, true)].filter(Boolean),
  variants: product.variants.map((variant) => ({
    id: variant.id,
    productId: variant.productId,
    sku: variant.sku,
    size: variant.size,
    optionValues: variant.optionValues,
    optionSignature: variant.optionSignature,
    pricePaise: variant.pricePaise,
    compareAtPricePaise: null,
    availability: {
      inStock: variant.inStock,
      availableQuantity: variant.availableQuantity,
    },
    active: variant.active,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  })),
  createdAt: product.createdAt,
  updatedAt: product.updatedAt,
});

const cartContract = (cart: Awaited<ReturnType<CommerceService["presentCart"]>>) => ({
  id: cart.id,
  sessionId: cart.sessionId,
  items: cart.items.map((item) => ({
    id: item.id,
    variantId: item.variantId,
    productSlug: item.productSlug,
    productName: item.productName,
    sku: item.sku,
    size: item.size,
    optionValues: item.optionValues,
    optionSignature: item.optionSignature,
    specifications: item.specifications,
    commerceMode: item.commerceMode,
    imageUrl: item.imageUrl,
    quantity: item.quantity,
    unitPricePaise: item.unitPricePaise,
    lineTotalPaise: item.lineTotalPaise,
    inStock: item.inStock,
    availableQuantity: item.availableQuantity,
  })),
  itemCount: cart.itemCount,
  subtotalPaise: cart.subtotalPaise,
  currency: cart.currency,
  updatedAt: cart.updatedAt,
});

const quoteContract = (quote: Awaited<ReturnType<CommerceService["createQuote"]>>) => ({
  id: quote.id,
  token: quote.token,
  cartId: quote.cartId,
  lines: quote.lines.map((line) => ({
    cartItemId: line.cartItemId,
    variantId: line.variantId,
    productSlug: line.productSlug,
    productName: line.productName,
    sku: line.sku,
    size: line.size,
    optionValues: line.optionValues,
    optionSignature: line.optionSignature,
    specifications: line.specifications,
    commerceMode: line.commerceMode,
    quantity: line.quantity,
    unitPricePaise: line.unitPricePaise,
    lineTotalPaise: line.lineTotalPaise,
  })),
  subtotalPaise: quote.subtotalPaise,
  discountPaise: 0,
  shippingPaise: quote.shippingPaise,
  taxPaise: 0,
  totalPaise: quote.totalPaise,
  currency: quote.currency,
  shippingMethod: "standard" as const,
  freeShippingApplied: quote.shippingPaise === 0,
  expiresAt: quote.expiresAt,
  createdAt: quote.createdAt,
});

const addressContract = (address: Address) => ({
  fullName: address.fullName,
  line1: address.line1,
  ...(address.line2 ? { line2: address.line2 } : {}),
  city: address.city,
  state: address.state,
  postalCode: address.postalCode,
  country: address.country,
  phone: address.phone,
});

const orderContract = (order: Order) => ({
  id: order.id,
  number: order.publicId,
  customerEmail: order.customerEmail,
  shippingAddress: addressContract(order.shippingAddress),
  billingAddress: null,
  paymentMethod: order.paymentMethod,
  orderStatus: order.orderStatus,
  paymentStatus: order.paymentStatus,
  fulfilmentStatus: order.fulfillmentStatus,
  items: order.items.map((item) => ({
    id: item.id,
    variantId: item.variantId,
    sku: item.sku,
    productName: item.productName,
    productSlug: item.productSlug,
    size: item.size,
    optionValues: item.optionValues,
    optionSignature: item.optionSignature,
    specifications: item.specifications,
    commerceMode: item.commerceMode,
    quantity: item.quantity,
    unitPricePaise: item.unitPricePaise,
    discountPaise: 0,
    lineTotalPaise: item.lineTotalPaise,
    imageUrl: item.image,
  })),
  subtotalPaise: order.subtotalPaise,
  discountPaise: 0,
  shippingPaise: order.shippingPaise,
  taxPaise: 0,
  totalPaise: order.totalPaise,
  currency: order.currency,
  history: order.statusHistory.map((event) => ({
    id: event.id,
    orderStatus: event.orderStatus,
    paymentStatus: event.paymentStatus,
    fulfilmentStatus: event.fulfillmentStatus,
    note: event.note || null,
    occurredAt: event.createdAt,
  })),
  placedAt: order.orderStatus === "payment_pending" ? null : order.createdAt,
  createdAt: order.createdAt,
  updatedAt: order.updatedAt,
});

export const buildApp = async (options: BuildAppOptions = {}): Promise<FastifyInstance> => {
  const config = loadConfig(options.config);
  const now = options.now ?? (() => new Date());
  const mediaStorage = new LocalProductMediaStorage(
    config.mediaUploadDir,
    config.apiPublicOrigin,
    config.mediaUploadMaxBytes,
  );
  const app = Fastify({
    logger:
      options.logger === false || (options.logger === undefined && config.logLevel === "silent")
        ? false
        : {
            level: config.logLevel,
            redact: {
              paths: [
                "req.headers.authorization",
                "req.headers.cookie",
                "res.headers.set-cookie",
                "req.headers.x-internal-secret",
                "req.headers.x-sunaar-csrf",
                "req.headers.x-sunaar-admin-csrf",
                "req.body.password",
                "req.body.code",
                "req.body.token",
                "*.password",
                "*.secret",
                "*.token",
              ],
              censor: "[REDACTED]",
            },
          },
    trustProxy: config.nodeEnv === "production",
    bodyLimit: 1_048_576,
    genReqId: () => `req_${randomUUID()}`,
  });

  await app.register(helmet, {
    global: true,
    contentSecurityPolicy: false,
  });
  await app.register(cors, {
    credentials: true,
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "content-type",
      "idempotency-key",
      "x-sunaar-csrf",
      "x-sunaar-admin-csrf",
      "x-internal-secret",
      "x-razorpay-signature",
      "x-razorpay-event-id",
      "x-shiprocket-token",
      "x-shiprocket-event-id",
    ],
    origin: (origin, callback) => {
      if (!origin || config.corsOrigins.includes(origin)) callback(null, true);
      else callback(null, false);
    },
  });
  await app.register(cookie, { secret: config.cookieSecret, hook: "onRequest" });
  await app.register(rateLimit, {
    global: true,
    max: config.nodeEnv === "test" ? 10_000 : 300,
    timeWindow: "1 minute",
  });

  app.decorateRequest("rawBody", null);
  app.decorateRequest("guestSession", null);
  app.decorateRequest("adminContext", null);
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (request, body, done) => {
    const rawBody = Buffer.isBuffer(body) ? body : Buffer.from(body);
    request.rawBody = rawBody;
    try {
      done(null, JSON.parse(rawBody.toString("utf8")) as unknown);
    } catch (error) {
      done(error as Error, undefined);
    }
  });

  const repository = options.repository ?? (await createRepository(config));
  await repository.ping();
  app.addHook("onClose", async () => {
    await repository.close();
  });
  const paymentProvider = options.paymentProvider ?? createPaymentProvider(config);
  const shippingProvider = options.shippingProvider ?? createShippingProvider(config);
  const notificationProvider = options.notificationProvider ?? createNotificationProvider(config);
  app.addHook("onClose", async () => {
    await notificationProvider.close?.();
  });
  const outbox = new OutboxProcessor(repository, notificationProvider, now, {
    staleClaimMinutes: config.staleClaimMinutes,
    maxAttempts: config.outboxMaxAttempts,
  });
  const commerce = new CommerceService(
    repository,
    config,
    paymentProvider,
    shippingProvider,
    outbox,
    now,
  );
  const adminAuth = new AdminAuthService(repository, config, now);
  await adminAuth.bootstrap();
  app.decorate("sunaar", {
    repository,
    commerce,
    adminAuth,
    paymentProvider,
    shippingProvider,
    notificationProvider,
    outbox,
  });

  const success = (request: FastifyRequest, data: unknown) => ({
    ok: true as const,
    data,
    requestId: request.id,
    timestamp: now().toISOString(),
  });

  const cookieBase = {
    path: "/",
    sameSite: "lax" as const,
    secure: config.nodeEnv === "production",
    ...(config.cookieDomain ? { domain: config.cookieDomain } : {}),
  };

  const shouldHaveGuestSession = (url: string): boolean =>
    url.startsWith("/v1/") &&
    !url.startsWith("/v1/admin/") &&
    !url.startsWith("/v1/webhooks/") &&
    !url.startsWith("/v1/internal/") &&
    !url.startsWith("/v1/media/") &&
    url !== "/v1/health" &&
    url !== "/v1/ready";

  app.addHook("onRequest", async (request, reply) => {
    if (!shouldHaveGuestSession(request.url.split("?")[0] ?? request.url)) return;
    const signedCookie = request.cookies[config.guestCookieName];
    let session: GuestSession | null = null;
    let sessionToken: string | null = null;
    if (signedCookie) {
      const parsed = request.unsignCookie(signedCookie);
      if (parsed.valid && parsed.value) {
        sessionToken = parsed.value;
        session = await repository.getGuestSessionByToken(sessionToken);
      }
      if (session && Date.parse(session.expiresAt) <= now().getTime()) session = null;
    }
    if (!session) {
      const createdAt = now();
      sessionToken = randomToken(32);
      const csrfToken = randomToken(24);
      session = {
        id: repository.nextId("guest"),
        csrfTokenHash: sha256(csrfToken),
        createdAt: createdAt.toISOString(),
        expiresAt: new Date(createdAt.getTime() + config.sessionDays * 86_400_000).toISOString(),
      };
      await repository.saveGuestSession(session, sessionToken);
      reply.setCookie(config.guestCookieName, sessionToken, {
        ...cookieBase,
        httpOnly: true,
        signed: true,
        maxAge: config.sessionDays * 86_400,
      });
      reply.setCookie(config.guestCsrfCookieName, csrfToken, {
        ...cookieBase,
        httpOnly: false,
        maxAge: config.sessionDays * 86_400,
      });
    } else {
      const csrfCookie = request.cookies[config.guestCsrfCookieName];
      if (!csrfCookie || !safeEqualHex(session.csrfTokenHash, sha256(csrfCookie))) {
        const csrfToken = randomToken(24);
        session = { ...session, csrfTokenHash: sha256(csrfToken) };
        await repository.saveGuestSession(session, sessionToken!);
        reply.setCookie(config.guestCsrfCookieName, csrfToken, {
          ...cookieBase,
          httpOnly: false,
          maxAge: config.sessionDays * 86_400,
        });
      }
    }
    request.guestSession = session;
  });

  app.addHook("onSend", async (request, reply, payload) => {
    reply.header("x-request-id", request.id);
    if (!reply.hasHeader("cache-control")) reply.header("cache-control", "no-store");
    return payload;
  });

  const guestWrite = async (request: FastifyRequest): Promise<void> => {
    const session = request.guestSession;
    const csrf = request.headers["x-sunaar-csrf"];
    const csrfCookie = request.cookies[config.guestCsrfCookieName];
    if (!session) throw new DomainError(401, "GUEST_SESSION_REQUIRED", "Guest session is required");
    if (
      typeof csrf !== "string" ||
      typeof csrfCookie !== "string" ||
      csrf !== csrfCookie ||
      !safeEqualHex(session.csrfTokenHash, sha256(csrf))
    ) {
      throw new DomainError(403, "CSRF_INVALID", "Guest CSRF token is missing or invalid");
    }
  };

  const readAdminSessionToken = (request: FastifyRequest): string => {
    const value = request.cookies[config.adminCookieName];
    if (!value) throw new DomainError(401, "ADMIN_UNAUTHENTICATED", "Admin session is required");
    const parsed = request.unsignCookie(value);
    if (!parsed.valid || !parsed.value) {
      throw new DomainError(401, "ADMIN_UNAUTHENTICATED", "Admin session is invalid");
    }
    return parsed.value;
  };

  const requireAdmin = (permission: AdminPermission, mutation = false) =>
    async (request: FastifyRequest): Promise<void> => {
      const context = await adminAuth.authenticate(readAdminSessionToken(request));
      adminAuth.assertPermission(context.permissions, permission);
      if (mutation) {
        const csrf = request.headers["x-sunaar-admin-csrf"];
        const csrfCookie = request.cookies[config.adminCsrfCookieName];
        if (
          typeof csrf !== "string" ||
          typeof csrfCookie !== "string" ||
          csrf !== csrfCookie ||
          !safeEqualHex(context.session.csrfTokenHash, sha256(csrf))
        ) {
          throw new DomainError(403, "CSRF_INVALID", "Admin CSRF token is missing or invalid");
        }
      }
      request.adminContext = context;
    };

  const auditMutation = async (
    request: FastifyRequest,
    action: string,
    resourceType: string,
    resourceId: string,
    metadata: Record<string, unknown> = {},
  ) => {
    const actor = request.adminContext?.user;
    if (!actor) return;
    await commerce.audit({
      actorId: actor.id,
      action,
      resourceType,
      resourceId,
      metadata,
      requestId: request.id,
    });
  };

  const financialAuditContext = (
    request: FastifyRequest,
    action: string,
    resourceType: string,
    resourceId: string,
    operationId: string,
    metadata: Record<string, unknown> = {},
  ): FinancialAuditContext => {
    const actor = request.adminContext?.user;
    if (!actor) {
      throw new DomainError(500, "ADMIN_AUDIT_CONTEXT_MISSING", "Financial mutation audit actor is missing");
    }
    return {
      actorId: actor.id,
      action,
      resourceType,
      resourceId,
      requestId: request.id,
      operationId,
      metadata,
    };
  };

  const catalogueQuery = (queryValue: unknown) => {
    const query = asRecord(queryValue ?? {}, "query");
    const minPricePaise = toOptionalInteger(query.minPricePaise, "minPricePaise");
    const maxPricePaise = toOptionalInteger(query.maxPricePaise, "maxPricePaise");
    if (minPricePaise !== undefined && maxPricePaise !== undefined && minPricePaise > maxPricePaise) {
      throw new DomainError(400, "VALIDATION_ERROR", "maxPricePaise must be at least minPricePaise");
    }
    return {
      q: optionalString(query.q),
      category: optionalString(query.category),
      collection: optionalString(query.collection),
      productType: optionalString(query.productType),
      metal: optionalString(query.metal),
      purity: optionalString(query.purity),
      stone: optionalString(query.stone),
      occasion: optionalString(query.occasion),
      size: optionalString(query.size),
      minPricePaise,
      maxPricePaise,
      inStock: toBoolean(query.inStock),
      sort: optionalString(query.sort),
      page: toInteger(query.page, 1),
      pageSize: toInteger(query.pageSize, 24),
    };
  };

  const closureShutdownSecret = config.closureShutdownSecret;
  const requestShutdown = options.requestShutdown;
  if (closureShutdownSecret && requestShutdown) {
    app.post(CLOSURE_SHUTDOWN_PATH, async (request, reply) => {
      if (!isLoopbackAddress(request.ip)) {
        throw new DomainError(
          403,
          "CLOSURE_CONTROL_LOOPBACK_ONLY",
          "Closure shutdown control is available only from loopback",
        );
      }
      if (
        !closureSecretMatches(
          request.headers[CLOSURE_SHUTDOWN_HEADER],
          closureShutdownSecret,
        )
      ) {
        throw new DomainError(
          401,
          "CLOSURE_CONTROL_UNAUTHENTICATED",
          "Closure shutdown secret is invalid",
        );
      }
      setImmediate(requestShutdown);
      return reply.code(202).send(success(request, { status: "stopping" }));
    });
  }

  app.get("/health", async (request) =>
    success(request, { status: "ok", service: "sunaar-api", storeDriver: repository.driver }),
  );
  app.get("/ready", async (request) => {
    await repository.ping();
    return success(request, {
      status: "ready",
      service: "sunaar-api",
      serviceVersion: config.serviceVersion,
      releaseCommit: config.releaseCommit,
      buildId: config.buildId,
      database: {
        driver: repository.driver,
        reachable: true,
        expectedMigration: config.expectedMigration,
        verification: repository.driver === "mysql" ? "connectivity-only" : "not-applicable",
      },
    });
  });
  app.get("/v1/health", async (request) =>
    success(request, { status: "ok", service: "sunaar-api", storeDriver: repository.driver }),
  );
  app.get("/v1/ready", async (request) => {
    await repository.ping();
    return success(request, {
      status: "ready",
      service: "sunaar-api",
      serviceVersion: config.serviceVersion,
      releaseCommit: config.releaseCommit,
      buildId: config.buildId,
      database: {
        driver: repository.driver,
        reachable: true,
        expectedMigration: config.expectedMigration,
        verification: repository.driver === "mysql" ? "connectivity-only" : "not-applicable",
      },
    });
  });

  const sessionHandler = async (request: FastifyRequest) => {
    const session = request.guestSession;
    if (!session) throw new DomainError(500, "SESSION_INITIALIZATION_FAILED", "Guest session was not initialized");
    return success(request, validateResponse(GuestSessionSchema, {
      id: session.id,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
    }));
  };
  app.get("/v1/session", sessionHandler);
  app.get("/v1/sessions/guest", sessionHandler);
  app.post("/v1/sessions/guest", async (request) => {
    parseContract(CreateGuestSessionRequestSchema, request.body ?? {});
    return sessionHandler(request);
  });

  const productListHandler = async (request: FastifyRequest) => {
    const result = await commerce.listProducts(catalogueQuery(request.query));
    return success(request, validateResponse(ProductListSchema, {
      ...result,
      items: result.items.map(productSummary),
    }));
  };
  app.get("/v1/products", productListHandler);
  app.get("/v1/search", productListHandler);
  app.get<{ Params: { slug: string } }>("/v1/products/:slug", async (request) => {
    const product = await commerce.getProduct(request.params.slug);
    return success(request, validateResponse(ProductDetailSchema, productDetail(product)));
  });
  app.get("/v1/collections", async (request) =>
    success(
      request,
      (await commerce.listCollections()).map((collection) =>
        validateResponse(CollectionSummarySchema, {
          id: collection.id,
          slug: collection.slug,
          name: collection.name,
          description: collection.description || null,
          heroMedia: collection.image
            ? {
                id: mediaId(collection.id),
                type: "image",
                url: collection.image,
                alt: collection.name,
                width: 1600,
                height: 1000,
                position: 0,
              }
            : null,
          productCount: collection.productCount,
          active: collection.active,
        }),
      ),
    ),
  );
  app.get<{ Params: { slug: string } }>("/v1/collections/:slug", async (request) => {
    const result = await commerce.getCollection(request.params.slug, catalogueQuery(request.query));
    return success(request, {
      collection: result.collection,
      products: validateResponse(ProductListSchema, {
        ...result.products,
        items: result.products.items.map(productSummary),
      }),
    });
  });

  app.get("/v1/cart", async (request) =>
    success(
      request,
      validateResponse(CartSchema, cartContract(await commerce.presentCart(request.guestSession!.id))),
    ),
  );
  app.post(
    "/v1/cart/items",
    { preHandler: guestWrite },
    async (request, reply) => {
      const body = parseContract(AddCartItemRequestSchema, request.body);
      const result = await commerce.addCartItem(
        request.guestSession!.id,
        requireString(body.variantId, "variantId"),
        assertPositiveInteger(body.quantity, "quantity"),
      );
      return reply.code(201).send(success(request, validateResponse(CartSchema, cartContract(result))));
    },
  );
  app.patch<{ Params: { itemId: string } }>(
    "/v1/cart/items/:itemId",
    { preHandler: guestWrite },
    async (request) => {
      const body = parseContract(UpdateCartItemRequestSchema, request.body);
      return success(
        request,
        validateResponse(
          CartSchema,
          cartContract(
            await commerce.updateCartItem(request.guestSession!.id, request.params.itemId, body),
          ),
        ),
      );
    },
  );
  app.delete<{ Params: { itemId: string } }>(
    "/v1/cart/items/:itemId",
    { preHandler: guestWrite },
    async (request) =>
      success(
        request,
        validateResponse(
          CartSchema,
          cartContract(
            await commerce.removeCartItem(request.guestSession!.id, request.params.itemId),
          ),
        ),
      ),
  );

  app.get("/v1/wishlist", async (request) =>
    success(
      request,
      validateResponse(WishlistSchema, await commerce.presentWishlist(request.guestSession!.id)),
    ),
  );
  app.post(
    "/v1/wishlist/items",
    { preHandler: guestWrite },
    async (request, reply) => {
      const body = parseContract(AddWishlistItemRequestSchema, request.body);
      const result = await commerce.addWishlistItem(
        request.guestSession!.id,
        requireString(body.variantId, "variantId"),
      );
      return reply.code(201).send(success(request, validateResponse(WishlistSchema, result)));
    },
  );
  app.delete<{ Params: { variantId: string } }>(
    "/v1/wishlist/items/:variantId",
    { preHandler: guestWrite },
    async (request) =>
      success(
        request,
        validateResponse(
          WishlistSchema,
          await commerce.removeWishlistItem(request.guestSession!.id, request.params.variantId),
        ),
      ),
  );

  app.post(
    "/v1/checkout/quote",
    { preHandler: guestWrite },
    async (request, reply) => {
      const body = parseContract(CheckoutQuoteRequestSchema, request.body);
      const quote = await commerce.createQuote(
        request.guestSession!.id,
        parseAddress(body.shippingAddress),
        body.cartId,
      );
      return reply
        .code(201)
        .send(success(request, validateResponse(CheckoutQuoteSchema, quoteContract(quote))));
    },
  );

  app.post("/v1/orders", { preHandler: guestWrite }, async (request, reply) => {
    const body = parseContract(CreateOrderRequestSchema, request.body);
    const idempotencyKey = requireString(request.headers["idempotency-key"], "Idempotency-Key", 16);
    const result = await commerce.createOrder({
      sessionId: request.guestSession!.id,
      idempotencyKey,
      quoteToken: body.quoteToken,
      cartId: body.cartId,
      customerEmail: body.customerEmail,
      shippingAddress: parseAddress(body.shippingAddress),
      paymentMethod: body.paymentMethod,
    });
    reply.header("idempotent-replay", result.replayed ? "true" : "false");
    return reply
      .code(result.replayed ? 200 : 201)
      .send(success(request, validateResponse(OrderSchema, orderContract(result.order))));
  });

  app.get<{ Params: { orderNumber: string } }>("/v1/orders/:orderNumber", async (request) =>
    success(
      request,
      validateResponse(
        OrderSchema,
        orderContract(
          await commerce.getCustomerOrder(request.guestSession!.id, request.params.orderNumber),
        ),
      ),
    ),
  );
  app.get<{ Params: { orderNumber: string } }>(
    "/v1/orders/:orderNumber/track",
    async (request) => {
      const order = await commerce.getCustomerOrder(
        request.guestSession!.id,
        request.params.orderNumber,
      );
      return success(request, {
        orderNumber: order.publicId,
        orderStatus: order.orderStatus,
        paymentStatus: order.paymentStatus,
        fulfilmentStatus: order.fulfillmentStatus,
        shipment: await repository.getShipmentByOrderId(order.id, "outbound"),
      });
    },
  );
  app.post<{ Params: { orderNumber: string } }>(
    "/v1/orders/:orderNumber/cancel",
    { preHandler: guestWrite },
    async (request) => {
      const body = parseContract(CancelOrderRequestSchema, request.body);
      return success(
        request,
        await commerce.cancelCustomerOrder(
          request.guestSession!.id,
          request.params.orderNumber,
          body.reason,
        ),
      );
    },
  );
  app.post<{ Params: { orderNumber: string } }>(
    "/v1/orders/:orderNumber/returns",
    { preHandler: guestWrite },
    async (request, reply) => {
      const body = parseContract(CreateReturnRequestSchema, request.body);
      const order = await commerce.getCustomerOrder(
        request.guestSession!.id,
        request.params.orderNumber,
      );
      const result = await repository.createReturnRequest({
        orderId: order.id,
        sessionId: request.guestSession!.id,
        items: body.items.map((item) => ({
          ...item,
          note: item.note ?? null,
        })),
        outbox: outbox.prepare("return.requested", order.customerEmail, {
          orderNumber: order.publicId,
        }),
        now: now(),
      });
      return reply.code(result.replayed ? 200 : 201).send(
        success(request, {
          ...validateResponse(OrderSchema, orderContract(result.order)),
          returnId: result.returnId,
          returnNumber: result.returnNumber,
          replayed: result.replayed,
        }),
      );
    },
  );

  app.post(
    "/v1/payments/razorpay/order",
    { preHandler: guestWrite },
    async (request, reply) => {
      const body = parseContract(CreateRazorpayOrderRequestSchema, request.body);
      const paymentOrder = await commerce.createRazorpayOrder(
        request.guestSession!.id,
        body.orderId,
      );
      return reply
        .code(201)
        .send(
          success(
            request,
            validateResponse(RazorpayCheckoutSessionSchema, paymentOrder),
          ),
        );
    },
  );
  app.post(
    "/v1/payments/razorpay/verify",
    { preHandler: guestWrite },
    async (request) => {
      const body = parseContract(VerifyRazorpayPaymentRequestSchema, request.body);
      const providerOrderId = body.razorpayOrderId;
      const providerPaymentId = body.razorpayPaymentId;
      const signature = body.razorpaySignature;
      if (
        !verifyRazorpayCheckoutSignature({
          providerOrderId,
          providerPaymentId,
          signature,
          keySecret: config.razorpayKeySecret,
        })
      ) {
        throw new DomainError(401, "PAYMENT_SIGNATURE_INVALID", "Payment signature is invalid");
      }
      return success(
        request,
        await commerce.markPaymentAuthorized({
          sessionId: request.guestSession!.id,
          orderId: body.orderId,
          providerOrderId,
          providerPaymentId,
        }),
      );
    },
  );
  app.post(
    "/v1/shipping/serviceability",
    { preHandler: guestWrite },
    async (request) => {
      const body = parseContract(ShippingServiceabilityRequestSchema, request.body);
      const result = await shippingProvider.serviceability({
        pickupPostalCode: "110001",
        deliveryPostalCode: body.postalCode,
        cod: body.cod,
        weightKg: body.weightKg,
      });
      return success(request, validateResponse(ShippingServiceabilityResponseSchema, result));
    },
  );

  app.post("/v1/webhooks/razorpay", async (request) => {
    const headers = parseContract(RazorpayWebhookHeadersSchema, {
      signature: request.headers["x-razorpay-signature"],
      eventId: request.headers["x-razorpay-event-id"],
    });
    const signature = headers.signature;
    if (
      typeof signature !== "string" ||
      !request.rawBody ||
      !verifyRazorpayWebhookSignature(request.rawBody, signature, config.razorpayWebhookSecret)
    ) {
      throw new DomainError(401, "WEBHOOK_SIGNATURE_INVALID", "Razorpay webhook signature is invalid");
    }
    const body = parseContract(RazorpayWebhookSchema, request.body);
    const externalId =
      headers.eventId ??
      `${body.event}:${hmacSha256(config.razorpayWebhookSecret, request.rawBody).slice(0, 24)}`;
    return success(
      request,
      await commerce.processRazorpayWebhook({
        externalId,
        eventType: body.event,
        payload: body as unknown as Record<string, unknown>,
      }),
    );
  });

  app.post("/v1/webhooks/shiprocket", async (request) => {
    const headers = parseContract(ShiprocketWebhookHeadersSchema, {
      token: request.headers["x-shiprocket-token"],
      eventId: request.headers["x-shiprocket-event-id"],
    });
    if (
      typeof headers.token !== "string" ||
      !safeEqualHex(sha256(headers.token), sha256(config.shiprocketWebhookSecret))
    ) {
      throw new DomainError(401, "WEBHOOK_TOKEN_INVALID", "Shiprocket webhook token is invalid");
    }
    const body = parseContract(ShiprocketWebhookSchema, request.body);
    const externalId =
      headers.eventId ?? `${body.awb}:${body.current_status}:${String(body.shipment_id)}`;
    const claimed = await repository.claimWebhookEvent({
      id: repository.nextId("webhook"),
      provider: "shiprocket",
      externalId,
      eventType: body.current_status,
      payload: body as unknown as Record<string, unknown>,
      status: "processing",
      processedAt: null,
      lastError: null,
    }, now());
    if (!claimed) {
      return success(request, { duplicate: true });
    }
    try {
      const shipment = (await repository.listShipments()).find((item) => item.awb === body.awb);
      if (!shipment) throw new DomainError(404, "SHIPMENT_NOT_FOUND", "Webhook shipment was not found");
      const latestScan = body.scans?.at(-1);
      const event: ShipmentEvent = {
        id: repository.nextId("shipment_event"),
        status: normalizeShipmentStatus(body.current_status),
        location: latestScan?.location ?? null,
        message: latestScan?.activity ?? `Shiprocket: ${body.current_status}`,
        occurredAt: body.current_timestamp ?? latestScan?.date ?? now().toISOString(),
      };
      const advancesState = shipmentEventAdvancesState(shipment, event);
      shipment.events.push(event);
      shipment.events.sort((left, right) => Date.parse(left.occurredAt) - Date.parse(right.occurredAt));
      if (advancesState) shipment.status = event.status;
      shipment.updatedAt = now().toISOString();
      const order = await repository.getOrderById(shipment.orderId);
      if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Webhook order was not found");
      if (advancesState) {
        if (event.status === "delivered") {
          order.fulfillmentStatus = shipment.reverse ? "returned" : "delivered";
          if (!shipment.reverse) order.orderStatus = "completed";
        } else if (!shipment.reverse && (event.status === "rto" || event.status.includes("rto"))) {
          order.fulfillmentStatus = "rto";
        } else if (event.status === "in_transit" || event.status.includes("transit")) {
          order.fulfillmentStatus = shipment.reverse ? "return_in_transit" : "shipped";
        }
      }
      order.updatedAt = now().toISOString();
      await repository.finalizeShipment({
        shipment,
        order,
        outbox: null,
        claimId: null,
        webhook: { provider: "shiprocket", externalId },
        now: now(),
      });
      return success(request, { duplicate: false, applied: advancesState, shipment });
    } catch (error) {
      await repository.completeWebhookEvent("shiprocket", externalId, {
        status: "failed",
        processedAt: null,
        lastError: error instanceof Error ? error.message : "Unknown webhook error",
      });
      throw error;
    }
  });

  app.post(
    "/v1/admin/auth/login",
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (request) => {
      const body = parseContract(AdminLoginRequestSchema, request.body);
      return success(
        request,
        await adminAuth.beginLogin(
          body.email,
          body.password,
        ),
      );
    },
  );
  app.post(
    "/v1/admin/auth/2fa/verify",
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const body = parseContract(AdminVerifyTwoFactorRequestSchema, request.body);
      const verified = await adminAuth.verifyChallenge(
        body.challengeToken,
        parseContract(AdminTwoFactorCodeSchema, body.code),
      );
      reply.setCookie(config.adminCookieName, verified.sessionToken, {
        ...cookieBase,
        httpOnly: true,
        sameSite: "strict",
        signed: true,
        maxAge: config.adminSessionHours * 3600,
      });
      reply.setCookie(config.adminCsrfCookieName, verified.csrfToken, {
        ...cookieBase,
        httpOnly: false,
        sameSite: "strict",
        maxAge: config.adminSessionHours * 3600,
      });
      return success(request, validateResponse(AdminSessionSchema, {
        id: verified.session.id,
        user: {
          id: verified.user.id,
          email: verified.user.email,
          displayName: verified.user.displayName,
          roles: verified.user.roles,
          permissions: permissionsFor(verified.user.roles),
          twoFactorEnabled: true,
          active: verified.user.active,
          lastLoginAt: now().toISOString(),
          createdAt: verified.user.createdAt,
          updatedAt: verified.user.createdAt,
        },
        expiresAt: verified.session.expiresAt,
        idleExpiresAt: new Date(
          Date.parse(verified.session.lastSeenAt) + config.adminSessionIdleMinutes * 60_000,
        ).toISOString(),
      }));
    },
  );
  app.get(
    "/v1/admin/auth/session",
    { preHandler: requireAdmin("catalogue.read") },
    async (request) =>
      success(request, validateResponse(AdminSessionSchema, {
        id: request.adminContext!.session.id,
        user: {
          id: request.adminContext!.user.id,
          email: request.adminContext!.user.email,
          displayName: request.adminContext!.user.displayName,
          roles: request.adminContext!.user.roles,
          permissions: request.adminContext!.permissions,
          twoFactorEnabled: true,
          active: request.adminContext!.user.active,
          lastLoginAt: request.adminContext!.user.lastLoginAt,
          createdAt: request.adminContext!.user.createdAt,
          updatedAt: request.adminContext!.user.createdAt,
        },
        expiresAt: request.adminContext!.session.expiresAt,
        idleExpiresAt: new Date(
          Date.parse(request.adminContext!.session.lastSeenAt) +
            config.adminSessionIdleMinutes * 60_000,
        ).toISOString(),
      })),
  );
  app.post(
    "/v1/admin/auth/logout",
    { preHandler: requireAdmin("catalogue.read", true) },
    async (request, reply) => {
      await repository.revokeAdminSession(request.adminContext!.session.id, now());
      reply.clearCookie(config.adminCookieName, {
        path: "/",
        ...(config.cookieDomain ? { domain: config.cookieDomain } : {}),
      });
      reply.clearCookie(config.adminCsrfCookieName, {
        path: "/",
        ...(config.cookieDomain ? { domain: config.cookieDomain } : {}),
      });
      return success(request, { loggedOut: true });
    },
  );

  app.get<{ Params: { fileName: string } }>(
    "/v1/media/uploads/:fileName",
    async (request, reply) => {
      const uploaded = await mediaStorage.read(request.params.fileName);
      return reply
        .header("Cache-Control", "public, max-age=31536000, immutable")
        .header("X-Content-Type-Options", "nosniff")
        .header("Cross-Origin-Resource-Policy", "cross-origin")
        .type(uploaded.contentType)
        .send(uploaded.bytes);
    },
  );

  app.post(
    "/v1/admin/media/uploads",
    {
      bodyLimit: 17 * 1024 * 1024,
      preHandler: requireAdmin("catalogue.write", true),
    },
    async (request, reply) => {
      const rawUpload = asRecord(request.body ?? {}, "body");
      if (
        typeof rawUpload.contentType === "string" &&
        !["image/jpeg", "image/png", "image/webp", "image/avif"].includes(
          rawUpload.contentType,
        )
      ) {
        throw new DomainError(
          400,
          "UNSUPPORTED_MEDIA_TYPE",
          "Product media must be JPEG, PNG, WebP or AVIF",
        );
      }
      const body = parseContract(AdminProductMediaUploadRequestSchema, request.body);
      const uploaded = await mediaStorage.save(body);
      await auditMutation(request, "product.media.upload", "product_media", uploaded.id, {
        contentType: uploaded.contentType,
        width: uploaded.width,
        height: uploaded.height,
        bytes: uploaded.bytes,
      });
      reply.code(201);
      return success(request, validateResponse(AdminProductMediaUploadSchema, uploaded));
    },
  );

  app.get(
    "/v1/admin/products",
    { preHandler: requireAdmin("catalogue.read") },
    async (request) => success(request, await repository.listProducts(true)),
  );
  app.post(
    "/v1/admin/products",
    { preHandler: requireAdmin("catalogue.write", true) },
    async (request, reply) => {
      const rawProduct = asRecord(request.body ?? {}, "body");
      if (Array.isArray(rawProduct.variants)) {
        const skus = new Set<string>();
        const options = new Set<string>();
        for (const candidate of rawProduct.variants) {
          if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
          const variant = candidate as Record<string, unknown>;
          if (typeof variant.sku === "string") {
            if (skus.has(variant.sku)) {
              throw new DomainError(409, "SKU_CONFLICT", "Variant SKUs must be unique");
            }
            skus.add(variant.sku);
          }
          const optionValues = variant.optionValues;
          if (
            optionValues &&
            typeof optionValues === "object" &&
            !Array.isArray(optionValues) &&
            Object.values(optionValues).every((value) => typeof value === "string")
          ) {
            const optionSignature = optionSignatureFor(
              optionValues as Record<string, string>,
            );
            if (options.has(optionSignature)) {
              throw new DomainError(
                409,
                "DUPLICATE_VARIANT_OPTION",
                "Jewellery option combinations must be unique",
              );
            }
            options.add(optionSignature);
          }
        }
      }
      const body = parseContract(AdminCreateProductRequestSchema, request.body);
      const idempotencyKey = requireString(
        request.headers["idempotency-key"],
        "Idempotency-Key",
        16,
      );
      if (idempotencyKey.length > 180) {
        throw new DomainError(
          400,
          "VALIDATION_ERROR",
          "Idempotency-Key must be 180 characters or fewer",
          { field: "Idempotency-Key" },
        );
      }
      const verifiedMedia = await Promise.all(
        body.media.map((item) => mediaStorage.verifyReference(item)),
      );
      const creation = await commerce.createProduct({ ...body, media: verifiedMedia }, {
        adminUserId: request.adminContext!.user.id,
        requestId: request.id,
        idempotencyKey,
      });
      reply.header("Idempotent-Replay", creation.replayed ? "true" : "false");
      reply.code(creation.replayed ? 200 : 201);
      return success(
        request,
        validateResponse(AdminProductCreateResultSchema, {
          id: creation.product.id,
          slug: creation.product.slug,
          name: creation.product.name,
          status: "draft",
        }),
      );
    },
  );
  app.patch<{ Params: { productId: string } }>(
    "/v1/admin/products/:productId",
    { preHandler: requireAdmin("catalogue.write", true) },
    async (request) => {
      const rawUpdate = asRecord(request.body ?? {}, "body");
      if (rawUpdate.status === "active") {
        throw new DomainError(
          400,
          "PRODUCT_PUBLISH_ENDPOINT_REQUIRED",
          "Use the permission-gated product publish endpoint to publish a product",
        );
      }
      const body = parseContract(UpdateProductRequestSchema, request.body);
      const product = await commerce.updateProduct(request.params.productId, body);
      await auditMutation(request, "product.update", "product", product.id, { fields: Object.keys(body) });
      return success(request, product);
    },
  );
  app.post<{ Params: { productId: string } }>(
    "/v1/admin/products/:productId/publish",
    { preHandler: requireAdmin("catalogue.publish", true) },
    async (request) => {
      strictRecord(request.body, []);
      const product = await commerce.updateProduct(request.params.productId, { status: "active" });
      await auditMutation(request, "product.publish", "product", product.id);
      return success(request, product);
    },
  );
  app.get(
    "/v1/admin/inventory",
    { preHandler: requireAdmin("inventory.read") },
    async (request) => {
      const inventory = await repository.listInventory();
      return success(
        request,
        inventory.map((item) => ({ ...item, available: item.onHand - item.reserved })),
      );
    },
  );
  app.post(
    "/v1/admin/inventory/adjustments",
    { preHandler: requireAdmin("inventory.adjust", true) },
    async (request, reply) => {
      const body = parseContract(InventoryAdjustmentRequestSchema, request.body);
      const delta = body.delta;
      const timestamp = now();
      const result = await repository.adjustInventory({
        variantId: body.variantId,
        delta,
        reason: body.reason,
        reference: body.reference ?? null,
        note: body.note ?? null,
        createdBy: request.adminContext!.user.id,
        expectedVersion: body.expectedVersion,
        auditLog: {
          id: repository.nextId("audit"),
          actorId: request.adminContext!.user.id,
          action: "inventory.adjust",
          resourceType: "variant",
          resourceId: body.variantId,
          metadata: {
            delta,
            reason: body.reason,
            reference: body.reference ?? null,
            note: body.note ?? null,
          },
          requestId: request.id,
          createdAt: timestamp.toISOString(),
        },
        now: timestamp,
      });
      return reply.code(201).send(success(request, result));
    },
  );
  app.get(
    "/v1/admin/orders",
    { preHandler: requireAdmin("orders.read") },
    async (request) => success(request, await repository.listOrders()),
  );
  app.get(
    "/v1/admin/returns",
    { preHandler: requireAdmin("returns.read") },
    async (request) => success(request, await repository.listReturns()),
  );
  app.post<{ Params: { returnId: string } }>(
    "/v1/admin/returns/:returnId/approve",
    { preHandler: requireAdmin("returns.manage", true) },
    async (request, reply) => {
      const body = parseContract(AdminApproveReturnRequestSchema, request.body);
      const current = await repository.getReturnById(request.params.returnId);
      if (!current) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
      const order = await repository.getOrderById(current.orderId);
      if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Return order was not found");
      await repository.approveReturn({
        returnId: current.id,
        adminNote: body.note ?? null,
        outbox: outbox.prepare("return.approved", order.customerEmail, {
          orderNumber: order.publicId,
          returnId: current.id,
          returnNumber: current.returnNumber,
        }),
        now: now(),
      });
      await auditMutation(request, "return.approve", "return", current.id, {
        orderId: order.id,
      });
      const shipment = await commerce.createShipment(order.id, true, current.id);
      const approved = await repository.getReturnById(current.id);
      return reply.code(201).send(success(request, { return: approved, shipment }));
    },
  );
  app.post<{ Params: { returnId: string } }>(
    "/v1/admin/returns/:returnId/receive",
    { preHandler: requireAdmin("returns.manage", true) },
    async (request) => {
      const body = parseContract(AdminReceiveReturnRequestSchema, request.body);
      const current = await repository.getReturnById(request.params.returnId);
      if (!current) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
      const order = await repository.getOrderById(current.orderId);
      if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Return order was not found");
      const result = await repository.receiveReturn({
        returnId: current.id,
        adminNote: body.note ?? null,
        outbox: outbox.prepare("return.received", order.customerEmail, {
          orderNumber: order.publicId,
          returnId: current.id,
          returnNumber: current.returnNumber,
        }),
        now: now(),
      });
      await auditMutation(request, "return.receive", "return", current.id, {
        orderId: order.id,
        shipmentId: result.shipmentId,
      });
      return success(request, result);
    },
  );
  app.post<{ Params: { returnId: string } }>(
    "/v1/admin/returns/:returnId/inspect",
    { preHandler: requireAdmin("returns.manage", true) },
    async (request) => {
      const body = parseContract(AdminInspectReturnRequestSchema, request.body);
      const current = await repository.getReturnById(request.params.returnId);
      if (!current) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
      const order = await repository.getOrderById(current.orderId);
      if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Return order was not found");
      const result = await repository.inspectReturn({
        returnId: current.id,
        adminNote: body.note ?? null,
        items: body.items.map((item) => ({ ...item, note: item.note ?? null })),
        outbox: outbox.prepare("return.inspected", order.customerEmail, {
          orderNumber: order.publicId,
          returnId: current.id,
          returnNumber: current.returnNumber,
        }),
        now: now(),
      });
      await auditMutation(request, "return.inspect", "return", current.id, {
        orderId: order.id,
        acceptedQuantity: result.items.reduce((sum, item) => sum + item.acceptedQuantity, 0),
        refundAmountPaise: result.items.reduce((sum, item) => sum + item.refundAmountPaise, 0),
      });
      return success(request, result);
    },
  );
  app.post<{ Params: { returnId: string } }>(
    "/v1/admin/returns/:returnId/refund",
    { preHandler: requireAdmin("payments.refund", true) },
    async (request, reply) => {
      adminAuth.assertPermission(request.adminContext?.permissions ?? [], "returns.manage");
      const body = parseContract(AdminRefundReturnRequestSchema, request.body);
      const result = await commerce.refundReturn(
        request.params.returnId,
        body.idempotencyKey,
        financialAuditContext(
          request,
          "return.refund",
          "return",
          request.params.returnId,
          `return-refund:${request.params.returnId}:${hashRequest({ key: body.idempotencyKey })}`,
        ),
      );
      return reply.code(result.replayed ? 200 : 201).send(success(request, result));
    },
  );
  app.post<{ Params: { returnId: string } }>(
    "/v1/admin/returns/:returnId/manual-payout",
    { preHandler: requireAdmin("payments.refund", true) },
    async (request, reply) => {
      adminAuth.assertPermission(request.adminContext?.permissions ?? [], "returns.manage");
      const body = parseContract(AdminConfirmManualReturnPayoutRequestSchema, request.body);
      const result = await commerce.confirmManualReturnPayout({
        returnId: request.params.returnId,
        payoutReference: body.payoutReference,
        idempotencyKey: body.idempotencyKey,
        note: body.note ?? null,
        audit: financialAuditContext(
          request,
          "return.manual_payout.confirm",
          "return",
          request.params.returnId,
          `return-manual-payout:${request.params.returnId}:${hashRequest({ key: body.idempotencyKey })}`,
        ),
      });
      return reply.code(result.replayed ? 200 : 201).send(success(request, result));
    },
  );
  app.post<{ Params: { returnId: string } }>(
    "/v1/admin/returns/:returnId/close",
    { preHandler: requireAdmin("returns.manage", true) },
    async (request) => {
      const body = parseContract(AdminCloseReturnRequestSchema, request.body);
      const current = await repository.getReturnById(request.params.returnId);
      if (!current) throw new DomainError(404, "RETURN_NOT_FOUND", "Return request was not found");
      const order = await repository.getOrderById(current.orderId);
      if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Return order was not found");
      const result = await repository.closeRejectedReturn({
        returnId: current.id,
        adminNote: body.note ?? null,
        outbox: outbox.prepare("return.closed", order.customerEmail, {
          orderNumber: order.publicId,
          returnId: current.id,
          returnNumber: current.returnNumber,
          reason: "all_items_rejected",
        }),
        now: now(),
      });
      await auditMutation(request, "return.close_rejected", "return", current.id, {
        orderId: order.id,
        reason: "all_items_rejected",
      });
      return success(request, result);
    },
  );
  app.get<{ Params: { orderId: string } }>(
    "/v1/admin/orders/:orderId",
    { preHandler: requireAdmin("orders.read") },
    async (request) => {
      const order = await repository.getOrderById(request.params.orderId);
      if (!order) throw new DomainError(404, "ORDER_NOT_FOUND", "Order was not found");
      return success(request, {
        order,
        payment: await repository.getPaymentByOrderId(order.id),
        shipment: await repository.getShipmentByOrderId(order.id, "outbound"),
        reverseShipment: await repository.getShipmentByOrderId(order.id, "reverse"),
      });
    },
  );
  app.post<{ Params: { orderId: string } }>(
    "/v1/admin/orders/:orderId/shipment",
    { preHandler: requireAdmin("shipments.manage", true) },
    async (request, reply) => {
      strictRecord(request.body, []);
      const shipment = await commerce.createShipment(request.params.orderId);
      await auditMutation(request, "shipment.create", "order", request.params.orderId, {
        shipmentId: shipment.id,
      });
      return reply.code(201).send(success(request, shipment));
    },
  );
  app.post<{ Params: { refundId: string } }>(
    "/v1/admin/refunds/:refundId/resolve",
    { preHandler: requireAdmin("payments.refund", true) },
    async (request) => {
      parseContract(AdminResolveRefundRequestSchema, request.body);
      const result = await commerce.resolveRefund(
        request.params.refundId,
        financialAuditContext(
          request,
          "payment.refund.resolve",
          "refund",
          request.params.refundId,
          `refund-resolution:${request.params.refundId}`,
        ),
      );
      return success(request, result);
    },
  );
  app.post<{ Params: { orderId: string } }>(
    "/v1/admin/orders/:orderId/refund",
    { preHandler: requireAdmin("payments.refund", true) },
    async (request, reply) => {
      const body = parseContract(AdminRefundRequestSchema, request.body);
      const result = await commerce.refundOrder({
        orderId: request.params.orderId,
        ...(body.amountPaise === undefined ? {} : { amountPaise: body.amountPaise }),
        reason: body.reason,
        idempotencyKey: body.idempotencyKey,
        restock: body.restock,
        audit: financialAuditContext(
          request,
          "payment.refund",
          "order",
          request.params.orderId,
          `order-refund:${request.params.orderId}:${hashRequest({ key: body.idempotencyKey })}`,
        ),
      });
      return reply.code(result.replayed ? 200 : 201).send(success(request, result));
    },
  );
  app.post<{ Params: { orderId: string } }>(
    "/v1/admin/orders/:orderId/reverse-shipment",
    { preHandler: requireAdmin("returns.manage", true) },
    async (request, reply) => {
      const body = parseContract(AdminCreateReverseShipmentRequestSchema, request.body);
      const shipment = await commerce.createShipment(request.params.orderId, true, body.returnId);
      await auditMutation(request, "shipment.reverse", "order", request.params.orderId, {
        shipmentId: shipment.id,
        returnId: body.returnId,
      });
      return reply.code(201).send(success(request, shipment));
    },
  );
  app.post<{ Params: { shipmentId: string } }>(
    "/v1/admin/shipments/:shipmentId/pickup",
    { preHandler: requireAdmin("shipments.manage", true) },
    async (request) => {
      strictRecord(request.body, []);
      const shipment = await commerce.schedulePickup(request.params.shipmentId);
      await auditMutation(request, "shipment.pickup", "shipment", shipment.id);
      return success(request, shipment);
    },
  );
  app.post<{ Params: { shipmentId: string } }>(
    "/v1/admin/shipments/:shipmentId/refresh-tracking",
    { preHandler: requireAdmin("shipments.manage", true) },
    async (request) => {
      strictRecord(request.body, []);
      const shipment = await commerce.refreshTracking(request.params.shipmentId);
      await auditMutation(request, "shipment.track", "shipment", shipment.id);
      return success(request, shipment);
    },
  );
  app.get(
    "/v1/admin/audit",
    { preHandler: requireAdmin("audit.read") },
    async (request) => success(request, await repository.listAuditLogs()),
  );
  app.get(
    "/v1/admin/outbox",
    { preHandler: requireAdmin("audit.read") },
    async (request) => success(request, await repository.listOutboxMessages()),
  );
  app.post<{ Params: { messageId: string } }>(
    "/v1/admin/outbox/:messageId/retry",
    { preHandler: requireAdmin("audit.read", true) },
    async (request) => {
      const message = await outbox.retry(request.params.messageId);
      if (!message) throw new DomainError(404, "OUTBOX_MESSAGE_NOT_FOUND", "Outbox message was not found");
      await auditMutation(request, "outbox.retry", "outbox", message.id);
      return success(request, message);
    },
  );

  const requireInternal = async (request: FastifyRequest): Promise<void> => {
    if (request.headers["x-internal-secret"] !== config.internalJobSecret) {
      throw new DomainError(401, "INTERNAL_UNAUTHENTICATED", "Internal job secret is invalid");
    }
  };
  app.post(
    "/v1/internal/reservations/expire",
    { preHandler: requireInternal },
    async (request) => success(request, { expiredOrderIds: await commerce.expireReservations() }),
  );
  app.post(
    "/v1/internal/outbox/process",
    { preHandler: requireInternal },
    async (request) => success(request, await outbox.processDue()),
  );

  app.setNotFoundHandler(async (request) => {
    throw new DomainError(404, "ROUTE_NOT_FOUND", "API route was not found", { method: request.method });
  });
  app.setErrorHandler(async (error, request, reply) => {
    let statusCode = 500;
    let code = "INTERNAL_ERROR";
    let message = "An unexpected server error occurred";
    let details: unknown = null;
    if (error instanceof DomainError) {
      statusCode = error.statusCode;
      code = error.code;
      message = error.message;
      details = error.details;
    } else {
      const statusCandidate =
        typeof error === "object" && error && "statusCode" in error
          ? (error as { statusCode?: unknown }).statusCode
          : null;
      statusCode =
        typeof statusCandidate === "number" && statusCandidate >= 400 ? statusCandidate : 500;
      code = statusCode === 429 ? "RATE_LIMITED" : statusCode < 500 ? "BAD_REQUEST" : "INTERNAL_ERROR";
      if (statusCode < 500 && error instanceof Error) message = error.message;
      if (
        statusCode === 413 &&
        request.url.split("?")[0] === "/v1/admin/media/uploads"
      ) {
        code = "IMAGE_TOO_LARGE";
        message = `Product images must be ${config.mediaUploadMaxBytes} bytes or smaller`;
        details = { maxBytes: config.mediaUploadMaxBytes };
      }
    }
    return reply.code(statusCode).send({
      ok: false,
      error: {
        code,
        message,
        ...(details ? { details } : {}),
      },
      requestId: request.id,
      timestamp: now().toISOString(),
    });
  });

  return app;
};
