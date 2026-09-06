export type LocalBrowserLocation = {
  hostname: string;
  protocol: string;
};

export function isLocalNetworkHostname(value: string): boolean {
  const hostname = value.toLowerCase().replace(/^\[|\]$/gu, "");
  if (hostname === "localhost" || hostname === "::1" || hostname === "0.0.0.0") return true;
  const octets = hostname.split(".").map((part) => Number(part));
  if (
    octets.length !== 4 ||
    octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return false;
  }
  const [first, second] = octets;
  return (
    first === 10 ||
    first === 127 ||
    (first === 172 && second !== undefined && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}

export function resolveLocalApiBase(
  configuredBase: string,
  browserLocation?: LocalBrowserLocation,
): string {
  if (configuredBase) {
    try {
      const configured = new URL(configuredBase);
      if (
        browserLocation &&
        isLocalNetworkHostname(configured.hostname) &&
        isLocalNetworkHostname(browserLocation.hostname)
      ) {
        configured.hostname = browserLocation.hostname;
      }
      return configured.toString().replace(/\/$/u, "");
    } catch {
      return configuredBase;
    }
  }
  if (!browserLocation) return "http://127.0.0.1:4200/v1";
  // Hosted catalogue previews must never try to reach a visitor's port 4200.
  if (!isLocalNetworkHostname(browserLocation.hostname)) return "/v1";
  return `${browserLocation.protocol}//${browserLocation.hostname}:4200/v1`;
}
