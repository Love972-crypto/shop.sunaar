const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
const fallbackSiteUrl = vercelHost ? `https://${vercelHost}` : "http://localhost:3200";

export const siteUrl = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? fallbackSiteUrl);

export function isStorefrontLaunchReady(
  value: string | undefined = process.env.STOREFRONT_LAUNCH_READY,
) {
  return value === "true";
}

export function absoluteUrl(path: string) {
  return new URL(path, siteUrl).toString();
}

export function jsonLd(value: unknown) {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}
