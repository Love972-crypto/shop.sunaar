import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import {
  AdminSessionSchema,
  AdminProductCreateResultSchema,
  CartSchema,
  CheckoutQuoteSchema,
  GuestSessionSchema,
  OrderSchema,
  ProductDetailSchema,
  ProductListSchema,
  RazorpayCheckoutSessionSchema,
  ReturnRequestRecordSchema,
  WishlistSchema,
} from "@sunaar/contracts";
import { buildApp } from "../src/app.js";
import { InMemoryCommerceRepository } from "../src/repository-memory.js";
import { MemoryNotificationProvider, OutboxProcessor } from "../src/adapters/notification.js";
import {
  SmtpNotificationProvider,
  type MailTransport,
} from "../src/adapters/notification.js";
import type {
  PaymentProvider,
  ProviderPaymentOrder,
  ProviderRefund,
} from "../src/adapters/payment.js";
import {
  MockRazorpayProvider,
  RazorpayHttpProvider,
  razorpayRefundIdempotencyKey,
} from "../src/adapters/payment.js";
import {
  MockShiprocketProvider,
  type ShippingProvider,
} from "../src/adapters/shipping.js";
import { DomainError, type AuditLog, type Product } from "../src/domain.js";
import { generateTotp, hashPassword, hmacSha256 } from "../src/security.js";
import { seedCatalogProducts } from "../src/seed-catalog.js";
import {
  CLOSURE_SHUTDOWN_HEADER,
  CLOSURE_SHUTDOWN_PATH,
} from "../src/closure-control.js";

const variant = (slug: string, size = "One Size") => {
  const product = seedCatalogProducts.find((candidate) => candidate.slug === slug);
  const match = product?.variants.find((candidate) => candidate.size === size);
  if (!match) throw new Error(`Missing test variant ${slug}/${size}`);
  return match.id;
};

const EARRINGS_ONE_SIZE = variant("turkish-treasure-02-geometric-enamel-earrings");
const PENDANT_16_IN = variant("swarna-mohini-03-pendant-chain-selection", "16 in");
const LIMITED_RING_18 = variant(
  "daily-bling-01-everyday-ring-and-bracelet-styling",
  "18",
);
const openApps = new Set<FastifyInstance>();

afterEach(async () => {
  for (const app of openApps) {
    try {
      await app.close();
    } catch {
      // A test may have already closed its app.
    }
  }
  openApps.clear();
});

const shippingAddress = {
  fullName: "Aarohi Singh",
  line1: "21 Light Avenue",
  city: "New Delhi",
  state: "Delhi",
  postalCode: "110001",
  country: "IN" as const,
  phone: "+919876543210",
};

type TestClock = {
  now: () => Date;
  advance: (milliseconds: number) => void;
};

const testClock = (): TestClock => {
  let timestamp = Date.parse("2026-08-03T10:00:00.000Z");
  return {
    now: () => new Date(timestamp),
    advance: (milliseconds: number) => {
      timestamp += milliseconds;
    },
  };
};

const makeApp = async (
  overrides: Record<string, unknown> = {},
  options: {
    paymentProvider?: PaymentProvider;
    shippingProvider?: ShippingProvider;
    repository?: InMemoryCommerceRepository;
    requestShutdown?: () => void;
  } = {},
) => {
  const clock = testClock();
  const repository = options.repository ?? new InMemoryCommerceRepository();
  const notifications = new MemoryNotificationProvider();
  const app = await buildApp({
    repository,
    ...(options.paymentProvider ? { paymentProvider: options.paymentProvider } : {}),
    ...(options.shippingProvider ? { shippingProvider: options.shippingProvider } : {}),
    notificationProvider: notifications,
    now: clock.now,
    ...(options.requestShutdown ? { requestShutdown: options.requestShutdown } : {}),
    config: {
      nodeEnv: "test",
      releaseCommit: "api-integration-test-commit",
      buildId: "api-integration-test-build",
      emailDriver: "memory",
      checkoutEnabled: true,
      shipmentCreationEnabled: true,
      ...overrides,
    },
  });
  openApps.add(app);
  return { app, clock, repository, notifications };
};

class ControlledPaymentProvider implements PaymentProvider {
  readonly name = "razorpay" as const;
  readonly publicKeyId = "rzp_test_sunaar";
  createCalls = 0;
  refundCalls = 0;
  resolveRefundCalls = 0;
  refundFailuresRemaining = 0;
  readonly receipts: string[] = [];
  readonly refundKeys: string[] = [];
  readonly resolvedProviderKeys: string[] = [];
  refundStatus: ProviderRefund["status"] = "processed";
  blockCreate = false;
  blockRefund = false;
  private startedResolver: (() => void) | null = null;
  private releaseResolver: (() => void) | null = null;
  createStarted: Promise<void> = Promise.resolve();
  private createRelease: Promise<void> = Promise.resolve();
  private refundStartedResolver: (() => void) | null = null;
  private refundReleaseResolver: (() => void) | null = null;
  refundStarted: Promise<void> = Promise.resolve();
  private refundRelease: Promise<void> = Promise.resolve();
  private blockResolve = false;
  private resolveStartedResolver: (() => void) | null = null;
  private resolveReleaseResolver: (() => void) | null = null;
  resolveStarted: Promise<void> = Promise.resolve();
  private resolveRelease: Promise<void> = Promise.resolve();

  pauseCreate(): void {
    this.blockCreate = true;
    this.createStarted = new Promise<void>((resolve) => {
      this.startedResolver = resolve;
    });
    this.createRelease = new Promise<void>((resolve) => {
      this.releaseResolver = resolve;
    });
  }

  releaseCreate(): void {
    this.releaseResolver?.();
    this.blockCreate = false;
  }

  pauseRefund(): void {
    this.blockRefund = true;
    this.refundStarted = new Promise<void>((resolve) => {
      this.refundStartedResolver = resolve;
    });
    this.refundRelease = new Promise<void>((resolve) => {
      this.refundReleaseResolver = resolve;
    });
  }

  releaseRefund(): void {
    this.refundReleaseResolver?.();
    this.blockRefund = false;
  }

  pauseResolve(): void {
    this.blockResolve = true;
    this.resolveStarted = new Promise<void>((resolve) => {
      this.resolveStartedResolver = resolve;
    });
    this.resolveRelease = new Promise<void>((resolve) => {
      this.resolveReleaseResolver = resolve;
    });
  }

  releaseResolve(): void {
    this.resolveReleaseResolver?.();
    this.blockResolve = false;
  }

  async createOrder(input: {
    amountPaise: number;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<ProviderPaymentOrder> {
    this.createCalls += 1;
    this.receipts.push(input.receipt);
    this.startedResolver?.();
    if (this.blockCreate) await this.createRelease;
    return {
      id: `order_TEST${this.createCalls.toString().padStart(8, "0")}`,
      amountPaise: input.amountPaise,
      currency: "INR",
      receipt: input.receipt,
    };
  }

  async refund(input: {
    paymentId: string;
    amountPaise: number;
    reason: string;
    idempotencyKey: string;
  }): Promise<ProviderRefund> {
    this.refundCalls += 1;
    this.refundKeys.push(input.idempotencyKey);
    this.refundStartedResolver?.();
    if (this.blockRefund) await this.refundRelease;
    if (this.refundFailuresRemaining > 0) {
      this.refundFailuresRemaining -= 1;
      throw new DomainError(
        502,
        "PAYMENT_PROVIDER_UNAVAILABLE",
        "Simulated indeterminate refund provider outcome",
      );
    }
    return {
      id: `rfnd_TEST${this.refundCalls.toString().padStart(8, "0")}`,
      paymentId: input.paymentId,
      amountPaise: input.amountPaise,
      status: this.refundStatus,
    };
  }

  async resolveRefund(input: {
    paymentId: string;
    amountPaise: number;
    reason: string;
    providerIdempotencyKey: string;
    providerRefundId: string | null;
  }): Promise<ProviderRefund> {
    this.resolveRefundCalls += 1;
    this.resolvedProviderKeys.push(input.providerIdempotencyKey);
    this.resolveStartedResolver?.();
    if (this.blockResolve) await this.resolveRelease;
    return {
      id: input.providerRefundId ?? `rfnd_RESOLVED${this.resolveRefundCalls.toString().padStart(6, "0")}`,
      paymentId: input.paymentId,
      amountPaise: input.amountPaise,
      status: this.refundStatus,
    };
  }
}

class FailOnceCodRepository extends InMemoryCommerceRepository {
  private failFinalize = true;

  override async finalizeCodOrder(
    input: Parameters<InMemoryCommerceRepository["finalizeCodOrder"]>[0],
  ): Promise<void> {
    if (this.failFinalize) {
      this.failFinalize = false;
      throw new Error("Simulated crash before atomic COD finalize");
    }
    await super.finalizeCodOrder(input);
  }
}

class FailAfterCreateShiprocketProvider extends MockShiprocketProvider {
  createCalls = 0;
  readonly providerShipmentIds: string[] = [];
  readonly idempotencyKeys: string[] = [];

  override async createShipment(
    order: Parameters<MockShiprocketProvider["createShipment"]>[0],
    context: Parameters<MockShiprocketProvider["createShipment"]>[1],
  ) {
    this.createCalls += 1;
    this.idempotencyKeys.push(context.idempotencyKey);
    const created = await super.createShipment(order, context);
    this.providerShipmentIds.push(created.providerShipmentId);
    if (this.createCalls === 1) {
      throw new Error("Simulated lost response after provider shipment creation");
    }
    return created;
  }
}

class RecordingShiprocketProvider extends MockShiprocketProvider {
  readonly outboundKeys: string[] = [];
  readonly reverseKeys: string[] = [];

  override async createShipment(
    order: Parameters<MockShiprocketProvider["createShipment"]>[0],
    context: Parameters<MockShiprocketProvider["createShipment"]>[1],
  ) {
    this.outboundKeys.push(context.idempotencyKey);
    return super.createShipment(order, context);
  }

  override async createReverseShipment(
    order: Parameters<MockShiprocketProvider["createReverseShipment"]>[0],
    context: Parameters<MockShiprocketProvider["createReverseShipment"]>[1],
  ) {
    this.reverseKeys.push(context.idempotencyKey);
    return super.createReverseShipment(order, context);
  }
}

class MalformedOnceShiprocketProvider extends MockShiprocketProvider {
  createCalls = 0;
  readonly idempotencyKeys: string[] = [];

  override async createShipment(
    order: Parameters<MockShiprocketProvider["createShipment"]>[0],
    context: Parameters<MockShiprocketProvider["createShipment"]>[1],
  ) {
    this.createCalls += 1;
    this.idempotencyKeys.push(context.idempotencyKey);
    if (this.createCalls === 1) {
      return {
        providerShipmentId: "",
        awb: "",
        courier: "",
        labelUrl: "javascript:invalid-provider-payload",
      };
    }
    return super.createShipment(order, context);
  }
}

class ApiClient {
  readonly cookies = new Map<string, string>();

  constructor(readonly app: FastifyInstance) {}

  private absorb(response: Awaited<ReturnType<FastifyInstance["inject"]>>) {
    for (const cookie of response.cookies) {
      if (cookie.maxAge === 0) this.cookies.delete(cookie.name);
      else this.cookies.set(cookie.name, cookie.value);
    }
  }

  private cookieHeader(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  async request(input: {
    method: "GET" | "POST" | "PATCH" | "DELETE";
    url: string;
    payload?: unknown;
    headers?: Record<string, string>;
    publicCsrf?: boolean;
    adminCsrf?: boolean;
  }) {
    const headers: Record<string, string> = { ...(input.headers ?? {}) };
    if (this.cookies.size > 0) headers.cookie = this.cookieHeader();
    if (input.publicCsrf !== false && input.method !== "GET" && !input.url.includes("/webhooks/")) {
      const token = this.cookies.get("sunaar_csrf");
      if (token) headers["x-sunaar-csrf"] = token;
    }
    if (input.adminCsrf) {
      const token = this.cookies.get("sunaar_admin_csrf");
      if (token) headers["x-sunaar-admin-csrf"] = token;
    }
    const response = await this.app.inject({
      method: input.method,
      url: input.url,
      headers,
      ...(input.payload === undefined ? {} : { payload: input.payload }),
    });
    this.absorb(response);
    return response;
  }

  async startGuest() {
    const response = await this.request({ method: "GET", url: "/v1/sessions/guest" });
    assert.equal(response.statusCode, 200, response.body);
    GuestSessionSchema.parse(response.json().data);
    assert.ok(this.cookies.has("sunaar_guest"));
    assert.ok(this.cookies.has("sunaar_csrf"));
    return response.json().data as { id: string };
  }
}

const addToCart = async (client: ApiClient, variantId: string, quantity = 1) => {
  const response = await client.request({
    method: "POST",
    url: "/v1/cart/items",
    payload: { variantId, quantity },
  });
  assert.equal(response.statusCode, 201, response.body);
  return CartSchema.parse(response.json().data);
};

const quoteCart = async (client: ApiClient) => {
  const cartResponse = await client.request({ method: "GET", url: "/v1/cart" });
  const cart = CartSchema.parse(cartResponse.json().data);
  const response = await client.request({
    method: "POST",
    url: "/v1/checkout/quote",
    payload: { cartId: cart.id, shippingAddress, shippingMethod: "standard" },
  });
  assert.equal(response.statusCode, 201, response.body);
  return CheckoutQuoteSchema.parse(response.json().data);
};

const createOrder = async (
  client: ApiClient,
  quote: ReturnType<typeof CheckoutQuoteSchema.parse>,
  paymentMethod: "razorpay" | "cod",
  idempotencyKey = "order-idempotency-0001",
) => {
  const response = await client.request({
    method: "POST",
    url: "/v1/orders",
    headers: { "idempotency-key": idempotencyKey },
    payload: {
      cartId: quote.cartId,
      quoteToken: quote.token,
      customerEmail: "aarohi@example.com",
      shippingAddress,
      paymentMethod,
      termsAccepted: true,
    },
  });
  assert.ok([200, 201].includes(response.statusCode), response.body);
  return { response, order: OrderSchema.parse(response.json().data) };
};

const adminLogin = async (
  client: ApiClient,
  clock: TestClock,
  credentials = {
    email: "owner@sunaar.local",
    password: "ChangeMe!123",
    secret: "JBSWY3DPEHPK3PXP",
  },
) => {
  const login = await client.request({
    method: "POST",
    url: "/v1/admin/auth/login",
    publicCsrf: false,
    payload: { email: credentials.email, password: credentials.password },
  });
  assert.equal(login.statusCode, 200, login.body);
  const challenge = login.json().data as { challengeToken: string };
  const verified = await client.request({
    method: "POST",
    url: "/v1/admin/auth/2fa/verify",
    publicCsrf: false,
    payload: {
      challengeToken: challenge.challengeToken,
      code: generateTotp(credentials.secret, clock.now().getTime()),
    },
  });
  assert.equal(verified.statusCode, 200, verified.body);
  AdminSessionSchema.parse(verified.json().data);
  assert.ok(client.cookies.has("sunaar_admin"));
  assert.ok(client.cookies.has("sunaar_admin_csrf"));
  return verified.json().data as { id: string };
};

const prepareCapturedOrder = async (app: FastifyInstance, clock: TestClock) => {
  const client = new ApiClient(app);
  await client.startGuest();
  await addToCart(client, PENDANT_16_IN);
  const quote = await quoteCart(client);
  const { order } = await createOrder(client, quote, "razorpay", "capture-order-key-001");
  const providerResponse = await client.request({
    method: "POST",
    url: "/v1/payments/razorpay/order",
    payload: { orderId: order.id },
  });
  assert.equal(providerResponse.statusCode, 201, providerResponse.body);
  const checkout = RazorpayCheckoutSessionSchema.parse(providerResponse.json().data);
  const paymentId = "pay_TESTCAPTURE001";
  const checkoutSignature = hmacSha256(
    "local_razorpay_key_secret",
    `${checkout.providerOrderId}|${paymentId}`,
  );
  const verify = await client.request({
    method: "POST",
    url: "/v1/payments/razorpay/verify",
    payload: {
      orderId: order.id,
      razorpayOrderId: checkout.providerOrderId,
      razorpayPaymentId: paymentId,
      razorpaySignature: checkoutSignature,
    },
  });
  assert.equal(verify.statusCode, 200, verify.body);
  const webhook = {
    entity: "event",
    account_id: "acc_sunaar",
    event: "payment.captured",
    contains: ["payment"],
    payload: {
      payment: {
        entity: {
          id: paymentId,
          entity: "payment",
          amount: order.totalPaise,
          currency: "INR",
          status: "captured",
          order_id: checkout.providerOrderId,
        },
      },
    },
    created_at: Math.floor(clock.now().getTime() / 1000),
  };
  const raw = JSON.stringify(webhook);
  const capture = await client.request({
    method: "POST",
    url: "/v1/webhooks/razorpay",
    publicCsrf: false,
    headers: {
      "content-type": "application/json",
      "x-razorpay-event-id": `evt_${order.id}`,
      "x-razorpay-signature": hmacSha256("local_razorpay_webhook_secret", raw),
    },
    payload: raw,
  });
  assert.equal(capture.statusCode, 200, capture.body);
  return { client, order, checkout, webhook, raw };
};

const postRazorpayWebhook = async (
  client: ApiClient,
  payload: Record<string, unknown>,
  eventId: string,
) => {
  const raw = JSON.stringify(payload);
  return client.request({
    method: "POST",
    url: "/v1/webhooks/razorpay",
    publicCsrf: false,
    headers: {
      "content-type": "application/json",
      "x-razorpay-event-id": eventId,
      "x-razorpay-signature": hmacSha256("local_razorpay_webhook_secret", raw),
    },
    payload: raw,
  });
};

const prepareInspectedCodReturn = async (
  app: FastifyInstance,
  clock: TestClock,
  repository: InMemoryCommerceRepository,
  inspection: {
    acceptedQuantity: number;
    condition: "resellable" | "damaged" | "missing";
    resolution: "refund" | "reject";
  },
) => {
  const customer = new ApiClient(app);
  await customer.startGuest();
  await addToCart(customer, EARRINGS_ONE_SIZE);
  const quote = await quoteCart(customer);
  const { order } = await createOrder(
    customer,
    quote,
    "cod",
    `cod-return-${inspection.resolution}-0001`,
  );
  const delivered = await repository.getOrderById(order.id);
  assert.ok(delivered);
  delivered.orderStatus = "completed";
  delivered.fulfillmentStatus = "delivered";
  delivered.updatedAt = clock.now().toISOString();
  await repository.saveOrder(delivered);
  const orderItem = delivered.items[0];
  assert.ok(orderItem);
  const requested = await customer.request({
    method: "POST",
    url: `/v1/orders/${delivered.publicId}/returns`,
    payload: {
      items: [
        {
          orderItemId: orderItem.id,
          quantity: 1,
          reason: "quality_issue",
          note: "Please inspect at the return hub",
        },
      ],
    },
  });
  assert.equal(requested.statusCode, 201, requested.body);
  const returnId = requested.json().data.returnId as string;
  const admin = new ApiClient(app);
  await adminLogin(admin, clock);
  const approved = await admin.request({
    method: "POST",
    url: `/v1/admin/returns/${returnId}/approve`,
    publicCsrf: false,
    adminCsrf: true,
    payload: {},
  });
  assert.equal(approved.statusCode, 201, approved.body);
  const approvedReturn = ReturnRequestRecordSchema.parse(approved.json().data.return);
  const shipment = approved.json().data.shipment as { awb: string };
  const returnItem = approvedReturn.items[0];
  assert.ok(returnItem);
  const reverseDelivered = await admin.request({
    method: "POST",
    url: "/v1/webhooks/shiprocket",
    publicCsrf: false,
    headers: {
      "x-shiprocket-token": "local_shiprocket_webhook_secret",
      "x-shiprocket-event-id": `sr_evt_cod_${inspection.resolution}_delivered`,
    },
    payload: {
      awb: shipment.awb,
      current_status: "delivered",
      order_id: delivered.publicId,
      shipment_id: "987654322",
      current_timestamp: clock.now().toISOString(),
      scans: [
        {
          date: clock.now().toISOString(),
          activity: "COD return received at QC hub",
          location: "New Delhi",
          status: "delivered",
        },
      ],
    },
  });
  assert.equal(reverseDelivered.statusCode, 200, reverseDelivered.body);
  const inspected = await admin.request({
    method: "POST",
    url: `/v1/admin/returns/${returnId}/inspect`,
    publicCsrf: false,
    adminCsrf: true,
    payload: {
      items: [
        {
          returnItemId: returnItem.id,
          ...inspection,
          note:
            inspection.resolution === "refund"
              ? "Tamper seal intact; approved for demo restock"
              : "Inspection evidence does not qualify for refund",
        },
      ],
      note: "COD return QC complete",
    },
  });
  assert.equal(inspected.statusCode, 200, inspected.body);
  return {
    customer,
    admin,
    order: delivered,
    orderItem,
    returnId,
    inspected: ReturnRequestRecordSchema.parse(inspected.json().data),
  };
};

describe("Sunaar Day 1-10 API", () => {
  it("exposes health probes, request IDs, security headers and structured errors", async () => {
    const { app } = await makeApp();
    const health = await app.inject({ method: "GET", url: "/v1/health" });
    assert.equal(health.statusCode, 200);
    assert.equal(health.headers["x-content-type-options"], "nosniff");
    assert.match(String(health.headers["x-request-id"]), /^req_/u);
    assert.equal(health.json().data.storeDriver, "memory");

    const ready = await app.inject({ method: "GET", url: "/v1/ready" });
    assert.equal(ready.statusCode, 200);
    assert.equal(ready.json().data.releaseCommit, "api-integration-test-commit");
    assert.equal(ready.json().data.buildId, "api-integration-test-build");

    const disabledClosureControl = await app.inject({
      method: "POST",
      url: CLOSURE_SHUTDOWN_PATH,
    });
    assert.equal(disabledClosureControl.statusCode, 404);

    const missing = await app.inject({ method: "GET", url: "/v1/not-a-route" });
    assert.equal(missing.statusCode, 404);
    assert.equal(missing.json().ok, false);
    assert.equal(missing.json().error.code, "ROUTE_NOT_FOUND");
    assert.equal(missing.json().requestId, missing.headers["x-request-id"]);

    const blockedOrigin = await app.inject({
      method: "GET",
      url: "/v1/products",
      headers: { origin: "https://evil.example" },
    });
    assert.equal(blockedOrigin.headers["access-control-allow-origin"], undefined);
    await app.close();

    let shutdownRequests = 0;
    const closureSecret = "closure-test-secret-1234567890abcdef";
    const { app: controlledApp } = await makeApp(
      { closureShutdownSecret: closureSecret },
      { requestShutdown: () => shutdownRequests += 1 },
    );
    const remoteAttempt = await controlledApp.inject({
      method: "POST",
      url: CLOSURE_SHUTDOWN_PATH,
      remoteAddress: "203.0.113.9",
      headers: { [CLOSURE_SHUTDOWN_HEADER]: closureSecret },
    });
    assert.equal(remoteAttempt.statusCode, 403);
    const unauthenticated = await controlledApp.inject({
      method: "POST",
      url: CLOSURE_SHUTDOWN_PATH,
      headers: { [CLOSURE_SHUTDOWN_HEADER]: "wrong-closure-secret" },
    });
    assert.equal(unauthenticated.statusCode, 401);
    const stopping = await controlledApp.inject({
      method: "POST",
      url: CLOSURE_SHUTDOWN_PATH,
      headers: { [CLOSURE_SHUTDOWN_HEADER]: closureSecret },
    });
    assert.equal(stopping.statusCode, 202);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(shutdownRequests, 1);
    await controlledApp.close();
  });

  it("serves contract-valid catalogue, search, filters, collections and product detail", async () => {
    const { app, repository } = await makeApp();
    const client = new ApiClient(app);
    const allResponse = await client.request({ method: "GET", url: "/v1/products?pageSize=100" });
    const all = ProductListSchema.parse(allResponse.json().data);
    assert.equal(all.items.length, 62);
    assert.equal(
      (await repository.listProducts(true)).reduce((count, product) => count + product.variants.length, 0),
      201,
    );
    const list = await client.request({
      method: "GET",
      url: "/v1/products?category=earring&sort=price_desc",
    });
    assert.equal(list.statusCode, 200, list.body);
    const catalogue = ProductListSchema.parse(list.json().data);
    assert.ok(catalogue.items.length >= 2);
    assert.ok(catalogue.items.every((product) => product.categorySlug === "earring"));

    const search = await client.request({ method: "GET", url: "/v1/search?q=geometric%20enamel" });
    assert.ok(
      ProductListSchema.parse(search.json().data).items.some(
        (product) => product.slug === "turkish-treasure-02-geometric-enamel-earrings",
      ),
    );

    for (const [query, expectedSlug] of [
      ["pendant chain", "swarna-mohini-03-pendant-chain-selection"],
      ["bridal bangles", "bridal-edit-03-stone-set-bridal-bangles"],
      ["emerald kundan", "kundan-glory-05-emerald-kundan-earrings"],
      ["everyday ring", "daily-bling-01-everyday-ring-and-bracelet-styling"],
    ] as const) {
      const richSearch = await client.request({
        method: "GET",
        url: `/v1/search?q=${encodeURIComponent(query)}&pageSize=100`,
      });
      assert.equal(richSearch.statusCode, 200, richSearch.body);
      assert.ok(
        ProductListSchema.parse(richSearch.json().data).items.some(
          (product) => product.slug === expectedSlug,
        ),
        `${query} should find ${expectedSlug}`,
      );
    }

    const detail = await client.request({
      method: "GET",
      url: "/v1/products/swarna-mohini-03-pendant-chain-selection",
    });
    assert.equal(detail.statusCode, 200, detail.body);
    const product = ProductDetailSchema.parse(detail.json().data);
    assert.equal(product.variants[0]?.availability.availableQuantity, 8);

    const collections = await client.request({ method: "GET", url: "/v1/collections" });
    assert.equal(collections.statusCode, 200, collections.body);
    assert.equal(collections.json().data.length, 8);
    await app.close();
  });

  it("requires CSRF and rejects price injection or unknown write fields", async () => {
    const { app } = await makeApp();
    const client = new ApiClient(app);
    await client.startGuest();

    const noCsrf = await client.request({
      method: "POST",
      url: "/v1/cart/items",
      publicCsrf: false,
      payload: { variantId: EARRINGS_ONE_SIZE, quantity: 1 },
    });
    assert.equal(noCsrf.statusCode, 403);
    assert.equal(noCsrf.json().error.code, "CSRF_INVALID");

    const injectedPrice = await client.request({
      method: "POST",
      url: "/v1/cart/items",
      payload: { variantId: EARRINGS_ONE_SIZE, quantity: 1, pricePaise: 1 },
    });
    assert.equal(injectedPrice.statusCode, 400);
    assert.equal(injectedPrice.json().error.code, "VALIDATION_FAILED");

    const cart = CartSchema.parse(
      (await client.request({ method: "GET", url: "/v1/cart" })).json().data,
    );
    const injectedOrderTotal = await client.request({
      method: "POST",
      url: "/v1/orders",
      headers: { "idempotency-key": "strict-order-key-0001" },
      payload: {
        cartId: cart.id,
        quoteToken: "A".repeat(24),
        customerEmail: "aarohi@example.com",
        shippingAddress,
        paymentMethod: "cod",
        termsAccepted: true,
        totalPaise: 1,
      },
    });
    assert.equal(injectedOrderTotal.statusCode, 400);
    assert.equal(injectedOrderTotal.json().error.code, "VALIDATION_FAILED");
    await app.close();
  });

  it("supports API-backed Bag and Wishlist CRUD while enforcing stock", async () => {
    const { app } = await makeApp();
    const client = new ApiClient(app);
    await client.startGuest();
    const cart = await addToCart(client, EARRINGS_ONE_SIZE, 2);
    assert.equal(cart.subtotalPaise, 43_998_000);
    const itemId = cart.items[0]!.id;

    const update = await client.request({
      method: "PATCH",
      url: `/v1/cart/items/${itemId}`,
      payload: { quantity: 3 },
    });
    assert.equal(update.statusCode, 200, update.body);
    assert.equal(CartSchema.parse(update.json().data).itemCount, 3);

    const tooMany = await client.request({
      method: "PATCH",
      url: `/v1/cart/items/${itemId}`,
      payload: { quantity: 21 },
    });
    assert.equal(tooMany.statusCode, 400, "contract caps customer quantity at ten");

    const wish = await client.request({
      method: "POST",
      url: "/v1/wishlist/items",
      payload: { variantId: PENDANT_16_IN },
    });
    assert.equal(WishlistSchema.parse(wish.json().data).items.length, 1);
    const unwish = await client.request({
      method: "DELETE",
      url: `/v1/wishlist/items/${PENDANT_16_IN}`,
    });
    assert.equal(WishlistSchema.parse(unwish.json().data).items.length, 0);

    const removed = await client.request({ method: "DELETE", url: `/v1/cart/items/${itemId}` });
    assert.equal(CartSchema.parse(removed.json().data).items.length, 0);
    await app.close();
  });

  it("applies complimentary demo delivery to every signed quote by default", async () => {
    const { app } = await makeApp();
    const lowClient = new ApiClient(app);
    await lowClient.startGuest();
    await addToCart(lowClient, EARRINGS_ONE_SIZE);
    const lowQuote = await quoteCart(lowClient);
    assert.equal(lowQuote.subtotalPaise, 21_999_000);
    assert.equal(lowQuote.shippingPaise, 0);
    assert.equal(lowQuote.totalPaise, 21_999_000);
    assert.equal(lowQuote.freeShippingApplied, true);

    const highClient = new ApiClient(app);
    await highClient.startGuest();
    await addToCart(highClient, PENDANT_16_IN);
    const highQuote = await quoteCart(highClient);
    assert.equal(highQuote.shippingPaise, 0);
    assert.equal(highQuote.freeShippingApplied, true);
    await app.close();
  });

  it("creates idempotent COD orders with atomic reservations and immutable snapshots", async () => {
    const { app, repository } = await makeApp();
    const client = new ApiClient(app);
    await client.startGuest();
    await addToCart(client, EARRINGS_ONE_SIZE);
    const quote = await quoteCart(client);
    const first = await createOrder(client, quote, "cod", "cod-order-key-000001");
    assert.equal(first.response.statusCode, 201);
    assert.equal(first.order.orderStatus, "confirmed");
    assert.equal(first.order.paymentStatus, "not_required");
    assert.match(first.order.number, /^SUN-2026-\d{6}$/u);

    const replay = await createOrder(client, quote, "cod", "cod-order-key-000001");
    assert.equal(replay.response.statusCode, 200);
    assert.equal(replay.order.id, first.order.id);
    assert.equal(replay.response.headers["idempotent-replay"], "true");
    assert.equal((await repository.listOrders()).length, 1);

    const inventory = await repository.getInventory(EARRINGS_ONE_SIZE);
    assert.equal(inventory?.onHand, 7);
    assert.equal(inventory?.reserved, 0);
    const product = await repository.getProductBySlug(
      "turkish-treasure-02-geometric-enamel-earrings",
    );
    assert.ok(product);
    product.name = "Renamed after purchase";
    await repository.saveProduct(product);
    const stored = await repository.getOrderById(first.order.id);
    assert.equal(stored?.items[0]?.productName, "Geometric enamel earrings");
    await app.close();
  });

  it("prevents overselling and releases expired unpaid reservations", async () => {
    const { app, clock, repository } = await makeApp();
    const first = new ApiClient(app);
    await first.startGuest();
    await repository.adjustInventory({
      variantId: LIMITED_RING_18,
      delta: -6,
      reason: "manual_correction",
      reference: "test-low-stock",
      note: null,
      createdBy: "test",
      now: clock.now(),
    });
    await addToCart(first, LIMITED_RING_18, 2);
    const quote = await quoteCart(first);
    const pending = await createOrder(first, quote, "razorpay", "reserve-order-key-001");
    assert.equal((await repository.getInventory(LIMITED_RING_18))?.reserved, 2);

    const second = new ApiClient(app);
    await second.startGuest();
    const blocked = await second.request({
      method: "POST",
      url: "/v1/cart/items",
      payload: { variantId: LIMITED_RING_18, quantity: 1 },
    });
    assert.equal(blocked.statusCode, 409);
    assert.equal(blocked.json().error.code, "INSUFFICIENT_STOCK");

    clock.advance(16 * 60_000);
    const expiry = await app.inject({
      method: "POST",
      url: "/v1/internal/reservations/expire",
      headers: { "x-internal-secret": "local_internal_job_secret" },
    });
    assert.equal(expiry.statusCode, 200, expiry.body);
    assert.equal((await repository.getInventory(LIMITED_RING_18))?.reserved, 0);
    assert.equal((await repository.getOrderById(pending.order.id))?.orderStatus, "cancelled");

    const available = await second.request({
      method: "POST",
      url: "/v1/cart/items",
      payload: { variantId: LIMITED_RING_18, quantity: 1 },
    });
    assert.equal(available.statusCode, 201, available.body);
    await app.close();
  });

  it("keeps callback authorization separate and makes signed webhook capture authoritative/idempotent", async () => {
    const { app, clock, repository } = await makeApp();
    const client = new ApiClient(app);
    await client.startGuest();
    await addToCart(client, PENDANT_16_IN);
    const quote = await quoteCart(client);
    const { order } = await createOrder(client, quote, "razorpay", "razorpay-order-key-01");
    const paymentOrder = await client.request({
      method: "POST",
      url: "/v1/payments/razorpay/order",
      payload: { orderId: order.id },
    });
    const checkout = RazorpayCheckoutSessionSchema.parse(paymentOrder.json().data);

    const badVerify = await client.request({
      method: "POST",
      url: "/v1/payments/razorpay/verify",
      payload: {
        orderId: order.id,
        razorpayOrderId: checkout.providerOrderId,
        razorpayPaymentId: "pay_TESTPAYMENT001",
        razorpaySignature: "0".repeat(64),
      },
    });
    assert.equal(badVerify.statusCode, 401);

    const paymentId = "pay_TESTPAYMENT001";
    const signature = hmacSha256(
      "local_razorpay_key_secret",
      `${checkout.providerOrderId}|${paymentId}`,
    );
    const verify = await client.request({
      method: "POST",
      url: "/v1/payments/razorpay/verify",
      payload: {
        orderId: order.id,
        razorpayOrderId: checkout.providerOrderId,
        razorpayPaymentId: paymentId,
        razorpaySignature: signature,
      },
    });
    assert.equal(verify.statusCode, 200, verify.body);
    assert.equal((await repository.getOrderById(order.id))?.orderStatus, "payment_pending");
    assert.equal((await repository.getOrderById(order.id))?.paymentStatus, "authorized");

    const webhook = {
      entity: "event",
      account_id: "acc_sunaar",
      event: "payment.captured",
      contains: ["payment"],
      payload: {
        payment: {
          entity: {
            id: paymentId,
            entity: "payment",
            amount: order.totalPaise,
            currency: "INR",
            status: "captured",
            order_id: checkout.providerOrderId,
          },
        },
      },
      created_at: Math.floor(clock.now().getTime() / 1000),
    };
    const raw = JSON.stringify(webhook);
    const webhookHeaders = {
      "content-type": "application/json",
      "x-razorpay-event-id": "evt_capture_0001",
      "x-razorpay-signature": hmacSha256("local_razorpay_webhook_secret", raw),
    };
    const invalidWebhook = await client.request({
      method: "POST",
      url: "/v1/webhooks/razorpay",
      publicCsrf: false,
      headers: {
        ...webhookHeaders,
        "x-razorpay-event-id": "evt_invalid_signature_001",
        "x-razorpay-signature": "0".repeat(64),
      },
      payload: raw,
    });
    assert.equal(invalidWebhook.statusCode, 401);
    assert.equal((await repository.getOrderById(order.id))?.orderStatus, "payment_pending");

    const captured = await client.request({
      method: "POST",
      url: "/v1/webhooks/razorpay",
      publicCsrf: false,
      headers: webhookHeaders,
      payload: raw,
    });
    assert.equal(captured.statusCode, 200, captured.body);
    const stored = await repository.getOrderById(order.id);
    assert.equal(stored?.orderStatus, "confirmed");
    assert.equal(stored?.paymentStatus, "captured");
    assert.equal(stored?.fulfillmentStatus, "unfulfilled");
    assert.equal((await repository.getInventory(PENDANT_16_IN))?.reserved, 0);
    assert.equal((await repository.getInventory(PENDANT_16_IN))?.onHand, 7);

    const duplicate = await client.request({
      method: "POST",
      url: "/v1/webhooks/razorpay",
      publicCsrf: false,
      headers: webhookHeaders,
      payload: raw,
    });
    assert.equal(duplicate.statusCode, 200, duplicate.body);
    assert.equal(duplicate.json().data.duplicate, true);
    assert.equal((await repository.getInventory(PENDANT_16_IN))?.onHand, 7);
    await app.close();
  });

  it("enforces two-step admin TOTP, RBAC, CSRF, inventory invariants and audit logs", async () => {
    const { app, clock, repository } = await makeApp();
    const admin = new ApiClient(app);
    const invalid = await admin.request({
      method: "POST",
      url: "/v1/admin/auth/login",
      publicCsrf: false,
      payload: { email: "owner@sunaar.local", password: "wrong-password" },
    });
    assert.equal(invalid.statusCode, 401);
    await adminLogin(admin, clock);

    const missingCsrf = await admin.request({
      method: "POST",
      url: "/v1/admin/inventory/adjustments",
      publicCsrf: false,
      payload: { variantId: EARRINGS_ONE_SIZE, delta: 1, reason: "purchase_receipt" },
    });
    assert.equal(missingCsrf.statusCode, 403);

    const adjustment = await admin.request({
      method: "POST",
      url: "/v1/admin/inventory/adjustments",
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        variantId: EARRINGS_ONE_SIZE,
        delta: 5,
        reason: "purchase_receipt",
        reference: "GRN-2026-0042",
        note: "Five units received after warehouse count",
        expectedVersion: 1,
      },
    });
    assert.equal(adjustment.statusCode, 201, adjustment.body);
    assert.equal(adjustment.json().data.inventory.onHand, 13);
    assert.equal(adjustment.json().data.movement.reference, "GRN-2026-0042");
    assert.equal(
      adjustment.json().data.movement.note,
      "Five units received after warehouse count",
    );

    const stale = await admin.request({
      method: "POST",
      url: "/v1/admin/inventory/adjustments",
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        variantId: EARRINGS_ONE_SIZE,
        delta: 1,
        reason: "manual_correction",
        expectedVersion: 1,
      },
    });
    assert.equal(stale.statusCode, 409);
    assert.equal(stale.json().error.code, "INVENTORY_VERSION_CONFLICT");

    const missingVersion = await admin.request({
      method: "POST",
      url: "/v1/admin/inventory/adjustments",
      publicCsrf: false,
      adminCsrf: true,
      payload: { variantId: EARRINGS_ONE_SIZE, delta: 1, reason: "manual_correction" },
    });
    assert.equal(missingVersion.statusCode, 400, missingVersion.body);

    const password = hashPassword("AnalystPass!123");
    await repository.saveAdminUser({
      id: repository.nextId("admin"),
      email: "analyst@sunaar.local",
      displayName: "Sunaar Analyst",
      passwordSalt: password.salt,
      passwordHash: password.hash,
      totpSecret: "JBSWY3DPEHPK3PXP",
      roles: ["analyst"],
      active: true,
      createdAt: clock.now().toISOString(),
    });
    const analyst = new ApiClient(app);
    await adminLogin(analyst, clock, {
      email: "analyst@sunaar.local",
      password: "AnalystPass!123",
      secret: "JBSWY3DPEHPK3PXP",
    });
    const forbidden = await analyst.request({
      method: "POST",
      url: "/v1/admin/inventory/adjustments",
      publicCsrf: false,
      adminCsrf: true,
      payload: { variantId: EARRINGS_ONE_SIZE, delta: 1, reason: "purchase_receipt" },
    });
    assert.equal(forbidden.statusCode, 403);
    assert.equal(forbidden.json().error.code, "ADMIN_FORBIDDEN");

    const logs = await admin.request({ method: "GET", url: "/v1/admin/audit" });
    assert.equal(logs.statusCode, 200);
    assert.equal(
      logs.json().data.filter((log: { action: string }) => log.action === "inventory.adjust").length,
      1,
    );

    const logout = await admin.request({
      method: "POST",
      url: "/v1/admin/auth/logout",
      publicCsrf: false,
      adminCsrf: true,
    });
    assert.equal(logout.statusCode, 200, logout.body);
    assert.equal(logout.json().data.loggedOut, true);
    const revoked = await admin.request({ method: "GET", url: "/v1/admin/auth/session" });
    assert.equal(revoked.statusCode, 401, revoked.body);
    assert.equal(revoked.json().error.code, "ADMIN_UNAUTHENTICATED");
    await app.close();
  });

  it("onboards an audited draft product with durable media and atomic opening stock", async () => {
    const uploadDir = await mkdtemp(join(tmpdir(), "sunaar-product-media-"));
    try {
      const { app, clock, repository } = await makeApp({
        mediaUploadDir: uploadDir,
        apiPublicOrigin: "http://127.0.0.1:4200",
      });
      const admin = new ApiClient(app);
      await adminLogin(admin, clock);

      const onePixelPng =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
      const missingCsrf = await admin.request({
        method: "POST",
        url: "/v1/admin/media/uploads",
        publicCsrf: false,
        payload: { fileName: "primary.png", contentType: "image/png", dataBase64: onePixelPng },
      });
      assert.equal(missingCsrf.statusCode, 403, missingCsrf.body);

      const oversized = await admin.request({
        method: "POST",
        url: "/v1/admin/media/uploads",
        publicCsrf: false,
        adminCsrf: true,
        payload: {
          fileName: "oversized.png",
          contentType: "image/png",
          dataBase64: Buffer.alloc(12 * 1024 * 1024 + 1).toString("base64"),
        },
      });
      assert.equal(oversized.statusCode, 413, oversized.body);
      assert.equal(oversized.json().error.code, "IMAGE_TOO_LARGE");

      const uploaded = await admin.request({
        method: "POST",
        url: "/v1/admin/media/uploads",
        publicCsrf: false,
        adminCsrf: true,
        payload: { fileName: "primary.png", contentType: "image/png", dataBase64: onePixelPng },
      });
      assert.equal(uploaded.statusCode, 201, uploaded.body);
      assert.equal(uploaded.json().data.contentType, "image/png");
      assert.equal(uploaded.json().data.width, 1);
      assert.equal(uploaded.json().data.height, 1);
      const mediaUrl = new URL(uploaded.json().data.url as string);
      const retrieved = await app.inject({ method: "GET", url: mediaUrl.pathname });
      assert.equal(retrieved.statusCode, 200, retrieved.body);
      assert.equal(retrieved.headers["content-type"], "image/png");
      assert.equal(retrieved.headers["x-content-type-options"], "nosniff");
      assert.equal(retrieved.headers["cross-origin-resource-policy"], "cross-origin");
      assert.match(String(retrieved.headers["cache-control"]), /immutable/u);
      assert.equal(retrieved.cookies.length, 0);
      assert.equal(retrieved.headers["set-cookie"], undefined);

      const productPayload = {
        slug: "demo-heritage-gold-ring",
        name: "Demo Heritage Gold Ring",
        categorySlug: "ring",
        categoryName: "Ring",
        description: "A synthetic jewellery onboarding fixture with complete showroom-first demo details.",
        productType: "ring" as const,
        metal: "Yellow Gold" as const,
        purity: "22K" as const,
        stoneType: "Ruby accent",
        grossWeightGrams: 8.4,
        netMetalWeightGrams: 7.9,
        stoneCarat: 0.45,
        certificationStatus: "showroom_confirmation_required" as const,
        specificationStatus: "synthetic" as const,
        commerceMode: "demo" as const,
        careInstructions: "Keep dry, store separately and confirm care at a Sunaar showroom.",
        badge: "new" as const,
        occasions: ["evening" as const],
        tags: ["demo-ring"],
        collectionSlugs: ["daily-bling"],
        media: [{
          id: uploaded.json().data.id as string,
          url: uploaded.json().data.url as string,
          alt: "Demo heritage gold ring on a neutral jewellery display",
          width: 1,
          height: 1,
          position: 0,
        }],
        variants: [
          {
            sku: "SUN-DEMO-RING-10",
            size: "10" as const,
            optionValues: { size: "10" },
            pricePaise: 7_999_000,
            compareAtPricePaise: null,
            openingStock: 7,
            active: true,
          },
          {
            sku: "SUN-DEMO-RING-12",
            size: "12" as const,
            optionValues: { size: "12" },
            pricePaise: 7_999_000,
            compareAtPricePaise: null,
            openingStock: 0,
            active: true,
          },
        ],
      };

      for (const [field, value] of [
        ["description", "D".repeat(10_001)],
        ["stoneType", "S".repeat(121)],
        ["careInstructions", "C".repeat(2_001)],
      ] as const) {
        const invalidSlug = `${productPayload.slug}-${field.toLowerCase()}-too-long`;
        const overLimit = await admin.request({
          method: "POST",
          url: "/v1/admin/products",
          headers: { "idempotency-key": `product-create-${field}-too-long-0001` },
          publicCsrf: false,
          adminCsrf: true,
          payload: { ...productPayload, slug: invalidSlug, [field]: value },
        });
        assert.equal(overLimit.statusCode, 400, overLimit.body);
        assert.equal(overLimit.json().error.code, "VALIDATION_FAILED");
        assert.equal(await repository.getProductBySlug(invalidSlug), null);
      }

      const allInactiveSlug = `${productPayload.slug}-all-inactive`;
      const allInactive = await admin.request({
        method: "POST",
        url: "/v1/admin/products",
        headers: { "idempotency-key": "product-create-all-inactive-0001" },
        publicCsrf: false,
        adminCsrf: true,
        payload: {
          ...productPayload,
          slug: allInactiveSlug,
          variants: productPayload.variants.map((variant) => ({ ...variant, active: false })),
        },
      });
      assert.equal(allInactive.statusCode, 400, allInactive.body);
      assert.equal(allInactive.json().error.code, "VALIDATION_FAILED");
      assert.equal(await repository.getProductBySlug(allInactiveSlug), null);
      assert.equal(
        (await repository.listAuditLogs()).filter((entry) => entry.action === "product.create").length,
        0,
      );

      const missingIdempotency = await admin.request({
        method: "POST",
        url: "/v1/admin/products",
        publicCsrf: false,
        adminCsrf: true,
        payload: productPayload,
      });
      assert.equal(missingIdempotency.statusCode, 400, missingIdempotency.body);
      assert.equal(missingIdempotency.json().error.code, "VALIDATION_ERROR");

      const missingId = await admin.request({
        method: "POST",
        url: "/v1/admin/products",
        headers: { "idempotency-key": "product-create-missing-media-id-0001" },
        publicCsrf: false,
        adminCsrf: true,
        payload: {
          ...productPayload,
          media: [{ ...productPayload.media[0], id: undefined }],
        },
      });
      assert.equal(missingId.statusCode, 400, missingId.body);
      assert.equal(missingId.json().error.code, "VALIDATION_FAILED");

      const externalMedia = await admin.request({
        method: "POST",
        url: "/v1/admin/products",
        headers: { "idempotency-key": "product-create-external-media-0001" },
        publicCsrf: false,
        adminCsrf: true,
        payload: {
          ...productPayload,
          media: [{ ...productPayload.media[0], url: "https://images.example.test/look.png" }],
        },
      });
      assert.equal(externalMedia.statusCode, 400, externalMedia.body);
      assert.equal(externalMedia.json().error.code, "INVALID_MEDIA_REFERENCE");

      const mismatchedMediaId = await admin.request({
        method: "POST",
        url: "/v1/admin/products",
        headers: { "idempotency-key": "product-create-mismatched-media-id-0001" },
        publicCsrf: false,
        adminCsrf: true,
        payload: {
          ...productPayload,
          media: [{ ...productPayload.media[0], id: randomUUID() }],
        },
      });
      assert.equal(mismatchedMediaId.statusCode, 400, mismatchedMediaId.body);
      assert.equal(mismatchedMediaId.json().error.code, "INVALID_MEDIA_REFERENCE");

      const mismatchedDimensions = await admin.request({
        method: "POST",
        url: "/v1/admin/products",
        headers: { "idempotency-key": "product-create-wrong-dimensions-0001" },
        publicCsrf: false,
        adminCsrf: true,
        payload: {
          ...productPayload,
          media: [{ ...productPayload.media[0], width: 2 }],
        },
      });
      assert.equal(mismatchedDimensions.statusCode, 400, mismatchedDimensions.body);
      assert.equal(mismatchedDimensions.json().error.code, "MEDIA_DIMENSIONS_MISMATCH");

      const missingMediaId = randomUUID();
      const missingFile = await admin.request({
        method: "POST",
        url: "/v1/admin/products",
        headers: { "idempotency-key": "product-create-missing-file-0001" },
        publicCsrf: false,
        adminCsrf: true,
        payload: {
          ...productPayload,
          media: [{
            ...productPayload.media[0],
            id: missingMediaId,
            url: `http://127.0.0.1:4200/v1/media/uploads/${missingMediaId}.png`,
          }],
        },
      });
      assert.equal(missingFile.statusCode, 404, missingFile.body);
      assert.equal(missingFile.json().error.code, "MEDIA_NOT_FOUND");

      const unknownCollection = await admin.request({
        method: "POST",
        url: "/v1/admin/products",
        headers: { "idempotency-key": "product-create-unknown-collection-0001" },
        publicCsrf: false,
        adminCsrf: true,
        payload: {
          ...productPayload,
          slug: "unknown-collection-product",
          collectionSlugs: ["not-a-real-collection"],
          variants: productPayload.variants.map((variant, index) => ({
            ...variant,
            sku: `SUN-UNKNOWN-COLLECTION-${index}`,
          })),
        },
      });
      assert.equal(unknownCollection.statusCode, 400, unknownCollection.body);
      assert.equal(unknownCollection.json().error.code, "COLLECTION_NOT_FOUND");
      assert.equal(await repository.getProductBySlug("unknown-collection-product"), null);
      const publicCollections = await app.inject({ method: "GET", url: "/v1/collections" });
      assert.equal(publicCollections.statusCode, 200, publicCollections.body);

      const created = await admin.request({
        method: "POST",
        url: "/v1/admin/products",
        headers: { "idempotency-key": "product-create-idempotency-0001" },
        publicCsrf: false,
        adminCsrf: true,
        payload: productPayload,
      });
      assert.equal(created.statusCode, 201, created.body);
      assert.equal(created.headers["idempotent-replay"], "false");
      const creation = AdminProductCreateResultSchema.parse(created.json().data);
      assert.equal(creation.status, "draft");

      const stored = await repository.getProductById(creation.id);
      assert.equal(stored?.status, "draft");
      assert.equal(stored?.variants.length, 2);
      assert.deepEqual(stored?.media?.map((item) => ({
        id: item.id,
        contentType: item.contentType,
        width: item.width,
        height: item.height,
        bytes: item.bytes,
      })), [{
        id: uploaded.json().data.id,
        contentType: "image/png",
        width: 1,
        height: 1,
        bytes: Buffer.from(onePixelPng, "base64").length,
      }]);
      assert.equal(await repository.getInventory(stored!.variants[0]!.id).then((item) => item?.onHand), 7);
      assert.equal(await repository.getInventory(stored!.variants[1]!.id).then((item) => item?.onHand), 0);
      assert.equal(
        (await repository.listAuditLogs()).filter((entry) => entry.action === "product.create").length,
        1,
      );

      const replay = await admin.request({
        method: "POST",
        url: "/v1/admin/products",
        headers: { "idempotency-key": "product-create-idempotency-0001" },
        publicCsrf: false,
        adminCsrf: true,
        payload: productPayload,
      });
      assert.equal(replay.statusCode, 200, replay.body);
      assert.equal(replay.headers["idempotent-replay"], "true");
      assert.equal(replay.json().data.id, creation.id);
      assert.equal(
        (await repository.listAuditLogs()).filter((entry) => entry.action === "product.create").length,
        1,
      );

      const idempotencyConflict = await admin.request({
        method: "POST",
        url: "/v1/admin/products",
        headers: { "idempotency-key": "product-create-idempotency-0001" },
        publicCsrf: false,
        adminCsrf: true,
        payload: { ...productPayload, name: "Different replay body" },
      });
      assert.equal(idempotencyConflict.statusCode, 409, idempotencyConflict.body);
      assert.equal(idempotencyConflict.json().error.code, "IDEMPOTENCY_CONFLICT");

      const reusedMedia = await admin.request({
        method: "POST",
        url: "/v1/admin/products",
        headers: { "idempotency-key": "product-create-reused-media-0001" },
        publicCsrf: false,
        adminCsrf: true,
        payload: {
          ...productPayload,
          slug: "demo-reused-media-test",
          variants: productPayload.variants.map((variant, index) => ({
            ...variant,
            sku: `SUN-REUSED-MEDIA-${index}`,
          })),
        },
      });
      assert.equal(reusedMedia.statusCode, 409, reusedMedia.body);
      assert.equal(reusedMedia.json().error.code, "MEDIA_ALREADY_ATTACHED");

      const hiddenDraft = await app.inject({
        method: "GET",
        url: `/v1/products/${productPayload.slug}`,
      });
      assert.equal(hiddenDraft.statusCode, 404, hiddenDraft.body);

      const patchPublish = await admin.request({
        method: "PATCH",
        url: `/v1/admin/products/${creation.id}`,
        publicCsrf: false,
        adminCsrf: true,
        payload: { status: "active" },
      });
      assert.equal(patchPublish.statusCode, 400, patchPublish.body);
      assert.equal(patchPublish.json().error.code, "PRODUCT_PUBLISH_ENDPOINT_REQUIRED");

      const analystPassword = hashPassword("AnalystPublish!123");
      await repository.saveAdminUser({
        id: repository.nextId("admin"),
        email: "publish.analyst@sunaar.local",
        displayName: "Sunaar Publish Analyst",
        passwordSalt: analystPassword.salt,
        passwordHash: analystPassword.hash,
        totpSecret: "JBSWY3DPEHPK3PXP",
        roles: ["analyst"],
        active: true,
        createdAt: clock.now().toISOString(),
      });
      const analyst = new ApiClient(app);
      await adminLogin(analyst, clock, {
        email: "publish.analyst@sunaar.local",
        password: "AnalystPublish!123",
        secret: "JBSWY3DPEHPK3PXP",
      });
      const restrictedPublish = await analyst.request({
        method: "POST",
        url: `/v1/admin/products/${creation.id}/publish`,
        publicCsrf: false,
        adminCsrf: true,
        payload: {},
      });
      assert.equal(restrictedPublish.statusCode, 403, restrictedPublish.body);
      assert.equal(restrictedPublish.json().error.code, "ADMIN_FORBIDDEN");
      assert.equal((await repository.getProductById(creation.id))?.status, "draft");

      const duplicateSlug = await admin.request({
        method: "POST",
        url: "/v1/admin/products",
        headers: { "idempotency-key": "product-create-duplicate-slug-0001" },
        publicCsrf: false,
        adminCsrf: true,
        payload: {
          ...productPayload,
          variants: productPayload.variants.map((variant, index) => ({
            ...variant,
            sku: `SUN-TEST-DUPLICATE-${index}`,
          })),
        },
      });
      assert.equal(duplicateSlug.statusCode, 409, duplicateSlug.body);
      assert.equal(duplicateSlug.json().error.code, "PRODUCT_SLUG_CONFLICT");

      const duplicateSku = await admin.request({
        method: "POST",
        url: "/v1/admin/products",
        headers: { "idempotency-key": "product-create-duplicate-sku-0001" },
        publicCsrf: false,
        adminCsrf: true,
        payload: { ...productPayload, slug: "demo-heritage-gold-ring-two" },
      });
      assert.equal(duplicateSku.statusCode, 409, duplicateSku.body);
      assert.equal(duplicateSku.json().error.code, "SKU_CONFLICT");

      clock.advance(60_000);
      const published = await admin.request({
        method: "POST",
        url: `/v1/admin/products/${creation.id}/publish`,
        publicCsrf: false,
        adminCsrf: true,
        payload: {},
      });
      assert.equal(published.statusCode, 200, published.body);
      const publishedAt = clock.now().toISOString();
      const visible = await app.inject({
        method: "GET",
        url: `/v1/products/${productPayload.slug}`,
      });
      assert.equal(visible.statusCode, 200, visible.body);
      const publicProduct = ProductDetailSchema.parse(visible.json().data);
      assert.equal(publicProduct.primaryMedia.id, uploaded.json().data.id);
      assert.equal(publicProduct.primaryMedia.width, 1);
      assert.equal(publicProduct.primaryMedia.height, 1);
      assert.equal(publicProduct.tagline, "22K Yellow Gold · synthetic demo specification");
      assert.equal(publicProduct.productType, productPayload.productType);
      assert.equal(publicProduct.metal, productPayload.metal);
      assert.equal(publicProduct.purity, productPayload.purity);
      assert.equal(publicProduct.stoneType, productPayload.stoneType);
      assert.equal(publicProduct.specificationStatus, "synthetic");
      assert.equal(publicProduct.commerceMode, "demo");
      assert.equal(publicProduct.careInstructions, productPayload.careInstructions);
      assert.deepEqual(publicProduct.occasions, ["evening"]);
      assert.equal(publicProduct.publishedAt, publishedAt);
      const publicList = await app.inject({
        method: "GET",
        url: `/v1/products?q=${encodeURIComponent(productPayload.name)}`,
      });
      assert.equal(publicList.statusCode, 200, publicList.body);
      const listed = ProductListSchema.parse(publicList.json().data).items.find(
        (item) => item.slug === productPayload.slug,
      );
      assert.equal(listed?.tagline, "22K Yellow Gold · synthetic demo specification");
      const eveningList = await app.inject({
        method: "GET",
        url: "/v1/products?occasion=evening&pageSize=100",
      });
      assert.equal(eveningList.statusCode, 200, eveningList.body);
      assert.equal(
        ProductListSchema.parse(eveningList.json().data).items.some(
          (item) => item.slug === productPayload.slug,
        ),
        true,
      );
      await app.close();
    } finally {
      await rm(uploadDir, { recursive: true, force: true });
    }
  });

  it("refuses to publish a malformed legacy draft before it can poison public presenters", async () => {
    const { app, clock, repository } = await makeApp();
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const source = seedCatalogProducts[0]!;
    const productId = randomUUID();
    const poisoned = {
      ...structuredClone(source),
      id: productId,
      slug: `legacy-poison-${randomUUID()}`,
      specifications: {
        ...source.specifications,
        grossWeightGrams: -1,
      },
      status: "draft" as const,
      publishedAt: null,
      variants: source.variants.slice(0, 1).map((variant) => ({
        ...structuredClone(variant),
        id: randomUUID(),
        productId,
      })),
      createdAt: clock.now().toISOString(),
      updatedAt: clock.now().toISOString(),
    };
    await repository.saveProduct(poisoned);

    const publish = await admin.request({
      method: "POST",
      url: `/v1/admin/products/${productId}/publish`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {},
    });
    assert.equal(publish.statusCode, 409, publish.body);
    assert.equal(publish.json().error.code, "PRODUCT_NOT_READY");
    assert.equal((await repository.getProductById(productId))?.status, "draft");
    const hidden = await app.inject({ method: "GET", url: `/v1/products/${poisoned.slug}` });
    assert.equal(hidden.statusCode, 404, hidden.body);
  });

  it("runs mock Shiprocket serviceability, AWB, label, pickup, tracking, delivery webhook and reverse", async () => {
    const shippingProvider = new RecordingShiprocketProvider();
    const { app, clock, repository } = await makeApp({}, { shippingProvider });
    const customer = new ApiClient(app);
    await customer.startGuest();
    const serviceable = await customer.request({
      method: "POST",
      url: "/v1/shipping/serviceability",
      payload: { postalCode: "560001", cod: true, weightKg: 0.8 },
    });
    assert.equal(serviceable.statusCode, 200, serviceable.body);
    assert.equal(serviceable.json().data.serviceable, true);
    const legacyField = await customer.request({
      method: "POST",
      url: "/v1/shipping/serviceability",
      payload: { deliveryPostalCode: "560001", cod: true, weightKg: 0.8 },
    });
    assert.equal(legacyField.statusCode, 400, legacyField.body);
    assert.equal(legacyField.json().error.code, "VALIDATION_FAILED");
    const unsupportedField = await customer.request({
      method: "POST",
      url: "/v1/shipping/serviceability",
      payload: { postalCode: "560001", cod: true, weightKg: 0.8, providerRate: 1 },
    });
    assert.equal(unsupportedField.statusCode, 400, unsupportedField.body);
    assert.equal(unsupportedField.json().error.code, "VALIDATION_FAILED");

    await addToCart(customer, EARRINGS_ONE_SIZE);
    const quote = await quoteCart(customer);
    const { order } = await createOrder(customer, quote, "cod", "ship-order-key-00001");

    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const created = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${order.id}/shipment`,
      publicCsrf: false,
      adminCsrf: true,
    });
    assert.equal(created.statusCode, 201, created.body);
    const shipment = created.json().data as { id: string; awb: string; labelUrl: string };
    assert.match(shipment.awb, /^SRLUM/u);
    assert.match(shipment.labelUrl, /^https:\/\//u);

    const pickup = await admin.request({
      method: "POST",
      url: `/v1/admin/shipments/${shipment.id}/pickup`,
      publicCsrf: false,
      adminCsrf: true,
    });
    assert.equal(pickup.statusCode, 200, pickup.body);
    assert.equal(pickup.json().data.pickupScheduled, true);

    const tracking = await admin.request({
      method: "POST",
      url: `/v1/admin/shipments/${shipment.id}/refresh-tracking`,
      publicCsrf: false,
      adminCsrf: true,
    });
    assert.equal(tracking.statusCode, 200, tracking.body);
    assert.equal((await repository.getOrderById(order.id))?.fulfillmentStatus, "shipped");

    const deliveredEvent = {
      awb: shipment.awb,
      current_status: "delivered",
      order_id: order.number,
      shipment_id: "123456",
      current_timestamp: clock.now().toISOString(),
      scans: [
        {
          date: clock.now().toISOString(),
          activity: "Delivered to customer",
          location: "New Delhi",
          status: "delivered",
        },
      ],
    };
    const invalidToken = await admin.request({
      method: "POST",
      url: "/v1/webhooks/shiprocket",
      publicCsrf: false,
      headers: {
        "x-shiprocket-token": "invalid_shiprocket_secret_123",
        "x-shiprocket-event-id": "sr_evt_invalid_token_001",
      },
      payload: deliveredEvent,
    });
    assert.equal(invalidToken.statusCode, 401, invalidToken.body);
    assert.equal(invalidToken.json().error.code, "WEBHOOK_TOKEN_INVALID");
    const delivered = await admin.request({
      method: "POST",
      url: "/v1/webhooks/shiprocket",
      publicCsrf: false,
      headers: {
        "x-shiprocket-token": "local_shiprocket_webhook_secret",
        "x-shiprocket-event-id": "sr_evt_delivered_001",
      },
      payload: deliveredEvent,
    });
    assert.equal(delivered.statusCode, 200, delivered.body);
    assert.equal((await repository.getOrderById(order.id))?.orderStatus, "completed");

    const duplicate = await admin.request({
      method: "POST",
      url: "/v1/webhooks/shiprocket",
      publicCsrf: false,
      headers: {
        "x-shiprocket-token": "local_shiprocket_webhook_secret",
        "x-shiprocket-event-id": "sr_evt_delivered_001",
      },
      payload: deliveredEvent,
    });
    assert.equal(duplicate.json().data.duplicate, true);

    const staleTransitEvent = {
      ...deliveredEvent,
      current_status: "in_transit",
      current_timestamp: "2026-08-03T09:00:00.000Z",
      scans: [
        {
          date: "2026-08-03T09:00:00.000Z",
          activity: "Older transit scan arrived late",
          location: "Bengaluru Hub",
          status: "in_transit",
        },
      ],
    };
    const staleTransit = await admin.request({
      method: "POST",
      url: "/v1/webhooks/shiprocket",
      publicCsrf: false,
      headers: {
        "x-shiprocket-token": "local_shiprocket_webhook_secret",
        "x-shiprocket-event-id": "sr_evt_stale_transit_001",
      },
      payload: staleTransitEvent,
    });
    assert.equal(staleTransit.statusCode, 200, staleTransit.body);
    assert.equal(staleTransit.json().data.applied, false);
    assert.equal((await repository.getOrderById(order.id))?.orderStatus, "completed");
    assert.equal((await repository.getOrderById(order.id))?.fulfillmentStatus, "delivered");
    assert.equal(
      (await repository.getShipmentByOrderId(order.id, "outbound"))?.status,
      "delivered",
    );

    const malformedTimestamp = await admin.request({
      method: "POST",
      url: "/v1/webhooks/shiprocket",
      publicCsrf: false,
      headers: {
        "x-shiprocket-token": "local_shiprocket_webhook_secret",
        "x-shiprocket-event-id": "sr_evt_malformed_timestamp_001",
      },
      payload: { ...deliveredEvent, current_timestamp: "not-a-provider-timestamp" },
    });
    assert.equal(malformedTimestamp.statusCode, 400, malformedTimestamp.body);
    assert.equal(malformedTimestamp.json().error.code, "VALIDATION_FAILED");

    const deliveredOrder = await repository.getOrderById(order.id);
    assert.ok(deliveredOrder?.items[0]);
    const returnCreated = await customer.request({
      method: "POST",
      url: `/v1/orders/${order.number}/returns`,
      payload: {
        items: [
          {
            orderItemId: deliveredOrder.items[0].id,
            quantity: 1,
            reason: "size_issue",
          },
        ],
      },
    });
    assert.equal(returnCreated.statusCode, 201, returnCreated.body);
    const returnId = returnCreated.json().data.returnId as string;
    const approved = await admin.request({
      method: "POST",
      url: `/v1/admin/returns/${returnId}/approve`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {},
    });
    assert.equal(approved.statusCode, 201, approved.body);
    assert.equal(approved.json().data.return.shipmentId, approved.json().data.shipment.id);
    assert.equal(approved.json().data.shipment.reverse, true);

    const reverse = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${order.id}/reverse-shipment`,
      publicCsrf: false,
      adminCsrf: true,
      payload: { returnId },
    });
    assert.equal(reverse.statusCode, 201, reverse.body);
    assert.equal(reverse.json().data.reverse, true);
    const outboundShipment = await repository.getShipmentByOrderId(order.id, "outbound");
    const reverseShipment = await repository.getShipmentByOrderId(order.id, "reverse");
    assert.ok(outboundShipment);
    assert.ok(reverseShipment);
    assert.equal(outboundShipment.reverse, false);
    assert.equal(reverseShipment.reverse, true);
    assert.equal(shippingProvider.outboundKeys.length, 1);
    assert.equal(shippingProvider.reverseKeys.length, 1);
    assert.match(shippingProvider.outboundKeys[0] ?? "", /^sunaar_outbound_/u);
    assert.match(shippingProvider.reverseKeys[0] ?? "", /^sunaar_reverse_/u);
    assert.notEqual(shippingProvider.outboundKeys[0], shippingProvider.reverseKeys[0]);
    await app.close();
  });

  it("keeps outbound RTO state monotonic when provider scans arrive out of order", async () => {
    const { app, clock, repository } = await makeApp();
    const customer = new ApiClient(app);
    await customer.startGuest();
    await addToCart(customer, EARRINGS_ONE_SIZE);
    const quote = await quoteCart(customer);
    const { order } = await createOrder(customer, quote, "cod", "rto-order-key-0000001");
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const created = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${order.id}/shipment`,
      publicCsrf: false,
      adminCsrf: true,
    });
    assert.equal(created.statusCode, 201, created.body);
    const awb = created.json().data.awb as string;

    const postStatus = async (status: string, timestamp: string, eventId: string) =>
      admin.request({
        method: "POST",
        url: "/v1/webhooks/shiprocket",
        publicCsrf: false,
        headers: {
          "x-shiprocket-token": "local_shiprocket_webhook_secret",
          "x-shiprocket-event-id": eventId,
        },
        payload: {
          awb,
          current_status: status,
          order_id: order.number,
          shipment_id: "88442211",
          current_timestamp: timestamp,
          scans: [
            {
              date: timestamp,
              activity: `Provider status ${status}`,
              location: "Delhi NCR Hub",
              status,
            },
          ],
        },
      });

    const rtoStarted = await postStatus(
      "rto_in_transit",
      "2026-08-03T10:30:00.000Z",
      "sr_evt_rto_started_001",
    );
    assert.equal(rtoStarted.statusCode, 200, rtoStarted.body);
    assert.equal(rtoStarted.json().data.applied, true);
    assert.equal((await repository.getOrderById(order.id))?.fulfillmentStatus, "rto");

    const staleForwardTransit = await postStatus(
      "in_transit",
      "2026-08-03T09:30:00.000Z",
      "sr_evt_stale_after_rto_001",
    );
    assert.equal(staleForwardTransit.statusCode, 200, staleForwardTransit.body);
    assert.equal(staleForwardTransit.json().data.applied, false);
    assert.equal((await repository.getOrderById(order.id))?.fulfillmentStatus, "rto");

    const rtoDelivered = await postStatus(
      "rto_delivered",
      "2026-08-03T11:30:00.000Z",
      "sr_evt_rto_delivered_001",
    );
    assert.equal(rtoDelivered.statusCode, 200, rtoDelivered.body);
    assert.equal(rtoDelivered.json().data.applied, true);
    assert.equal(
      (await repository.getShipmentByOrderId(order.id, "outbound"))?.status,
      "rto_delivered",
    );
    assert.equal(await repository.getShipmentByOrderId(order.id, "reverse"), null);
    assert.equal((await repository.getOrderById(order.id))?.fulfillmentStatus, "rto");
    await app.close();
  });

  it("delivers Mailpit/SMTP notifications through an injectable transport", async () => {
    const delivered: Array<Record<string, unknown>> = [];
    const transport: MailTransport = {
      async sendMail(message) {
        delivered.push(message);
        return { accepted: [message.to] };
      },
    };
    const provider = new SmtpNotificationProvider(
      {
        smtpHost: "127.0.0.1",
        smtpPort: 1025,
        smtpSecure: false,
        smtpUser: "",
        smtpPassword: "",
        smtpFrom: "Sunaar <orders@sunaar.in>",
      },
      transport,
    );
    await provider.send({
      id: "50000000-0000-4000-8000-000000000001",
      topic: "order.confirmed",
      recipient: "aarohi@example.com",
      payload: { orderNumber: "SUN-2026-000001" },
      status: "pending",
      attempts: 0,
      nextAttemptAt: "2026-08-03T10:00:00.000Z",
      lastError: null,
      createdAt: "2026-08-03T10:00:00.000Z",
      updatedAt: "2026-08-03T10:00:00.000Z",
    });
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0]?.to, "aarohi@example.com");
    assert.equal(delivered[0]?.from, "Sunaar <orders@sunaar.in>");
    assert.match(String(delivered[0]?.subject), /^\[Sunaar demo\] Demo order recorded/u);
    assert.match(String(delivered[0]?.html), /Demo order recorded/u);
    assert.match(String(delivered[0]?.html), /Local technical demo only/u);
    assert.match(String(delivered[0]?.text), /SUN-2026-000001/u);
  });

  it("processes idempotent partial/full refunds and transactional notification retry", async () => {
    const { app, clock, repository, notifications } = await makeApp();
    const captured = await prepareCapturedOrder(app, clock);
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);

    const partialPayload = {
      amountPaise: 100_000,
      reason: "Customer approved partial refund",
      restock: false,
      idempotencyKey: "refund-key-partial-0001",
    };
    const partial = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: partialPayload,
    });
    assert.equal(partial.statusCode, 201, partial.body);
    assert.equal(partial.json().data.payment.status, "partially_refunded");
    const replay = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: partialPayload,
    });
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal((await repository.listRefunds(partial.json().data.payment.id)).length, 1);

    const payment = await repository.getPaymentByOrderId(captured.order.id);
    assert.ok(payment);
    const full = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        amountPaise: payment.amountPaise - payment.refundedPaise,
        reason: "Customer approved remaining refund",
        restock: false,
        idempotencyKey: "refund-key-full-000001",
      },
    });
    assert.equal(full.statusCode, 201, full.body);
    assert.equal(full.json().data.payment.status, "refunded");

    notifications.failuresRemaining = 1;
    const processFailed = await app.inject({
      method: "POST",
      url: "/v1/internal/outbox/process",
      headers: { "x-internal-secret": "local_internal_job_secret" },
    });
    assert.equal(processFailed.statusCode, 200, processFailed.body);
    assert.ok(processFailed.json().data.failed >= 1);
    const failed = (await repository.listOutboxMessages()).find((message) => message.status === "failed");
    assert.ok(failed);
    const retried = await admin.request({
      method: "POST",
      url: `/v1/admin/outbox/${failed.id}/retry`,
      publicCsrf: false,
      adminCsrf: true,
    });
    assert.equal(retried.statusCode, 200, retried.body);
    const processSuccess = await app.inject({
      method: "POST",
      url: "/v1/internal/outbox/process",
      headers: { "x-internal-secret": "local_internal_job_secret" },
    });
    assert.equal(processSuccess.statusCode, 200, processSuccess.body);
    assert.ok(processSuccess.json().data.sent >= 1);
    await app.close();
  });

  it("enforces checkout/shipment kill switches and rejects memory storage in production", async () => {
    const disabled = await makeApp({ checkoutEnabled: false });
    const client = new ApiClient(disabled.app);
    await client.startGuest();
    await addToCart(client, EARRINGS_ONE_SIZE);
    const cart = CartSchema.parse(
      (await client.request({ method: "GET", url: "/v1/cart" })).json().data,
    );
    const quote = await client.request({
      method: "POST",
      url: "/v1/checkout/quote",
      payload: { cartId: cart.id, shippingAddress, shippingMethod: "standard" },
    });
    assert.equal(quote.statusCode, 503);
    assert.equal(quote.json().error.code, "CHECKOUT_DISABLED");
    await disabled.app.close();

    const shippingDisabled = await makeApp({ shipmentCreationEnabled: false });
    const customer = new ApiClient(shippingDisabled.app);
    await customer.startGuest();
    await addToCart(customer, EARRINGS_ONE_SIZE);
    const shippingQuote = await quoteCart(customer);
    const { order } = await createOrder(
      customer,
      shippingQuote,
      "cod",
      "disabled-ship-key-001",
    );
    const admin = new ApiClient(shippingDisabled.app);
    await adminLogin(admin, shippingDisabled.clock);
    const shipment = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${order.id}/shipment`,
      publicCsrf: false,
      adminCsrf: true,
    });
    assert.equal(shipment.statusCode, 503);
    assert.equal(shipment.json().error.code, "SHIPMENT_CREATION_DISABLED");
    await shippingDisabled.app.close();

    const liveShippingDisabled = await makeApp({
      shippingDriver: "shiprocket",
      shipmentCreationEnabled: false,
    });
    const liveCustomer = new ApiClient(liveShippingDisabled.app);
    await liveCustomer.startGuest();
    const liveServiceability = await liveCustomer.request({
      method: "POST",
      url: "/v1/shipping/serviceability",
      payload: { postalCode: "110001", cod: false, weightKg: 0.5 },
    });
    assert.equal(liveServiceability.statusCode, 503, liveServiceability.body);
    assert.equal(liveServiceability.json().error.code, "SHIPPING_PROVIDER_DISABLED");
    assert.notEqual(liveServiceability.statusCode, 501);
    await liveShippingDisabled.app.close();

    await assert.rejects(
      () => buildApp({ config: { nodeEnv: "production", storeDriver: "memory" } }),
      (error: unknown) =>
        error instanceof Error &&
        /memory is forbidden in production|Production CORS_ORIGINS must be exact public HTTPS origins/u.test(
          error.message,
        ),
    );
  });
});

describe("commerce hardening regressions", () => {
  it("serializes concurrent memory product idempotency claims without duplicate drafts", async () => {
    const repository = new InMemoryCommerceRepository();
    const createdAt = "2026-08-06T10:00:00.000Z";
    const actorId = randomUUID();
    const source = seedCatalogProducts[0]!;
    const productInput = (input: {
      key: string;
      requestHash: string;
      slug: string;
      sku: string;
    }) => {
      const productId = randomUUID();
      const variantId = randomUUID();
      const product: Product = {
        ...structuredClone(source),
        id: productId,
        slug: input.slug,
        status: "draft",
        publishedAt: null,
        variants: [{
          ...structuredClone(source.variants[0]!),
          id: variantId,
          productId,
          sku: input.sku,
        }],
        createdAt,
        updatedAt: createdAt,
      };
      const auditLog: AuditLog = {
        id: randomUUID(),
        actorId,
        action: "product.create",
        resourceType: "product",
        resourceId: productId,
        requestId: `req_${randomUUID()}`,
        metadata: { concurrency: true },
        createdAt,
      };
      return {
        product,
        openingStock: { [variantId]: 1 },
        actorId,
        auditLog,
        idempotency: {
          scope: `admin-product-create:${actorId}`,
          key: input.key,
          requestHash: input.requestHash,
          resourceId: productId,
          createdAt,
        },
        now: new Date(createdAt),
      };
    };

    const sameKey = "concurrent-same-product-key-0001";
    const firstSame = productInput({
      key: sameKey,
      requestHash: "same-request-hash",
      slug: "concurrent-same-product",
      sku: "SUN-CONCURRENT-SAME",
    });
    const secondSame = productInput({
      key: sameKey,
      requestHash: "same-request-hash",
      slug: "concurrent-same-product",
      sku: "SUN-CONCURRENT-SAME",
    });
    const sameResults = await Promise.all([
      repository.createProductWithOpeningStock(firstSame),
      repository.createProductWithOpeningStock(secondSame),
    ]);
    assert.deepEqual(sameResults, [
      { productId: firstSame.product.id, replayed: false },
      { productId: firstSame.product.id, replayed: true },
    ]);
    assert.equal(await repository.getProductById(secondSame.product.id), null);

    const differentKey = "concurrent-different-product-key-0001";
    const firstDifferent = productInput({
      key: differentKey,
      requestHash: "first-request-hash",
      slug: "concurrent-first-product",
      sku: "SUN-CONCURRENT-FIRST",
    });
    const secondDifferent = productInput({
      key: differentKey,
      requestHash: "second-request-hash",
      slug: "concurrent-second-product",
      sku: "SUN-CONCURRENT-SECOND",
    });
    const differentResults = await Promise.allSettled([
      repository.createProductWithOpeningStock(firstDifferent),
      repository.createProductWithOpeningStock(secondDifferent),
    ]);
    assert.equal(differentResults[0]?.status, "fulfilled");
    assert.equal(differentResults[1]?.status, "rejected");
    assert.equal(
      differentResults[1]?.status === "rejected" &&
        differentResults[1].reason instanceof DomainError
        ? differentResults[1].reason.code
        : null,
      "IDEMPOTENCY_CONFLICT",
    );
    assert.ok(await repository.getProductById(firstDifferent.product.id));
    assert.equal(await repository.getProductById(secondDifferent.product.id), null);
  });

  it("claims one durable Razorpay intent before the provider call and reuses its stable receipt", async () => {
    const provider = new ControlledPaymentProvider();
    provider.pauseCreate();
    const { app } = await makeApp({}, { paymentProvider: provider });
    const client = new ApiClient(app);
    await client.startGuest();
    await addToCart(client, PENDANT_16_IN);
    const quote = await quoteCart(client);
    const { order } = await createOrder(client, quote, "razorpay", "payment-claim-order-001");

    const firstPromise = client.request({
      method: "POST",
      url: "/v1/payments/razorpay/order",
      payload: { orderId: order.id },
    });
    await provider.createStarted;
    const competing = await client.request({
      method: "POST",
      url: "/v1/payments/razorpay/order",
      payload: { orderId: order.id },
    });
    assert.equal(competing.statusCode, 409, competing.body);
    assert.equal(competing.json().error.code, "PAYMENT_CREATION_IN_PROGRESS");
    provider.releaseCreate();
    const first = await firstPromise;
    assert.equal(first.statusCode, 201, first.body);
    const retry = await client.request({
      method: "POST",
      url: "/v1/payments/razorpay/order",
      payload: { orderId: order.id },
    });
    assert.equal(retry.statusCode, 201, retry.body);
    assert.equal(retry.json().data.providerOrderId, first.json().data.providerOrderId);
    assert.equal(provider.createCalls, 1);
    assert.deepEqual(provider.receipts, [order.number]);
  });

  it("withholds checkout credentials when cancellation or reservation expiry wins provider creation", async () => {
    const provider = new ControlledPaymentProvider();
    provider.pauseCreate();
    const { app, clock, repository } = await makeApp({}, { paymentProvider: provider });
    const client = new ApiClient(app);
    await client.startGuest();
    await addToCart(client, PENDANT_16_IN);
    const quote = await quoteCart(client);
    const { order } = await createOrder(client, quote, "razorpay", "cancel-payment-race-0001");
    const checkoutPromise = client.request({
      method: "POST",
      url: "/v1/payments/razorpay/order",
      payload: { orderId: order.id },
    });
    await provider.createStarted;
    const cancelled = await client.request({
      method: "POST",
      url: `/v1/orders/${order.number}/cancel`,
      payload: { reason: "changed_mind" },
    });
    assert.equal(cancelled.statusCode, 200, cancelled.body);
    provider.releaseCreate();
    const checkout = await checkoutPromise;
    assert.equal(checkout.statusCode, 409, checkout.body);
    assert.equal(checkout.json().error.code, "ORDER_NOT_PAYABLE");
    assert.equal((await repository.getPaymentByOrderId(order.id))?.status, "failed");
    const retry = await client.request({
      method: "POST",
      url: "/v1/payments/razorpay/order",
      payload: { orderId: order.id },
    });
    assert.equal(retry.statusCode, 409, retry.body);
    assert.equal((await repository.getPaymentByOrderId(order.id))?.status, "failed");

    const expiringClient = new ApiClient(app);
    await expiringClient.startGuest();
    await addToCart(expiringClient, LIMITED_RING_18);
    const expiringQuote = await quoteCart(expiringClient);
    const { order: expiringOrder } = await createOrder(
      expiringClient,
      expiringQuote,
      "razorpay",
      "expire-payment-race-0001",
    );
    provider.pauseCreate();
    const expiringCheckoutPromise = expiringClient.request({
      method: "POST",
      url: "/v1/payments/razorpay/order",
      payload: { orderId: expiringOrder.id },
    });
    await provider.createStarted;
    clock.advance(16 * 60_000);
    const expired = await app.inject({
      method: "POST",
      url: "/v1/internal/reservations/expire",
      headers: { "x-internal-secret": "local_internal_job_secret" },
    });
    assert.equal(expired.statusCode, 200, expired.body);
    provider.releaseCreate();
    const expiredCheckout = await expiringCheckoutPromise;
    assert.equal(expiredCheckout.statusCode, 409, expiredCheckout.body);
    assert.equal(expiredCheckout.json().error.code, "ORDER_NOT_PAYABLE");
    assert.equal((await repository.getPaymentByOrderId(expiringOrder.id))?.status, "failed");
  });

  it("resumes a COD order left between reservation and atomic finalization", async () => {
    const repository = new FailOnceCodRepository();
    const { app } = await makeApp({}, { repository });
    const client = new ApiClient(app);
    await client.startGuest();
    const before = await repository.getInventory(EARRINGS_ONE_SIZE);
    await addToCart(client, EARRINGS_ONE_SIZE);
    const quote = await quoteCart(client);
    const payload = {
      cartId: quote.cartId,
      quoteToken: quote.token,
      customerEmail: "aarohi@example.com",
      shippingAddress,
      paymentMethod: "cod",
      termsAccepted: true,
    };
    const first = await client.request({
      method: "POST",
      url: "/v1/orders",
      headers: { "idempotency-key": "cod-finalize-recovery-001" },
      payload,
    });
    assert.equal(first.statusCode, 500, first.body);
    const stranded = (await repository.listOrders())[0];
    assert.equal(stranded?.fulfillmentStatus, "reserved");
    const replay = await client.request({
      method: "POST",
      url: "/v1/orders",
      headers: { "idempotency-key": "cod-finalize-recovery-001" },
      payload,
    });
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal(OrderSchema.parse(replay.json().data).fulfilmentStatus, "unfulfilled");
    assert.equal((await repository.getInventory(EARRINGS_ONE_SIZE))?.onHand, (before?.onHand ?? 0) - 1);
    assert.equal((await repository.getInventory(EARRINGS_ONE_SIZE))?.reserved, 0);
    assert.equal(
      (await repository.listOutboxMessages()).filter((message) => message.topic === "order.confirmed").length,
      1,
    );
  });

  it("keeps captured/refunded states monotonic and treats order.paid as informational", async () => {
    const { app, clock, repository } = await makeApp();
    const captured = await prepareCapturedOrder(app, clock);
    const authorized = structuredClone(captured.webhook);
    authorized.event = "payment.authorized";
    authorized.payload.payment.entity.status = "authorized";
    const authorizedResponse = await postRazorpayWebhook(
      captured.client,
      authorized,
      "evt_out_of_order_authorized",
    );
    assert.equal(authorizedResponse.statusCode, 200, authorizedResponse.body);

    const failed = structuredClone(captured.webhook);
    failed.event = "payment.failed";
    failed.payload.payment.entity.status = "failed";
    const failedResponse = await postRazorpayWebhook(
      captured.client,
      failed,
      "evt_out_of_order_failed",
    );
    assert.equal(failedResponse.statusCode, 200, failedResponse.body);

    const paid = {
      entity: "event",
      account_id: "acc_sunaar",
      event: "order.paid",
      contains: ["order"],
      payload: {
        order: {
          entity: {
            id: captured.checkout.providerOrderId,
            entity: "order",
            amount: captured.order.totalPaise,
            amount_paid: captured.order.totalPaise,
            amount_due: 0,
            currency: "INR",
            status: "paid",
            receipt: captured.order.number,
          },
        },
      },
      created_at: Math.floor(clock.now().getTime() / 1000),
    };
    const paidResponse = await postRazorpayWebhook(captured.client, paid, "evt_order_paid_info");
    assert.equal(paidResponse.statusCode, 200, paidResponse.body);

    const payment = await repository.getPaymentByOrderId(captured.order.id);
    const order = await repository.getOrderById(captured.order.id);
    assert.equal(payment?.status, "captured");
    assert.equal(order?.paymentStatus, "captured");
    assert.equal(order?.orderStatus, "confirmed");
    assert.equal(order?.fulfillmentStatus, "unfulfilled");
    assert.equal(
      (await repository.listOutboxMessages()).filter((message) => message.topic === "payment.failed").length,
      0,
    );
  });

  it("records a late capture for reconciliation without confirming or consuming unreserved stock", async () => {
    const { app, clock, repository } = await makeApp();
    const client = new ApiClient(app);
    await client.startGuest();
    const before = await repository.getInventory(PENDANT_16_IN);
    await addToCart(client, PENDANT_16_IN);
    const quote = await quoteCart(client);
    const { order } = await createOrder(client, quote, "razorpay", "late-capture-order-001");
    const providerOrder = await client.request({
      method: "POST",
      url: "/v1/payments/razorpay/order",
      payload: { orderId: order.id },
    });
    assert.equal(providerOrder.statusCode, 201, providerOrder.body);
    const checkout = RazorpayCheckoutSessionSchema.parse(providerOrder.json().data);
    clock.advance(31 * 60_000);
    const expiryTrigger = await client.request({ method: "GET", url: "/v1/products" });
    assert.equal(expiryTrigger.statusCode, 200, expiryTrigger.body);
    const latePaymentId = "pay_LATECAPTURE001";
    const webhook = {
      entity: "event",
      account_id: "acc_sunaar",
      event: "payment.captured",
      contains: ["payment"],
      payload: {
        payment: {
          entity: {
            id: latePaymentId,
            entity: "payment",
            amount: order.totalPaise,
            currency: "INR",
            status: "captured",
            order_id: checkout.providerOrderId,
          },
        },
      },
      created_at: Math.floor(clock.now().getTime() / 1000),
    };
    const late = await postRazorpayWebhook(client, webhook, "evt_late_capture_reconcile");
    assert.equal(late.statusCode, 200, late.body);
    assert.equal(late.json().data.reconciliationRequired, true);
    const storedOrder = await repository.getOrderById(order.id);
    const storedPayment = await repository.getPaymentByOrderId(order.id);
    const after = await repository.getInventory(PENDANT_16_IN);
    assert.equal(storedPayment?.status, "captured");
    assert.equal(storedPayment?.providerPaymentId, latePaymentId);
    assert.equal(storedOrder?.orderStatus, "cancelled");
    assert.equal(storedOrder?.fulfillmentStatus, "cancelled");
    assert.equal(storedOrder?.paymentStatus, "captured");
    assert.equal(after?.onHand, before?.onHand);
    assert.equal(after?.reserved, 0);
    assert.ok(
      (await repository.listOutboxMessages()).some(
        (message) => message.topic === "payment.reconciliation_required",
      ),
    );
  });

  it("rejects partial restock before refunding and restores full pending refunds exactly once", async () => {
    const provider = new ControlledPaymentProvider();
    provider.refundStatus = "pending";
    const { app, clock, repository } = await makeApp({}, { paymentProvider: provider });
    const captured = await prepareCapturedOrder(app, clock);
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const afterCapture = await repository.getInventory(PENDANT_16_IN);
    const unsafeCancellation = await captured.client.request({
      method: "POST",
      url: `/v1/orders/${captured.order.number}/cancel`,
      payload: { reason: "changed_mind" },
    });
    assert.equal(unsafeCancellation.statusCode, 409, unsafeCancellation.body);
    assert.equal(unsafeCancellation.json().error.code, "REFUND_REQUIRED");
    assert.equal((await repository.getInventory(PENDANT_16_IN))?.onHand, afterCapture?.onHand);
    const partialRestock = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        amountPaise: 100_000,
        reason: "Partial refund must not restock a whole order",
        restock: true,
        idempotencyKey: "partial-restock-forbidden-001",
      },
    });
    assert.equal(partialRestock.statusCode, 409, partialRestock.body);
    assert.equal(partialRestock.json().error.code, "PARTIAL_REFUND_RESTOCK_FORBIDDEN");
    assert.equal(provider.refundCalls, 0);
    assert.equal((await repository.listRefunds((await repository.getPaymentByOrderId(captured.order.id))!.id)).length, 0);

    const full = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        reason: "Full cancellation before shipment",
        restock: true,
        idempotencyKey: "full-pending-restock-0001",
      },
    });
    assert.equal(full.statusCode, 201, full.body);
    assert.equal(full.json().data.refund.status, "pending");
    assert.equal(full.json().data.payment.status, "captured");
    assert.equal((await repository.getInventory(PENDANT_16_IN))?.onHand, afterCapture?.onHand);
    const refund = full.json().data.refund as { providerRefundId: string; amountPaise: number };
    const payment = await repository.getPaymentByOrderId(captured.order.id);
    assert.ok(payment?.providerPaymentId);
    const processedWebhook = {
      entity: "event",
      account_id: "acc_sunaar",
      event: "refund.processed",
      contains: ["refund"],
      payload: {
        refund: {
          entity: {
            id: refund.providerRefundId,
            entity: "refund",
            amount: refund.amountPaise,
            currency: "INR",
            payment_id: payment.providerPaymentId,
            status: "processed",
          },
        },
      },
      created_at: Math.floor(clock.now().getTime() / 1000),
    };
    const processed = await postRazorpayWebhook(
      captured.client,
      processedWebhook,
      "evt_refund_processed_full",
    );
    assert.equal(processed.statusCode, 200, processed.body);
    const afterRefund = await repository.getInventory(PENDANT_16_IN);
    assert.equal(afterRefund?.onHand, (afterCapture?.onHand ?? 0) + 1);
    assert.equal((await repository.getPaymentByOrderId(captured.order.id))?.status, "refunded");
    assert.equal((await repository.getOrderById(captured.order.id))?.orderStatus, "cancelled");
    const duplicate = await postRazorpayWebhook(
      captured.client,
      processedWebhook,
      "evt_refund_processed_full",
    );
    assert.equal(duplicate.statusCode, 200, duplicate.body);
    assert.equal(duplicate.json().data.duplicate, true);
    assert.equal((await repository.getInventory(PENDANT_16_IN))?.onHand, afterRefund?.onHand);
  });

  it("reserves refundable balance before provider I/O so concurrent keys cannot over-refund", async () => {
    const provider = new ControlledPaymentProvider();
    const { app, clock, repository } = await makeApp({}, { paymentProvider: provider });
    const captured = await prepareCapturedOrder(app, clock);
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const payment = await repository.getPaymentByOrderId(captured.order.id);
    assert.ok(payment);
    const amountPaise = Math.floor(payment.amountPaise * 0.75);
    provider.pauseRefund();
    const firstPromise = admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        amountPaise,
        reason: "First concurrent refund claim",
        restock: false,
        idempotencyKey: "concurrent-refund-first-001",
      },
    });
    await provider.refundStarted;
    const competing = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        amountPaise,
        reason: "Second concurrent refund claim",
        restock: false,
        idempotencyKey: "concurrent-refund-second-01",
      },
    });
    assert.equal(competing.statusCode, 409, competing.body);
    assert.equal(competing.json().error.code, "REFUND_BALANCE_CONFLICT");
    assert.equal(provider.refundCalls, 1);
    provider.releaseRefund();
    const first = await firstPromise;
    assert.equal(first.statusCode, 201, first.body);
    assert.equal((await repository.listRefunds(payment.id)).length, 1);
    assert.equal((await repository.getPaymentById(payment.id))?.refundedPaise, amountPaise);
  });

  it("fences full-restock refunds and COD cancellation after outbound shipment claim", async () => {
    const provider = new ControlledPaymentProvider();
    const { app, clock, repository } = await makeApp({}, { paymentProvider: provider });
    const captured = await prepareCapturedOrder(app, clock);
    const capturedStock = await repository.getInventory(PENDANT_16_IN);
    assert.equal(
      await repository.claimShipmentCreation({
        orderId: captured.order.id,
        reverse: false,
        claimId: repository.nextId("shipment_claim"),
        now: clock.now(),
      }),
      "claimed",
    );
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const blockedRefund = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        reason: "Must not restock after shipment creation starts",
        restock: true,
        idempotencyKey: "shipment-fenced-refund-0001",
      },
    });
    assert.equal(blockedRefund.statusCode, 409, blockedRefund.body);
    assert.equal(blockedRefund.json().error.code, "SHIPMENT_ALREADY_CLAIMED");
    assert.equal(provider.refundCalls, 0);
    assert.equal((await repository.getInventory(PENDANT_16_IN))?.onHand, capturedStock?.onHand);

    const codClient = new ApiClient(app);
    await codClient.startGuest();
    await addToCart(codClient, EARRINGS_ONE_SIZE);
    const codQuote = await quoteCart(codClient);
    const { order: codOrder } = await createOrder(
      codClient,
      codQuote,
      "cod",
      "shipment-fenced-cod-cancel-0001",
    );
    const codStock = await repository.getInventory(EARRINGS_ONE_SIZE);
    assert.equal(
      await repository.claimShipmentCreation({
        orderId: codOrder.id,
        reverse: false,
        claimId: repository.nextId("shipment_claim"),
        now: clock.now(),
      }),
      "claimed",
    );
    const blockedCancellation = await codClient.request({
      method: "POST",
      url: `/v1/orders/${codOrder.number}/cancel`,
      payload: { reason: "changed_mind" },
    });
    assert.equal(blockedCancellation.statusCode, 409, blockedCancellation.body);
    assert.equal(blockedCancellation.json().error.code, "SHIPMENT_ALREADY_CLAIMED");
    assert.equal((await repository.getInventory(EARRINGS_ONE_SIZE))?.onHand, codStock?.onHand);
  });

  it("records late processed refund truth without restocking goods that have shipped", async () => {
    const provider = new ControlledPaymentProvider();
    provider.refundStatus = "pending";
    const { app, clock, repository } = await makeApp({}, { paymentProvider: provider });
    const captured = await prepareCapturedOrder(app, clock);
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const afterCapture = await repository.getInventory(PENDANT_16_IN);
    const requested = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        reason: "Pending cancellation refund",
        restock: true,
        idempotencyKey: "late-refund-restock-0001",
      },
    });
    assert.equal(requested.statusCode, 201, requested.body);
    const refund = requested.json().data.refund as { providerRefundId: string; amountPaise: number };
    const payment = await repository.getPaymentByOrderId(captured.order.id);
    assert.ok(payment?.providerPaymentId);
    const refundEvent = (status: "failed" | "processed") => ({
      entity: "event",
      account_id: "acc_sunaar",
      event: `refund.${status}`,
      contains: ["refund"],
      payload: {
        refund: {
          entity: {
            id: refund.providerRefundId,
            entity: "refund",
            amount: refund.amountPaise,
            currency: "INR",
            payment_id: payment.providerPaymentId,
            status,
          },
        },
      },
      created_at: Math.floor(clock.now().getTime() / 1000),
    });
    const failed = await postRazorpayWebhook(
      captured.client,
      refundEvent("failed"),
      "evt_refund_failed_before_ship",
    );
    assert.equal(failed.statusCode, 200, failed.body);
    const shipped = await repository.getOrderById(captured.order.id);
    assert.ok(shipped);
    shipped.fulfillmentStatus = "shipped";
    shipped.updatedAt = clock.now().toISOString();
    await repository.saveOrder(shipped);
    const processed = await postRazorpayWebhook(
      captured.client,
      refundEvent("processed"),
      "evt_refund_processed_after_ship",
    );
    assert.equal(processed.statusCode, 200, processed.body);
    const finalOrder = await repository.getOrderById(captured.order.id);
    assert.equal((await repository.getPaymentByOrderId(captured.order.id))?.status, "refunded");
    assert.equal(finalOrder?.paymentStatus, "refunded");
    assert.equal(finalOrder?.fulfillmentStatus, "shipped");
    assert.notEqual(finalOrder?.orderStatus, "cancelled");
    assert.equal((await repository.getInventory(PENDANT_16_IN))?.onHand, afterCapture?.onHand);
    assert.ok(
      (await repository.listOutboxMessages()).some(
        (message) => message.topic === "refund.reconciliation_required",
      ),
    );
  });

  it("records a late processed refund after its replacement without double-restocking or overflowing totals", async () => {
    const provider = new ControlledPaymentProvider();
    provider.refundStatus = "pending";
    const { app, clock, repository } = await makeApp({}, { paymentProvider: provider });
    const captured = await prepareCapturedOrder(app, clock);
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const capturedStock = await repository.getInventory(PENDANT_16_IN);
    const original = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        reason: "Original full refund awaiting provider",
        restock: true,
        idempotencyKey: "late-original-refund-0001",
      },
    });
    assert.equal(original.statusCode, 201, original.body);
    const originalRefund = original.json().data.refund as {
      id: string;
      providerRefundId: string;
      amountPaise: number;
    };
    const payment = await repository.getPaymentByOrderId(captured.order.id);
    assert.ok(payment?.providerPaymentId);
    const refundEvent = (status: "failed" | "processed") => ({
      entity: "event",
      account_id: "acc_sunaar",
      event: `refund.${status}`,
      contains: ["refund"],
      payload: {
        refund: {
          entity: {
            id: originalRefund.providerRefundId,
            entity: "refund",
            amount: originalRefund.amountPaise,
            currency: "INR",
            payment_id: payment.providerPaymentId,
            status,
          },
        },
      },
      created_at: Math.floor(clock.now().getTime() / 1000),
    });
    const failed = await postRazorpayWebhook(
      captured.client,
      refundEvent("failed"),
      "evt_original_refund_failed",
    );
    assert.equal(failed.statusCode, 200, failed.body);

    provider.refundStatus = "processed";
    const replacement = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        reason: "Replacement after terminal provider failure",
        restock: false,
        idempotencyKey: "replacement-refund-key-0001",
      },
    });
    assert.equal(replacement.statusCode, 201, replacement.body);
    assert.equal(replacement.json().data.payment.status, "refunded");

    const late = await postRazorpayWebhook(
      captured.client,
      refundEvent("processed"),
      "evt_original_refund_late_processed",
    );
    assert.equal(late.statusCode, 200, late.body);
    const finalPayment = await repository.getPaymentByOrderId(captured.order.id);
    const finalOrder = await repository.getOrderById(captured.order.id);
    const refunds = await repository.listRefunds(payment.id);
    assert.equal(
      refunds.find((refund) => refund.id === originalRefund.id)?.status,
      "processed",
    );
    assert.equal(refunds.filter((refund) => refund.status === "processed").length, 2);
    assert.ok(
      refunds
        .filter((refund) => refund.status === "processed")
        .reduce((total, refund) => total + refund.amountPaise, 0) > payment.amountPaise,
    );
    assert.equal(finalPayment?.refundedPaise, payment.amountPaise);
    assert.equal(finalPayment?.status, "refunded");
    assert.notEqual(finalOrder?.orderStatus, "cancelled");
    assert.equal(finalOrder?.fulfillmentStatus, "unfulfilled");
    assert.equal((await repository.getInventory(PENDANT_16_IN))?.onHand, capturedStock?.onHand);
    assert.ok(
      (await repository.listOutboxMessages()).some(
        (message) =>
          message.topic === "refund.reconciliation_required" &&
          message.payload.reason === "late_refund_processed_after_replacement",
      ),
    );
  });

  it("quarantines a late superseded partial refund even when the payment aggregate does not overflow", async () => {
    const provider = new ControlledPaymentProvider();
    provider.refundStatus = "pending";
    const { app, clock, repository } = await makeApp({}, { paymentProvider: provider });
    const captured = await prepareCapturedOrder(app, clock);
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const amountPaise = 100_000;
    const original = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        amountPaise,
        reason: "Original partial provider refund",
        restock: false,
        idempotencyKey: "partial-original-refund-0001",
      },
    });
    assert.equal(original.statusCode, 201, original.body);
    const originalRefund = original.json().data.refund as {
      id: string;
      providerRefundId: string;
    };
    const payment = await repository.getPaymentByOrderId(captured.order.id);
    assert.ok(payment?.providerPaymentId);
    assert.ok(amountPaise * 2 < payment.amountPaise);
    const webhookPayload = (status: "failed" | "processed") => ({
      entity: "event",
      account_id: "acc_sunaar",
      event: `refund.${status}`,
      contains: ["refund"],
      payload: {
        refund: {
          entity: {
            id: originalRefund.providerRefundId,
            entity: "refund",
            amount: amountPaise,
            currency: "INR",
            payment_id: payment.providerPaymentId,
            status,
          },
        },
      },
      created_at: Math.floor(clock.now().getTime() / 1000),
    });
    assert.equal(
      (await postRazorpayWebhook(
        captured.client,
        webhookPayload("failed"),
        "evt_partial_original_failed",
      )).statusCode,
      200,
    );

    provider.refundStatus = "processed";
    const replacementResponse = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        amountPaise,
        reason: "Replacement partial provider refund",
        restock: false,
        idempotencyKey: "partial-replacement-key-0002",
      },
    });
    assert.equal(replacementResponse.statusCode, 201, replacementResponse.body);
    assert.equal(
      replacementResponse.json().data.refund.supersedesRefundId,
      originalRefund.id,
    );

    const late = await postRazorpayWebhook(
      captured.client,
      webhookPayload("processed"),
      "evt_partial_original_late_processed",
    );
    assert.equal(late.statusCode, 200, late.body);
    const finalPayment = await repository.getPaymentByOrderId(captured.order.id);
    assert.equal(finalPayment?.refundedPaise, amountPaise * 2);
    assert.equal(finalPayment?.status, "partially_refunded");
    const messages = await repository.listOutboxMessages();
    assert.equal(
      messages.filter((message) => message.topic === "payment.refunded").length,
      1,
      "the superseded late callback must not emit a second customer refund notification",
    );
    assert.ok(
      messages.some(
        (message) =>
          message.topic === "refund.reconciliation_required" &&
          message.payload.reason === "late_refund_processed_after_replacement" &&
          message.payload.supersededByRefundId ===
            replacementResponse.json().data.refund.id,
      ),
    );
  });

  it("restores COD inventory once and atomically cancels unpaid prepaid reservations", async () => {
    const { app, repository } = await makeApp();
    const codClient = new ApiClient(app);
    await codClient.startGuest();
    const original = await repository.getInventory(EARRINGS_ONE_SIZE);
    await addToCart(codClient, EARRINGS_ONE_SIZE);
    const codQuote = await quoteCart(codClient);
    const { order: codOrder } = await createOrder(
      codClient,
      codQuote,
      "cod",
      "cod-cancel-restock-0001",
    );
    assert.equal((await repository.getInventory(EARRINGS_ONE_SIZE))?.onHand, (original?.onHand ?? 0) - 1);
    const cancelled = await codClient.request({
      method: "POST",
      url: `/v1/orders/${codOrder.number}/cancel`,
      payload: { reason: "changed_mind" },
    });
    assert.equal(cancelled.statusCode, 200, cancelled.body);
    assert.equal((await repository.getInventory(EARRINGS_ONE_SIZE))?.onHand, original?.onHand);
    const replay = await codClient.request({
      method: "POST",
      url: `/v1/orders/${codOrder.number}/cancel`,
      payload: { reason: "changed_mind" },
    });
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal((await repository.getInventory(EARRINGS_ONE_SIZE))?.onHand, original?.onHand);

    const prepaidClient = new ApiClient(app);
    await prepaidClient.startGuest();
    await addToCart(prepaidClient, LIMITED_RING_18);
    const prepaidQuote = await quoteCart(prepaidClient);
    const { order: prepaidOrder } = await createOrder(
      prepaidClient,
      prepaidQuote,
      "razorpay",
      "unpaid-cancel-release-001",
    );
    await prepaidClient.request({
      method: "POST",
      url: "/v1/payments/razorpay/order",
      payload: { orderId: prepaidOrder.id },
    });
    const prepaidCancel = await prepaidClient.request({
      method: "POST",
      url: `/v1/orders/${prepaidOrder.number}/cancel`,
      payload: { reason: "wrong_address" },
    });
    assert.equal(prepaidCancel.statusCode, 200, prepaidCancel.body);
    assert.equal((await repository.getPaymentByOrderId(prepaidOrder.id))?.status, "failed");
    assert.equal((await repository.getInventory(LIMITED_RING_18))?.reserved, 0);
  });

  it("replays one shipment, rejects an early reverse, and recovers stale outbox/idempotency claims", async () => {
    const { app, clock, repository, notifications } = await makeApp();
    const customer = new ApiClient(app);
    await customer.startGuest();
    await addToCart(customer, EARRINGS_ONE_SIZE);
    const quote = await quoteCart(customer);
    const { order } = await createOrder(customer, quote, "cod", "shipment-claim-order-001");
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const earlyReverse = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${order.id}/reverse-shipment`,
      publicCsrf: false,
      adminCsrf: true,
      payload: { returnId: EARRINGS_ONE_SIZE },
    });
    assert.equal(earlyReverse.statusCode, 409, earlyReverse.body);
    assert.equal(earlyReverse.json().error.code, "RETURN_NOT_READY_TO_SHIP");
    const first = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${order.id}/shipment`,
      publicCsrf: false,
      adminCsrf: true,
    });
    assert.equal(first.statusCode, 201, first.body);
    const replay = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${order.id}/shipment`,
      publicCsrf: false,
      adminCsrf: true,
    });
    assert.equal(replay.statusCode, 201, replay.body);
    assert.equal(replay.json().data.id, first.json().data.id);
    assert.equal(
      (await repository.listShipments()).filter((shipment) => shipment.orderId === order.id && !shipment.reverse).length,
      1,
    );
    const storedOrder = await repository.getOrderById(order.id);
    const storedShipment = await repository.getShipmentById(first.json().data.id);
    assert.ok(storedOrder && storedShipment);
    const leaseOrder = { ...structuredClone(storedOrder), id: repository.nextId("lease_order") };
    await repository.saveOrder(leaseOrder);
    const oldClaimId = repository.nextId("shipment_claim");
    assert.equal(
      await repository.claimShipmentCreation({
        orderId: leaseOrder.id,
        reverse: false,
        claimId: oldClaimId,
        now: clock.now(),
      }),
      "claimed",
    );
    clock.advance(3 * 60_000);
    const newClaimId = repository.nextId("shipment_claim");
    assert.equal(
      await repository.claimShipmentCreation({
        orderId: leaseOrder.id,
        reverse: false,
        claimId: newClaimId,
        now: clock.now(),
      }),
      "claimed",
    );
    await assert.rejects(
      () =>
        repository.finalizeShipment({
          shipment: { ...structuredClone(storedShipment), id: oldClaimId, orderId: leaseOrder.id },
          order: leaseOrder,
          claimId: oldClaimId,
          outbox: null,
          webhook: null,
          now: clock.now(),
        }),
      (error: unknown) => error instanceof Error && error.message.includes("lease is no longer owned"),
    );
    await repository.finalizeShipment({
      shipment: { ...structuredClone(storedShipment), id: newClaimId, orderId: leaseOrder.id },
      order: leaseOrder,
      claimId: newClaimId,
      outbox: null,
      webhook: null,
      now: clock.now(),
    });

    const staleWebhook = {
      id: repository.nextId("webhook"),
      provider: "razorpay" as const,
      externalId: "evt_stale_processing_recovery",
      eventType: "payment.authorized",
      payload: {},
      status: "processing" as const,
      processedAt: null,
      lastError: null,
    };
    assert.equal(await repository.claimWebhookEvent(staleWebhook, clock.now()), true);
    assert.equal(await repository.claimWebhookEvent(staleWebhook, clock.now()), false);
    clock.advance(6 * 60_000);
    assert.equal(await repository.claimWebhookEvent(staleWebhook, clock.now()), true);

    const outboxRepository = new InMemoryCommerceRepository();
    const processor = new OutboxProcessor(outboxRepository, notifications, clock.now);
    const queued = await processor.enqueue("test.stale", "ops@sunaar.in", { test: true });
    const claimed = await outboxRepository.claimOutboxMessages({
      workerId: "crashed-worker",
      limit: 1,
      now: clock.now(),
      staleBefore: new Date(clock.now().getTime() - 5 * 60_000),
    });
    assert.equal(claimed[0]?.id, queued.id);
    clock.advance(6 * 60_000);
    const recovered = await processor.processDue(1);
    assert.equal(recovered.sent, 1);
    assert.equal((await outboxRepository.getOutboxMessage(queued.id))?.attempts, 2);
    await assert.rejects(
      () => processor.retry(queued.id),
      (error: unknown) => error instanceof Error && error.message.includes("cannot be queued again"),
    );
    const active = await processor.enqueue("test.processing", "ops@sunaar.in", { test: true });
    await outboxRepository.claimOutboxMessages({
      workerId: "active-worker",
      limit: 1,
      now: clock.now(),
      staleBefore: new Date(clock.now().getTime() - 5 * 60_000),
    });
    await assert.rejects(
      () => processor.retry(active.id),
      (error: unknown) => error instanceof Error && error.message.includes("currently being delivered"),
    );
    clock.advance(6 * 60_000);
    const reclaimedLease = await outboxRepository.claimOutboxMessages({
      workerId: "replacement-worker",
      limit: 1,
      now: clock.now(),
      staleBefore: new Date(clock.now().getTime() - 5 * 60_000),
    });
    assert.equal(reclaimedLease[0]?.id, active.id);
    assert.equal(
      await outboxRepository.completeOutboxMessage({
        id: active.id,
        workerId: "active-worker",
        expectedAttempts: 1,
        status: "sent",
        nextAttemptAt: clock.now(),
        lastError: null,
        now: clock.now(),
      }),
      false,
    );
    assert.equal(
      await outboxRepository.completeOutboxMessage({
        id: active.id,
        workerId: "replacement-worker",
        expectedAttempts: 2,
        status: "sent",
        nextAttemptAt: clock.now(),
        lastError: null,
        now: clock.now(),
      }),
      true,
    );

    const firstClaim = await repository.claimIdempotency({
      scope: "stale-test",
      key: "stale-idempotency-key-001",
      requestHash: "old-hash",
      resourceId: repository.nextId("resource"),
      createdAt: clock.now().toISOString(),
    });
    assert.equal(firstClaim, "claimed");
    clock.advance(8 * 24 * 60 * 60_000);
    assert.equal(
      await repository.getIdempotency("stale-test", "stale-idempotency-key-001", clock.now()),
      null,
    );
    const reclaimed = await repository.claimIdempotency({
      scope: "stale-test",
      key: "stale-idempotency-key-001",
      requestHash: "new-hash",
      resourceId: repository.nextId("resource"),
      createdAt: clock.now().toISOString(),
    });
    assert.equal(reclaimed, "claimed");
  });

  it("atomically retries a failed outbox message without overwriting a racing worker claim", async () => {
    const clock = testClock();
    const repository = new InMemoryCommerceRepository();
    const notifications = new MemoryNotificationProvider();
    const processor = new OutboxProcessor(repository, notifications, clock.now);
    const queued = await processor.enqueue("test.retry-race", "ops@sunaar.in", { test: true });
    const initialClaim = await repository.claimOutboxMessages({
      workerId: "initial-worker",
      limit: 1,
      now: clock.now(),
      staleBefore: new Date(clock.now().getTime() - 5 * 60_000),
    });
    assert.equal(initialClaim[0]?.id, queued.id);
    assert.equal(
      await repository.completeOutboxMessage({
        id: queued.id,
        workerId: "initial-worker",
        expectedAttempts: 1,
        status: "failed",
        nextAttemptAt: clock.now(),
        lastError: "temporary failure",
        now: clock.now(),
      }),
      true,
    );

    const retryPromise = processor.retry(queued.id);
    const racingClaimPromise = repository.claimOutboxMessages({
      workerId: "racing-worker",
      limit: 1,
      now: clock.now(),
      staleBefore: new Date(clock.now().getTime() - 5 * 60_000),
    });
    const [retried, racingClaim] = await Promise.all([retryPromise, racingClaimPromise]);
    assert.equal(retried?.status, "pending");
    assert.equal(racingClaim[0]?.id, queued.id);
    assert.equal((await repository.getOutboxMessage(queued.id))?.status, "processing");
    assert.equal(
      await repository.completeOutboxMessage({
        id: queued.id,
        workerId: "racing-worker",
        expectedAttempts: 2,
        status: "sent",
        nextAttemptAt: clock.now(),
        lastError: null,
        now: clock.now(),
      }),
      true,
    );
  });

  it("allows outbound shipment after a completed partial refund and replays provider creation by key", async () => {
    const provider = new ControlledPaymentProvider();
    const { app, clock, repository } = await makeApp({}, { paymentProvider: provider });
    const captured = await prepareCapturedOrder(app, clock);
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const partial = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        amountPaise: 100_000,
        reason: "Approved partial goodwill refund",
        restock: false,
        idempotencyKey: "partial-before-shipment-0001",
      },
    });
    assert.equal(partial.statusCode, 201, partial.body);
    assert.equal(partial.json().data.payment.status, "partially_refunded");
    const shipment = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/shipment`,
      publicCsrf: false,
      adminCsrf: true,
    });
    assert.equal(shipment.statusCode, 201, shipment.body);

    const order = await repository.getOrderById(captured.order.id);
    assert.ok(order);
    const mock = new MockShiprocketProvider();
    const first = await mock.createShipment(order, {
      claimId: "claim-first",
      idempotencyKey: "sunaar_shipment_stable_test_key",
    });
    const replay = await mock.createShipment(order, {
      claimId: "claim-recovered",
      idempotencyKey: "sunaar_shipment_stable_test_key",
    });
    assert.equal(replay.providerShipmentId, first.providerShipmentId);
    assert.equal(replay.awb, first.awb);

    const fullyRefunded = await prepareCapturedOrder(app, clock);
    const fullRefund = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${fullyRefunded.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        reason: "Full refund blocks outbound shipment",
        restock: false,
        idempotencyKey: "full-refund-before-shipment-01",
      },
    });
    assert.equal(fullRefund.statusCode, 201, fullRefund.body);
    const fullRefundShipment = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${fullyRefunded.order.id}/shipment`,
      publicCsrf: false,
      adminCsrf: true,
    });
    assert.equal(fullRefundShipment.statusCode, 409, fullRefundShipment.body);
    assert.equal(fullRefundShipment.json().error.code, "ORDER_NOT_READY_TO_SHIP");

    provider.refundStatus = "pending";
    const pendingRefundOrder = await prepareCapturedOrder(app, clock);
    const pendingRefund = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${pendingRefundOrder.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        amountPaise: 100_000,
        reason: "Pending refund blocks outbound shipment",
        restock: false,
        idempotencyKey: "pending-refund-before-ship-01",
      },
    });
    assert.equal(pendingRefund.statusCode, 201, pendingRefund.body);
    const pendingShipment = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${pendingRefundOrder.order.id}/shipment`,
      publicCsrf: false,
      adminCsrf: true,
    });
    assert.equal(pendingShipment.statusCode, 409, pendingShipment.body);
    assert.equal(pendingShipment.json().error.code, "REFUND_IN_PROGRESS");
  });

  it("recovers a stale shipment claim with the same provider idempotency reference", async () => {
    const shippingProvider = new FailAfterCreateShiprocketProvider();
    const { app, clock, repository } = await makeApp({}, { shippingProvider });
    const customer = new ApiClient(app);
    await customer.startGuest();
    await addToCart(customer, EARRINGS_ONE_SIZE);
    const quote = await quoteCart(customer);
    const { order } = await createOrder(
      customer,
      quote,
      "cod",
      "shipment-provider-recovery-01",
    );
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const first = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${order.id}/shipment`,
      publicCsrf: false,
      adminCsrf: true,
    });
    assert.equal(first.statusCode, 500, first.body);
    assert.equal((await repository.listShipments()).length, 0);

    clock.advance(3 * 60_000);
    const recovered = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${order.id}/shipment`,
      publicCsrf: false,
      adminCsrf: true,
    });
    assert.equal(recovered.statusCode, 201, recovered.body);
    assert.equal(shippingProvider.createCalls, 2);
    assert.equal(shippingProvider.providerShipmentIds[1], shippingProvider.providerShipmentIds[0]);
    assert.equal(shippingProvider.idempotencyKeys[1], shippingProvider.idempotencyKeys[0]);
    assert.equal(
      (await repository.listShipments()).filter(
        (shipment) => shipment.orderId === order.id && !shipment.reverse,
      ).length,
      1,
    );
  });

  it("rejects a malformed shipping response and recovers with the same outbound provider key", async () => {
    const shippingProvider = new MalformedOnceShiprocketProvider();
    const { app, clock, repository } = await makeApp({}, { shippingProvider });
    const customer = new ApiClient(app);
    await customer.startGuest();
    await addToCart(customer, EARRINGS_ONE_SIZE);
    const quote = await quoteCart(customer);
    const { order } = await createOrder(
      customer,
      quote,
      "cod",
      "malformed-shipment-recovery-01",
    );
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const first = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${order.id}/shipment`,
      publicCsrf: false,
      adminCsrf: true,
    });
    assert.equal(first.statusCode, 502, first.body);
    assert.equal(first.json().error.code, "SHIPPING_PROVIDER_RESPONSE_INVALID");
    assert.deepEqual(await repository.listShipments(), []);

    const stillClaimed = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${order.id}/shipment`,
      publicCsrf: false,
      adminCsrf: true,
    });
    assert.equal(stillClaimed.statusCode, 409, stillClaimed.body);
    assert.equal(stillClaimed.json().error.code, "SHIPMENT_CREATION_IN_PROGRESS");
    assert.equal(shippingProvider.createCalls, 1);

    clock.advance(3 * 60_000);
    const recovered = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${order.id}/shipment`,
      publicCsrf: false,
      adminCsrf: true,
    });
    assert.equal(recovered.statusCode, 201, recovered.body);
    assert.equal(shippingProvider.createCalls, 2);
    assert.equal(shippingProvider.idempotencyKeys[1], shippingProvider.idempotencyKeys[0]);
    assert.match(shippingProvider.idempotencyKeys[0] ?? "", /^sunaar_outbound_/u);
  });

  it("rejects stale cart and wishlist whole-document writes with compare-and-swap", async () => {
    const repository = new InMemoryCommerceRepository();
    const now = new Date("2026-08-03T10:00:00.000Z");
    const cartA = await repository.getCart("session-cas", now);
    const cartB = await repository.getCart("session-cas", now);
    cartA.version += 1;
    cartA.updatedAt = now.toISOString();
    cartB.version += 1;
    cartB.updatedAt = now.toISOString();
    assert.equal(await repository.saveCartIfVersion(cartA, 1), true);
    assert.equal(await repository.saveCartIfVersion(cartB, 1), false);

    const wishlistA = await repository.getWishlist("session-cas", now);
    const wishlistB = await repository.getWishlist("session-cas", now);
    wishlistA.variantIds.push(PENDANT_16_IN);
    wishlistA.version += 1;
    wishlistB.variantIds.push(LIMITED_RING_18);
    wishlistB.version += 1;
    assert.equal(await repository.saveWishlistIfVersion(wishlistA, 1), true);
    assert.equal(await repository.saveWishlistIfVersion(wishlistB, 1), false);
  });

  it("recovers a timed-out Razorpay create and normalizes refund provider responses", async () => {
    const calls: string[] = [];
    const recoveredProvider = new RazorpayHttpProvider(
      "rzp_test_key",
      "rzp_test_secret",
      (async (url: string | URL | Request) => {
        calls.push(String(url));
        if (calls.length === 1) throw new Error("socket closed after provider accepted order");
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "order_RECOVERED001",
                amount: 499_900,
                currency: "INR",
                receipt: "SUN-2026-000777",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    );
    const recovered = await recoveredProvider.createOrder({
      amountPaise: 499_900,
      receipt: "SUN-2026-000777",
      notes: { sunaarOrderId: "order-local" },
    });
    assert.equal(recovered.id, "order_RECOVERED001");
    assert.match(calls[1] ?? "", /receipt=SUN-2026-000777/u);

    const malformedProvider = new RazorpayHttpProvider(
      "rzp_test_key",
      "rzp_test_secret",
      (async () =>
        new Response(JSON.stringify({ id: "", amount: 499_900, currency: "INR" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as typeof fetch,
    );
    await assert.rejects(
      () =>
        malformedProvider.createOrder({
          amountPaise: 499_900,
          receipt: "SUN-2026-000778",
          notes: {},
        }),
      (error: unknown) =>
        error instanceof Error && error.message.includes("invalid order data"),
    );

    let refundRequestUrl = "";
    let refundRequestInit: RequestInit | undefined;
    const failedRefundProvider = new RazorpayHttpProvider(
      "rzp_test_key",
      "rzp_test_secret",
      (async (url: string | URL | Request, init?: RequestInit) => {
        refundRequestUrl = String(url);
        refundRequestInit = init;
        return (
        new Response(
          JSON.stringify({
            id: "rfnd_FAILED0001",
            payment_id: "pay_FAILED0001",
            amount: 25_000,
            status: "failed",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ));
      }) as typeof fetch,
    );
    assert.equal(
      (
        await failedRefundProvider.refund({
          paymentId: "pay_FAILED0001",
          amountPaise: 25_000,
          reason: "provider-declined refund",
          idempotencyKey: "failed-provider-refund-0001",
        })
      ).status,
      "failed",
    );
    assert.equal(
      new Headers(refundRequestInit?.headers).get("X-Refund-Idempotency"),
      razorpayRefundIdempotencyKey("pay_FAILED0001", "failed-provider-refund-0001"),
    );
    assert.match(
      new Headers(refundRequestInit?.headers).get("X-Refund-Idempotency") ?? "",
      /^[A-Za-z0-9_-]{10,}$/u,
    );
    const providerResolutionKey = razorpayRefundIdempotencyKey(
      "pay_FAILED0001",
      "failed-provider-refund-0001",
    );
    await failedRefundProvider.resolveRefund({
      paymentId: "pay_FAILED0001",
      amountPaise: 25_000,
      reason: "provider-declined refund",
      providerIdempotencyKey: providerResolutionKey,
      providerRefundId: null,
    });
    assert.match(refundRequestUrl, /\/payments\/pay_FAILED0001\/refund$/u);
    assert.equal(refundRequestInit?.method, "POST");
    assert.equal(
      new Headers(refundRequestInit?.headers).get("X-Refund-Idempotency"),
      providerResolutionKey,
    );
    await failedRefundProvider.resolveRefund({
      paymentId: "pay_FAILED0001",
      amountPaise: 25_000,
      reason: "provider-declined refund",
      providerIdempotencyKey: providerResolutionKey,
      providerRefundId: "rfnd_FAILED0001",
    });
    assert.match(refundRequestUrl, /\/refunds\/rfnd_FAILED0001$/u);
    assert.equal(refundRequestInit?.method, "GET");

    const nonJsonProvider = new RazorpayHttpProvider(
      "rzp_test_key",
      "rzp_test_secret",
      (async () =>
        new Response("upstream gateway page", {
          status: 200,
          headers: { "content-type": "text/plain" },
        })) as typeof fetch,
    );
    await assert.rejects(
      () =>
        nonJsonProvider.refund({
          paymentId: "pay_NONJSON0001",
          amountPaise: 25_000,
          reason: "malformed response",
          idempotencyKey: "non-json-refund-key-0001",
        }),
      (error: unknown) =>
        error instanceof Error &&
        (error as Error & { statusCode?: number; code?: string }).statusCode === 502 &&
        (error as Error & { statusCode?: number; code?: string }).code ===
          "PAYMENT_PROVIDER_INVALID_RESPONSE",
    );

    const mock = new MockRazorpayProvider();
    const firstMockOrder = await mock.createOrder({
      amountPaise: 100_000,
      receipt: "SUN-2026-000999",
      notes: {},
    });
    const replayedMockOrder = await mock.createOrder({
      amountPaise: 100_000,
      receipt: "SUN-2026-000999",
      notes: {},
    });
    assert.equal(replayedMockOrder.id, firstMockOrder.id);
    await assert.rejects(() =>
      mock.createOrder({ amountPaise: 100_001, receipt: "SUN-2026-000999", notes: {} }),
    );
    const firstMockRefund = await mock.refund({
      paymentId: "pay_MOCKIDEMPOTENT1",
      amountPaise: 50_000,
      reason: "test",
      idempotencyKey: "mock-refund-key-0001",
    });
    const replayedMockRefund = await mock.refund({
      paymentId: "pay_MOCKIDEMPOTENT1",
      amountPaise: 50_000,
      reason: "test",
      idempotencyKey: "mock-refund-key-0001",
    });
    assert.equal(replayedMockRefund.id, firstMockRefund.id);
  });

  it("persists synchronous failed refunds, replays their key, and permits a new-key retry", async () => {
    const provider = new ControlledPaymentProvider();
    provider.refundStatus = "failed";
    const { app, clock, repository } = await makeApp({}, { paymentProvider: provider });
    const captured = await prepareCapturedOrder(app, clock);
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const failedPayload = {
      reason: "Provider reported a terminal refund failure",
      restock: false,
      idempotencyKey: "sync-failed-refund-key-001",
    };

    const failed = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: failedPayload,
    });
    assert.equal(failed.statusCode, 201, failed.body);
    assert.equal(failed.json().data.refund.status, "failed");
    assert.equal(failed.json().data.payment.status, "captured");
    assert.equal((await repository.getPaymentByOrderId(captured.order.id))?.refundedPaise, 0);

    const replay = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: failedPayload,
    });
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal(replay.json().data.refund.id, failed.json().data.refund.id);
    assert.equal(provider.refundCalls, 1);

    provider.refundStatus = "processed";
    const retried = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        ...failedPayload,
        idempotencyKey: "sync-failed-refund-retry-02",
      },
    });
    assert.equal(retried.statusCode, 201, retried.body);
    assert.equal(retried.json().data.refund.status, "processed");
    assert.equal(retried.json().data.payment.status, "refunded");
    assert.equal(provider.refundCalls, 2);
  });

  it("alerts on an indeterminate refund outcome and safely resumes the same local request", async () => {
    const provider = new ControlledPaymentProvider();
    provider.refundFailuresRemaining = 1;
    const { app, clock, repository } = await makeApp({}, { paymentProvider: provider });
    const captured = await prepareCapturedOrder(app, clock);
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const payload = {
      amountPaise: 100_000,
      reason: "Refund with an indeterminate first response",
      restock: false,
      idempotencyKey: "indeterminate-refund-key-01",
    };
    const first = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload,
    });
    assert.equal(first.statusCode, 502, first.body);
    const payment = await repository.getPaymentByOrderId(captured.order.id);
    assert.ok(payment);
    const claimed = await repository.listRefunds(payment.id);
    assert.equal(claimed.length, 1);
    assert.equal(claimed[0]?.status, "created");
    assert.ok(
      (await repository.listOutboxMessages()).some(
        (message) =>
          message.topic === "refund.reconciliation_required" &&
          message.payload.reason === "provider_refund_outcome_indeterminate",
      ),
    );
    const firstFinancialAudits = (await repository.listAuditLogs()).filter(
      (entry) => entry.action === "payment.refund" && entry.resourceId === captured.order.id,
    );
    assert.equal(firstFinancialAudits.length, 2);
    assert.deepEqual(
      new Set(firstFinancialAudits.map((entry) => entry.metadata.outcome)),
      new Set(["initiated", "provider_outcome_indeterminate"]),
    );
    assert.equal(new Set(firstFinancialAudits.map((entry) => entry.id)).size, 2);

    const replay = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload,
    });
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal(replay.json().data.replayed, true);
    assert.equal(replay.json().data.refund.id, claimed[0]?.id);
    assert.equal(replay.json().data.refund.status, "processed");
    assert.equal(provider.refundCalls, 2);
    assert.deepEqual(provider.refundKeys, [payload.idempotencyKey, payload.idempotencyKey]);
    assert.equal((await repository.listRefunds(payment.id)).length, 1);
    const completedFinancialAudits = (await repository.listAuditLogs()).filter(
      (entry) => entry.action === "payment.refund" && entry.resourceId === captured.order.id,
    );
    assert.equal(completedFinancialAudits.length, 3);
    assert.equal(
      completedFinancialAudits.filter((entry) => entry.metadata.outcome === "provider_processed").length,
      1,
    );

    const terminalReplay = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload,
    });
    assert.equal(terminalReplay.statusCode, 200, terminalReplay.body);
    assert.equal(provider.refundCalls, 2);
    assert.equal(
      (await repository.listAuditLogs()).filter(
        (entry) => entry.action === "payment.refund" && entry.resourceId === captured.order.id,
      ).length,
      3,
    );
  });

  it("resolves an aged indeterminate refund through the admin provider resolver and preserves its key", async () => {
    const provider = new ControlledPaymentProvider();
    provider.refundFailuresRemaining = 1;
    const { app, clock, repository } = await makeApp({}, { paymentProvider: provider });
    const captured = await prepareCapturedOrder(app, clock);
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const payload = {
      amountPaise: 100_000,
      reason: "Refund requiring provider-side resolution",
      restock: false,
      idempotencyKey: "admin-resolved-refund-key-001",
    };
    const indeterminate = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload,
    });
    assert.equal(indeterminate.statusCode, 502, indeterminate.body);
    const payment = await repository.getPaymentByOrderId(captured.order.id);
    assert.ok(payment);
    const [claim] = await repository.listRefunds(payment.id);
    assert.ok(claim);
    assert.equal(claim.status, "created");
    assert.match(claim.providerIdempotencyKey ?? "", /^sunaar_refund_[a-f0-9]{40}$/u);

    clock.advance(45 * 24 * 60 * 60_000);
    await adminLogin(admin, clock);
    provider.refundStatus = "processed";
    const resolved = await admin.request({
      method: "POST",
      url: `/v1/admin/refunds/${claim.id}/resolve`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {},
    });
    assert.equal(resolved.statusCode, 200, resolved.body);
    assert.equal(resolved.json().data.refund.status, "processed");
    assert.equal(resolved.json().data.replayed, false);
    assert.equal(provider.resolveRefundCalls, 1);
    assert.deepEqual(provider.resolvedProviderKeys, [claim.providerIdempotencyKey]);
    assert.equal((await repository.getPaymentById(payment.id))?.refundedPaise, payload.amountPaise);

    const originalKeyReplay = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload,
    });
    assert.equal(originalKeyReplay.statusCode, 200, originalKeyReplay.body);
    assert.equal(originalKeyReplay.json().data.refund.id, claim.id);
    assert.equal(originalKeyReplay.json().data.replayed, true);
    assert.equal(provider.refundCalls, 1);

    const terminalReplay = await admin.request({
      method: "POST",
      url: `/v1/admin/refunds/${claim.id}/resolve`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {},
    });
    assert.equal(terminalReplay.statusCode, 200, terminalReplay.body);
    assert.equal(terminalReplay.json().data.replayed, true);
    assert.equal(provider.resolveRefundCalls, 1);
    const resolverAudits = (await repository.listAuditLogs()).filter(
      (entry) =>
        entry.action === "payment.refund.resolve" && entry.resourceId === claim.id,
    );
    assert.equal(resolverAudits.length, 1);
    assert.equal(resolverAudits[0]?.metadata.outcome, "provider_processed");
  });

  it("audits a stale provider resolution exactly once when a processed webhook wins the race", async () => {
    const provider = new ControlledPaymentProvider();
    provider.refundStatus = "pending";
    const { app, clock, repository } = await makeApp({}, { paymentProvider: provider });
    const captured = await prepareCapturedOrder(app, clock);
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const amountPaise = 100_000;
    const requested = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        amountPaise,
        reason: "Provider resolver will lose to its processed webhook",
        restock: false,
        idempotencyKey: "webhook-wins-refund-race-001",
      },
    });
    assert.equal(requested.statusCode, 201, requested.body);
    const refund = requested.json().data.refund as {
      id: string;
      providerRefundId: string;
      status: string;
    };
    assert.equal(refund.status, "pending");
    const payment = await repository.getPaymentByOrderId(captured.order.id);
    assert.ok(payment?.providerPaymentId);

    provider.pauseResolve();
    const staleResolutionPromise = admin.request({
      method: "POST",
      url: `/v1/admin/refunds/${refund.id}/resolve`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {},
    });
    await provider.resolveStarted;
    const webhook = {
      entity: "event",
      account_id: "acc_sunaar",
      event: "refund.processed",
      contains: ["refund"],
      payload: {
        refund: {
          entity: {
            id: refund.providerRefundId,
            entity: "refund",
            amount: amountPaise,
            currency: "INR",
            payment_id: payment.providerPaymentId,
            status: "processed",
          },
        },
      },
      created_at: Math.floor(clock.now().getTime() / 1000),
    };
    const webhookResponse = await postRazorpayWebhook(
      captured.client,
      webhook,
      "evt_webhook_wins_refund_resolution",
    );
    assert.equal(webhookResponse.statusCode, 200, webhookResponse.body);
    assert.equal((await repository.getRefundById(refund.id))?.status, "processed");
    assert.equal((await repository.getPaymentById(payment.id))?.refundedPaise, amountPaise);

    provider.releaseResolve();
    const staleResolution = await staleResolutionPromise;
    assert.equal(staleResolution.statusCode, 200, staleResolution.body);
    assert.equal(staleResolution.json().data.refund.status, "processed");
    assert.equal((await repository.getRefundById(refund.id))?.status, "processed");
    assert.equal((await repository.getPaymentById(payment.id))?.refundedPaise, amountPaise);
    const ignoredAudits = (await repository.listAuditLogs()).filter(
      (entry) =>
        entry.action === "payment.refund.resolve" &&
        entry.resourceId === refund.id &&
        entry.metadata.outcome === "stale_provider_result_ignored",
    );
    assert.equal(ignoredAudits.length, 1);
    assert.equal(ignoredAudits[0]?.metadata.attemptedProviderStatus, "pending");

    const terminalReplay = await admin.request({
      method: "POST",
      url: `/v1/admin/refunds/${refund.id}/resolve`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {},
    });
    assert.equal(terminalReplay.statusCode, 200, terminalReplay.body);
    assert.equal(terminalReplay.json().data.replayed, true);
    assert.equal(provider.resolveRefundCalls, 1);
    assert.equal(
      (await repository.listAuditLogs()).filter(
        (entry) =>
          entry.action === "payment.refund.resolve" &&
          entry.resourceId === refund.id &&
          entry.metadata.outcome === "stale_provider_result_ignored",
      ).length,
      1,
    );
  });

  it("recovers a failed refund with a provider id when the processed webhook was lost", async () => {
    const provider = new ControlledPaymentProvider();
    provider.refundStatus = "failed";
    const { app, clock, repository } = await makeApp({}, { paymentProvider: provider });
    const captured = await prepareCapturedOrder(app, clock);
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const amountPaise = 100_000;
    const requested = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        amountPaise,
        reason: "Provider reported failure before its processed webhook was lost",
        restock: false,
        idempotencyKey: "failed-provider-resolution-key-001",
      },
    });
    assert.equal(requested.statusCode, 201, requested.body);
    const failedRefund = requested.json().data.refund as {
      id: string;
      providerRefundId: string | null;
      status: string;
    };
    assert.equal(failedRefund.status, "failed");
    assert.match(failedRefund.providerRefundId ?? "", /^rfnd_/u);
    assert.equal((await repository.getPaymentByOrderId(captured.order.id))?.refundedPaise, 0);

    provider.refundStatus = "processed";
    const resolved = await admin.request({
      method: "POST",
      url: `/v1/admin/refunds/${failedRefund.id}/resolve`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {},
    });
    assert.equal(resolved.statusCode, 200, resolved.body);
    assert.equal(resolved.json().data.refund.status, "processed");
    assert.equal(resolved.json().data.refund.providerRefundId, failedRefund.providerRefundId);
    assert.equal(resolved.json().data.replayed, false);
    assert.equal(provider.resolveRefundCalls, 1);
    assert.equal((await repository.getPaymentByOrderId(captured.order.id))?.refundedPaise, amountPaise);
    assert.equal(
      (await repository.listOutboxMessages()).filter(
        (message) => message.topic === "payment.refunded",
      ).length,
      1,
    );

    const terminalReplay = await admin.request({
      method: "POST",
      url: `/v1/admin/refunds/${failedRefund.id}/resolve`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {},
    });
    assert.equal(terminalReplay.statusCode, 200, terminalReplay.body);
    assert.equal(terminalReplay.json().data.replayed, true);
    assert.equal(provider.resolveRefundCalls, 1);
    assert.equal((await repository.getPaymentByOrderId(captured.order.id))?.refundedPaise, amountPaise);
  });

  it("leaves a definitive failed refund without a provider id terminal during resolution", async () => {
    const provider = new ControlledPaymentProvider();
    const { app, clock, repository } = await makeApp({}, { paymentProvider: provider });
    const captured = await prepareCapturedOrder(app, clock);
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const payment = await repository.getPaymentByOrderId(captured.order.id);
    const order = await repository.getOrderById(captured.order.id);
    assert.ok(payment && order);
    const timestamp = clock.now().toISOString();
    const refund = {
      id: repository.nextId("refund"),
      paymentId: payment.id,
      providerRefundId: null,
      providerIdempotencyKey: null,
      supersedesRefundId: null,
      status: "created" as const,
      amountPaise: 100_000,
      reason: "Definitively rejected before a provider refund existed",
      restockRequested: false,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    assert.equal(
      await repository.claimRefund({
        paymentId: payment.id,
        refund,
        amountPaise: refund.amountPaise,
        expectedRefundedPaise: payment.refundedPaise,
        now: clock.now(),
      }),
      "claimed",
    );
    await repository.finalizeRefund({
      payment,
      refund: { ...refund, status: "failed" },
      providerStatus: "failed",
      order,
      outbox: null,
      reconciliationOutbox: null,
      webhook: null,
      now: clock.now(),
    });

    const resolved = await admin.request({
      method: "POST",
      url: `/v1/admin/refunds/${refund.id}/resolve`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {},
    });
    assert.equal(resolved.statusCode, 200, resolved.body);
    assert.equal(resolved.json().data.refund.status, "failed");
    assert.equal(resolved.json().data.refund.providerRefundId, null);
    assert.equal(resolved.json().data.replayed, true);
    assert.equal(provider.resolveRefundCalls, 0);
    assert.equal((await repository.getPaymentById(payment.id))?.refundedPaise, 0);
  });

  it("quarantines a superseded failed refund resolved late without duplicate effects", async () => {
    const provider = new ControlledPaymentProvider();
    provider.refundStatus = "failed";
    const { app, clock, repository } = await makeApp({}, { paymentProvider: provider });
    const captured = await prepareCapturedOrder(app, clock);
    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const amountPaise = 100_000;
    const original = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        amountPaise,
        reason: "Original failed partial provider refund",
        restock: false,
        idempotencyKey: "failed-original-resolution-key-001",
      },
    });
    assert.equal(original.statusCode, 201, original.body);
    const originalRefund = original.json().data.refund as {
      id: string;
      providerRefundId: string | null;
    };
    assert.match(originalRefund.providerRefundId ?? "", /^rfnd_/u);

    provider.refundStatus = "processed";
    const replacement = await admin.request({
      method: "POST",
      url: `/v1/admin/orders/${captured.order.id}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        amountPaise,
        reason: "Replacement after the original provider failure",
        restock: false,
        idempotencyKey: "failed-replacement-resolution-key-001",
      },
    });
    assert.equal(replacement.statusCode, 201, replacement.body);
    assert.equal(replacement.json().data.refund.supersedesRefundId, originalRefund.id);
    const payment = await repository.getPaymentByOrderId(captured.order.id);
    assert.ok(payment);
    assert.ok(amountPaise * 2 < payment.amountPaise);
    assert.equal(payment.refundedPaise, amountPaise);

    const resolved = await admin.request({
      method: "POST",
      url: `/v1/admin/refunds/${originalRefund.id}/resolve`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {},
    });
    assert.equal(resolved.statusCode, 200, resolved.body);
    assert.equal(resolved.json().data.refund.status, "processed");
    assert.equal(resolved.json().data.replayed, false);
    assert.equal(provider.resolveRefundCalls, 1);
    const afterResolution = await repository.getPaymentById(payment.id);
    assert.equal(afterResolution?.refundedPaise, amountPaise * 2);
    assert.equal(afterResolution?.status, "partially_refunded");
    const messages = await repository.listOutboxMessages();
    assert.equal(
      messages.filter((message) => message.topic === "payment.refunded").length,
      1,
      "the superseded provider resolution must not emit another customer refund notification",
    );
    assert.equal(
      messages.filter(
        (message) =>
          message.topic === "refund.reconciliation_required" &&
          message.payload.reason === "late_refund_processed_after_replacement" &&
          message.payload.supersededByRefundId === replacement.json().data.refund.id,
      ).length,
      1,
    );

    const terminalReplay = await admin.request({
      method: "POST",
      url: `/v1/admin/refunds/${originalRefund.id}/resolve`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {},
    });
    assert.equal(terminalReplay.statusCode, 200, terminalReplay.body);
    assert.equal(terminalReplay.json().data.replayed, true);
    assert.equal(provider.resolveRefundCalls, 1);
    assert.equal((await repository.getPaymentById(payment.id))?.refundedPaise, amountPaise * 2);
    assert.equal(
      (await repository.listOutboxMessages()).filter(
        (message) => message.topic === "payment.refunded",
      ).length,
      1,
    );
  });

  it("creates one atomic item-level return request and replays the identical request", async () => {
    const { app, clock, repository } = await makeApp();
    const captured = await prepareCapturedOrder(app, clock);
    const delivered = await repository.getOrderById(captured.order.id);
    assert.ok(delivered);
    delivered.orderStatus = "completed";
    delivered.fulfillmentStatus = "delivered";
    delivered.updatedAt = clock.now().toISOString();
    await repository.saveOrder(delivered);
    const item = delivered.items[0];
    assert.ok(item);

    const excessive = await captured.client.request({
      method: "POST",
      url: `/v1/orders/${delivered.publicId}/returns`,
      payload: {
        items: [
          {
            orderItemId: item.id,
            quantity: item.quantity + 1,
            reason: "size_issue",
          },
        ],
      },
    });
    assert.equal(excessive.statusCode, 409, excessive.body);
    assert.equal(excessive.json().error.code, "RETURN_QUANTITY_EXCEEDED");

    const payload = {
      items: [
        {
          orderItemId: item.id,
          quantity: item.quantity,
          reason: "size_issue",
          note: "Please arrange a reverse pickup",
        },
      ],
    };
    const created = await captured.client.request({
      method: "POST",
      url: `/v1/orders/${delivered.publicId}/returns`,
      payload,
    });
    assert.equal(created.statusCode, 201, created.body);
    assert.equal(created.json().data.fulfilmentStatus, "return_requested");
    assert.match(created.json().data.returnNumber, /^RT-2026-/u);
    assert.equal(created.json().data.replayed, false);

    const replay = await captured.client.request({
      method: "POST",
      url: `/v1/orders/${delivered.publicId}/returns`,
      payload,
    });
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal(replay.json().data.returnId, created.json().data.returnId);
    assert.equal(replay.json().data.replayed, true);
    assert.equal(
      (await repository.listOutboxMessages()).filter(
        (message) => message.topic === "return.requested",
      ).length,
      1,
    );
  });

  it("receives, inspects and refunds a return once, restocking only provider-confirmed resellable units", async () => {
    const provider = new ControlledPaymentProvider();
    provider.refundFailuresRemaining = 1;
    const { app, clock, repository } = await makeApp({}, { paymentProvider: provider });
    const captured = await prepareCapturedOrder(app, clock);
    const delivered = await repository.getOrderById(captured.order.id);
    assert.ok(delivered);
    delivered.orderStatus = "completed";
    delivered.fulfillmentStatus = "delivered";
    delivered.updatedAt = clock.now().toISOString();
    await repository.saveOrder(delivered);
    const orderItem = delivered.items[0];
    assert.ok(orderItem);

    const created = await captured.client.request({
      method: "POST",
      url: `/v1/orders/${delivered.publicId}/returns`,
      payload: {
        items: [
          {
            orderItemId: orderItem.id,
            quantity: 1,
            reason: "quality_issue",
            note: "Zari seam opened on first try-on",
          },
        ],
      },
    });
    assert.equal(created.statusCode, 201, created.body);
    const returnId = created.json().data.returnId as string;

    const admin = new ApiClient(app);
    await adminLogin(admin, clock);
    const approved = await admin.request({
      method: "POST",
      url: `/v1/admin/returns/${returnId}/approve`,
      publicCsrf: false,
      adminCsrf: true,
      payload: { note: "Reverse pickup approved" },
    });
    assert.equal(approved.statusCode, 201, approved.body);
    const approvedReturn = ReturnRequestRecordSchema.parse(approved.json().data.return);
    const reverseShipment = approved.json().data.shipment as {
      id: string;
      providerShipmentId: string;
      awb: string;
    };
    assert.equal(approvedReturn.shipmentId, reverseShipment.id);
    const returnItem = approvedReturn.items[0];
    assert.ok(returnItem);

    const inspectionPayload = {
      items: [
        {
          returnItemId: returnItem.id,
          acceptedQuantity: 1,
          condition: "resellable",
          resolution: "refund",
          note: "Clasp, setting and tamper seal checked; suitable for demo restock",
        },
      ],
      note: "QC completed at Delhi hub",
    };
    const prematureInspection = await admin.request({
      method: "POST",
      url: `/v1/admin/returns/${returnId}/inspect`,
      publicCsrf: false,
      adminCsrf: true,
      payload: inspectionPayload,
    });
    assert.equal(prematureInspection.statusCode, 409, prematureInspection.body);
    assert.equal(prematureInspection.json().error.code, "RETURN_NOT_RECEIVED");

    const reverseDelivered = await admin.request({
      method: "POST",
      url: "/v1/webhooks/shiprocket",
      publicCsrf: false,
      headers: {
        "x-shiprocket-token": "local_shiprocket_webhook_secret",
        "x-shiprocket-event-id": "sr_evt_return_delivered_001",
      },
      payload: {
        awb: reverseShipment.awb,
        current_status: "delivered",
        order_id: delivered.publicId,
        shipment_id: "987654321",
        current_timestamp: clock.now().toISOString(),
        scans: [
          {
            date: clock.now().toISOString(),
            activity: "Return received at Delhi QC hub",
            location: "New Delhi",
            status: "delivered",
          },
        ],
      },
    });
    assert.equal(reverseDelivered.statusCode, 200, reverseDelivered.body);

    const listed = await admin.request({ method: "GET", url: "/v1/admin/returns" });
    assert.equal(listed.statusCode, 200, listed.body);
    const receivedReturn = ReturnRequestRecordSchema.parse(
      (listed.json().data as unknown[]).find(
        (candidate) =>
          typeof candidate === "object" &&
          candidate !== null &&
          "id" in candidate &&
          candidate.id === returnId,
      ),
    );
    assert.equal(receivedReturn.status, "received");

    const receivedReplay = await admin.request({
      method: "POST",
      url: `/v1/admin/returns/${returnId}/receive`,
      publicCsrf: false,
      adminCsrf: true,
      payload: { note: "Physical intake confirmed" },
    });
    assert.equal(receivedReplay.statusCode, 200, receivedReplay.body);

    const inspected = await admin.request({
      method: "POST",
      url: `/v1/admin/returns/${returnId}/inspect`,
      publicCsrf: false,
      adminCsrf: true,
      payload: inspectionPayload,
    });
    assert.equal(inspected.statusCode, 200, inspected.body);
    const inspectedReturn = ReturnRequestRecordSchema.parse(inspected.json().data);
    assert.equal(inspectedReturn.status, "inspected");
    assert.equal(inspectedReturn.items[0]?.acceptedQuantity, 1);
    assert.equal(inspectedReturn.items[0]?.condition, "resellable");
    assert.ok((inspectedReturn.items[0]?.refundAmountPaise ?? 0) > 0);

    const stockBeforeRefund = await repository.getInventory(orderItem.variantId);
    assert.ok(stockBeforeRefund);
    const refundPayload = { idempotencyKey: "return-refund-key-000001" };
    const refunded = await admin.request({
      method: "POST",
      url: `/v1/admin/returns/${returnId}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: refundPayload,
    });
    assert.equal(refunded.statusCode, 502, refunded.body);
    const pendingReturn = await repository.getReturnById(returnId);
    assert.equal(pendingReturn?.status, "refund_pending");
    assert.ok(pendingReturn?.refundId);
    assert.equal(pendingReturn.restockedAt, null);
    assert.equal(
      (await repository.getInventory(orderItem.variantId))?.onHand,
      stockBeforeRefund.onHand,
    );
    const payment = await repository.getPaymentByOrderId(delivered.id);
    assert.ok(payment);
    const pendingRefund = (await repository.listRefunds(payment.id)).find(
      (refund) => refund.id === pendingReturn?.refundId,
    );
    assert.ok(pendingRefund);
    assert.equal(pendingRefund.status, "created");
    provider.refundStatus = "processed";
    const resolved = await admin.request({
      method: "POST",
      url: `/v1/admin/refunds/${pendingRefund.id}/resolve`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {},
    });
    assert.equal(resolved.statusCode, 200, resolved.body);
    assert.equal(resolved.json().data.refund.status, "processed");
    const finalizedReturn = await repository.getReturnById(returnId);
    assert.equal(finalizedReturn?.status, "refunded");
    assert.ok(finalizedReturn?.restockedAt);
    assert.equal(
      (await repository.getInventory(orderItem.variantId))?.onHand,
      stockBeforeRefund.onHand + 1,
    );
    assert.equal(provider.refundCalls, 1);
    assert.equal(provider.resolveRefundCalls, 1);

    const replay = await admin.request({
      method: "POST",
      url: `/v1/admin/returns/${returnId}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: refundPayload,
    });
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal(replay.json().data.replayed, true);
    assert.equal(provider.refundCalls, 1);
    assert.equal(provider.resolveRefundCalls, 1);
    assert.equal(
      (await repository.getInventory(orderItem.variantId))?.onHand,
      stockBeforeRefund.onHand + 1,
    );

    const conflictingRetry = await admin.request({
      method: "POST",
      url: `/v1/admin/returns/${returnId}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: { idempotencyKey: "return-refund-key-different-01" },
    });
    assert.equal(conflictingRetry.statusCode, 409, conflictingRetry.body);
    assert.equal(conflictingRetry.json().error.code, "RETURN_ALREADY_REFUNDED");
    assert.equal(provider.refundCalls, 1);
    assert.equal(
      (await repository.listOutboxMessages()).filter(
        (message) => message.topic === "return.refunded" && message.payload.returnId === returnId,
      ).length,
      1,
    );
    assert.ok(
      (await repository.listAuditLogs()).some(
        (entry) =>
          entry.action === "payment.refund.resolve" &&
          entry.resourceId === pendingRefund.id,
      ),
    );
    const returnRefundAudits = (await repository.listAuditLogs()).filter(
      (entry) => entry.action === "return.refund" && entry.resourceId === returnId,
    );
    assert.equal(returnRefundAudits.length, 2);
    assert.deepEqual(
      new Set(returnRefundAudits.map((entry) => entry.metadata.outcome)),
      new Set(["initiated", "provider_outcome_indeterminate"]),
    );
    assert.equal(
      (await repository.listAuditLogs()).filter(
        (entry) =>
          entry.action === "payment.refund.resolve" &&
          entry.resourceId === pendingRefund.id,
      ).length,
      1,
    );
  });

  it("confirms a COD manual payout once and atomically restocks accepted return items without a Payment row", async () => {
    const { app, clock, repository } = await makeApp();
    const prepared = await prepareInspectedCodReturn(app, clock, repository, {
      acceptedQuantity: 1,
      condition: "resellable",
      resolution: "refund",
    });
    assert.equal(await repository.getPaymentByOrderId(prepared.order.id), null);
    const stockBeforePayout = await repository.getInventory(prepared.orderItem.variantId);
    assert.ok(stockBeforePayout);

    const providerRefund = await prepared.admin.request({
      method: "POST",
      url: `/v1/admin/returns/${prepared.returnId}/refund`,
      publicCsrf: false,
      adminCsrf: true,
      payload: { idempotencyKey: "cod-provider-refund-key-001" },
    });
    assert.equal(providerRefund.statusCode, 409, providerRefund.body);
    assert.equal(providerRefund.json().error.code, "PAYMENT_NOT_REFUNDABLE");
    assert.equal(
      (await repository.getInventory(prepared.orderItem.variantId))?.onHand,
      stockBeforePayout.onHand,
    );

    const payoutPayload = {
      idempotencyKey: "cod-manual-payout-key-0001",
      payoutReference: "UTR-COD-2026-000001",
      note: "UPI payout verified against bank statement",
    };
    const confirmed = await prepared.admin.request({
      method: "POST",
      url: `/v1/admin/returns/${prepared.returnId}/manual-payout`,
      publicCsrf: false,
      adminCsrf: true,
      payload: payoutPayload,
    });
    assert.equal(confirmed.statusCode, 201, confirmed.body);
    assert.equal(confirmed.json().data.replayed, false);
    assert.equal(confirmed.json().data.return.status, "refunded");
    assert.equal(confirmed.json().data.return.refundId, null);
    assert.equal(
      confirmed.json().data.return.manualPayoutReference,
      payoutPayload.payoutReference,
    );
    assert.ok(confirmed.json().data.return.payoutConfirmedAt);
    assert.ok(confirmed.json().data.return.restockedAt);
    assert.equal(
      (await repository.getInventory(prepared.orderItem.variantId))?.onHand,
      stockBeforePayout.onHand + 1,
    );

    const replay = await prepared.admin.request({
      method: "POST",
      url: `/v1/admin/returns/${prepared.returnId}/manual-payout`,
      publicCsrf: false,
      adminCsrf: true,
      payload: payoutPayload,
    });
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal(replay.json().data.replayed, true);
    assert.equal(
      (await repository.getInventory(prepared.orderItem.variantId))?.onHand,
      stockBeforePayout.onHand + 1,
    );
    const conflict = await prepared.admin.request({
      method: "POST",
      url: `/v1/admin/returns/${prepared.returnId}/manual-payout`,
      publicCsrf: false,
      adminCsrf: true,
      payload: {
        ...payoutPayload,
        idempotencyKey: "cod-manual-payout-key-other-01",
      },
    });
    assert.equal(conflict.statusCode, 409, conflict.body);
    assert.equal(conflict.json().error.code, "MANUAL_PAYOUT_CONFLICT");
    assert.equal(
      (await repository.listOutboxMessages()).filter(
        (message) =>
          message.topic === "return.refunded" &&
          message.payload.returnId === prepared.returnId,
      ).length,
      1,
    );
    const payoutAudits = (await repository.listAuditLogs()).filter(
      (entry) =>
        entry.action === "return.manual_payout.confirm" &&
        entry.resourceId === prepared.returnId,
    );
    assert.equal(payoutAudits.length, 1);
    assert.equal(payoutAudits[0]?.metadata.outcome, "confirmed");
    assert.equal(payoutAudits[0]?.metadata.payoutReference, payoutPayload.payoutReference);
  });

  it("closes an all-rejected inspected return and restores delivered eligibility without restocking", async () => {
    const { app, clock, repository } = await makeApp();
    const prepared = await prepareInspectedCodReturn(app, clock, repository, {
      acceptedQuantity: 0,
      condition: "damaged",
      resolution: "reject",
    });
    const stockBeforeClose = await repository.getInventory(prepared.orderItem.variantId);
    assert.ok(stockBeforeClose);
    const closed = await prepared.admin.request({
      method: "POST",
      url: `/v1/admin/returns/${prepared.returnId}/close`,
      publicCsrf: false,
      adminCsrf: true,
      payload: { note: "All submitted units rejected after documented QC" },
    });
    assert.equal(closed.statusCode, 200, closed.body);
    assert.equal(closed.json().data.status, "closed");
    assert.ok(closed.json().data.closedAt);
    assert.equal(
      (await repository.getInventory(prepared.orderItem.variantId))?.onHand,
      stockBeforeClose.onHand,
    );
    assert.equal(
      (await repository.getOrderById(prepared.order.id))?.fulfillmentStatus,
      "delivered",
    );

    const replay = await prepared.admin.request({
      method: "POST",
      url: `/v1/admin/returns/${prepared.returnId}/close`,
      publicCsrf: false,
      adminCsrf: true,
      payload: { note: "Replay must not enqueue another closure" },
    });
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal(
      (await repository.listOutboxMessages()).filter(
        (message) =>
          message.topic === "return.closed" &&
          message.payload.returnId === prepared.returnId,
      ).length,
      1,
    );
    const eligibleAgain = await prepared.customer.request({
      method: "POST",
      url: `/v1/orders/${prepared.order.publicId}/returns`,
      payload: {
        items: [
          {
            orderItemId: prepared.orderItem.id,
            quantity: 1,
            reason: "other",
            note: "A separate documented concern after rejected inspection",
          },
        ],
      },
    });
    assert.equal(eligibleAgain.statusCode, 201, eligibleAgain.body);
    assert.notEqual(eligibleAgain.json().data.returnId, prepared.returnId);
  });

  it("marks a full-restock refund for reconciliation when memory has no committed reservation", async () => {
    const { app, clock, repository } = await makeApp();
    const captured = await prepareCapturedOrder(app, clock);
    const sourceOrder = await repository.getOrderById(captured.order.id);
    const sourcePayment = await repository.getPaymentByOrderId(captured.order.id);
    assert.ok(sourceOrder && sourcePayment);
    const orderId = repository.nextId("orphan_order");
    const orphanOrder = {
      ...structuredClone(sourceOrder),
      id: orderId,
      publicId: "SUN-2026-999998",
      quoteId: repository.nextId("orphan_quote"),
      orderStatus: "confirmed" as const,
      paymentStatus: "captured" as const,
      fulfillmentStatus: "unfulfilled" as const,
      updatedAt: clock.now().toISOString(),
    };
    await repository.saveOrder(orphanOrder);
    const orphanPayment = {
      ...structuredClone(sourcePayment),
      id: repository.nextId("orphan_payment"),
      orderId,
      providerOrderId: "order_ORPHAN0001",
      providerPaymentId: "pay_ORPHAN0001",
      refundedPaise: 0,
      status: "captured" as const,
      updatedAt: clock.now().toISOString(),
    };
    await repository.savePayment(orphanPayment);
    const refund = {
      id: repository.nextId("orphan_refund"),
      paymentId: orphanPayment.id,
      providerRefundId: "rfnd_ORPHAN0001",
      providerIdempotencyKey: "sunaar_rfnd_orphan_0001",
      supersedesRefundId: null,
      status: "created" as const,
      amountPaise: orphanPayment.amountPaise,
      reason: "Full pre-shipment refund with missing reservation",
      restockRequested: true,
      createdAt: clock.now().toISOString(),
      updatedAt: clock.now().toISOString(),
    };
    assert.equal(
      await repository.claimRefund({
        paymentId: orphanPayment.id,
        refund,
        amountPaise: refund.amountPaise,
        expectedRefundedPaise: 0,
        now: clock.now(),
      }),
      "claimed",
    );
    const result = await repository.finalizeRefund({
      payment: {
        ...orphanPayment,
        refundedPaise: orphanPayment.amountPaise,
        status: "refunded",
      },
      refund: { ...refund, status: "processed" },
      providerStatus: "processed",
      order: {
        ...orphanOrder,
        orderStatus: "cancelled",
        paymentStatus: "refunded",
        fulfillmentStatus: "cancelled",
      },
      outbox: null,
      reconciliationOutbox: null,
      webhook: null,
      now: clock.now(),
    });
    assert.equal(result, "reconciliation_required");
    const storedOrder = await repository.getOrderById(orderId);
    assert.equal(storedOrder?.orderStatus, "confirmed");
    assert.equal(storedOrder?.fulfillmentStatus, "unfulfilled");
    assert.equal(storedOrder?.paymentStatus, "refunded");
    assert.equal(
      (await repository.getPaymentById(orphanPayment.id))?.refundedPaise,
      orphanPayment.amountPaise,
    );
    assert.ok(
      (await repository.listOutboxMessages()).some(
        (message) =>
          message.topic === "refund.reconciliation_required" &&
          message.payload.refundId === refund.id,
      ),
    );
  });
});
