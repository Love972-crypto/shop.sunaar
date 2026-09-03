import type { Product } from "./catalog-model";

export type CatalogQuery = Record<string, string | string[] | undefined>;

function valueOf(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export function getCatalogState(query: CatalogQuery) {
  return {
    q: valueOf(query.q).trim(),
    collection: valueOf(query.collection),
    productType: valueOf(query.productType || query.category),
    category: valueOf(query.productType || query.category),
    occasion: valueOf(query.occasion),
    metal: valueOf(query.metal || query.color),
    color: valueOf(query.metal || query.color),
    purity: valueOf(query.purity),
    stone: valueOf(query.stone),
    size: valueOf(query.size),
    max: valueOf(query.max),
    stock: valueOf(query.stock),
    sort: valueOf(query.sort) || "featured",
  };
}

export function filterCatalog(
  query: CatalogQuery,
  source: Product[],
  lockedCollection?: string,
) {
  const state = getCatalogState(query);
  const search = state.q.toLocaleLowerCase();
  const max = Number(state.max);

  const filtered = source.filter((product) => {
    const searchMatch =
      !search ||
      [
        product.name,
        product.collectionName,
        product.categoryLabel,
        product.description,
        product.productType,
        product.metal,
        product.purity,
        product.stoneType,
        ...product.occasions,
        ...product.sizes,
        ...product.tags,
      ]
        .join(" ")
        .toLocaleLowerCase()
        .includes(search);

    return (
      (!lockedCollection || product.collectionSlug === lockedCollection) &&
      (!state.collection || product.collectionSlug === state.collection) &&
      searchMatch &&
      (!state.productType || product.productType === state.productType) &&
      (!state.occasion || product.occasions.some((occasion) => occasion.toLowerCase() === state.occasion.toLowerCase())) &&
      (!state.metal || product.metal.toLowerCase().replaceAll(" ", "-") === state.metal) &&
      (!state.purity || product.purity.toLowerCase() === state.purity.toLowerCase()) &&
      (!state.stone || product.stoneType.toLowerCase().replaceAll(" ", "-").includes(state.stone)) &&
      (!state.size || product.sizes.includes(state.size)) &&
      (!state.stock || state.stock !== "in-stock" || product.inStock !== false) &&
      (!max || product.price <= max)
    );
  });

  return filtered.toSorted((left, right) => {
    if (state.sort === "price-low") return left.price - right.price;
    if (state.sort === "price-high") return right.price - left.price;
    if (state.sort === "newest") return right.id.localeCompare(left.id, undefined, { numeric: true });
    return left.id.localeCompare(right.id, undefined, { numeric: true });
  });
}
