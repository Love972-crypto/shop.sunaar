import { z } from "zod";
import {
  EntityIdSchema,
  IsoDateTimeSchema,
  MoneyPaiseSchema,
  QuantitySchema,
  SizeCodeSchema,
  SkuSchema,
  SlugSchema,
} from "./primitives.js";
import {
  CommerceModeSchema,
  JewellerySpecificationsSchema,
  OptionSignatureSchema,
  ProductOptionValuesSchema,
  optionSignatureFor,
} from "./jewellery.js";

export const CreateGuestSessionRequestSchema = z.strictObject({});

export const GuestSessionSchema = z.strictObject({
  id: EntityIdSchema,
  expiresAt: IsoDateTimeSchema,
  createdAt: IsoDateTimeSchema,
});

/** Price is intentionally absent: the API resolves it from the variant. */
export const AddCartItemRequestSchema = z.strictObject({
  variantId: EntityIdSchema,
  quantity: QuantitySchema,
});

export const UpdateCartItemRequestSchema = z
  .strictObject({
    variantId: EntityIdSchema.optional(),
    quantity: QuantitySchema.optional(),
  })
  .refine(
    (value) => value.variantId !== undefined || value.quantity !== undefined,
    "Variant or quantity is required",
  );

const SelectionShape = {
  size: SizeCodeSchema,
  optionValues: ProductOptionValuesSchema,
  optionSignature: OptionSignatureSchema,
  specifications: JewellerySpecificationsSchema,
  commerceMode: CommerceModeSchema,
};

const validateSelection = (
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

export const CartItemSchema = z
  .strictObject({
    id: EntityIdSchema,
    variantId: EntityIdSchema,
    productSlug: SlugSchema,
    productName: z.string().min(1).max(160),
    sku: SkuSchema,
    ...SelectionShape,
    imageUrl: z.string().url().max(2048),
    quantity: QuantitySchema,
    unitPricePaise: MoneyPaiseSchema,
    lineTotalPaise: MoneyPaiseSchema,
    inStock: z.boolean(),
    availableQuantity: z.number().int().nonnegative().optional(),
  })
  .superRefine(validateSelection);

export const CartSchema = z.strictObject({
  id: EntityIdSchema,
  sessionId: EntityIdSchema,
  items: z.array(CartItemSchema).max(100),
  itemCount: z.number().int().nonnegative(),
  subtotalPaise: MoneyPaiseSchema,
  currency: z.literal("INR"),
  updatedAt: IsoDateTimeSchema,
});

export const AddWishlistItemRequestSchema = z.strictObject({
  variantId: EntityIdSchema,
});

export const WishlistItemSchema = z
  .strictObject({
    id: EntityIdSchema,
    variantId: EntityIdSchema,
    productSlug: SlugSchema,
    productName: z.string().min(1).max(160),
    ...SelectionShape,
    imageUrl: z.string().url().max(2048),
    pricePaise: MoneyPaiseSchema,
    inStock: z.boolean(),
    addedAt: IsoDateTimeSchema,
  })
  .superRefine(validateSelection);

export const WishlistSchema = z.strictObject({
  id: EntityIdSchema,
  sessionId: EntityIdSchema,
  items: z.array(WishlistItemSchema).max(500),
  updatedAt: IsoDateTimeSchema,
});

export type GuestSession = z.infer<typeof GuestSessionSchema>;
export type AddCartItemRequest = z.infer<typeof AddCartItemRequestSchema>;
export type UpdateCartItemRequest = z.infer<typeof UpdateCartItemRequestSchema>;
export type Cart = z.infer<typeof CartSchema>;
export type Wishlist = z.infer<typeof WishlistSchema>;
