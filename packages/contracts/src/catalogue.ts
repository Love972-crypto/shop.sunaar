import { z } from "zod";
import { paginatedDataSchema } from "./envelopes.js";
import {
  EntityIdSchema,
  InventoryQuantitySchema,
  IsoDateTimeSchema,
  MoneyPaiseSchema,
  SizeCodeSchema,
  SkuSchema,
  SlugSchema,
} from "./primitives.js";
import {
  CertificationStatusSchema,
  CommerceModeSchema,
  JewellerySpecificationsSchema,
  MetalSchema,
  OptionSignatureSchema,
  ProductOptionValuesSchema,
  ProductTypeSchema,
  PuritySchema,
  SpecificationStatusSchema,
  optionSignatureFor,
} from "./jewellery.js";

export const ProductStatusSchema = z.enum(["draft", "active", "archived"]);

export const ProductSortSchema = z.enum([
  "newest",
  "price_asc",
  "price_desc",
  "featured",
  "name_asc",
]);

export const OccasionSchema = z.enum([
  "everyday",
  "work",
  "brunch",
  "evening",
  "festive",
  "wedding",
  "vacation",
]);

export const ProductBadgeSchema = z.enum([
  "new",
  "bestseller",
  "limited",
  "exclusive",
  "low_stock",
]);

export const ProductMediaTypeSchema = z.enum(["image", "video"]);

export const ProductMediaSchema = z.strictObject({
  id: EntityIdSchema,
  type: ProductMediaTypeSchema,
  url: z.string().url().max(2048),
  alt: z.string().trim().min(1).max(240),
  width: z.number().int().positive().max(20_000),
  height: z.number().int().positive().max(20_000),
  position: z.number().int().nonnegative().max(100),
});

export const ProductVariantAvailabilitySchema = z.strictObject({
  inStock: z.boolean(),
  availableQuantity: InventoryQuantitySchema.optional(),
});

const validateSelectedOptions = (
  value: { size: string; optionValues: Record<string, string>; optionSignature: string },
  context: z.RefinementCtx,
) => {
  if (value.optionValues.size !== value.size) {
    context.addIssue({
      code: "custom",
      path: ["optionValues", "size"],
      message: "The canonical size option must match the variant size",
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

export const ProductVariantSchema = z
  .strictObject({
    id: EntityIdSchema,
    productId: EntityIdSchema,
    sku: SkuSchema,
    size: SizeCodeSchema,
    optionValues: ProductOptionValuesSchema,
    optionSignature: OptionSignatureSchema,
    pricePaise: MoneyPaiseSchema,
    compareAtPricePaise: z.null(),
    availability: ProductVariantAvailabilitySchema,
    active: z.boolean(),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .superRefine(validateSelectedOptions);

export const ProductSummarySchema = z.strictObject({
  id: EntityIdSchema,
  slug: SlugSchema,
  name: z.string().trim().min(1).max(160),
  categorySlug: SlugSchema,
  categoryName: z.string().trim().min(1).max(100),
  tagline: z.string().trim().min(1).max(200).nullable(),
  startingPricePaise: MoneyPaiseSchema,
  compareAtPricePaise: z.null(),
  badge: ProductBadgeSchema.nullable(),
  ...JewellerySpecificationsSchema.shape,
  commerceMode: CommerceModeSchema,
  availableOptions: z.record(
    z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
    z.array(z.string().trim().min(1).max(80)).min(1).max(50),
  ),
  sizes: z.array(SizeCodeSchema).min(1).max(19),
  searchTerms: z.array(z.string().trim().min(1).max(240)).max(100),
  primaryMedia: ProductMediaSchema,
  hoverMedia: ProductMediaSchema.nullable(),
  inStock: z.boolean(),
  publishedAt: IsoDateTimeSchema.nullable(),
});

export const ProductDetailSchema = ProductSummarySchema.extend({
  description: z.string().trim().min(1).max(10_000),
  story: z.string().trim().max(10_000).nullable(),
  careInstructions: z.string().trim().min(1).max(2_000),
  occasions: z.array(OccasionSchema).max(10),
  collectionSlugs: z.array(SlugSchema).max(20),
  media: z.array(ProductMediaSchema).min(1).max(30),
  variants: z.array(ProductVariantSchema).min(1).max(200),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

const SearchFilterValueSchema = z.union([
  z.string().trim().min(1).max(100),
  z.array(z.string().trim().min(1).max(100)).min(1).max(20),
]);

export const ProductSearchQuerySchema = z
  .strictObject({
    q: z.string().trim().min(1).max(100).optional(),
    category: SearchFilterValueSchema.optional(),
    collection: SearchFilterValueSchema.optional(),
    productType: z
      .union([ProductTypeSchema, z.array(ProductTypeSchema).min(1).max(10)])
      .optional(),
    metal: z.union([MetalSchema, z.array(MetalSchema).min(1).max(10)]).optional(),
    purity: z.union([PuritySchema, z.array(PuritySchema).min(1).max(10)]).optional(),
    stone: SearchFilterValueSchema.optional(),
    occasion: z
      .union([OccasionSchema, z.array(OccasionSchema).min(1).max(10)])
      .optional(),
    size: z.union([SizeCodeSchema, z.array(SizeCodeSchema).min(1).max(19)]).optional(),
    minPricePaise: z.coerce.number().int().nonnegative().optional(),
    maxPricePaise: z.coerce.number().int().nonnegative().optional(),
    inStock: z.coerce.boolean().optional(),
    sort: ProductSortSchema.default("featured"),
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(24),
  })
  .superRefine((value, context) => {
    if (
      value.minPricePaise !== undefined &&
      value.maxPricePaise !== undefined &&
      value.minPricePaise > value.maxPricePaise
    ) {
      context.addIssue({
        code: "custom",
        path: ["maxPricePaise"],
        message: "Maximum price must be greater than or equal to minimum price",
      });
    }
  });

export const ProductListSchema = paginatedDataSchema(ProductSummarySchema);

export const CollectionSummarySchema = z.strictObject({
  id: EntityIdSchema,
  slug: SlugSchema,
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).nullable(),
  heroMedia: ProductMediaSchema.nullable(),
  productCount: z.number().int().nonnegative(),
  active: z.boolean(),
});

const ProductMediaInputSchema = z.strictObject({
  id: EntityIdSchema.optional(),
  type: ProductMediaTypeSchema.default("image"),
  url: z.string().url().max(2048),
  alt: z.string().trim().min(1).max(240),
  width: z.number().int().positive().max(20_000),
  height: z.number().int().positive().max(20_000),
  position: z.number().int().nonnegative().max(100),
});

const ProductVariantInputSchema = z
  .strictObject({
    id: EntityIdSchema.optional(),
    sku: SkuSchema,
    size: SizeCodeSchema,
    optionValues: ProductOptionValuesSchema,
    pricePaise: MoneyPaiseSchema,
    compareAtPricePaise: z.null().default(null),
    active: z.boolean().default(true),
  })
  .superRefine((value, context) => {
    if (value.optionValues.size !== value.size) {
      context.addIssue({
        code: "custom",
        path: ["optionValues", "size"],
        message: "The canonical size option must match the variant size",
      });
    }
  });

const ProductWriteShape = {
  slug: SlugSchema,
  name: z.string().trim().min(1).max(160),
  tagline: z.string().trim().max(200).nullable(),
  description: z.string().trim().min(1).max(10_000),
  story: z.string().trim().max(10_000).nullable(),
  categorySlug: SlugSchema,
  collectionSlugs: z.array(SlugSchema).max(20),
  occasions: z.array(OccasionSchema).max(10),
  productType: ProductTypeSchema,
  metal: MetalSchema,
  purity: PuritySchema,
  stoneType: z.string().trim().min(1).max(120),
  grossWeightGrams: z.number().positive().max(10_000),
  netMetalWeightGrams: z.number().positive().max(10_000),
  stoneCarat: z.number().positive().max(1_000).nullable(),
  certificationStatus: CertificationStatusSchema,
  specificationStatus: SpecificationStatusSchema,
  commerceMode: CommerceModeSchema,
  careInstructions: z.string().trim().min(1).max(2_000),
  badge: ProductBadgeSchema.nullable(),
  status: ProductStatusSchema,
  media: z.array(ProductMediaInputSchema).min(1).max(30),
  variants: z.array(ProductVariantInputSchema).min(1).max(200),
};

export const CreateProductRequestSchema = z.strictObject({
  ...ProductWriteShape,
  tagline: ProductWriteShape.tagline.default(null),
  story: ProductWriteShape.story.default(null),
  collectionSlugs: ProductWriteShape.collectionSlugs.default([]),
  occasions: ProductWriteShape.occasions.default([]),
  certificationStatus: ProductWriteShape.certificationStatus.default(
    "showroom_confirmation_required",
  ),
  specificationStatus: ProductWriteShape.specificationStatus.default("synthetic"),
  commerceMode: ProductWriteShape.commerceMode.default("demo"),
  badge: ProductWriteShape.badge.default(null),
  status: ProductWriteShape.status.default("draft"),
});

export const UpdateProductRequestSchema = z
  .strictObject({
    name: ProductWriteShape.name,
    description: ProductWriteShape.description,
    collectionSlugs: ProductWriteShape.collectionSlugs,
    occasions: ProductWriteShape.occasions,
    productType: ProductWriteShape.productType,
    metal: ProductWriteShape.metal,
    purity: ProductWriteShape.purity,
    stoneType: ProductWriteShape.stoneType,
    grossWeightGrams: ProductWriteShape.grossWeightGrams,
    netMetalWeightGrams: ProductWriteShape.netMetalWeightGrams,
    stoneCarat: ProductWriteShape.stoneCarat,
    certificationStatus: ProductWriteShape.certificationStatus,
    specificationStatus: ProductWriteShape.specificationStatus,
    commerceMode: ProductWriteShape.commerceMode,
    careInstructions: ProductWriteShape.careInstructions,
    badge: z.enum(["new", "bestseller", "limited"]).nullable(),
    status: z.enum(["draft", "archived"]),
  })
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, "At least one field is required");

export const AdminProductMediaInputSchema = z.strictObject({
  id: EntityIdSchema,
  url: z.string().url().max(2048),
  alt: z.string().trim().min(1).max(240),
  width: z.number().int().positive().max(20_000),
  height: z.number().int().positive().max(20_000),
  position: z.number().int().nonnegative().max(1),
});

export const AdminProductVariantInputSchema = z
  .strictObject({
    sku: SkuSchema,
    size: SizeCodeSchema,
    optionValues: ProductOptionValuesSchema,
    pricePaise: MoneyPaiseSchema.refine(
      (value) => value > 0,
      "Price must be greater than zero",
    ),
    compareAtPricePaise: z.null().default(null),
    openingStock: InventoryQuantitySchema,
    active: z.boolean().default(true),
  })
  .superRefine((value, context) => {
    if (value.optionValues.size !== value.size) {
      context.addIssue({
        code: "custom",
        path: ["optionValues", "size"],
        message: "The canonical size option must match the variant size",
      });
    }
  });

/**
 * Admin onboarding always creates a synthetic demo draft. Publication remains
 * a separate permission-gated action so catalogue writers cannot bypass review.
 */
export const AdminCreateProductRequestSchema = z
  .strictObject({
    slug: SlugSchema,
    name: z.string().trim().min(1).max(160),
    categorySlug: SlugSchema,
    categoryName: z.string().trim().min(1).max(100),
    description: z.string().trim().min(1).max(10_000),
    productType: ProductTypeSchema,
    metal: MetalSchema,
    purity: PuritySchema,
    stoneType: z.string().trim().min(1).max(120),
    grossWeightGrams: z.number().positive().max(10_000),
    netMetalWeightGrams: z.number().positive().max(10_000),
    stoneCarat: z.number().positive().max(1_000).nullable().default(null),
    certificationStatus: CertificationStatusSchema.default(
      "showroom_confirmation_required",
    ),
    specificationStatus: SpecificationStatusSchema.default("synthetic"),
    commerceMode: CommerceModeSchema.default("demo"),
    careInstructions: z.string().trim().min(1).max(2_000),
    badge: z.enum(["new", "bestseller", "limited"]).nullable().default(null),
    occasions: z.array(OccasionSchema).max(10).default([]),
    tags: z.array(SlugSchema).max(30).default([]),
    collectionSlugs: z.array(SlugSchema).max(20).default([]),
    media: z.array(AdminProductMediaInputSchema).min(1).max(2),
    variants: z.array(AdminProductVariantInputSchema).min(1).max(200),
  })
  .superRefine((value, context) => {
    if (value.netMetalWeightGrams > value.grossWeightGrams) {
      context.addIssue({
        code: "custom",
        path: ["netMetalWeightGrams"],
        message: "Net metal weight cannot exceed gross weight",
      });
    }

    const skus = new Set<string>();
    const optionSignatures = new Set<string>();
    for (const [index, variant] of value.variants.entries()) {
      if (skus.has(variant.sku)) {
        context.addIssue({
          code: "custom",
          path: ["variants", index, "sku"],
          message: "Variant SKUs must be unique within a product",
        });
      }
      skus.add(variant.sku);

      const optionSignature = optionSignatureFor(variant.optionValues);
      if (optionSignatures.has(optionSignature)) {
        context.addIssue({
          code: "custom",
          path: ["variants", index, "optionValues"],
          message: "Jewellery option combinations must be unique within a product",
        });
      }
      optionSignatures.add(optionSignature);
    }

    const activeVariants = value.variants.filter((variant) => variant.active);
    if (activeVariants.length === 0) {
      context.addIssue({
        code: "custom",
        path: ["variants"],
        message: "At least one active variant is required",
      });
    }
    const activeSizes = new Set(activeVariants.map((variant) => variant.size));
    if (activeSizes.size > 19) {
      context.addIssue({
        code: "custom",
        path: ["variants"],
        message: "A product can have at most 19 active jewellery size or length options",
      });
    }

    const positions = value.media.map((item) => item.position);
    if (new Set(positions).size !== positions.length || !positions.includes(0)) {
      context.addIssue({
        code: "custom",
        path: ["media"],
        message: "Media positions must be unique and include primary position 0",
      });
    }
    const mediaIds = new Set<string>();
    const mediaUrls = new Set<string>();
    for (const [index, item] of value.media.entries()) {
      if (mediaIds.has(item.id) || mediaUrls.has(item.url)) {
        context.addIssue({
          code: "custom",
          path: ["media", index],
          message: "Each uploaded image can only be attached once",
        });
      }
      mediaIds.add(item.id);
      mediaUrls.add(item.url);
    }
  });

export const ProductImageContentTypeSchema = z.enum([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
]);

export const AdminProductMediaUploadRequestSchema = z.strictObject({
  fileName: z.string().trim().min(1).max(160),
  contentType: ProductImageContentTypeSchema,
  dataBase64: z.string().min(4).max(17_700_000),
});

export const AdminProductMediaUploadSchema = z.strictObject({
  id: EntityIdSchema,
  url: z.string().url().max(2048),
  contentType: ProductImageContentTypeSchema,
  width: z.number().int().positive().max(20_000),
  height: z.number().int().positive().max(20_000),
  bytes: z.number().int().positive().max(12_582_912),
  originalFilename: z.string().trim().min(1).max(160),
});

export const AdminProductCreateResultSchema = z.strictObject({
  id: EntityIdSchema,
  slug: SlugSchema,
  name: z.string().trim().min(1).max(160),
  status: z.literal("draft"),
});

export type ProductStatus = z.infer<typeof ProductStatusSchema>;
export type ProductVariant = z.infer<typeof ProductVariantSchema>;
export type ProductSummary = z.infer<typeof ProductSummarySchema>;
export type ProductDetail = z.infer<typeof ProductDetailSchema>;
export type ProductSearchQuery = z.infer<typeof ProductSearchQuerySchema>;
export type CreateProductRequest = z.infer<typeof CreateProductRequestSchema>;
export type UpdateProductRequest = z.infer<typeof UpdateProductRequestSchema>;
export type AdminCreateProductRequest = z.infer<typeof AdminCreateProductRequestSchema>;
export type AdminProductMediaInput = z.infer<typeof AdminProductMediaInputSchema>;
export type AdminProductMediaUploadRequest = z.infer<
  typeof AdminProductMediaUploadRequestSchema
>;
export type AdminProductMediaUpload = z.infer<typeof AdminProductMediaUploadSchema>;
export type AdminProductCreateResult = z.infer<typeof AdminProductCreateResultSchema>;
