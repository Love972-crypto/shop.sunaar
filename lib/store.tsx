"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { Product } from "./catalog-model";
import {
  addCartItem,
  addWishlistItem,
  type ApiCart,
  type ApiWishlist,
  CommerceClientError,
  ensureGuestSession,
  readCart,
  readProductDetail,
  readWishlist,
  removeCartItem,
  removeWishlistItem,
  updateCartItem,
} from "./commerce-client";
import { selectAvailableVariant } from "./variant-selection";

type StoreContextValue = {
  cart: ApiCart;
  wishlist: ApiWishlist;
  productsBySlug: Record<string, Product>;
  cartCount: number;
  hydrated: boolean;
  pending: boolean;
  error: string;
  addToCart: (
    product: Product,
    optionValues: Record<string, string>,
    quantity?: number,
  ) => Promise<void>;
  removeFromCart: (itemId: string) => Promise<void>;
  updateQuantity: (itemId: string, quantity: number) => Promise<void>;
  updateSize: (
    itemId: string,
    productSlug: string,
    optionValues: Record<string, string>,
  ) => Promise<void>;
  toggleWishlist: (product: Product, optionValues?: Record<string, string>) => Promise<void>;
  moveToWishlist: (itemId: string) => Promise<void>;
  clearCart: () => Promise<void>;
  retry: () => Promise<void>;
};

const emptyCart: ApiCart = {
  id: "",
  sessionId: "",
  items: [],
  itemCount: 0,
  subtotalPaise: 0,
  currency: "INR",
  updatedAt: "",
};

const emptyWishlist: ApiWishlist = {
  id: "",
  sessionId: "",
  items: [],
  updatedAt: "",
};

const StoreContext = createContext<StoreContextValue | null>(null);

function errorMessage(error: unknown): string {
  if (error instanceof CommerceClientError) return error.message;
  return error instanceof Error ? error.message : "The commerce service could not be reached.";
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [cart, setCart] = useState<ApiCart>(emptyCart);
  const [wishlist, setWishlist] = useState<ApiWishlist>(emptyWishlist);
  const [productsBySlug, setProductsBySlug] = useState<Record<string, Product>>({});
  const [hydrated, setHydrated] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const broadcast = useRef<BroadcastChannel | null>(null);
  const disposed = useRef(false);

  const loadCartProducts = useCallback(async (nextCart: ApiCart) => {
    const slugs = [...new Set(nextCart.items.map((item) => item.productSlug))];
    const products = await Promise.all(slugs.map((slug) => readProductDetail(slug)));
    if (!disposed.current) {
      setProductsBySlug((current) => ({
        ...current,
        ...Object.fromEntries(products.map((product) => [product.slug, product])),
      }));
    }
  }, []);

  const publishState = useCallback(
    async (nextCart: ApiCart, nextWishlist: ApiWishlist, announce = true) => {
      if (disposed.current) return;
      setCart(nextCart);
      setWishlist(nextWishlist);
      await loadCartProducts(nextCart);
      if (announce) broadcast.current?.postMessage("refresh");
    },
    [loadCartProducts],
  );

  const refresh = useCallback(async (announce = false) => {
    const [nextCart, nextWishlist] = await Promise.all([readCart(), readWishlist()]);
    await publishState(nextCart, nextWishlist, announce);
  }, [publishState]);

  const initialize = useCallback(async () => {
    setPending(true);
    setError("");
    try {
      await ensureGuestSession();
      await refresh();
    } catch (initializationError) {
      if (!disposed.current) setError(errorMessage(initializationError));
    } finally {
      if (!disposed.current) {
        setHydrated(true);
        setPending(false);
      }
    }
  }, [refresh]);

  useEffect(() => {
    disposed.current = false;
    broadcast.current = new BroadcastChannel("sunaar:commerce:v1");
    broadcast.current.addEventListener("message", () => void refresh().catch(() => undefined));
    const onFocus = () => void refresh().catch(() => undefined);
    window.addEventListener("focus", onFocus);
    queueMicrotask(() => void initialize());
    return () => {
      disposed.current = true;
      window.removeEventListener("focus", onFocus);
      broadcast.current?.close();
      broadcast.current = null;
    };
  }, [initialize, refresh]);

  useEffect(() => {
    document.documentElement.dataset.storeHydrated = hydrated ? "true" : "false";
    return () => {
      delete document.documentElement.dataset.storeHydrated;
    };
  }, [hydrated]);

  const runMutation = useCallback(async <T,>(mutation: () => Promise<T>, apply: (value: T) => void) => {
    setPending(true);
    setError("");
    try {
      const value = await mutation();
      if (!disposed.current) apply(value);
      broadcast.current?.postMessage("refresh");
    } catch (mutationError) {
      const message = errorMessage(mutationError);
      if (!disposed.current) setError(message);
      throw mutationError;
    } finally {
      if (!disposed.current) setPending(false);
    }
  }, []);

  const resolveVariant = useCallback(async (
    product: Product,
    optionValues: Record<string, string> = {},
  ) => {
    const detailed = product.variants ? product : await readProductDetail(product.slug);
    const variant = selectAvailableVariant(detailed.variants ?? [], optionValues);
    if (!variant) {
      throw new CommerceClientError("That jewellery option is unavailable.", 409, "VARIANT_UNAVAILABLE");
    }
    setProductsBySlug((current) => ({ ...current, [detailed.slug]: detailed }));
    return variant;
  }, []);

  const addToCart = useCallback(async (
    product: Product,
    optionValues: Record<string, string>,
    quantity = 1,
  ) => {
    const variant = await resolveVariant(product, optionValues);
    await runMutation(
      () => addCartItem(variant.id, quantity),
      (nextCart) => {
        setCart(nextCart);
        void loadCartProducts(nextCart);
      },
    );
  }, [loadCartProducts, resolveVariant, runMutation]);

  const removeFromCart = useCallback(async (itemId: string) => {
    await runMutation(
      () => removeCartItem(itemId),
      (nextCart) => setCart(nextCart),
    );
  }, [runMutation]);

  const updateQuantity = useCallback(async (itemId: string, quantity: number) => {
    await runMutation(
      () => updateCartItem(itemId, { quantity: Math.max(1, Math.min(10, quantity)) }),
      (nextCart) => setCart(nextCart),
    );
  }, [runMutation]);

  const updateSize = useCallback(async (
    itemId: string,
    productSlug: string,
    optionValues: Record<string, string>,
  ) => {
    const product = await readProductDetail(productSlug);
    const variant = selectAvailableVariant(product.variants ?? [], optionValues);
    if (!variant) {
      throw new CommerceClientError("That jewellery option is unavailable.", 409, "VARIANT_UNAVAILABLE");
    }
    await runMutation(
      () => updateCartItem(itemId, { variantId: variant.id }),
      (nextCart) => setCart(nextCart),
    );
  }, [runMutation]);

  const toggleWishlist = useCallback(async (
    product: Product,
    optionValues: Record<string, string> = {},
  ) => {
    const existing = wishlist.items.filter((item) => item.productSlug === product.slug);
    if (existing.length > 0) {
      await runMutation(
        async () => {
          let next = wishlist;
          for (const item of existing) next = await removeWishlistItem(item.variantId);
          return next;
        },
        (nextWishlist) => setWishlist(nextWishlist),
      );
      return;
    }
    const variant = await resolveVariant(product, optionValues);
    await runMutation(
      () => addWishlistItem(variant.id),
      (nextWishlist) => setWishlist(nextWishlist),
    );
  }, [resolveVariant, runMutation, wishlist]);

  const moveToWishlist = useCallback(async (itemId: string) => {
    const line = cart.items.find((item) => item.id === itemId);
    if (!line) return;
    setPending(true);
    setError("");
    try {
      let nextWishlist = wishlist;
      if (!wishlist.items.some((item) => item.productSlug === line.productSlug)) {
        nextWishlist = await addWishlistItem(line.variantId);
      }
      const nextCart = await removeCartItem(line.id);
      setWishlist(nextWishlist);
      setCart(nextCart);
      broadcast.current?.postMessage("refresh");
    } catch (moveError) {
      setError(errorMessage(moveError));
      throw moveError;
    } finally {
      setPending(false);
    }
  }, [cart, wishlist]);

  const clearCart = useCallback(async () => {
    setPending(true);
    try {
      let nextCart = cart;
      for (const item of cart.items) nextCart = await removeCartItem(item.id);
      setCart(nextCart);
      broadcast.current?.postMessage("refresh");
    } finally {
      setPending(false);
    }
  }, [cart]);

  const value: StoreContextValue = {
    cart,
    wishlist,
    productsBySlug,
    cartCount: cart.itemCount,
    hydrated,
    pending,
    error,
    addToCart,
    removeFromCart,
    updateQuantity,
    updateSize,
    toggleWishlist,
    moveToWishlist,
    clearCart,
    retry: initialize,
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const value = useContext(StoreContext);
  if (!value) throw new Error("useStore must be used within StoreProvider");
  return value;
}
