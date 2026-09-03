export type ProductType =
  | "ring"
  | "earring"
  | "bangle"
  | "chain"
  | "necklace"
  | "set";

export type Metal = "Yellow Gold" | "Rose Gold" | "Dual-tone Gold";
export type Purity = "18K" | "22K";
export type SpecificationStatus = "synthetic";
export type CertificationStatus = "showroom_confirmation_required";

export type ProductOption = {
  name: string;
  values: string[];
};

export type MetalPresentation = {
  id: string;
  name: string;
  value: string;
};

export type ProductVariant = {
  id: string;
  apiProductId: string;
  sku: string;
  optionValues: Record<string, string>;
  optionSignature: string;
  size: string;
  price: number;
  inStock: boolean;
  availableQuantity?: number;
};

export type Product = {
  id: string;
  apiProductId?: string;
  slug: string;
  name: string;
  category: string;
  categoryLabel: string;
  collectionSlug: string;
  collectionName: string;
  productType: ProductType;
  metal: Metal;
  purity: Purity;
  stoneType: string;
  grossWeightGrams: number;
  netMetalWeightGrams: number;
  stoneCarat?: number;
  certificationStatus: CertificationStatus;
  specificationStatus: SpecificationStatus;
  commerceMode: "demo";
  price: number;
  pricePaise: number;
  badge?: "New" | "Bestseller" | "Limited";
  image: string;
  alternateImage?: string;
  alternateImageLabel?: "Detail crop";
  options: ProductOption[];
  sizes: string[];
  occasions: string[];
  tags: string[];
  description: string;
  inStock?: boolean;
  variants?: ProductVariant[];
  metalPresentation: MetalPresentation;
  careInstructions: string;
};

export type Collection = {
  id: string;
  slug: string;
  name: string;
  eyebrow: string;
  description: string;
  image: string;
  productCount: number;
  active: boolean;
};

export function formatINR(value: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
}
