import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { products } from "../../lib/catalog";
import { assertMinimumTouchTargets, assertNoHorizontalOverflow, waitForStoreHydration } from "./qa-helpers";

const storefrontUrl = process.env.PLAYWRIGHT_STOREFRONT_URL ?? "http://127.0.0.1:3200";
const adminUrl = process.env.PLAYWRIGHT_ADMIN_URL ?? "http://127.0.0.1:3201";
const ownerPassword = process.env.PLAYWRIGHT_ADMIN_PASSWORD ?? "Day10Browser!123";
const totpSecret = "JBSWY3DPEHPK3PXP";
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const noor = products.find((product) => product.id === "sun-012")!;

function decodeBase32(input: string): Buffer {
  let bits = "";
  for (const character of input.toUpperCase().replace(/=+$/u, "")) {
    bits += alphabet.indexOf(character).toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let offset = 0; offset + 8 <= bits.length; offset += 8) {
    bytes.push(Number.parseInt(bits.slice(offset, offset + 8), 2));
  }
  return Buffer.from(bytes);
}

function currentTotp(): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac("sha1", decodeBase32(totpSecret)).update(message).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const value =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);
  return (value % 1_000_000).toString().padStart(6, "0");
}

async function login(page: Page) {
  await page.goto(adminUrl);
  await page.getByLabel("Password").fill(ownerPassword);
  await page.getByRole("button", { name: "Continue securely" }).click();
  await page.getByLabel("6-digit code").fill(currentTotp());
  await page.getByRole("button", { name: "Open console" }).click();
  await expect(page.getByRole("heading", { name: "Every promise, in view." })).toBeVisible();
}

async function createCustomerOrder(page: Page): Promise<string> {
  await page.goto(`${storefrontUrl}/shop`);
  await waitForStoreHydration(page);
  await page.getByRole("button", { name: `Quick add ${noor.name} to demo Bag` }).click();
  const chooser = page.getByRole("group", {
    name: `Choose a jewellery option for ${noor.name}`,
  });
  await chooser.getByRole("button", { name: "18", exact: true }).click();
  await chooser.getByRole("button", {
    name: "Add 18 to demo Bag",
    exact: true,
  }).click();
  await page.goto(`${storefrontUrl}/checkout`);
  await waitForStoreHydration(page);
  await page.getByLabel("Email address").fill("day17-orders@example.test");
  await page.getByLabel("First name").fill("Aira");
  await page.getByLabel("Last name").fill("Atelier");
  await page.getByLabel("Phone number").fill("9876543210");
  await page.getByLabel("Street address").fill("17 Fulfilment Avenue");
  await page.getByLabel("City").fill("Chandigarh");
  await page.getByLabel("State").fill("Chandigarh");
  await page.getByLabel("PIN code").fill("160017");
  await page.getByRole("checkbox", { name: /local technical test order/iu }).check();
  await page.getByRole("button", { name: "Review server total" }).click();
  await page.getByRole("button", { name: "Confirm reviewed order" }).click();
  await expect(page).toHaveURL(/\/order\/success\?order=SUN-\d{4}-\d{6,12}$/u);
  return new URL(page.url()).searchParams.get("order")!;
}

const mockSession = {
  ok: true,
  data: {
    id: "admin_session_day17",
    user: {
      id: "admin_owner_day17",
      email: "owner@sunaar.local",
      displayName: "Sunaar Owner",
      roles: ["owner"],
      permissions: ["orders.read", "shipments.read", "shipments.manage", "payments.read"],
      twoFactorEnabled: true,
      active: true,
      lastLoginAt: "2026-08-05T08:00:00.000Z",
      createdAt: "2026-08-01T08:00:00.000Z",
      updatedAt: "2026-08-01T08:00:00.000Z",
    },
    expiresAt: "2026-08-05T16:00:00.000Z",
    idleExpiresAt: "2026-08-05T08:30:00.000Z",
  },
  requestId: "req_day17_session",
};

const mockOrder = {
  id: "order_day17",
  publicId: "SUN-2026-000017",
  sessionId: "session_day17",
  quoteId: "quote_day17",
  customerEmail: "aira@example.test",
  paymentMethod: "cod",
  orderStatus: "confirmed",
  paymentStatus: "not_required",
  fulfillmentStatus: "unfulfilled",
  currency: "INR",
  subtotalPaise: 899_000,
  shippingPaise: 0,
  totalPaise: 899_000,
  shippingAddress: {
    fullName: "Aira Atelier",
    phone: "9876543210",
    line1: "17 Fulfilment Avenue",
    line2: null,
    city: "Chandigarh",
    state: "Chandigarh",
    postalCode: "160017",
    country: "IN",
  },
  items: [{
    id: "order_item_day17",
    cartItemId: "cart_item_day17",
    productId: "product_day17",
    productSlug: "noor-zari-straight-suit",
    variantId: "variant_day17",
    sku: "SUN-001-PSUN-M",
    productName: "Noor Zari Straight Suit",
    size: "M",
    colorName: "Midnight Plum",
    image: "/images/products/01-noor-suit.webp",
    unitPricePaise: 899_000,
    quantity: 1,
    lineTotalPaise: 899_000,
  }],
  statusHistory: [{
    id: "order_event_day17",
    orderStatus: "confirmed",
    paymentStatus: "not_required",
    fulfillmentStatus: "unfulfilled",
    note: "COD order confirmed",
    createdAt: "2026-08-05T09:00:00.000Z",
  }],
  createdAt: "2026-08-05T09:00:00.000Z",
  updatedAt: "2026-08-05T09:00:00.000Z",
};

const mockShipment = {
  id: "shipment_day17",
  orderId: "order_day17",
  provider: "shiprocket",
  providerShipmentId: "mock_shipment_day17",
  awb: "AWB-DAY17-001",
  courier: "Sunaar Mock Express",
  labelUrl: "https://mock-shiprocket.test/labels/day17.pdf",
  pickupScheduled: false,
  reverse: false,
  status: "created",
  events: [] as Array<{ id: string; status: string; location: string | null; message: string; occurredAt: string }>,
  createdAt: "2026-08-05T09:05:00.000Z",
  updatedAt: "2026-08-05T09:05:00.000Z",
};

test.describe.serial("Day 17 admin orders and fulfilment", () => {
  test("renders authoritative order, payment and delivery snapshots on every device", async ({ page }) => {
    await page.route("**/v1/admin/auth/session", (route) => route.fulfill({ json: mockSession }));
    await page.route("**/v1/admin/orders", (route) => route.fulfill({ json: { ok: true, data: [mockOrder], requestId: "req_day17_list" } }));
    await page.route("**/v1/admin/orders/order_day17", (route) => route.fulfill({
      json: { ok: true, data: { order: mockOrder, payment: null, shipment: null, reverseShipment: null }, requestId: "req_day17_detail" },
    }));
    await page.goto(adminUrl);
    await page.getByRole("button", { name: "Open Orders" }).first().click();
    await expect(page.getByRole("heading", { name: "From promise to doorstep." })).toBeVisible();
    await expect(page.getByText("1 RESULTS")).toBeVisible();
    await expect(page.getByText("SUN-2026-000017").first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Delivery address" })).toContainText("17 Fulfilment Avenue");
    await expect(page.getByRole("region", { name: "Payment record" })).toContainText("COD");
    await assertMinimumTouchTargets(page);
    await assertNoHorizontalOverflow(page);
  });

  test("runs explicit CSRF-protected shipment, pickup and tracking operations", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run shared fulfilment mutations once");
    await context.addCookies([{ name: "sunaar_admin_csrf", value: "day17-mock-csrf", url: adminUrl }]);
    let order = structuredClone(mockOrder);
    let shipment: typeof mockShipment | null = null;
    const writes: string[] = [];

    await page.route("**/v1/admin/auth/session", (route) => route.fulfill({ json: mockSession }));
    await page.route("**/v1/admin/orders**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === "GET" && path === "/v1/admin/orders") {
        return route.fulfill({ json: { ok: true, data: [order], requestId: "req_day17_list" } });
      }
      if (request.method() === "GET" && path === "/v1/admin/orders/order_day17") {
        return route.fulfill({ json: { ok: true, data: { order, payment: null, shipment, reverseShipment: null }, requestId: "req_day17_detail" } });
      }
      if (request.method() === "POST" && path.endsWith("/shipment")) {
        expect(request.headers()["x-sunaar-admin-csrf"]).toBeTruthy();
        writes.push("shipment");
        shipment = structuredClone(mockShipment);
        order = { ...order, orderStatus: "processing", fulfillmentStatus: "picking", updatedAt: "2026-08-05T09:05:00.000Z" };
        return route.fulfill({ status: 201, json: { ok: true, data: shipment, requestId: "req_day17_create" } });
      }
      return route.abort();
    });
    await page.route("**/v1/admin/shipments/**", async (route) => {
      const request = route.request();
      expect(request.headers()["x-sunaar-admin-csrf"]).toBeTruthy();
      if (!shipment) return route.abort();
      if (request.url().endsWith("/pickup")) {
        writes.push("pickup");
        shipment = { ...shipment, pickupScheduled: true, status: "pickup_scheduled" };
      } else {
        writes.push("tracking");
        shipment = {
          ...shipment,
          status: "in_transit",
          events: [{ id: "event_day17", status: "in_transit", location: "Chandigarh", message: "Parcel departed", occurredAt: "2026-08-05T10:00:00.000Z" }],
        };
        order = { ...order, fulfillmentStatus: "shipped", updatedAt: "2026-08-05T10:00:00.000Z" };
      }
      return route.fulfill({ json: { ok: true, data: shipment, requestId: "req_day17_shipment" } });
    });

    await page.goto(adminUrl);
    await page.getByRole("button", { name: "Open Orders" }).first().click();
    await page.getByRole("button", { name: "Create outbound shipment" }).click();
    await page.getByRole("group", { name: "Confirm create operation" }).getByRole("button", { name: "Yes, continue" }).click();
    await expect(page.getByRole("status")).toContainText("Outbound shipment created");
    await expect(page.getByText("AWB-DAY17-001")).toBeVisible();

    await page.getByRole("button", { name: "Schedule pickup" }).click();
    await page.getByRole("group", { name: "Confirm pickup operation" }).getByRole("button", { name: "Yes, continue" }).click();
    await expect(page.getByRole("status")).toContainText("Pickup scheduled");
    await expect(page.getByText("Scheduled", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Refresh tracking" }).click();
    await expect(page.getByRole("status")).toContainText("Tracking refreshed");
    await expect(page.getByRole("region", { name: "Order operations" }).getByText("shipped", { exact: true })).toBeVisible();
    expect(writes).toEqual(["shipment", "pickup", "tracking"]);
  });

  test("shows a real customer COD order in the admin ledger without changing its snapshot", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "chrome-1440x900", "Run real cross-app order proof once");
    await context.clearCookies();
    const orderNumber = await createCustomerOrder(page);
    await login(page);
    await page.getByRole("button", { name: "Open Orders" }).first().click();
    await page.getByLabel("Find an order").fill(orderNumber);
    await expect(page.getByText("1 RESULTS")).toBeVisible();
    // Filtering auto-selects the only matching order. Avoid clicking the already-active
    // row because React's detail refresh can keep Playwright's click-stability wait open
    // even though the authoritative detail is already rendered.
    await expect(
      page.getByRole("button", { name: `Open order ${orderNumber} for Aira Atelier` }),
    ).toBeVisible();
    await expect(page.getByRole("region", { name: "Delivery address" })).toContainText("17 Fulfilment Avenue");
    await expect(page.getByRole("region", { name: "Order line items" })).toContainText("Noor Zari Straight Suit");
    await expect(page.getByRole("region", { name: "Payment record" })).toContainText("not required");
  });
});
