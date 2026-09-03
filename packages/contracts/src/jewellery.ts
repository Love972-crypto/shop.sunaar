import { z } from "zod";

export const ProductTypeSchema = z.enum(["ring", "earring", "bangle", "chain", "necklace", "set"]);
export const MetalSchema = z.enum(["Yellow Gold", "Rose Gold", "Dual-tone Gold"]);
export const PuritySchema = z.enum(["18K", "22K"]);
export const CertificationStatusSchema = z.literal("showroom_confirmation_required");
export const SpecificationStatusSchema = z.literal("synthetic");
export const CommerceModeSchema = z.literal("demo");

export const ProductOptionKeySchema = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);
export const ProductOptionValueSchema = z.string().trim().min(1).max(80);
export const ProductOptionValuesSchema = z
  .record(ProductOptionKeySchema, ProductOptionValueSchema)
  .refine((value) => Object.keys(value).length >= 1 && Object.keys(value).length <= 8, "One to eight option values are required");

export function optionSignatureFor(values: Record<string, string>) {
  return Object.entries(values)
    .map(([key, value]) => [key.trim().toLowerCase(), value.trim()] as const)
    .sort(([left], [right]) => left.localeCompare(right, "en"))
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&");
}

export const OptionSignatureSchema = z.string().min(3).max(512).regex(/^[\x21-\x7E]+$/u);

export const JewellerySpecificationsSchema = z
  .strictObject({
    productType: ProductTypeSchema,
    metal: MetalSchema,
    purity: PuritySchema,
    stoneType: z.string().trim().min(1).max(120),
    grossWeightGrams: z.number().positive().max(10_000),
    netMetalWeightGrams: z.number().positive().max(10_000),
    stoneCarat: z.number().positive().max(1_000).nullable(),
    certificationStatus: CertificationStatusSchema,
    specificationStatus: SpecificationStatusSchema,
  })
  .superRefine((value, context) => {
    if (value.netMetalWeightGrams > value.grossWeightGrams) {
      context.addIssue({
        code: "custom",
        path: ["netMetalWeightGrams"],
        message: "Net metal weight cannot exceed gross weight",
      });
    }
  });

export const ProductSelectionSnapshotSchema = JewellerySpecificationsSchema.extend({
  commerceMode: CommerceModeSchema,
  optionValues: ProductOptionValuesSchema,
  optionSignature: OptionSignatureSchema,
}).superRefine((value, context) => {
  if (value.optionSignature !== optionSignatureFor(value.optionValues)) {
    context.addIssue({ code: "custom", path: ["optionSignature"], message: "Option signature must match option values" });
  }
});

export type ProductType = z.infer<typeof ProductTypeSchema>;
export type Metal = z.infer<typeof MetalSchema>;
export type Purity = z.infer<typeof PuritySchema>;
export type JewellerySpecifications = z.infer<typeof JewellerySpecificationsSchema>;
export type ProductOptionValues = z.infer<typeof ProductOptionValuesSchema>;
export type ProductSelectionSnapshot = z.infer<typeof ProductSelectionSnapshotSchema>;
