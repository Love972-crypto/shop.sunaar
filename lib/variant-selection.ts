import type { ProductVariant } from "./catalog-model";

export function selectAvailableVariant(
  variants: readonly ProductVariant[],
  optionValues: Readonly<Record<string, string>> = {},
): ProductVariant | undefined {
  const match = variants.find(
    (variant) =>
      variant.inStock &&
      Object.entries(optionValues).every(([name, value]) => variant.optionValues[name] === value),
  );

  if (Object.keys(optionValues).length > 0) return match;
  return variants.find((variant) => variant.inStock);
}
