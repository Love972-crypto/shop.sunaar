export const BRAND_PRELUDE_SESSION_KEY =
  "sunaar:intro:v3:single-logo-reveal";
export const BRAND_PRELUDE_MIN_HOLD_MS = 1_400;
export const BRAND_PRELUDE_MAX_HOLD_MS = 12_000;
export const BRAND_PRELUDE_SHORT_HOLD_MS = 420;
export const BRAND_PRELUDE_EXIT_MS = 420;

export function brandPreludeBootstrapScript() {
  return `(() => {
    const root = document.documentElement;
    let mode = "skip";
    try {
      const navigation = performance.getEntriesByType("navigation")[0];
      const isDirectHome = location.pathname === "/" && !location.hash;
      const isHistoryRestore = navigation && navigation.type === "back_forward";
      const wasShown = sessionStorage.getItem(${JSON.stringify(BRAND_PRELUDE_SESSION_KEY)}) === "1";
      const connection = navigator.connection;
      const policyShort =
        matchMedia("(prefers-reduced-motion: reduce)").matches ||
        matchMedia("(prefers-reduced-transparency: reduce)").matches ||
        matchMedia("(forced-colors: active)").matches ||
        matchMedia("(max-width: 700px)").matches ||
        matchMedia("(max-height: 600px) and (orientation: landscape)").matches ||
        Boolean(connection && connection.saveData) ||
        ["slow-2g", "2g"].includes((connection && connection.effectiveType) || "");

      if (isDirectHome && !isHistoryRestore && !wasShown && document.visibilityState !== "hidden") {
        mode = policyShort ? "short" : "full";
      }
    } catch {
      if (location.pathname === "/" && !location.hash) {
        mode = matchMedia("(max-width: 700px)").matches ? "short" : "full";
      }
    }
    root.dataset.brandPreludeState = mode;
    root.dataset.brandPreludeMode = mode;
    if (mode !== "skip") performance.mark("sunaar-prelude-start");
  })();`;
}
