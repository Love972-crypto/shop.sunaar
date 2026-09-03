import { expect, test, type Page, type Route } from "@playwright/test";
import type { AdminOutboxMessage, AdminReturn } from "../../apps/admin/lib/admin-api";
import { assertMinimumTouchTargets, assertNoHorizontalOverflow } from "./qa-helpers";

const adminUrl = process.env.PLAYWRIGHT_ADMIN_URL ?? "http://127.0.0.1:3201";

const mockSession = {
  ok: true,
  data: {
    id: "admin_session_day18",
    user: {
      id: "admin_owner_day18",
      email: "owner@sunaar.local",
      displayName: "Sunaar Owner",
      roles: ["owner"],
      permissions: ["returns.read", "returns.manage", "payments.refund", "audit.read", "orders.read"],
      twoFactorEnabled: true,
      active: true,
      lastLoginAt: "2026-08-06T08:00:00.000Z",
      createdAt: "2026-08-01T08:00:00.000Z",
      updatedAt: "2026-08-01T08:00:00.000Z",
    },
    expiresAt: "2026-08-06T16:00:00.000Z",
    idleExpiresAt: "2026-08-06T08:30:00.000Z",
  },
  requestId: "req_day18_session",
};

const mockOrder = {
  id: "order_day18",
  publicId: "SUN-2026-000018",
  sessionId: "session_day18",
  quoteId: "quote_day18",
  customerEmail: "meher@example.test",
  paymentMethod: "cod",
  orderStatus: "completed",
  paymentStatus: "not_required",
  fulfillmentStatus: "return_requested",
  currency: "INR",
  subtotalPaise: 899_000,
  shippingPaise: 0,
  totalPaise: 899_000,
  shippingAddress: {
    fullName: "Meher Sethi",
    phone: "9876543210",
    line1: "18 Atelier Lane",
    line2: null,
    city: "Chandigarh",
    state: "Chandigarh",
    postalCode: "160018",
    country: "IN",
  },
  items: [{
    id: "order_item_day18",
    cartItemId: "cart_item_day18",
    productId: "product_day18",
    productSlug: "noor-zari-straight-suit",
    variantId: "variant_day18",
    sku: "SUN-001-PSUN-M",
    productName: "Noor Zari Straight Suit",
    size: "M",
    colorName: "Midnight Plum",
    image: "/images/products/01-noor-suit.webp",
    unitPricePaise: 899_000,
    quantity: 1,
    lineTotalPaise: 899_000,
  }],
  statusHistory: [],
  createdAt: "2026-08-05T08:00:00.000Z",
  updatedAt: "2026-08-06T08:00:00.000Z",
};

const reverseShipment = {
  id: "shipment_reverse_day18",
  orderId: mockOrder.id,
  provider: "shiprocket",
  providerShipmentId: "SR-REV-18",
  awb: "AWB-RETURN-18",
  courier: "Mock Reverse",
  labelUrl: "https://example.test/return-label.pdf",
  pickupScheduled: true,
  reverse: true,
  status: "in_transit",
  events: [],
  createdAt: "2026-08-06T08:10:00.000Z",
  updatedAt: "2026-08-06T08:10:00.000Z",
};

function returnRecord(status: AdminReturn["status"] = "received"): AdminReturn {
  return {
    id: "return_day18",
    returnNumber: "RT-2026-000000000018",
    orderId: mockOrder.id,
    shipmentId: reverseShipment.id,
    refundId: null,
    manualPayoutReference: null,
    status,
    reason: "fit_issue",
    customerNote: "Sleeve fit differs from the size guide.",
    adminNote: null,
    items: [{
      id: "return_item_day18",
      orderItemId: mockOrder.items[0].id,
      requestedQuantity: 1,
      acceptedQuantity: status === "received" ? 0 : 1,
      reason: "fit_issue",
      customerNote: "Unworn with tags.",
      condition: status === "received" ? "pending" : "resellable",
      resolution: status === "received" ? null : "refund",
      refundAmountPaise: status === "received" ? 0 : 899_000,
      inspectionNote: null,
      createdAt: "2026-08-06T08:00:00.000Z",
      updatedAt: "2026-08-06T08:20:00.000Z",
    }],
    requestedAt: "2026-08-06T08:00:00.000Z",
    approvedAt: "2026-08-06T08:05:00.000Z",
    receivedAt: status === "requested" || status === "approved" ? null : "2026-08-06T08:20:00.000Z",
    inspectedAt: ["inspected", "refund_pending", "refunded", "closed"].includes(status) ? "2026-08-06T08:25:00.000Z" : null,
    restockedAt: status === "refunded" ? "2026-08-06T08:30:00.000Z" : null,
    payoutConfirmedAt: status === "refunded" ? "2026-08-06T08:30:00.000Z" : null,
    closedAt: status === "closed" ? "2026-08-06T08:35:00.000Z" : null,
    createdAt: "2026-08-06T08:00:00.000Z",
    updatedAt: "2026-08-06T08:20:00.000Z",
  };
}

const auditRecord = {
  id: "audit_day18",
  actorId: "admin_owner_day18",
  action: "return.receive",
  resourceType: "return",
  resourceId: "return_day18",
  requestId: "req_day18_audit",
  metadata: { orderId: mockOrder.id, shipmentId: reverseShipment.id },
  createdAt: "2026-08-06T08:20:00.000Z",
};

const outboxRecord: AdminOutboxMessage = {
  id: "outbox_day18",
  topic: "return.received",
  recipient: mockOrder.customerEmail,
  payload: { orderNumber: mockOrder.publicId, returnNumber: "RT-2026-000000000018" },
  status: "sent",
  attempts: 1,
  nextAttemptAt: "2026-08-06T08:20:00.000Z",
  lastError: null,
  createdAt: "2026-08-06T08:20:00.000Z",
  updatedAt: "2026-08-06T08:20:00.000Z",
};

async function mockReadLedgers(page: Page, getReturn: () => AdminReturn, getOutbox: () => AdminOutboxMessage[] = () => [outboxRecord]) {
  await page.route("**/v1/admin/auth/session", (route) => route.fulfill({ json: mockSession }));
  await page.route("**/v1/admin/returns", (route) => route.fulfill({ json: { ok: true, data: [getReturn()] } }));
  await page.route("**/v1/admin/orders", (route) => route.fulfill({ json: { ok: true, data: [mockOrder] } }));
  await page.route(`**/v1/admin/orders/${mockOrder.id}`, (route) => route.fulfill({
    json: { ok: true, data: { order: mockOrder, payment: null, shipment: null, reverseShipment } },
  }));
  await page.route("**/v1/admin/audit", (route) => route.fulfill({ json: { ok: true, data: [auditRecord] } }));
  await page.route("**/v1/admin/outbox", (route) => route.fulfill({ json: { ok: true, data: getOutbox() } }));
}

async function openReturns(page: Page) {
  await page.goto(adminUrl);
  await page.getByRole("button", { name: "Open Returns" }).first().click();
  await expect(page.getByRole("heading", { name: "Inspect with care. Resolve with proof." })).toBeVisible();
}

function csrfWrite(route: Route, writes: string[], name: string) {
  expect(route.request().headers()["x-sunaar-admin-csrf"]).toBe("day18-csrf");
  writes.push(name);
}

test.describe("Day 18 admin returns, notifications and audit", () => {
  test("renders item QC and all four authoritative ledgers on every device", async ({ page }) => {
    const current = returnRecord();
    await mockReadLedgers(page, () => current);
    await openReturns(page);
    await expect(page.getByRole("region", { name: "Return item quality control" })).toContainText("Noor Zari Straight Suit");
    await expect(page.getByLabel("Accepted quantity for Noor Zari Straight Suit")).toHaveValue("1");
    await page.getByRole("button", { name: "Audit trail" }).click();
    await expect(page.getByRole("region", { name: "Immutable admin audit trail" })).toContainText("return.receive");
    await page.getByRole("button", { name: "Notifications" }).click();
    await expect(page.getByRole("region", { name: "Durable notification outbox" })).toContainText("return.received");
    await assertMinimumTouchTargets(page);
    await assertNoHorizontalOverflow(page);
  });

  test("runs approve, receive, item QC and manual COD payout through CSRF-protected writes", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run shared return mutations once");
    await context.addCookies([{ name: "sunaar_admin_csrf", value: "day18-csrf", domain: "127.0.0.1", path: "/" }]);
    let current = returnRecord("requested");
    const writes: string[] = [];
    await mockReadLedgers(page, () => current);
    await page.route(`**/v1/admin/returns/${current.id}/approve`, (route) => {
      csrfWrite(route, writes, "approve");
      current = { ...current, status: "approved", approvedAt: "2026-08-06T08:05:00.000Z" };
      return route.fulfill({ json: { ok: true, data: { return: current, shipment: reverseShipment } } });
    });
    await page.route(`**/v1/admin/returns/${current.id}/receive`, (route) => {
      csrfWrite(route, writes, "receive");
      current = { ...returnRecord("received"), approvedAt: current.approvedAt };
      return route.fulfill({ json: { ok: true, data: current } });
    });
    await page.route(`**/v1/admin/returns/${current.id}/inspect`, async (route) => {
      csrfWrite(route, writes, "inspect");
      const payload = route.request().postDataJSON() as { items: Array<{ acceptedQuantity: number; condition: string; resolution: string }> };
      expect(payload.items[0]).toMatchObject({ acceptedQuantity: 1, condition: "resellable", resolution: "refund" });
      current = returnRecord("inspected");
      return route.fulfill({ json: { ok: true, data: current } });
    });
    await page.route(`**/v1/admin/returns/${current.id}/manual-payout`, async (route) => {
      csrfWrite(route, writes, "payout");
      const payload = route.request().postDataJSON() as { idempotencyKey: string; payoutReference: string };
      expect(payload.idempotencyKey.length).toBeGreaterThanOrEqual(16);
      expect(payload.payoutReference).toBe("UTR-COD-2026-000018");
      current = { ...returnRecord("refunded"), manualPayoutReference: payload.payoutReference };
      return route.fulfill({ json: { ok: true, data: { return: current, amountPaise: 899_000, replayed: false } } });
    });

    await openReturns(page);
    await page.getByRole("button", { name: "Approve return" }).click();
    await page.getByRole("button", { name: "Yes, commit" }).click();
    await expect(page.getByRole("button", { name: "Receive at atelier" })).toBeVisible();
    await page.getByRole("button", { name: "Receive at atelier" }).click();
    await page.getByRole("button", { name: "Yes, commit" }).click();
    await expect(page.getByLabel("Accepted quantity for Noor Zari Straight Suit")).toHaveValue("1");
    await page.getByRole("button", { name: "Commit item QC" }).click();
    await page.getByRole("button", { name: "Yes, commit" }).click();
    await page.getByPlaceholder("UTR-COD-2026-000001").fill("UTR-COD-2026-000018");
    await page.getByRole("button", { name: "Confirm manual COD payout" }).click();
    await page.getByRole("button", { name: "Yes, commit" }).click();
    await expect(page.getByRole("status")).toContainText("manual COD payout completed");
    await expect(page.getByRole("region", { name: "Return evidence summary" })).toContainText("UTR-COD-2026-000018");
    expect(writes).toEqual(["approve", "receive", "inspect", "payout"]);
  });

  test("closes an all-rejected QC result and safely retries a dead notification", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run shared recovery mutations once");
    await context.addCookies([{ name: "sunaar_admin_csrf", value: "day18-csrf", domain: "127.0.0.1", path: "/" }]);
    let current: AdminReturn = {
      ...returnRecord("inspected"),
      items: [{ ...returnRecord("inspected").items[0], acceptedQuantity: 0, condition: "damaged", resolution: "reject", refundAmountPaise: 0 }],
    };
    let messages: AdminOutboxMessage[] = [{ ...outboxRecord, status: "dead_letter", attempts: 5, lastError: "SMTP unavailable" }];
    const writes: string[] = [];
    await mockReadLedgers(page, () => current, () => messages);
    await page.route(`**/v1/admin/returns/${current.id}/close`, (route) => {
      csrfWrite(route, writes, "close");
      current = { ...current, status: "closed", closedAt: "2026-08-06T08:35:00.000Z" };
      return route.fulfill({ json: { ok: true, data: current } });
    });
    await page.route(`**/v1/admin/outbox/${outboxRecord.id}/retry`, (route) => {
      csrfWrite(route, writes, "retry");
      messages = [{ ...messages[0], status: "pending", attempts: 0, lastError: null }];
      return route.fulfill({ json: { ok: true, data: messages[0] } });
    });

    await openReturns(page);
    await page.getByRole("button", { name: "Close rejected return" }).click();
    await page.getByRole("button", { name: "Yes, commit" }).click();
    await expect(page.getByText("closed", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "Notifications" }).click();
    await page.getByRole("button", { name: "Retry notification" }).click();
    await expect(page.getByRole("status")).toContainText("returned to the durable delivery queue");
    expect(writes).toEqual(["close", "retry"]);
  });
});
