import { z } from "zod";
import { IsoDateTimeSchema, MoneyPaiseSchema } from "./primitives.js";

/**
 * Parsing a webhook does not authenticate it. Handlers must verify the HMAC over
 * the raw request bytes before parsing and applying any state transition.
 */
export const RazorpayWebhookHeadersSchema = z.strictObject({
  signature: z.string().regex(/^[a-fA-F0-9]{64}$/),
  eventId: z.string().min(1).max(200).optional(),
});

export const RazorpayWebhookEventTypeSchema = z.enum([
  "payment.authorized",
  "payment.captured",
  "payment.failed",
  "order.paid",
  "refund.processed",
  "refund.failed",
]);

export const RazorpayPaymentEntitySchema = z
  .object({
    id: z.string().regex(/^pay_[A-Za-z0-9]+$/).max(100),
    entity: z.literal("payment"),
    amount: MoneyPaiseSchema,
    currency: z.literal("INR"),
    status: z.enum(["created", "authorized", "captured", "refunded", "failed"]),
    order_id: z.string().regex(/^order_[A-Za-z0-9]+$/).max(100).nullable(),
    error_code: z.string().max(200).nullable().optional(),
    error_description: z.string().max(1000).nullable().optional(),
  })
  .passthrough();

export const RazorpayOrderEntitySchema = z
  .object({
    id: z.string().regex(/^order_[A-Za-z0-9]+$/).max(100),
    entity: z.literal("order"),
    amount: MoneyPaiseSchema,
    amount_paid: MoneyPaiseSchema,
    amount_due: MoneyPaiseSchema,
    currency: z.literal("INR"),
    status: z.enum(["created", "attempted", "paid"]),
    receipt: z.string().max(120).nullable(),
  })
  .passthrough();

export const RazorpayRefundEntitySchema = z
  .object({
    id: z.string().regex(/^rfnd_[A-Za-z0-9]+$/).max(100),
    entity: z.literal("refund"),
    amount: MoneyPaiseSchema,
    currency: z.literal("INR"),
    payment_id: z.string().regex(/^pay_[A-Za-z0-9]+$/).max(100),
    status: z.enum(["pending", "processed", "failed"]),
  })
  .passthrough();

const RazorpayEntityEnvelopeSchema = <T extends z.ZodType>(entity: T) =>
  z.object({ entity }).passthrough();

export const RazorpayWebhookSchema = z
  .object({
    entity: z.literal("event"),
    account_id: z.string().min(1).max(100),
    event: RazorpayWebhookEventTypeSchema,
    contains: z.array(z.enum(["payment", "order", "refund"])).min(1).max(3),
    payload: z
      .object({
        payment: RazorpayEntityEnvelopeSchema(RazorpayPaymentEntitySchema).optional(),
        order: RazorpayEntityEnvelopeSchema(RazorpayOrderEntitySchema).optional(),
        refund: RazorpayEntityEnvelopeSchema(RazorpayRefundEntitySchema).optional(),
      })
      .passthrough(),
    created_at: z.number().int().positive(),
  })
  .passthrough()
  .superRefine((value, context) => {
    const requiredEntity = value.event.split(".")[0];
    if (requiredEntity && !(requiredEntity in value.payload)) {
      context.addIssue({
        code: "custom",
        path: ["payload", requiredEntity],
        message: "Webhook payload is missing its primary entity",
      });
    }
  });

export const ShiprocketWebhookHeadersSchema = z
  .strictObject({
    token: z.string().min(16).max(512).optional(),
    eventId: z.string().min(1).max(200).optional(),
  })
  .refine((value) => value.token !== undefined, "Configured webhook token is required");

const ProviderNumericIdSchema = z.union([
  z.number().int().nonnegative(),
  z.string().regex(/^[0-9]+$/).max(30),
]);

export const ShiprocketTrackingScanSchema = z
  .object({
    date: IsoDateTimeSchema,
    activity: z.string().min(1).max(500),
    location: z.string().max(300).optional(),
    status: z.string().min(1).max(160).optional(),
  })
  .passthrough();

export const ShiprocketWebhookSchema = z
  .object({
    awb: z.string().min(3).max(100),
    courier_name: z.string().min(1).max(160).optional(),
    current_status: z.string().min(1).max(160),
    shipment_status: z.string().min(1).max(160).optional(),
    shipment_status_id: ProviderNumericIdSchema.optional(),
    order_id: z.union([z.string().min(1).max(160), z.number().int().nonnegative()]),
    shipment_id: ProviderNumericIdSchema,
    current_timestamp: IsoDateTimeSchema.optional(),
    etd: z.string().max(100).nullable().optional(),
    scans: z.array(ShiprocketTrackingScanSchema).max(1000).optional(),
  })
  .passthrough();

export type RazorpayWebhookEventType = z.infer<
  typeof RazorpayWebhookEventTypeSchema
>;
export type RazorpayWebhook = z.infer<typeof RazorpayWebhookSchema>;
export type ShiprocketWebhook = z.infer<typeof ShiprocketWebhookSchema>;
