import { z } from "zod";
import {
  EmailSchema,
  EntityIdSchema,
  IndiaPhoneSchema,
  IsoDateTimeSchema,
  MoneyPaiseSchema,
  OrderNumberSchema,
  SkuSchema,
} from "./primitives.js";

export const NotificationChannelSchema = z.enum(["email", "sms", "in_app"]);
export const NotificationDeliveryStatusSchema = z.enum([
  "pending",
  "processing",
  "sent",
  "failed",
  "dead_letter",
]);

export const NotificationRecipientSchema = z
  .strictObject({
    email: EmailSchema.optional(),
    phone: IndiaPhoneSchema.optional(),
    adminUserId: EntityIdSchema.optional(),
  })
  .refine(
    (value) =>
      value.email !== undefined ||
      value.phone !== undefined ||
      value.adminUserId !== undefined,
    "At least one recipient identifier is required",
  );

const OrderEventBaseSchema = z.strictObject({
  orderId: EntityIdSchema,
  orderNumber: OrderNumberSchema,
  customerName: z.string().min(1).max(100),
});

export const NotificationPayloadSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("order.confirmed"),
    data: OrderEventBaseSchema.extend({
      totalPaise: MoneyPaiseSchema,
      paymentMethod: z.enum(["razorpay", "cod"]),
    }),
  }),
  z.strictObject({
    type: z.literal("payment.failed"),
    data: OrderEventBaseSchema.extend({
      retryUrl: z.string().url().max(2048),
    }),
  }),
  z.strictObject({
    type: z.literal("order.shipped"),
    data: OrderEventBaseSchema.extend({
      awb: z.string().min(3).max(100),
      courierName: z.string().min(1).max(160),
      trackingUrl: z.string().url().max(2048),
    }),
  }),
  z.strictObject({
    type: z.literal("order.delivered"),
    data: OrderEventBaseSchema,
  }),
  z.strictObject({
    type: z.literal("order.cancelled"),
    data: OrderEventBaseSchema.extend({
      reason: z.string().min(1).max(500),
    }),
  }),
  z.strictObject({
    type: z.literal("refund.processed"),
    data: OrderEventBaseSchema.extend({
      refundAmountPaise: MoneyPaiseSchema,
    }),
  }),
  z.strictObject({
    type: z.literal("return.received"),
    data: OrderEventBaseSchema,
  }),
  z.strictObject({
    type: z.literal("inventory.low"),
    data: z.strictObject({
      variantId: EntityIdSchema,
      sku: SkuSchema,
      productName: z.string().min(1).max(160),
      availableQuantity: z.number().int().nonnegative(),
      reorderPoint: z.number().int().nonnegative(),
    }),
  }),
]);

export const NotificationEventSchema = z.strictObject({
  id: EntityIdSchema,
  recipient: NotificationRecipientSchema,
  channels: z.array(NotificationChannelSchema).min(1).max(3),
  payload: NotificationPayloadSchema,
  occurredAt: IsoDateTimeSchema,
  idempotencyKey: z.string().min(16).max(128),
});

export const NotificationDeliverySchema = z.strictObject({
  id: EntityIdSchema,
  eventId: EntityIdSchema,
  channel: NotificationChannelSchema,
  status: NotificationDeliveryStatusSchema,
  attemptCount: z.number().int().nonnegative().max(100),
  providerMessageId: z.string().max(200).nullable(),
  lastError: z.string().max(2000).nullable(),
  nextAttemptAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

export type NotificationPayload = z.infer<typeof NotificationPayloadSchema>;
export type NotificationEvent = z.infer<typeof NotificationEventSchema>;
