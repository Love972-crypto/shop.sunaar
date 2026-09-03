import { z } from "zod";
import {
  EntityIdSchema,
  InventoryQuantitySchema,
  IsoDateTimeSchema,
  QuantitySchema,
  SkuSchema,
} from "./primitives.js";

export const InventoryAdjustmentReasonSchema = z.enum([
  "initial_stock",
  "purchase_receipt",
  "manual_correction",
  "damage",
  "loss",
  "return_restock",
  "order_commit",
  "order_release",
]);

export const InventorySnapshotSchema = z.strictObject({
  variantId: EntityIdSchema,
  sku: SkuSchema,
  onHand: InventoryQuantitySchema,
  reserved: InventoryQuantitySchema,
  available: InventoryQuantitySchema,
  reorderPoint: InventoryQuantitySchema,
  version: z.number().int().nonnegative(),
  updatedAt: IsoDateTimeSchema,
});

export const InventoryAdjustmentRequestSchema = z.strictObject({
  variantId: EntityIdSchema,
  delta: z
    .number()
    .int()
    .min(-1_000_000)
    .max(1_000_000)
    .refine((value) => value !== 0, "Adjustment delta cannot be zero"),
  reason: InventoryAdjustmentReasonSchema,
  reference: z.string().trim().min(1).max(120).optional(),
  note: z.string().trim().min(1).max(500).optional(),
  expectedVersion: z.number().int().nonnegative(),
});

export const InventoryMovementSchema = z.strictObject({
  id: EntityIdSchema,
  variantId: EntityIdSchema,
  delta: z.number().int(),
  balanceAfter: InventoryQuantitySchema,
  reason: InventoryAdjustmentReasonSchema,
  reference: z.string().max(120).nullable(),
  note: z.string().max(500).nullable(),
  actorAdminId: EntityIdSchema.nullable(),
  createdAt: IsoDateTimeSchema,
});

export const ReservationStatusSchema = z.enum([
  "active",
  "committed",
  "released",
  "expired",
]);

export const InventoryReservationItemSchema = z.strictObject({
  variantId: EntityIdSchema,
  quantity: QuantitySchema,
});

export const CreateInventoryReservationRequestSchema = z.strictObject({
  cartId: EntityIdSchema,
  orderId: EntityIdSchema,
  items: z.array(InventoryReservationItemSchema).min(1).max(100),
  expiresAt: IsoDateTimeSchema,
  idempotencyKey: z.string().min(16).max(128),
});

export const InventoryReservationSchema = z.strictObject({
  id: EntityIdSchema,
  orderId: EntityIdSchema,
  status: ReservationStatusSchema,
  items: z.array(InventoryReservationItemSchema).min(1).max(100),
  expiresAt: IsoDateTimeSchema,
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

export const ReleaseInventoryReservationRequestSchema = z.strictObject({
  reason: z.enum(["payment_failed", "payment_timeout", "cancelled", "manual"]),
});

export type InventorySnapshot = z.infer<typeof InventorySnapshotSchema>;
export type InventoryAdjustmentRequest = z.infer<
  typeof InventoryAdjustmentRequestSchema
>;
export type InventoryReservation = z.infer<typeof InventoryReservationSchema>;
