import { z } from "zod";
import {
  EmailSchema,
  EntityIdSchema,
  IndiaPhoneSchema,
  IndiaPostalCodeSchema,
  IsoDateTimeSchema,
  MoneyPaiseSchema,
  OpaqueTokenSchema,
  OrderNumberSchema,
  QuantitySchema,
  SizeCodeSchema,
  SkuSchema,
} from "./primitives.js";
import {
  CommerceModeSchema,
  JewellerySpecificationsSchema,
  OptionSignatureSchema,
  ProductOptionValuesSchema,
  optionSignatureFor,
} from "./jewellery.js";

export const AddressInputSchema = z.strictObject({
  fullName: z.string().trim().min(2).max(100),
  line1: z.string().trim().min(3).max(160),
  line2: z.string().trim().min(1).max(160).optional(),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
  postalCode: IndiaPostalCodeSchema,
  country: z.literal("IN"),
  phone: IndiaPhoneSchema,
});

export const AddressSchema = AddressInputSchema.extend({
  id: EntityIdSchema,
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

export const PaymentMethodSchema = z.enum(["razorpay", "cod"]);

export const OrderStatusSchema = z.enum([
  "draft",
  "payment_pending",
  "confirmed",
  "processing",
  "completed",
  "cancelled",
]);

export const PaymentStatusSchema = z.enum([
  "not_required",
  "pending",
  "authorized",
  "captured",
  "failed",
  "partially_refunded",
  "refunded",
]);

export const FulfilmentStatusSchema = z.enum([
  "unfulfilled",
  "reserved",
  "picking",
  "packed",
  "shipped",
  "delivered",
  "cancelled",
  "return_requested",
  "return_in_transit",
  "returned",
  "rto",
]);

/** Day 1-10 checkout intentionally exposes standard shipping only. */
export const ShippingMethodSchema = z.literal("standard");

/** The API recalculates price and stock; the browser supplies only cart/address data. */
export const CheckoutQuoteRequestSchema = z.strictObject({
  cartId: EntityIdSchema,
  shippingAddress: AddressInputSchema,
  shippingMethod: ShippingMethodSchema.default("standard"),
});

const CommerceSelectionShape = {
  size: SizeCodeSchema,
  optionValues: ProductOptionValuesSchema,
  optionSignature: OptionSignatureSchema,
  specifications: JewellerySpecificationsSchema,
  commerceMode: CommerceModeSchema,
};

const validateCommerceSelection = (
  value: { size: string; optionValues: Record<string, string>; optionSignature: string },
  context: z.RefinementCtx,
) => {
  if (value.optionValues.size !== value.size) {
    context.addIssue({
      code: "custom",
      path: ["optionValues", "size"],
      message: "The canonical size option must match the selected size",
    });
  }
  if (value.optionSignature !== optionSignatureFor(value.optionValues)) {
    context.addIssue({
      code: "custom",
      path: ["optionSignature"],
      message: "Option signature must match option values",
    });
  }
};

export const CheckoutQuoteLineSchema = z
  .strictObject({
    cartItemId: EntityIdSchema,
    variantId: EntityIdSchema,
    productSlug: z.string().min(1).max(100),
    productName: z.string().min(1).max(160),
    sku: SkuSchema,
    ...CommerceSelectionShape,
    quantity: QuantitySchema,
    unitPricePaise: MoneyPaiseSchema,
    lineTotalPaise: MoneyPaiseSchema,
  })
  .superRefine(validateCommerceSelection);

export const CheckoutQuoteSchema = z.strictObject({
  id: EntityIdSchema,
  token: OpaqueTokenSchema,
  cartId: EntityIdSchema,
  lines: z.array(CheckoutQuoteLineSchema).min(1).max(100),
  subtotalPaise: MoneyPaiseSchema,
  discountPaise: MoneyPaiseSchema,
  shippingPaise: MoneyPaiseSchema,
  taxPaise: MoneyPaiseSchema,
  totalPaise: MoneyPaiseSchema,
  currency: z.literal("INR"),
  shippingMethod: ShippingMethodSchema,
  freeShippingApplied: z.boolean(),
  expiresAt: IsoDateTimeSchema,
  createdAt: IsoDateTimeSchema,
});

export const ShippingServiceabilityRequestSchema = z.strictObject({
  postalCode: IndiaPostalCodeSchema,
  cod: z.boolean().default(false),
  weightKg: z.number().finite().positive().max(100).default(0.5),
});

export const ShippingServiceabilityResponseSchema = z.strictObject({
  serviceable: z.boolean(),
  postalCode: IndiaPostalCodeSchema,
  codAvailable: z.boolean(),
  estimatedDays: z.number().int().nonnegative().max(365),
  couriers: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(160),
        ratePaise: MoneyPaiseSchema,
        estimatedDays: z.number().int().nonnegative().max(365),
      }),
    )
    .max(100),
});

/**
 * Deliberately excludes items, unit prices, totals, discounts, taxes, and shipping
 * amounts. The signed quote and server-side cart are the only pricing authority.
 */
export const CreateOrderRequestSchema = z.strictObject({
  cartId: EntityIdSchema,
  quoteToken: OpaqueTokenSchema,
  customerEmail: EmailSchema,
  shippingAddress: AddressInputSchema,
  billingAddress: AddressInputSchema.optional(),
  paymentMethod: PaymentMethodSchema,
  customerNote: z.string().trim().min(1).max(500).optional(),
  termsAccepted: z.literal(true),
});

export const OrderItemSchema = z
  .strictObject({
    id: EntityIdSchema,
    variantId: EntityIdSchema.nullable(),
    sku: SkuSchema,
    productName: z.string().min(1).max(160),
    productSlug: z.string().min(1).max(100),
    ...CommerceSelectionShape,
    quantity: QuantitySchema,
    unitPricePaise: MoneyPaiseSchema,
    discountPaise: MoneyPaiseSchema,
    lineTotalPaise: MoneyPaiseSchema,
    imageUrl: z.string().url().max(2048).nullable(),
  })
  .superRefine(validateCommerceSelection);

export const OrderStatusHistoryEntrySchema = z.strictObject({
  id: EntityIdSchema,
  orderStatus: OrderStatusSchema,
  paymentStatus: PaymentStatusSchema,
  fulfilmentStatus: FulfilmentStatusSchema,
  note: z.string().max(500).nullable(),
  occurredAt: IsoDateTimeSchema,
});

export const OrderSchema = z.strictObject({
  id: EntityIdSchema,
  number: OrderNumberSchema,
  customerEmail: EmailSchema,
  shippingAddress: AddressInputSchema,
  billingAddress: AddressInputSchema.nullable(),
  paymentMethod: PaymentMethodSchema,
  orderStatus: OrderStatusSchema,
  paymentStatus: PaymentStatusSchema,
  fulfilmentStatus: FulfilmentStatusSchema,
  items: z.array(OrderItemSchema).min(1).max(100),
  subtotalPaise: MoneyPaiseSchema,
  discountPaise: MoneyPaiseSchema,
  shippingPaise: MoneyPaiseSchema,
  taxPaise: MoneyPaiseSchema,
  totalPaise: MoneyPaiseSchema,
  currency: z.literal("INR"),
  history: z.array(OrderStatusHistoryEntrySchema).max(500),
  placedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

export const CreateRazorpayOrderRequestSchema = z.strictObject({
  orderId: EntityIdSchema,
});

export const RazorpayCheckoutSessionSchema = z.strictObject({
  orderId: EntityIdSchema,
  providerOrderId: z.string().regex(/^order_[A-Za-z0-9]+$/).max(100),
  amountPaise: MoneyPaiseSchema,
  currency: z.literal("INR"),
  publicKeyId: z.string().regex(/^rzp_test_[A-Za-z0-9]+$/).max(100),
  customerEmail: EmailSchema,
  customerPhone: IndiaPhoneSchema,
  expiresAt: IsoDateTimeSchema,
});

export const VerifyRazorpayPaymentRequestSchema = z.strictObject({
  orderId: EntityIdSchema,
  razorpayOrderId: z.string().regex(/^order_[A-Za-z0-9]+$/).max(100),
  razorpayPaymentId: z.string().regex(/^pay_[A-Za-z0-9]+$/).max(100),
  razorpaySignature: z.string().regex(/^[a-fA-F0-9]{64}$/),
});

export const CancelOrderRequestSchema = z.strictObject({
  reason: z.enum([
    "changed_mind",
    "wrong_item",
    "wrong_address",
    "delivery_too_late",
    "other",
  ]),
  note: z.string().trim().min(1).max(500).optional(),
});

export const ReturnReasonSchema = z.enum([
  "size_issue",
  "damaged",
  "not_as_described",
  "wrong_item",
  "quality_issue",
  "other",
]);

export const CreateReturnRequestSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        orderItemId: EntityIdSchema,
        quantity: QuantitySchema,
        reason: ReturnReasonSchema,
        note: z.string().trim().min(1).max(500).optional(),
      }),
    )
    .min(1)
    .max(100),
});

export const ReturnStatusSchema = z.enum([
  "requested",
  "approved",
  "rejected",
  "pickup_scheduled",
  "in_transit",
  "received",
  "inspected",
  "refund_pending",
  "refunded",
  "closed",
  "cancelled",
]);

export const ReturnItemConditionSchema = z.enum(["resellable", "damaged", "missing"]);
export const ReturnItemResolutionSchema = z.enum(["refund", "reject"]);

export const ReturnItemSchema = z.strictObject({
  id: EntityIdSchema,
  orderItemId: EntityIdSchema,
  requestedQuantity: QuantitySchema,
  acceptedQuantity: z.number().int().min(0).max(10),
  reason: z.string().min(1).max(80),
  customerNote: z.string().max(500).nullable(),
  condition: z.enum(["pending", "resellable", "damaged", "missing"]),
  resolution: z.enum(["refund", "replacement", "store_credit", "reject"]).nullable(),
  refundAmountPaise: MoneyPaiseSchema,
  inspectionNote: z.string().max(500).nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

export const ReturnRequestRecordSchema = z.strictObject({
  id: EntityIdSchema,
  returnNumber: z.string().regex(/^RT-[0-9]{4}-[0-9]{12}$/),
  orderId: EntityIdSchema,
  shipmentId: EntityIdSchema.nullable(),
  refundId: EntityIdSchema.nullable(),
  manualPayoutReference: z.string().max(160).nullable(),
  status: ReturnStatusSchema,
  reason: z.string().min(1).max(500),
  customerNote: z.string().max(500).nullable(),
  adminNote: z.string().max(500).nullable(),
  items: z.array(ReturnItemSchema).min(1).max(100),
  requestedAt: IsoDateTimeSchema,
  approvedAt: IsoDateTimeSchema.nullable(),
  receivedAt: IsoDateTimeSchema.nullable(),
  inspectedAt: IsoDateTimeSchema.nullable(),
  restockedAt: IsoDateTimeSchema.nullable(),
  payoutConfirmedAt: IsoDateTimeSchema.nullable(),
  closedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

export const ReturnListSchema = z.array(ReturnRequestRecordSchema).max(10_000);

export const AdminApproveReturnRequestSchema = z.strictObject({
  note: z.string().trim().min(1).max(500).optional(),
});

export const AdminCreateReverseShipmentRequestSchema = z.strictObject({
  returnId: EntityIdSchema,
});

export const AdminReceiveReturnRequestSchema = z.strictObject({
  note: z.string().trim().min(1).max(500).optional(),
});

export const AdminInspectReturnRequestSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        returnItemId: EntityIdSchema,
        acceptedQuantity: z.number().int().min(0).max(10),
        condition: ReturnItemConditionSchema,
        resolution: ReturnItemResolutionSchema,
        note: z.string().trim().min(1).max(500).optional(),
      }),
    )
    .min(1)
    .max(100),
  note: z.string().trim().min(1).max(500).optional(),
});

export const AdminRefundReturnRequestSchema = z.strictObject({
  idempotencyKey: z.string().min(16).max(128),
});

export const AdminResolveRefundRequestSchema = z.strictObject({});

export const AdminConfirmManualReturnPayoutRequestSchema = z.strictObject({
  idempotencyKey: z.string().min(16).max(128),
  payoutReference: z
    .string()
    .trim()
    .min(6)
    .max(160)
    .regex(/^[A-Za-z0-9._:/-]+$/u),
  note: z.string().trim().min(1).max(500).optional(),
});

export const AdminCloseReturnRequestSchema = z.strictObject({
  note: z.string().trim().min(1).max(500).optional(),
});

export const AdminOrderTransitionRequestSchema = z.strictObject({
  orderStatus: OrderStatusSchema.optional(),
  paymentStatus: PaymentStatusSchema.optional(),
  fulfilmentStatus: FulfilmentStatusSchema.optional(),
  note: z.string().trim().min(1).max(500).optional(),
});

export const AdminRefundRequestSchema = z.strictObject({
  amountPaise: MoneyPaiseSchema.optional(),
  reason: z.string().trim().min(3).max(500),
  restock: z.boolean().default(false),
  idempotencyKey: z.string().min(16).max(128),
});

export type AddressInput = z.infer<typeof AddressInputSchema>;
export type OrderStatus = z.infer<typeof OrderStatusSchema>;
export type PaymentStatus = z.infer<typeof PaymentStatusSchema>;
export type FulfilmentStatus = z.infer<typeof FulfilmentStatusSchema>;
export type CheckoutQuoteRequest = z.infer<typeof CheckoutQuoteRequestSchema>;
export type CheckoutQuote = z.infer<typeof CheckoutQuoteSchema>;
export type ShippingServiceabilityRequest = z.infer<
  typeof ShippingServiceabilityRequestSchema
>;
export type ShippingServiceabilityResponse = z.infer<
  typeof ShippingServiceabilityResponseSchema
>;
export type CreateOrderRequest = z.infer<typeof CreateOrderRequestSchema>;
export type Order = z.infer<typeof OrderSchema>;
export type ReturnStatus = z.infer<typeof ReturnStatusSchema>;
export type ReturnRequestRecord = z.infer<typeof ReturnRequestRecordSchema>;
export type AdminApproveReturnRequest = z.infer<typeof AdminApproveReturnRequestSchema>;
export type AdminReceiveReturnRequest = z.infer<typeof AdminReceiveReturnRequestSchema>;
export type AdminInspectReturnRequest = z.infer<typeof AdminInspectReturnRequestSchema>;
export type AdminRefundReturnRequest = z.infer<typeof AdminRefundReturnRequestSchema>;
export type AdminResolveRefundRequest = z.infer<typeof AdminResolveRefundRequestSchema>;
export type AdminConfirmManualReturnPayoutRequest = z.infer<
  typeof AdminConfirmManualReturnPayoutRequestSchema
>;
export type AdminCloseReturnRequest = z.infer<typeof AdminCloseReturnRequestSchema>;
