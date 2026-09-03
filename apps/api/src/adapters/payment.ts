import type { AppConfig } from "../config.js";
import { DomainError } from "../domain.js";
import { hashRequest, hmacSha256, safeEqualHex } from "../security.js";

export const razorpayRefundIdempotencyKey = (paymentId: string, customerKey: string): string =>
  `sunaar_refund_${hashRequest({ paymentId, customerKey }).slice(0, 40)}`;

export type ProviderPaymentOrder = {
  id: string;
  amountPaise: number;
  currency: "INR";
  receipt: string;
};

export type ProviderRefund = {
  id: string;
  paymentId: string;
  amountPaise: number;
  status: "processed" | "pending" | "failed";
};

export interface PaymentProvider {
  readonly name: "razorpay";
  readonly publicKeyId: string;
  createOrder(input: {
    amountPaise: number;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<ProviderPaymentOrder>;
  refund(input: {
    paymentId: string;
    amountPaise: number;
    reason: string;
    idempotencyKey: string;
  }): Promise<ProviderRefund>;
  resolveRefund(input: {
    paymentId: string;
    amountPaise: number;
    reason: string;
    providerIdempotencyKey: string;
    providerRefundId: string | null;
  }): Promise<ProviderRefund>;
}

export class MockRazorpayProvider implements PaymentProvider {
  readonly name = "razorpay" as const;
  readonly publicKeyId: string;
  private orderSequence = 0;
  private refundSequence = 0;
  private readonly ordersByReceipt = new Map<
    string,
    { order: ProviderPaymentOrder; amountPaise: number }
  >();
  private readonly refundsByKey = new Map<
    string,
    { refund: ProviderRefund; paymentId: string; amountPaise: number; reason: string }
  >();

  constructor(publicKeyId = "rzp_test_sunaar") {
    this.publicKeyId = publicKeyId;
  }

  async createOrder(input: {
    amountPaise: number;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<ProviderPaymentOrder> {
    const existing = this.ordersByReceipt.get(input.receipt);
    if (existing) {
      if (existing.amountPaise !== input.amountPaise) {
        throw new DomainError(409, "PAYMENT_IDEMPOTENCY_CONFLICT", "Receipt was reused with a different amount");
      }
      return { ...existing.order };
    }
    this.orderSequence += 1;
    const order: ProviderPaymentOrder = {
      id: `order_MOCK${this.orderSequence.toString().padStart(8, "0")}`,
      amountPaise: input.amountPaise,
      currency: "INR",
      receipt: input.receipt,
    };
    this.ordersByReceipt.set(input.receipt, { order, amountPaise: input.amountPaise });
    return { ...order };
  }

  async refund(input: {
    paymentId: string;
    amountPaise: number;
    reason: string;
    idempotencyKey: string;
  }): Promise<ProviderRefund> {
    const providerKey = razorpayRefundIdempotencyKey(input.paymentId, input.idempotencyKey);
    return this.refundWithProviderKey({ ...input, providerKey });
  }

  async resolveRefund(input: {
    paymentId: string;
    amountPaise: number;
    reason: string;
    providerIdempotencyKey: string;
    providerRefundId: string | null;
  }): Promise<ProviderRefund> {
    const existing = [...this.refundsByKey.values()].find(
      (entry) =>
        entry.refund.id === input.providerRefundId ||
        this.refundsByKey.get(input.providerIdempotencyKey) === entry,
    );
    if (existing) {
      if (
        existing.paymentId !== input.paymentId ||
        existing.amountPaise !== input.amountPaise ||
        existing.reason !== input.reason
      ) {
        throw new DomainError(409, "REFUND_IDEMPOTENCY_CONFLICT", "Refund resolution data changed");
      }
      return { ...existing.refund };
    }
    return this.refundWithProviderKey({ ...input, providerKey: input.providerIdempotencyKey });
  }

  private async refundWithProviderKey(input: {
    paymentId: string;
    amountPaise: number;
    reason: string;
    providerKey: string;
  }): Promise<ProviderRefund> {
    const existing = this.refundsByKey.get(input.providerKey);
    if (existing) {
      if (
        existing.paymentId !== input.paymentId ||
        existing.amountPaise !== input.amountPaise ||
        existing.reason !== input.reason
      ) {
        throw new DomainError(409, "REFUND_IDEMPOTENCY_CONFLICT", "Refund key was reused with different data");
      }
      return { ...existing.refund };
    }
    this.refundSequence += 1;
    const refund: ProviderRefund = {
      id: `rfnd_MOCK${this.refundSequence.toString().padStart(8, "0")}`,
      paymentId: input.paymentId,
      amountPaise: input.amountPaise,
      status: "processed",
    };
    this.refundsByKey.set(input.providerKey, {
      refund,
      paymentId: input.paymentId,
      amountPaise: input.amountPaise,
      reason: input.reason,
    });
    return { ...refund };
  }
}

export class RazorpayHttpProvider implements PaymentProvider {
  readonly name = "razorpay" as const;
  readonly publicKeyId: string;

  constructor(
    private readonly keyId: string,
    private readonly keySecret: string,
    private readonly request: typeof fetch = fetch,
  ) {
    this.publicKeyId = keyId;
  }

  private async call(path: string, init: RequestInit): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.request(`https://api.razorpay.com/v1${path}`, {
        ...init,
        signal: init.signal ?? AbortSignal.timeout(10_000),
        headers: {
          authorization: `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString("base64")}`,
          "content-type": "application/json",
          ...(init.headers ?? {}),
        },
      });
    } catch (error) {
      throw new DomainError(502, "PAYMENT_PROVIDER_UNAVAILABLE", "Razorpay request did not complete", {
        cause: error instanceof Error ? error.name : "unknown",
      });
    }
    let decoded: unknown;
    try {
      decoded = await response.json();
    } catch {
      throw new DomainError(
        502,
        "PAYMENT_PROVIDER_INVALID_RESPONSE",
        "Razorpay returned a non-JSON response",
        { providerStatus: response.status },
      );
    }
    if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
      throw new DomainError(
        502,
        "PAYMENT_PROVIDER_INVALID_RESPONSE",
        "Razorpay returned an invalid response body",
        { providerStatus: response.status },
      );
    }
    const payload = decoded as Record<string, unknown>;
    if (!response.ok) {
      throw new DomainError(502, "PAYMENT_PROVIDER_ERROR", "Razorpay request failed", {
        providerStatus: response.status,
        providerCode:
          typeof payload.error === "object" && payload.error
            ? (payload.error as Record<string, unknown>).code
            : null,
      });
    }
    return payload;
  }

  async createOrder(input: {
    amountPaise: number;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<ProviderPaymentOrder> {
    const present = (payload: Record<string, unknown>): ProviderPaymentOrder => {
      const id = typeof payload.id === "string" ? payload.id : "";
      const receipt = typeof payload.receipt === "string" ? payload.receipt : "";
      const currency = payload.currency;
      const amountPaise = Number(payload.amount);
      if (
        !/^order_[A-Za-z0-9]+$/u.test(id) ||
        receipt !== input.receipt ||
        currency !== "INR" ||
        amountPaise !== input.amountPaise
      ) {
        throw new DomainError(502, "PAYMENT_PROVIDER_MISMATCH", "Razorpay returned invalid order data");
      }
      return { id, amountPaise, currency: "INR", receipt };
    };
    try {
      return present(
        await this.call("/orders", {
          method: "POST",
          body: JSON.stringify({
            amount: input.amountPaise,
            currency: "INR",
            receipt: input.receipt,
            notes: input.notes,
          }),
        }),
      );
    } catch (createError) {
      try {
        const recovered = await this.call(
          `/orders?receipt=${encodeURIComponent(input.receipt)}&count=1`,
          { method: "GET" },
        );
        const items = Array.isArray(recovered.items) ? recovered.items : [];
        const match = items.find(
          (item): item is Record<string, unknown> =>
            typeof item === "object" && item !== null && item.receipt === input.receipt,
        );
        if (match) return present(match);
      } catch {
        // The original create error is the authoritative failure if recovery also fails.
      }
      throw createError;
    }
  }

  async refund(input: {
    paymentId: string;
    amountPaise: number;
    reason: string;
    idempotencyKey: string;
  }): Promise<ProviderRefund> {
    const providerKey = razorpayRefundIdempotencyKey(input.paymentId, input.idempotencyKey);
    return this.createOrReplayRefund({ ...input, providerIdempotencyKey: providerKey });
  }

  async resolveRefund(input: {
    paymentId: string;
    amountPaise: number;
    reason: string;
    providerIdempotencyKey: string;
    providerRefundId: string | null;
  }): Promise<ProviderRefund> {
    if (!/^sunaar_refund_[a-f0-9]{40}$/u.test(input.providerIdempotencyKey)) {
      throw new DomainError(409, "REFUND_RESOLUTION_KEY_INVALID", "Stored refund resolution key is invalid");
    }
    const refund = input.providerRefundId
      ? this.parseRefund(
          await this.call(`/refunds/${encodeURIComponent(input.providerRefundId)}`, {
            method: "GET",
          }),
        )
      : await this.createOrReplayRefund(input);
    if (refund.paymentId !== input.paymentId || refund.amountPaise !== input.amountPaise) {
      throw new DomainError(502, "REFUND_PROVIDER_MISMATCH", "Resolved refund data does not match its claim");
    }
    return refund;
  }

  private async createOrReplayRefund(input: {
    paymentId: string;
    amountPaise: number;
    reason: string;
    providerIdempotencyKey: string;
  }): Promise<ProviderRefund> {
    const payload = await this.call(`/payments/${encodeURIComponent(input.paymentId)}/refund`, {
      method: "POST",
      headers: { "X-Refund-Idempotency": input.providerIdempotencyKey },
      body: JSON.stringify({ amount: input.amountPaise, notes: { reason: input.reason } }),
    });
    return this.parseRefund(payload);
  }

  private parseRefund(payload: Record<string, unknown>): ProviderRefund {
    const id = typeof payload.id === "string" ? payload.id : "";
    const paymentId = typeof payload.payment_id === "string" ? payload.payment_id : "";
    const amountPaise = Number(payload.amount);
    const status = payload.status;
    if (
      !/^rfnd_[A-Za-z0-9]+$/u.test(id) ||
      !paymentId ||
      !Number.isInteger(amountPaise) ||
      (status !== "processed" && status !== "pending" && status !== "failed")
    ) {
      throw new DomainError(502, "REFUND_PROVIDER_MISMATCH", "Razorpay returned invalid refund data");
    }
    return {
      id,
      paymentId,
      amountPaise,
      status,
    };
  }
}

export const createPaymentProvider = (config: AppConfig): PaymentProvider =>
  config.paymentDriver === "mock"
    ? new MockRazorpayProvider(config.razorpayKeyId)
    : new RazorpayHttpProvider(config.razorpayKeyId, config.razorpayKeySecret);

export const verifyRazorpayCheckoutSignature = (input: {
  providerOrderId: string;
  providerPaymentId: string;
  signature: string;
  keySecret: string;
}): boolean => {
  const expected = hmacSha256(
    input.keySecret,
    `${input.providerOrderId}|${input.providerPaymentId}`,
  );
  return safeEqualHex(expected, input.signature);
};

export const verifyRazorpayWebhookSignature = (
  rawBody: Buffer,
  signature: string,
  webhookSecret: string,
): boolean => safeEqualHex(hmacSha256(webhookSecret, rawBody), signature);
