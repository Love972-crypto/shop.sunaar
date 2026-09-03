import type {
  Collection,
  Metal,
  MetalPresentation,
  Product,
  ProductType,
  Purity,
} from "./catalog-model";

export type {
  Collection,
  MetalPresentation,
  Product,
  ProductOption,
  ProductType,
  ProductVariant,
} from "./catalog-model";

type CollectionSeed = {
  slug: string;
  name: string;
  eyebrow: string;
  description: string;
  premium: number;
  pieces: readonly string[];
};

const collectionSeeds: readonly CollectionSeed[] = [
  {
    slug: "turkish-treasure",
    name: "Turkish Treasure",
    eyebrow: "Enamel / Colour in gold",
    description: "Graphic enamel, floral motifs and jewel-toned details curated from Sunaar's published collection.",
    premium: 50_000,
    pieces: [
      "Enamel drop earrings", "Geometric enamel earrings", "Floral enamel necklace set",
      "Emerald motif earrings", "Enamel hoop earrings", "Coral enamel drops",
      "Deep green enamel earrings",
    ],
  },
  {
    slug: "swarna-mohini",
    name: "Swarna Mohini",
    eyebrow: "Gold / Sculpted tradition",
    description: "A study in textured gold, filigree and temple-inspired forms for everyday and ceremonial dressing.",
    premium: 75_000,
    pieces: [
      "Textured gold bangles", "Sculpted gold necklace set", "Pendant chain selection",
      "Filigree statement earrings", "Everyday gold ring edit", "Temple pendant selection",
    ],
  },
  {
    slug: "luxe-gents",
    name: "Luxe Gents",
    eyebrow: "Men / Modern gold",
    description: "Signet rings, refined kadas and considered chains from Sunaar's published menswear jewellery edit.",
    premium: 100_000,
    pieces: [
      "Signature ring and bracelet", "Dual-tone gold bracelets", "Men's chain selection",
      "Fine gold chain study", "Cuban-link gold chain", "Emblem signet pair",
      "Sculpted signet ring", "Refined gold kadas", "Bracelet and ring styling",
    ],
  },
  {
    slug: "mangalam",
    name: "Mangalam",
    eyebrow: "Ceremony / Auspicious forms",
    description: "Temple motifs, navratna colour and ceremonial gold composed for meaningful occasions.",
    premium: 200_000,
    pieces: [
      "Green bead bridal set", "Ceremonial jhumka earrings", "Navratna gold kadas",
      "Ruby-accent gold kadas", "Temple necklace set", "Auspicious pendant set",
      "Temple jhumka pair", "Navratna statement ring",
    ],
  },
  {
    slug: "bridal-edit",
    name: "Bridal Edit",
    eyebrow: "Bridal / The complete moment",
    description: "Layered necklaces, choker styling and statement bangles selected for the Sunaar bridal story.",
    premium: 300_000,
    pieces: [
      "Bridal styling portrait", "Emerald bridal necklace", "Stone-set bridal bangles",
      "Heritage bridal kada", "Gold choker styling", "Pastel bridal ensemble",
      "Classic bridal necklace",
    ],
  },
  {
    slug: "diamond-love",
    name: "Diamond Love",
    eyebrow: "Diamond / Light, precisely set",
    description: "Diamond bracelets, sculpted rings and evening necklaces composed around brilliance and proportion.",
    premium: 400_000,
    pieces: [
      "Emerald evening necklace", "Diamond bracelet trio", "Diamond bangle pair",
      "Statement diamond earrings", "Rose-cut diamond necklace", "Ruby diamond cocktail ring",
      "Sculpted diamond ring", "Diamond bracelet styling",
    ],
  },
  {
    slug: "kundan-glory",
    name: "Kundan Glory",
    eyebrow: "Kundan / Heritage colour",
    description: "Emerald, ruby and kundan compositions that honour classical scale with a modern eye.",
    premium: 250_000,
    pieces: [
      "Green kundan necklace set", "Emerald kundan set", "Heritage kundan bangles",
      "Ruby bead kundan necklace", "Emerald kundan earrings", "Kundan jhumka styling",
      "Emerald statement bangle", "Heritage kundan ring",
    ],
  },
  {
    slug: "daily-bling",
    name: "Daily Bling",
    eyebrow: "Everyday / A little light",
    description: "Fine rings, bracelets and earrings selected for everyday ease and quiet radiance.",
    premium: 0,
    pieces: [
      "Everyday ring and bracelet styling", "Diamond ring styling", "Everyday ring selection",
      "Fine bracelet styling", "Floral everyday earrings", "Diamond cocktail ring",
      "Everyday statement ring", "Diamond bracelet styling", "Daily signature ring",
    ],
  },
] as const;

const typeBase: Record<ProductType, number> = {
  ring: 60_000,
  earring: 120_000,
  bangle: 180_000,
  chain: 220_000,
  necklace: 350_000,
  set: 400_000,
};

const presentationByMetal: Record<Metal, MetalPresentation> = {
  "Yellow Gold": { id: "yellow-gold", name: "Yellow Gold", value: "#c9a452" },
  "Rose Gold": { id: "rose-gold", name: "Rose Gold", value: "#b98272" },
  "Dual-tone Gold": { id: "dual-tone-gold", name: "Dual-tone Gold", value: "#b7a27c" },
};

function slugify(value: string) {
  return value.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function inferProductType(name: string): ProductType {
  if (/\b(?:earrings?|jhumkas?)\b/i.test(name)) return "earring";
  if (/\b(?:rings?)\b/i.test(name)) return "ring";
  if (/\b(?:bangles?|kadas?|bracelets?)\b/i.test(name)) return "bangle";
  if (/\b(?:chains?|pendants?)\b/i.test(name)) return "chain";
  if (/\b(?:necklaces?)\b/i.test(name)) return "necklace";
  return "set";
}

function productSizes(name: string, productType: ProductType): string[] {
  if (productType === "ring") return ["10", "12", "14", "16", "18", "20", "22"];
  if (productType === "bangle" && /bracelet/i.test(name)) return ["6.5 in", "7 in", "7.5 in"];
  if (productType === "bangle") return ["2.2", "2.4", "2.6", "2.8"];
  if (productType === "chain") return ["16 in", "18 in", "20 in", "22 in"];
  return ["One Size"];
}

function productStone(name: string, collectionSlug: string): string {
  const text = `${name} ${collectionSlug}`.toLowerCase();
  if (text.includes("diamond")) return text.includes("ruby") ? "Diamond and ruby" : "Diamond";
  if (text.includes("kundan")) return text.includes("emerald") ? "Kundan and emerald" : "Kundan";
  if (text.includes("navratna")) return "Navratna";
  if (text.includes("emerald") || text.includes("green bead")) return "Emerald-tone stones";
  if (text.includes("ruby")) return "Ruby-tone stones";
  if (text.includes("enamel") || text.includes("coral")) return "Enamel";
  return "No stone specified";
}

function productMetal(name: string, collectionSlug: string): Metal {
  if (/dual-tone/i.test(name)) return "Dual-tone Gold";
  if (collectionSlug === "diamond-love" && /ring|bracelet/i.test(name)) return "Rose Gold";
  return "Yellow Gold";
}

function productPurity(collectionSlug: string, productType: ProductType): Purity {
  return collectionSlug === "diamond-love" || productType === "ring" ? "18K" : "22K";
}

let globalIndex = 0;

export const products: Product[] = collectionSeeds.flatMap((collection) =>
  collection.pieces.map((name, pieceIndex) => {
    globalIndex += 1;
    const id = `sun-${String(globalIndex).padStart(3, "0")}`;
    const productType = inferProductType(name);
    const sizes = productSizes(name, productType);
    const metal = productMetal(name, collection.slug);
    const purity = productPurity(collection.slug, productType);
    const stoneType = productStone(name, collection.slug);
    const price = typeBase[productType] + collection.premium + 50_000 * pieceIndex - 10;
    const grossWeightGrams = Number((4.8 + productType.length * 1.35 + pieceIndex * 0.73).toFixed(2));
    const netMetalWeightGrams = Number((grossWeightGrams * (stoneType === "No stone specified" ? 0.96 : 0.82)).toFixed(2));
    const collectionCode = collection.slug.split("-").map((part) => part[0]).join("").toUpperCase();
    const variants = sizes.map((size, sizeIndex) => {
      const optionSignature = `size=${encodeURIComponent(size)}`;
      const skuSize = size.replace(/[^0-9a-z]+/gi, "").toUpperCase();
      return {
        id: `${id}-v${String(sizeIndex + 1).padStart(2, "0")}`,
        apiProductId: id,
        sku: `SUN-${collectionCode}-${String(pieceIndex + 1).padStart(2, "0")}-${skuSize}`,
        optionValues: { size },
        optionSignature,
        size,
        price,
        inStock: (globalIndex + sizeIndex) % 7 !== 0,
        availableQuantity: (globalIndex + sizeIndex) % 7 !== 0
          ? 2 + ((globalIndex * 3 + sizeIndex) % 8)
          : 0,
      };
    });

    return {
      id,
      apiProductId: id,
      slug: `${collection.slug}-${String(pieceIndex + 1).padStart(2, "0")}-${slugify(name)}`,
      name,
      category: productType,
      categoryLabel: productType === "set" ? "Jewellery Set" : `${productType[0].toUpperCase()}${productType.slice(1)}`,
      collectionSlug: collection.slug,
      collectionName: collection.name,
      productType,
      metal,
      purity,
      stoneType,
      grossWeightGrams,
      netMetalWeightGrams,
      ...(stoneType === "No stone specified" ? {} : { stoneCarat: Number((0.18 + ((globalIndex * 17) % 240) / 100).toFixed(2)) }),
      certificationStatus: "showroom_confirmation_required",
      specificationStatus: "synthetic",
      commerceMode: "demo",
      price,
      pricePaise: price * 100,
      badge: pieceIndex === 0 ? "New" : undefined,
      image: `/images/sunaar/products/${id}-full.webp`,
      alternateImage: `/images/sunaar/products/${id}-detail.webp`,
      alternateImageLabel: "Detail crop",
      options: [{ name: "Size", values: sizes }],
      sizes,
      occasions: collection.slug === "daily-bling"
        ? ["Everyday"]
        : collection.slug === "bridal-edit" || collection.slug === "mangalam"
          ? ["Wedding", "Festive"]
          : ["Evening", "Festive"],
      tags: [collection.slug, productType, metal.toLowerCase().replaceAll(" ", "-"), purity.toLowerCase()],
      description: `${name} from Sunaar's ${collection.name} collection. This local demo uses synthetic price, weight, purity, option and availability details; confirm every specification at a showroom.`,
      inStock: variants.some((variant) => variant.inStock),
      variants,
      metalPresentation: presentationByMetal[metal],
      careInstructions: "Keep dry, store separately and request professional jewellery care at a Sunaar showroom.",
    } satisfies Product;
  }),
);

export const collections: Collection[] = collectionSeeds.map((collection, index) => ({
  id: `sun-collection-${String(index + 1).padStart(2, "0")}`,
  slug: collection.slug,
  name: collection.name,
  eyebrow: collection.eyebrow,
  description: collection.description,
  image: `/images/sunaar/products/${collection.slug}-collection.webp`,
  productCount: collection.pieces.length,
  active: true,
}));

export function getProduct(slug: string) {
  return products.find((product) => product.slug === slug);
}

export function getCollection(slug: string) {
  return collections.find((collection) => collection.slug === slug);
}

export function productsForCollection(slug: string) {
  return products.filter((product) => product.collectionSlug === slug);
}
