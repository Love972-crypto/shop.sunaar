import { z } from "zod";

/** UUID used for internal durable records. */
export const EntityIdSchema = z.string().uuid().describe("RFC 4122 UUID");

/** Short opaque token safe to transport in JSON or a URL. */
export const OpaqueTokenSchema = z
  .string()
  .min(16)
  .max(2048)
  .regex(/^[A-Za-z0-9._~-]+$/)
  .describe("Opaque, server-issued token");

export const IsoDateTimeSchema = z
  .string()
  .datetime({ offset: true })
  .describe("ISO 8601 timestamp including an offset");

export const SlugSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .describe("Lowercase URL slug");

export const SkuSchema = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .regex(/^[A-Z0-9][A-Z0-9._-]*$/)
  .describe("Uppercase inventory SKU");

export const EmailSchema = z.string().trim().toLowerCase().email().max(254);

export const IndiaPhoneSchema = z
  .string()
  .regex(/^(?:\+91)?[6-9][0-9]{9}$/)
  .describe("Indian mobile number, optionally prefixed by +91");

export const IndiaPostalCodeSchema = z
  .string()
  .regex(/^[1-9][0-9]{5}$/)
  .describe("Six-digit Indian PIN code");

export const CurrencySchema = z.literal("INR");

/** All money is an integer number of paise. Client floats are never accepted. */
export const MoneyPaiseSchema = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER)
  .describe("Integer amount in paise");

export const PositiveMoneyPaiseSchema = MoneyPaiseSchema.refine(
  (value) => value > 0,
  "Amount must be greater than zero",
);

export const MoneySchema = z.strictObject({
  amountPaise: MoneyPaiseSchema,
  currency: CurrencySchema,
});

export const SizeCodeSchema = z
  .enum([
    "10", "12", "14", "16", "18", "20", "22",
    "2.2", "2.4", "2.6", "2.8",
    "6.5 in", "7 in", "7.5 in",
    "16 in", "18 in", "20 in", "22 in",
    "One Size",
  ])
  .describe("Sunaar jewellery size or length option");

export const JewellerySizeSchema = SizeCodeSchema;

export const QuantitySchema = z
  .number()
  .int()
  .min(1)
  .max(10)
  .describe("Customer purchasable quantity");

export const InventoryQuantitySchema = z
  .number()
  .int()
  .min(0)
  .max(1_000_000);

export const HexColourSchema = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/)
  .describe("Six-digit hexadecimal colour");

export const OrderNumberSchema = z
  .string()
  .regex(/^SUN-[0-9]{4}-[0-9]{6,12}$/)
  .describe("Public Sunaar order number");

export const RequestIdSchema = z
  .string()
  .min(8)
  .max(128)
  .regex(/^[A-Za-z0-9._:-]+$/);

export const NonEmptyTextSchema = z.string().trim().min(1).max(500);

export type EntityId = z.infer<typeof EntityIdSchema>;
export type MoneyPaise = z.infer<typeof MoneyPaiseSchema>;
export type Money = z.infer<typeof MoneySchema>;
export type SizeCode = z.infer<typeof SizeCodeSchema>;
export type Quantity = z.infer<typeof QuantitySchema>;
export type OrderNumber = z.infer<typeof OrderNumberSchema>;
