"use client";

import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import type { AdminCreateProductRequest } from "@sunaar/contracts";

export type ProductImageSlot = "primary" | "alternate";

export type ProductImageUpload = {
  id: string;
  url: string;
  contentType: string;
  width: number;
  height: number;
  bytes: number;
  originalFilename: string;
};

export type NewProductInput = AdminCreateProductRequest;

export type CreatedProductSummary = {
  id: string;
  name: string;
  status: "draft" | "active" | "archived";
};

export type ProductCreationSubmitHandler = (
  input: NewProductInput,
  idempotencyKey: string,
) => Promise<CreatedProductSummary>;

export type ProductImageUploadHandler = (
  file: File,
  slot: ProductImageSlot,
) => Promise<ProductImageUpload>;

export type ProductPublishHandler = (
  productId: string,
) => Promise<CreatedProductSummary>;

type ProductCreationWorkspaceProps = {
  onCancel: () => void;
  onSubmit: ProductCreationSubmitHandler;
  onUploadImage: ProductImageUploadHandler;
  onPublishProduct: ProductPublishHandler;
  onComplete?: (product: CreatedProductSummary) => void;
};

type Step = 1 | 2 | 3 | 4;

type ProductDraft = {
  name: string;
  slug: string;
  categorySlug: string;
  badge: "" | "new" | "bestseller" | "limited";
  collection: string;
  occasion: string;
  description: string;
  productType: "" | NewProductInput["productType"];
  metal: "" | NewProductInput["metal"];
  purity: "" | NewProductInput["purity"];
  stoneType: string;
  grossWeightGrams: string;
  netMetalWeightGrams: string;
  stoneCarat: string;
  careInstructions: string;
};

type VariantDraft = {
  key: string;
  sku: string;
  size: string;
  price: string;
  openingStock: string;
};

type ImageDraft = {
  fileName: string;
  upload: ProductImageUpload | null;
  previewUrl: string;
  localUrl: string;
};

type UploadState = "idle" | "uploading" | "ready" | "error";

type FieldErrors = Record<string, string>;

const categoryOptions = [
  { value: "ring", label: "Ring" },
  { value: "earring", label: "Earring / jhumka" },
  { value: "bangle", label: "Bangle / kada / bracelet" },
  { value: "chain", label: "Chain / pendant" },
  { value: "necklace", label: "Necklace" },
  { value: "set", label: "Jewellery set / styling" },
] as const;

const collectionOptions = [
  { value: "turkish-treasure", label: "Turkish Treasure" },
  { value: "swarna-mohini", label: "Swarna Mohini" },
  { value: "luxe-gents", label: "Luxe Gents" },
  { value: "mangalam", label: "Mangalam" },
  { value: "bridal-edit", label: "Bridal Edit" },
  { value: "diamond-love", label: "Diamond Love" },
  { value: "kundan-glory", label: "Kundan Glory" },
  { value: "daily-bling", label: "Daily Bling" },
] as const;

const occasionOptions = [
  { value: "everyday", label: "Everyday" },
  { value: "work", label: "Work" },
  { value: "brunch", label: "Brunch" },
  { value: "festive", label: "Festive" },
  { value: "wedding", label: "Wedding guest" },
  { value: "evening", label: "Evening" },
  { value: "vacation", label: "Vacation" },
] as const;

const sizeOptionsByType: Record<Exclude<ProductDraft["productType"], "">, readonly string[]> = {
  ring: ["10", "12", "14", "16", "18", "20", "22"],
  earring: ["One Size"],
  bangle: ["2.2", "2.4", "2.6", "2.8"],
  chain: ["16 in", "18 in", "20 in", "22 in"],
  necklace: ["One Size"],
  set: ["One Size"],
};

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const skuPattern = /^[A-Z0-9][A-Z0-9._-]{2,63}$/u;
const canonicalStockPattern = /^(?:0|[1-9][0-9]*)$/u;
const canonicalMoneyPattern = /^(?:0|[1-9][0-9]*)(?:\.([0-9]{1,2}))?$/u;
const maximumInventoryQuantity = 1_000_000;
const maximumVariants = 200;

const steps: Array<{ number: Step; short: string; title: string }> = [
  { number: 1, short: "Product", title: "Product identity" },
  { number: 2, short: "Specs & media", title: "Jewellery specifications and photography" },
  { number: 3, short: "Options", title: "Sizes, prices and demo stock" },
  { number: 4, short: "Review", title: "Review and publish" },
];

const emptyDraft: ProductDraft = {
  name: "",
  slug: "",
  categorySlug: "",
  badge: "new",
  collection: "",
  occasion: "",
  description: "",
  productType: "",
  metal: "Yellow Gold",
  purity: "22K",
  stoneType: "No stone specified",
  grossWeightGrams: "",
  netMetalWeightGrams: "",
  stoneCarat: "",
  careInstructions: "Keep dry, store separately and request professional jewellery care at a Sunaar showroom.",
};

function makeVariant(index: number): VariantDraft {
  return {
    key: `${Date.now()}-${index}-${Math.random().toString(36).slice(2)}`,
    sku: "",
    size: "",
    price: "",
    openingStock: "0",
  };
}

function slugify(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLowerCase()
    .replace(/&/gu, " and ")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 100);
}

function normaliseSku(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9._-]/gu, "").slice(0, 64);
}

function moneyPaise(value: string): number | null {
  if (value.length > 17) return null;
  const match = canonicalMoneyPattern.exec(value);
  if (!match) return null;
  const [whole = "0", fraction = ""] = value.split(".");
  const paise = (BigInt(whole) * 100n) + BigInt(fraction.padEnd(2, "0") || "0");
  if (paise > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(paise);
}

function formatMoney(value: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
}

function derivedTags(categorySlug: string, occasion: string, collectionSlugs: string[]): string[] {
  return [...new Set([categorySlug, slugify(occasion), ...collectionSlugs].filter(Boolean))];
}

function canonicalStock(value: string): number | null {
  if (!canonicalStockPattern.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= maximumInventoryQuantity ? parsed : null;
}

function createWizardIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  const time = Date.now().toString(36);
  const random = `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  return `product-${time}-${random}`;
}

function fieldErrorId(field: string): string {
  return `new-product-${field.replace(/[^a-z0-9-]/giu, "-")}-error`;
}

function readError(error: unknown): string {
  return error instanceof Error ? error.message : "The product could not be saved. Please try again.";
}

function ErrorText({ field, errors }: { field: string; errors: FieldErrors }) {
  const message = errors[field];
  if (!message) return null;
  return <small className="creation-field-error" id={fieldErrorId(field)}>{message}</small>;
}

export default function ProductCreationWorkspace({
  onCancel,
  onSubmit,
  onUploadImage,
  onPublishProduct,
  onComplete,
}: ProductCreationWorkspaceProps) {
  const [step, setStep] = useState<Step>(1);
  const [draft, setDraft] = useState<ProductDraft>(emptyDraft);
  const [variants, setVariants] = useState<VariantDraft[]>([makeVariant(0)]);
  const [primaryImage, setPrimaryImage] = useState<ImageDraft | null>(null);
  const [alternateImage, setAlternateImage] = useState<ImageDraft | null>(null);
  const [primaryState, setPrimaryState] = useState<UploadState>("idle");
  const [alternateState, setAlternateState] = useState<UploadState>("idle");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<"draft" | "active" | null>(null);
  const [completed, setCompleted] = useState<CreatedProductSummary | null>(null);
  const [pendingCreatedDraft, setPendingCreatedDraft] = useState<CreatedProductSummary | null>(null);
  const [slugEdited, setSlugEdited] = useState(false);
  const [createIdempotencyKey] = useState(createWizardIdempotencyKey);
  const localUrls = useRef(new Set<string>());
  const uploadGeneration = useRef<Record<ProductImageSlot, number>>({ primary: 0, alternate: 0 });
  const topRef = useRef<HTMLElement>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const completionRef = useRef<HTMLElement>(null);

  useEffect(() => () => {
    uploadGeneration.current.primary += 1;
    uploadGeneration.current.alternate += 1;
    localUrls.current.forEach((url) => URL.revokeObjectURL(url));
    localUrls.current.clear();
  }, []);

  useEffect(() => {
    if (completed) completionRef.current?.focus();
  }, [completed]);

  useEffect(() => {
    if (!completed) stepHeadingRef.current?.focus();
  }, [completed, step]);

  const categoryLabel = categoryOptions.find((option) => option.value === draft.categorySlug)?.label ?? "";

  const inventorySummary = useMemo(() => {
    const validPrices = variants
      .map((variant) => moneyPaise(variant.price))
      .filter((value): value is number => value !== null && value > 0)
      .map((value) => value / 100);
    return {
      units: variants.reduce((sum, variant) => sum + (canonicalStock(variant.openingStock) ?? 0), 0),
      minimumPrice: validPrices.length ? Math.min(...validPrices) : 0,
      maximumPrice: validPrices.length ? Math.max(...validPrices) : 0,
    };
  }, [variants]);

  function updateDraft<K extends keyof ProductDraft>(field: K, value: ProductDraft[K]) {
    setDraft((current) => {
      const next = { ...current, [field]: value };
      if (field === "name" && !slugEdited) next.slug = slugify(String(value));
      return next;
    });
    setErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  function updateVariant(index: number, field: keyof Omit<VariantDraft, "key">, value: string) {
    setVariants((current) => current.map((variant, variantIndex) => (
      variantIndex === index ? { ...variant, [field]: value } : variant
    )));
    const errorKey = `variant-${index}-${field}`;
    setErrors((current) => {
      if (!current[errorKey]) return current;
      const next = { ...current };
      delete next[errorKey];
      return next;
    });
  }

  function validateStep(targetStep: Step): FieldErrors {
    const next: FieldErrors = {};

    if (targetStep === 1 || targetStep === 4) {
      const nameLength = draft.name.trim().length;
      if (nameLength < 3 || nameLength > 160) next.name = "Enter a product name from 3 to 160 characters.";
      if (draft.slug.length > 100 || !slugPattern.test(draft.slug)) {
        next.slug = "Use no more than 100 lowercase letters, numbers and single hyphens.";
      }
      if (!draft.categorySlug || draft.categorySlug.length > 100 || !slugPattern.test(draft.categorySlug)) {
        next.categorySlug = "Choose a valid jewellery type.";
      }
      if (!draft.productType || draft.productType !== draft.categorySlug) {
        next.productType = "Choose a jewellery type.";
      }
      if (!draft.metal) next.metal = "Choose a metal.";
      if (!draft.purity) next.purity = "Choose a purity.";
      if (!collectionOptions.some((collection) => collection.value === draft.collection)) {
        next.collection = "Choose an existing catalogue collection.";
      }
      const collectionSlugs = draft.collection ? [draft.collection] : [];
      if (derivedTags(draft.categorySlug, draft.occasion, collectionSlugs).length > 30) {
        next.collection = "The category, occasion and collection may create no more than 30 catalogue tags.";
      }
      if (!draft.occasion) next.occasion = "Choose the main occasion.";
    }

    if (targetStep === 2 || targetStep === 4) {
      const descriptionLength = draft.description.trim().length;
      if (descriptionLength < 40 || descriptionLength > 10_000) next.description = "Describe the piece, craft and showroom context in 40–10,000 characters.";
      const stoneTypeLength = draft.stoneType.trim().length;
      if (stoneTypeLength < 1 || stoneTypeLength > 120) next.stoneType = "Add a stone description in no more than 120 characters.";
      const grossWeight = Number(draft.grossWeightGrams);
      const netWeight = Number(draft.netMetalWeightGrams);
      const stoneCarat = draft.stoneCarat ? Number(draft.stoneCarat) : null;
      if (!Number.isFinite(grossWeight) || grossWeight <= 0 || grossWeight > 10_000) {
        next.grossWeightGrams = "Enter a positive synthetic gross weight up to 10,000 g.";
      }
      if (!Number.isFinite(netWeight) || netWeight <= 0 || netWeight > 10_000) {
        next.netMetalWeightGrams = "Enter a positive synthetic net metal weight up to 10,000 g.";
      } else if (Number.isFinite(grossWeight) && netWeight > grossWeight) {
        next.netMetalWeightGrams = "Net metal weight cannot exceed gross weight.";
      }
      if (stoneCarat !== null && (!Number.isFinite(stoneCarat) || stoneCarat <= 0 || stoneCarat > 1_000)) {
        next.stoneCarat = "Enter a positive synthetic stone carat up to 1,000, or leave blank.";
      }
      const careLength = draft.careInstructions.trim().length;
      if (careLength === 0 || careLength > 2_000) next.careInstructions = "Add jewellery care instructions in no more than 2,000 characters.";
      if (!primaryImage?.upload || primaryState !== "ready") next.primaryImage = "Upload a primary catalogue image before continuing.";
      if (alternateState === "uploading") next.alternateImage = "Wait for the alternate image upload to finish.";
      if (alternateState === "error") next.alternateImage = "Remove or replace the alternate image that failed to upload.";
    }

    if (targetStep === 3 || targetStep === 4) {
      if (variants.length === 0) next.variants = "Add at least one sellable variant.";
      if (variants.length > maximumVariants) next.variants = `A product may have no more than ${maximumVariants} variants.`;
      const seenSkus = new Set<string>();
      const seenOptions = new Set<string>();
      const distinctSizes = new Set<string>();
      variants.forEach((variant, index) => {
        if (!skuPattern.test(variant.sku)) {
          next[`variant-${index}-sku`] = "Use 3–64 uppercase letters, numbers, dots, underscores or hyphens; start with a letter or number.";
        } else if (seenSkus.has(variant.sku)) {
          next[`variant-${index}-sku`] = "Every variant needs a unique SKU.";
        }
        seenSkus.add(variant.sku);
        const supportedSizes = draft.productType ? sizeOptionsByType[draft.productType] : [];
        if (!variant.size || !supportedSizes.includes(variant.size)) {
          next[`variant-${index}-size`] = "Choose a size or length supported by this jewellery type.";
        } else {
          distinctSizes.add(variant.size);
          if (seenOptions.has(variant.size)) {
            next[`variant-${index}-size`] = "Every jewellery option combination must be unique.";
          }
          seenOptions.add(variant.size);
        }
        const priceValue = moneyPaise(variant.price);
        if (priceValue === null || priceValue <= 0) {
          next[`variant-${index}-price`] = "Enter a price above ₹0 with no more than 2 decimal places.";
        }
        if (canonicalStock(variant.openingStock) === null) {
          next[`variant-${index}-openingStock`] = "Enter digits only, from 0 to 1,000,000, without decimals or exponents.";
        }
      });
      if (distinctSizes.size > 19) next.variants = "A product may use no more than 19 distinct jewellery options.";
    }

    return next;
  }

  function firstInvalidStep(allErrors: FieldErrors): Step {
    const keys = Object.keys(allErrors);
    if (keys.some((key) => ["name", "slug", "categorySlug", "productType", "metal", "purity", "collection", "occasion"].includes(key))) return 1;
    if (keys.some((key) => ["description", "stoneType", "grossWeightGrams", "netMetalWeightGrams", "stoneCarat", "careInstructions", "primaryImage", "alternateImage"].includes(key))) return 2;
    return 3;
  }

  function moveTo(nextStep: Step) {
    if (pendingCreatedDraft && nextStep < 4) {
      setGlobalError(
        "This draft is already saved. Retry publication or return to the catalogue before changing product details.",
      );
      return;
    }
    if (nextStep > step) {
      const nextErrors = validateStep(step);
      if (Object.keys(nextErrors).length > 0) {
        setErrors(nextErrors);
        setGlobalError("Complete the highlighted fields before continuing.");
        window.setTimeout(() => document.querySelector<HTMLElement>(
          "[data-validation-invalid='true'], [aria-invalid='true']",
        )?.focus(), 0);
        return;
      }
    }
    setErrors({});
    setGlobalError(null);
    setStep(nextStep);
    window.setTimeout(() => topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
  }

  async function selectImage(event: ChangeEvent<HTMLInputElement>, slot: ProductImageSlot) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const errorKey = slot === "primary" ? "primaryImage" : "alternateImage";
    const setState = slot === "primary" ? setPrimaryState : setAlternateState;
    const setImage = slot === "primary" ? setPrimaryImage : setAlternateImage;
    const generation = uploadGeneration.current[slot] + 1;
    uploadGeneration.current[slot] = generation;
    const previousImage = slot === "primary" ? primaryImage : alternateImage;
    if (previousImage?.localUrl) {
      URL.revokeObjectURL(previousImage.localUrl);
      localUrls.current.delete(previousImage.localUrl);
    }
    setImage(null);

    if (!new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]).has(file.type)) {
      setErrors((current) => ({ ...current, [errorKey]: "Choose a JPG, PNG, WebP or AVIF image." }));
      setState("error");
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setErrors((current) => ({ ...current, [errorKey]: "Choose an image smaller than 12 MB." }));
      setState("error");
      return;
    }

    const localUrl = URL.createObjectURL(file);
    localUrls.current.add(localUrl);
    setImage({ fileName: file.name, upload: null, previewUrl: localUrl, localUrl });
    setState("uploading");
    setErrors((current) => {
      const next = { ...current };
      delete next[errorKey];
      return next;
    });

    try {
      const uploaded = await onUploadImage(file, slot);
      if (uploadGeneration.current[slot] !== generation) {
        URL.revokeObjectURL(localUrl);
        localUrls.current.delete(localUrl);
        return;
      }
      if (!uploaded.url.trim()) throw new Error("The image upload did not return a media URL.");
      setImage({ fileName: file.name, upload: uploaded, previewUrl: localUrl, localUrl });
      setState("ready");
    } catch (uploadError) {
      if (uploadGeneration.current[slot] !== generation) {
        URL.revokeObjectURL(localUrl);
        localUrls.current.delete(localUrl);
        return;
      }
      setState("error");
      setErrors((current) => ({ ...current, [errorKey]: readError(uploadError) }));
    }
  }

  function removeImage(slot: ProductImageSlot) {
    uploadGeneration.current[slot] += 1;
    const current = slot === "primary" ? primaryImage : alternateImage;
    if (current?.localUrl) {
      URL.revokeObjectURL(current.localUrl);
      localUrls.current.delete(current.localUrl);
    }
    if (slot === "primary") {
      setPrimaryImage(null);
      setPrimaryState("idle");
    } else {
      setAlternateImage(null);
      setAlternateState("idle");
    }
  }

  function addVariant() {
    if (variants.length >= maximumVariants) {
      setErrors((current) => ({ ...current, variants: `A product may have no more than ${maximumVariants} variants.` }));
      return;
    }
    setVariants((current) => [...current, makeVariant(current.length)]);
    window.setTimeout(() => document.querySelector<HTMLInputElement>(`#new-variant-${variants.length}-sku`)?.focus(), 0);
  }

  function removeVariant(index: number) {
    if (variants.length === 1) {
      setErrors((current) => ({ ...current, variants: "A product must keep at least one variant." }));
      return;
    }
    setVariants((current) => current.filter((_, variantIndex) => variantIndex !== index));
    setErrors({});
  }

  function duplicateVariant(index: number) {
    if (variants.length >= maximumVariants) {
      setErrors((current) => ({ ...current, variants: `A product may have no more than ${maximumVariants} variants.` }));
      return;
    }
    const source = variants[index];
    const copy: VariantDraft = {
      ...source,
      key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      sku: "",
      size: "",
      openingStock: "0",
    };
    setVariants((current) => [...current.slice(0, index + 1), copy, ...current.slice(index + 1)]);
  }

  async function submit(status: "draft" | "active") {
    const allErrors = validateStep(4);
    if (Object.keys(allErrors).length > 0) {
      const invalidStep = firstInvalidStep(allErrors);
      setErrors(allErrors);
      setGlobalError("This product is not ready yet. Complete the highlighted fields before saving.");
      setStep(invalidStep);
      window.setTimeout(() => topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
      return;
    }
    if (!primaryImage) return;

    setSubmitting(status);
    setGlobalError(null);
    let hasSafeDraft = Boolean(pendingCreatedDraft);
    try {
      const created = pendingCreatedDraft ?? await onSubmit({
        name: draft.name.trim(),
        slug: draft.slug,
        description: draft.description.trim(),
        categorySlug: draft.categorySlug,
        categoryName: categoryLabel,
        collectionSlugs: [draft.collection],
        occasions: [draft.occasion as NewProductInput["occasions"][number]],
        productType: draft.productType as NewProductInput["productType"],
        metal: draft.metal as NewProductInput["metal"],
        purity: draft.purity as NewProductInput["purity"],
        stoneType: draft.stoneType.trim(),
        grossWeightGrams: Number(draft.grossWeightGrams),
        netMetalWeightGrams: Number(draft.netMetalWeightGrams),
        stoneCarat: draft.stoneCarat ? Number(draft.stoneCarat) : null,
        certificationStatus: "showroom_confirmation_required",
        specificationStatus: "synthetic",
        commerceMode: "demo",
        careInstructions: draft.careInstructions.trim(),
        badge: draft.badge || null,
        tags: derivedTags(draft.categorySlug, draft.occasion, [draft.collection]),
        media: [primaryImage, alternateImage]
          .filter((image): image is ImageDraft => Boolean(image?.upload))
          .map((image, index) => ({
            id: image.upload?.id ?? "",
            url: image.upload?.url ?? "",
            alt: index === 0 ? `${draft.name.trim()}, full piece` : `${draft.name.trim()}, supporting jewellery view`,
            width: image.upload?.width ?? 0,
            height: image.upload?.height ?? 0,
            position: index === 0 ? 0 : 1,
          })),
        variants: variants.map((variant) => ({
          sku: variant.sku,
          size: variant.size as NewProductInput["variants"][number]["size"],
          optionValues: { size: variant.size },
          pricePaise: moneyPaise(variant.price) ?? 0,
          compareAtPricePaise: null,
          openingStock: canonicalStock(variant.openingStock) ?? 0,
          active: true,
        })),
      }, createIdempotencyKey);
      hasSafeDraft = true;
      setPendingCreatedDraft(created);
      const finalProduct = status === "active" ? await onPublishProduct(created.id) : created;
      setCompleted(finalProduct);
      onComplete?.(finalProduct);
    } catch (submitError) {
      setGlobalError(
        status === "active" && hasSafeDraft
          ? `The draft is safely saved, but publication did not finish. Retry Publish product; this will not create a duplicate. ${readError(submitError)}`
          : readError(submitError),
      );
    } finally {
      setSubmitting(null);
    }
  }

  function confirmCancel() {
    const hasWork = draft.name || draft.description || primaryImage || variants.some((variant) => variant.sku || variant.price);
    if (hasWork && !window.confirm("Discard this new product draft? Uploaded media may remain in the media library.")) return;
    onCancel();
  }

  if (completed) {
    return (
      <section
        className="product-creation-workspace creation-complete"
        aria-labelledby="creation-complete-title"
        aria-live="polite"
        ref={completionRef}
        tabIndex={-1}
      >
        <div className="creation-complete-mark" aria-hidden="true">S</div>
        <p className="eyebrow">CATALOGUE / PRODUCT CREATED</p>
        <h1 id="creation-complete-title">Ready for<br />demo review.</h1>
        <p>
          <strong>{completed.name}</strong> was saved as {completed.status === "active" ? "published" : "a draft"}.
          Its synthetic specifications, options and demo stock are ready for catalogue operations.
        </p>
        <button type="button" className="creation-primary-action" onClick={onCancel}>Return to catalogue <span aria-hidden="true">→</span></button>
      </section>
    );
  }

  return (
    <section className="product-creation-workspace" aria-labelledby="creation-title" ref={topRef}>
      <header className="creation-heading">
        <div>
          <button className="workspace-back" type="button" onClick={confirmCancel}>← Return to catalogue</button>
          <p className="eyebrow">CATALOGUE / NEW PRODUCT</p>
          <h1 id="creation-title">Create a<br />new piece.</h1>
        </div>
        <p className="creation-heading-note">Uploaded imagery, synthetic specifications, jewellery options and demo stock—assembled into one review-ready product.</p>
      </header>

      <nav className="creation-steps" aria-label="New product progress">
        {steps.map((item) => (
          <button
            key={item.number}
            type="button"
            className={item.number === step ? "is-active" : item.number < step ? "is-complete" : undefined}
            onClick={() => item.number <= step && moveTo(item.number)}
            aria-current={item.number === step ? "step" : undefined}
            disabled={item.number > step || Boolean(pendingCreatedDraft)}
          >
            <span>0{item.number}</span>
            <strong>{item.short}</strong>
            <i aria-hidden="true">{item.number < step ? "✓" : "—"}</i>
          </button>
        ))}
      </nav>

      <div className="creation-stage-heading">
        <span>STEP 0{step} / 04</span>
        <h2 ref={stepHeadingRef} tabIndex={-1}>{steps[step - 1].title}</h2>
        <p>{step === 1
          ? "Give the piece a clear customer-facing identity and place it in the right edit."
          : step === 2
            ? "Record synthetic jewellery specifications and map the exact images customers will see."
            : step === 3
              ? "Each size or length is a stable demo SKU with its own option signature and opening stock."
              : "Check every customer-facing and operational detail before it enters the demo catalogue."}</p>
      </div>

      {globalError ? <p className="creation-error-summary" role="alert">{globalError}</p> : null}

      {step === 1 ? (
        <div className="creation-form-grid creation-identity-panel">
          <label className="creation-field creation-field-wide">
            <span>Product name</span>
            <input
              name="productName"
              value={draft.name}
              onChange={(event) => updateDraft("name", event.target.value)}
              placeholder="e.g. Heritage Kundan Necklace Set"
              minLength={3}
              maxLength={160}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? fieldErrorId("name") : "product-name-note"}
              required
            />
            <small className="creation-field-note" id="product-name-note">Use the exact name customers will search for.</small>
            <ErrorText field="name" errors={errors} />
          </label>
          <label className="creation-field">
            <span>URL slug</span>
            <div className="creation-prefix-input"><em>sunaar.local/product/</em><input
              name="slug"
              value={draft.slug}
              onChange={(event) => {
                setSlugEdited(true);
                updateDraft("slug", slugify(event.target.value));
              }}
              placeholder="heritage-kundan-necklace-set"
              maxLength={100}
              aria-invalid={Boolean(errors.slug)}
              aria-describedby={errors.slug ? fieldErrorId("slug") : undefined}
              required
            /></div>
            <ErrorText field="slug" errors={errors} />
          </label>
          <label className="creation-field">
            <span>Jewellery type</span>
            <select
              name="productType"
              value={draft.productType}
              onChange={(event) => {
                const productType = event.target.value as ProductDraft["productType"];
                updateDraft("productType", productType);
                updateDraft("categorySlug", productType);
                setVariants((current) => current.map((variant) => ({ ...variant, size: "" })));
              }}
              aria-invalid={Boolean(errors.productType)}
              aria-describedby={errors.productType ? fieldErrorId("productType") : undefined}
              required
            >
              <option value="">Select jewellery type</option>
              {categoryOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
            <ErrorText field="productType" errors={errors} />
          </label>
          <label className="creation-field">
            <span>Metal</span>
            <select
              name="metal"
              value={draft.metal}
              onChange={(event) => updateDraft("metal", event.target.value as ProductDraft["metal"])}
              aria-invalid={Boolean(errors.metal)}
              aria-describedby={errors.metal ? fieldErrorId("metal") : undefined}
              required
            >
              <option value="Yellow Gold">Yellow Gold</option>
              <option value="Rose Gold">Rose Gold</option>
              <option value="Dual-tone Gold">Dual-tone Gold</option>
            </select>
            <ErrorText field="metal" errors={errors} />
          </label>
          <label className="creation-field">
            <span>Purity</span>
            <select
              name="purity"
              value={draft.purity}
              onChange={(event) => updateDraft("purity", event.target.value as ProductDraft["purity"])}
              aria-invalid={Boolean(errors.purity)}
              aria-describedby={errors.purity ? fieldErrorId("purity") : undefined}
              required
            >
              <option value="22K">22K</option>
              <option value="18K">18K</option>
            </select>
            <ErrorText field="purity" errors={errors} />
          </label>
          <label className="creation-field">
            <span>Collection</span>
            <select
              name="collection"
              value={draft.collection}
              onChange={(event) => updateDraft("collection", event.target.value)}
              aria-invalid={Boolean(errors.collection)}
              aria-describedby={errors.collection ? fieldErrorId("collection") : undefined}
              required
            >
              <option value="">Select collection</option>
              {collectionOptions.map((collection) => (
                <option key={collection.value} value={collection.value}>{collection.label}</option>
              ))}
            </select>
            <ErrorText field="collection" errors={errors} />
          </label>
          <label className="creation-field">
            <span>Occasion</span>
            <select
              name="occasion"
              value={draft.occasion}
              onChange={(event) => updateDraft("occasion", event.target.value)}
              aria-invalid={Boolean(errors.occasion)}
              aria-describedby={errors.occasion ? fieldErrorId("occasion") : undefined}
              required
            >
              <option value="">Select main occasion</option>
              {occasionOptions.map((occasion) => <option key={occasion.value} value={occasion.value}>{occasion.label}</option>)}
            </select>
            <ErrorText field="occasion" errors={errors} />
          </label>
          <label className="creation-field">
            <span>Catalogue badge</span>
            <select
              name="badge"
              value={draft.badge}
              onChange={(event) => updateDraft("badge", event.target.value as ProductDraft["badge"])}
            >
              <option value="">No badge</option>
              <option value="new">New</option>
              <option value="bestseller">Bestseller</option>
              <option value="limited">Limited</option>
            </select>
          </label>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="creation-story-layout">
          <div className="creation-copy-fields">
            <label className="creation-field">
              <span>Product description</span>
              <textarea
                name="description"
                value={draft.description}
                onChange={(event) => updateDraft("description", event.target.value)}
                placeholder="Describe the piece, goldsmith craft, stone setting and showroom confirmation context…"
                minLength={40}
                maxLength={10_000}
                rows={7}
                aria-invalid={Boolean(errors.description)}
                aria-describedby={errors.description ? fieldErrorId("description") : "description-count"}
                required
              />
              <small className="creation-field-note" id="description-count">{draft.description.trim().length} / 10,000 characters · minimum 40</small>
              <ErrorText field="description" errors={errors} />
            </label>
            <label className="creation-field">
              <span>Stone type</span>
              <input
                name="stoneType"
                value={draft.stoneType}
                onChange={(event) => updateDraft("stoneType", event.target.value)}
                placeholder="e.g. Kundan and emerald · or No stone specified"
                maxLength={120}
                aria-invalid={Boolean(errors.stoneType)}
                aria-describedby={errors.stoneType ? fieldErrorId("stoneType") : undefined}
                required
              />
              <ErrorText field="stoneType" errors={errors} />
            </label>
            <label className="creation-field">
              <span>Synthetic gross weight (g)</span>
              <input
                name="grossWeightGrams"
                type="number"
                min="0.01"
                max="10000"
                step="0.01"
                value={draft.grossWeightGrams}
                onChange={(event) => updateDraft("grossWeightGrams", event.target.value)}
                placeholder="12.40"
                aria-invalid={Boolean(errors.grossWeightGrams)}
                aria-describedby={errors.grossWeightGrams ? fieldErrorId("grossWeightGrams") : undefined}
                required
              />
              <ErrorText field="grossWeightGrams" errors={errors} />
            </label>
            <label className="creation-field">
              <span>Synthetic net metal weight (g)</span>
              <input
                name="netMetalWeightGrams"
                type="number"
                min="0.01"
                max="10000"
                step="0.01"
                value={draft.netMetalWeightGrams}
                onChange={(event) => updateDraft("netMetalWeightGrams", event.target.value)}
                placeholder="11.20"
                aria-invalid={Boolean(errors.netMetalWeightGrams)}
                aria-describedby={errors.netMetalWeightGrams ? fieldErrorId("netMetalWeightGrams") : undefined}
                required
              />
              <ErrorText field="netMetalWeightGrams" errors={errors} />
            </label>
            <label className="creation-field">
              <span>Synthetic stone carat (optional)</span>
              <input
                name="stoneCarat"
                type="number"
                min="0.01"
                max="1000"
                step="0.01"
                value={draft.stoneCarat}
                onChange={(event) => updateDraft("stoneCarat", event.target.value)}
                placeholder="0.45"
                aria-invalid={Boolean(errors.stoneCarat)}
                aria-describedby={errors.stoneCarat ? fieldErrorId("stoneCarat") : undefined}
              />
              <ErrorText field="stoneCarat" errors={errors} />
            </label>
            <label className="creation-field">
              <span>Care instructions</span>
              <textarea
                name="careInstructions"
                value={draft.careInstructions}
                onChange={(event) => updateDraft("careInstructions", event.target.value)}
                placeholder="Keep dry, store separately and request professional jewellery care at a Sunaar showroom."
                rows={3}
                maxLength={2_000}
                aria-invalid={Boolean(errors.careInstructions)}
                aria-describedby={errors.careInstructions ? fieldErrorId("careInstructions") : "care-note"}
                required
              />
              <small className="creation-field-note" id="care-note">Certification: showroom confirmation required · specification status: synthetic demo.</small>
              <ErrorText field="careInstructions" errors={errors} />
            </label>
          </div>

          <section className="creation-media-panel" aria-labelledby="creation-media-title">
            <header><span>PRODUCT PHOTOGRAPHY</span><strong id="creation-media-title">Upload final imagery</strong></header>
            <ImagePicker
              slot="primary"
              label="Primary image"
              image={primaryImage}
              state={primaryState}
              required
              error={errors.primaryImage}
              onChange={(event) => void selectImage(event, "primary")}
              onRemove={() => removeImage("primary")}
            />
            <ImagePicker
              slot="alternate"
              label="Alternate image"
              image={alternateImage}
              state={alternateState}
              error={errors.alternateImage}
              onChange={(event) => void selectImage(event, "alternate")}
              onRemove={() => removeImage("alternate")}
            />
            <p className="creation-media-guidance">Portrait 4:5 recommended · full jewellery piece visible · 1600 px tall recommended · no text overlays · 12 MB maximum</p>
          </section>
        </div>
      ) : null}

      {step === 3 ? (
        <section className="creation-variants" aria-labelledby="creation-variants-title">
          <header>
            <div><span>DEMO OPTIONS & INVENTORY</span><h3 id="creation-variants-title">Jewellery option matrix</h3></div>
            <div><strong>{variants.length}</strong><small>OPTIONS</small><strong>{inventorySummary.units}</strong><small>DEMO UNITS</small></div>
          </header>
          {errors.variants ? <p className="creation-field-error variant-general-error" id={fieldErrorId("variants")}>{errors.variants}</p> : null}
          <div className="creation-variant-list">
            {variants.map((variant, index) => (
              <article className="creation-variant-card" key={variant.key}>
                <header>
                  <span>VARIANT {String(index + 1).padStart(2, "0")}</span>
                  <div>
                    <button type="button" onClick={() => duplicateVariant(index)} disabled={variants.length >= maximumVariants}>Duplicate</button>
                    <button type="button" onClick={() => removeVariant(index)} aria-label={`Remove variant ${index + 1}`}>Remove</button>
                  </div>
                </header>
                <div className="creation-variant-grid">
                  <label className="creation-field variant-sku">
                    <span>SKU</span>
                    <input
                      id={`new-variant-${index}-sku`}
                      aria-label={`SKU ${index + 1}`}
                      value={variant.sku}
                      onChange={(event) => updateVariant(index, "sku", normaliseSku(event.target.value))}
                      placeholder="SUN-KG-01-ONESIZE"
                      maxLength={64}
                      aria-invalid={Boolean(errors[`variant-${index}-sku`])}
                      aria-describedby={errors[`variant-${index}-sku`] ? fieldErrorId(`variant-${index}-sku`) : undefined}
                      required
                    />
                    <ErrorText field={`variant-${index}-sku`} errors={errors} />
                  </label>
                  <label className="creation-field">
                    <span>Size</span>
                    <select
                      aria-label={`Size ${index + 1}`}
                      value={variant.size}
                      onChange={(event) => updateVariant(index, "size", event.target.value)}
                      aria-invalid={Boolean(errors[`variant-${index}-size`])}
                      aria-describedby={errors[`variant-${index}-size`] ? fieldErrorId(`variant-${index}-size`) : undefined}
                      required
                    >
                      <option value="">Select</option>
                      {(draft.productType ? sizeOptionsByType[draft.productType] : []).map((size) => (
                        <option key={size} value={size}>{size}</option>
                      ))}
                    </select>
                    <ErrorText field={`variant-${index}-size`} errors={errors} />
                  </label>
                  <label className="creation-field">
                    <span>Demo price</span>
                    <div className="creation-money-input"><em>₹</em><input
                      type="text"
                      inputMode="decimal"
                      aria-label={`Price ${index + 1}`}
                      value={variant.price}
                      onChange={(event) => updateVariant(index, "price", event.target.value)}
                      placeholder="79990"
                      pattern="(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?"
                      maxLength={17}
                      aria-invalid={Boolean(errors[`variant-${index}-price`])}
                      aria-describedby={errors[`variant-${index}-price`] ? fieldErrorId(`variant-${index}-price`) : undefined}
                      required
                    /></div>
                    <ErrorText field={`variant-${index}-price`} errors={errors} />
                  </label>
                  <label className="creation-field">
                    <span>Demo opening stock</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label={`Opening stock ${index + 1}`}
                      value={variant.openingStock}
                      onChange={(event) => updateVariant(index, "openingStock", event.target.value)}
                      pattern="[0-9]*"
                      maxLength={7}
                      aria-invalid={Boolean(errors[`variant-${index}-openingStock`])}
                      aria-describedby={errors[`variant-${index}-openingStock`] ? fieldErrorId(`variant-${index}-openingStock`) : undefined}
                      required
                    />
                    <ErrorText field={`variant-${index}-openingStock`} errors={errors} />
                  </label>
                </div>
              </article>
            ))}
          </div>
          <button className="add-variant-button" type="button" onClick={addVariant} disabled={variants.length >= maximumVariants}><span aria-hidden="true">＋</span> {variants.length >= maximumVariants ? "Variant limit reached" : "Add another variant"}</button>
        </section>
      ) : null}

      {step === 4 ? (
        <div className="creation-review">
          <section className="creation-review-visual" aria-label="Product media review">
            {primaryImage ? <img src={primaryImage.previewUrl} alt={`${draft.name}, primary preview`} /> : null}
            {alternateImage ? <img src={alternateImage.previewUrl} alt={`${draft.name}, alternate preview`} /> : null}
            <span>{categoryLabel} / {draft.occasion}</span>
          </section>
          <div className="creation-review-details">
            <section>
              <span>PRODUCT IDENTITY</span>
              <h3>{draft.name}</h3>
              <p>{draft.description}</p>
              <dl>
                <div><dt>URL</dt><dd>/product/{draft.slug}</dd></div>
                <div><dt>Collections</dt><dd>{draft.collection}</dd></div>
                <div><dt>Type</dt><dd>{draft.productType}</dd></div>
                <div><dt>Metal / purity</dt><dd>{draft.metal} · {draft.purity}</dd></div>
                <div><dt>Stone</dt><dd>{draft.stoneType}</dd></div>
                <div><dt>Synthetic weights</dt><dd>{draft.grossWeightGrams} g gross · {draft.netMetalWeightGrams} g net</dd></div>
                <div><dt>Certification</dt><dd>Showroom confirmation required</dd></div>
                <div><dt>Status</dt><dd>Synthetic local demo specification</dd></div>
              </dl>
            </section>
            <section className="creation-review-stock">
              <span>DEMO COMMERCE SUMMARY</span>
              <div>
                <article><small>OPTIONS</small><strong>{variants.length}</strong></article>
                <article><small>DEMO UNITS</small><strong>{inventorySummary.units}</strong></article>
                <article><small>DEMO PRICE RANGE</small><strong>{inventorySummary.minimumPrice === inventorySummary.maximumPrice
                  ? formatMoney(inventorySummary.minimumPrice)
                  : `${formatMoney(inventorySummary.minimumPrice)}–${formatMoney(inventorySummary.maximumPrice)}`}</strong></article>
              </div>
              <div className="creation-review-variants">
                {variants.map((variant, index) => (
                  <div key={variant.key}>
                    <span>{variant.size}</span>
                    <code>{variant.sku}</code>
                    <strong>{formatMoney(Number(variant.price))}</strong>
                    <em>{variant.openingStock} units</em>
                    <button type="button" onClick={() => moveTo(3)} disabled={Boolean(pendingCreatedDraft)} aria-label={`Edit variant ${index + 1}`}>Edit</button>
                  </div>
                ))}
              </div>
            </section>
            <section className="creation-publish-choice" aria-labelledby="publish-choice-title">
              <span>FINAL ACTION</span>
              <h3 id="publish-choice-title">Choose how this piece enters the catalogue.</h3>
              <div>
                <button type="button" onClick={() => void submit("draft")} disabled={Boolean(submitting)}>
                  <small>KEEP PRIVATE</small><strong>{submitting === "draft" ? "Saving…" : "Save local demo draft"}</strong><em>Continue editing before it appears in the local demo.</em>
                </button>
                <button className="is-publish" type="button" onClick={() => void submit("active")} disabled={Boolean(submitting)}>
                  <small>DEMO PUBLISH</small><strong>{submitting === "active" ? "Publishing…" : "Publish to demo storefront"}</strong><em>Visible locally only; no genuine offer, payment or stock promise.</em>
                </button>
              </div>
            </section>
          </div>
        </div>
      ) : null}

      <footer className="creation-footer">
        <span>STEP {step} OF 4</span>
        <div>
          {step > 1 ? <button type="button" onClick={() => moveTo((step - 1) as Step)} disabled={Boolean(submitting) || Boolean(pendingCreatedDraft)}>Back</button> : null}
          {step < 4 ? <button className="creation-primary-action" type="button" onClick={() => moveTo((step + 1) as Step)} disabled={primaryState === "uploading" || alternateState === "uploading"}>Continue <span aria-hidden="true">→</span></button> : null}
        </div>
      </footer>
    </section>
  );
}

type ImagePickerProps = {
  slot: ProductImageSlot;
  label: string;
  image: ImageDraft | null;
  state: UploadState;
  required?: boolean;
  error?: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onRemove: () => void;
};

function ImagePicker({ slot, label, image, state, required = false, error, onChange, onRemove }: ImagePickerProps) {
  const inputId = `new-product-${slot}-image`;
  const errorId = fieldErrorId(`${slot}Image`);
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className={`creation-image-picker has-${state}`}>
      {image ? (
        <figure>
          <img src={image.previewUrl} alt={`${label} preview`} />
          <figcaption>
            <span>{state === "uploading" ? "Uploading…" : state === "ready" ? "Upload complete" : "Upload needs attention"}</span>
            <strong>{image.fileName}</strong>
          </figcaption>
          <button type="button" onClick={onRemove} aria-label={`Remove ${label.toLowerCase()}`}>Remove</button>
        </figure>
      ) : (
        <button
          className="creation-image-trigger"
          type="button"
          onClick={() => inputRef.current?.click()}
          aria-label={`Choose ${label.toLowerCase()}`}
          data-validation-invalid={error ? "true" : undefined}
          aria-describedby={error ? errorId : undefined}
        >
          <span aria-hidden="true">＋</span>
          <strong>{label}{required ? " *" : ""}</strong>
          <small>{required ? "Required storefront image" : "Optional second view"}</small>
        </button>
      )}
      <input
        ref={inputRef}
        id={inputId}
        className="creation-file-input"
        type="file"
        tabIndex={-1}
        accept="image/jpeg,image/png,image/webp,image/avif"
        aria-label={label}
        onChange={onChange}
      />
      {image ? (
        <button
          className="creation-replace-image"
          type="button"
          onClick={() => inputRef.current?.click()}
          data-validation-invalid={error ? "true" : undefined}
          aria-describedby={error ? errorId : undefined}
        >
          Replace {label.toLowerCase()}
        </button>
      ) : null}
      {error ? <small className="creation-field-error" id={errorId} role="alert">{error}</small> : null}
      <span className="sr-only" role="status" aria-live="polite">
        {state === "uploading" ? `${label} upload in progress.` : state === "ready" ? `${label} upload complete.` : ""}
      </span>
    </div>
  );
}
