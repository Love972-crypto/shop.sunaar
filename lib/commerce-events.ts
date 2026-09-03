type CommerceEventName =
  | "view_item"
  | "select_item"
  | "add_to_wishlist"
  | "add_to_cart"
  | "search"
  | "begin_checkout"
  | "local_order_complete";

type CommerceEventDetail = Record<string, boolean | number | string | undefined>;

export function trackCommerceEvent(name: CommerceEventName, detail: CommerceEventDetail = {}) {
  if (typeof window === "undefined") return;

  const payload = {
    event: `sunaar_${name}`,
    ...detail,
  };

  window.dispatchEvent(new CustomEvent("sunaar:commerce", { detail: payload }));
  const candidate = Reflect.get(window, "dataLayer") as unknown;
  if (Array.isArray(candidate)) candidate.push(payload);
}

