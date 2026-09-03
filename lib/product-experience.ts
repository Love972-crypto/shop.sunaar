import type { Product } from "@/lib/catalog-model";

export type ProductExperience = {
  referenceOption: string;
  optionGuidance: string;
  wearingNote: string;
  showroomNote: string;
};

const guidanceByType: Record<Product["productType"], Pick<ProductExperience, "optionGuidance" | "wearingNote">> = {
  ring: {
    optionGuidance: "Choose the closest demo ring size, then confirm the final fit with a Sunaar showroom.",
    wearingNote: "A balanced fit should pass the knuckle comfortably and sit without turning freely.",
  },
  earring: {
    optionGuidance: "This demo piece uses One Size; weight, post and closure comfort require showroom confirmation.",
    wearingNote: "Ask to check the closure and wearing balance before extended wear.",
  },
  bangle: {
    optionGuidance: "Use the demo bangle or wrist option as a starting point and confirm the inner fit in person.",
    wearingNote: "The widest part of the hand or wrist determines a comfortable bangle or bracelet fit.",
  },
  chain: {
    optionGuidance: "Choose a demo length by the intended fall; confirm the clasp, links and final length at a showroom.",
    wearingNote: "Layer with a clear difference between lengths so every line remains visible.",
  },
  necklace: {
    optionGuidance: "This demo piece uses One Size; the final fall and adjustment should be styled at a showroom.",
    wearingNote: "Check the centre line, clasp position and movement against the intended neckline.",
  },
  set: {
    optionGuidance: "This demo set uses One Size; confirm every included component and its wearing balance in person.",
    wearingNote: "Let the principal necklace or motif lead, then adjust the remaining components around it.",
  },
};

export function getProductExperience(product: Product): ProductExperience {
  const guidance = guidanceByType[product.productType];
  return {
    referenceOption: product.sizes.join(" / "),
    optionGuidance: guidance.optionGuidance,
    wearingNote: guidance.wearingNote,
    showroomNote: "Names, price, purity, weights, stones, options and demo stock are synthetic. Confirm every specification and certification status at a Sunaar showroom.",
  };
}
