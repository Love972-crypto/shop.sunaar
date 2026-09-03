import type { Metadata } from "next";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { SiteMotion } from "@/components/site-motion";
import { StyleQuiz } from "@/components/style-quiz";
import { BrandPrelude } from "@/components/brand-prelude";
import { SunaarAssistant } from "@/components/sunaar-assistant";
import { sunaarMainSiteUrl } from "@/lib/brand-links";
import { brandPreludeBootstrapScript } from "@/lib/brand-prelude";
import { absoluteUrl, jsonLd, siteUrl } from "@/lib/site";
import { StoreProvider } from "@/lib/store";
import "./globals.css";
import "./brand-prelude.css";
import "./storefront-redesign.css";

const metadataBase = siteUrl;

export const metadata: Metadata = {
  metadataBase,
  applicationName: "Sunaar Online Boutique",
  title: {
    default: "Sunaar Online Boutique — Jewellery, crafted to endure",
    template: "%s · Sunaar The Jeweller",
  },
  description:
    "Discover Sunaar The Jeweller collections by category, occasion and house edit. This preview uses synthetic product details and accepts no real payment.",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/favicon.svg", type: "image/svg+xml" },
    ],
    shortcut: "/favicon.ico",
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  manifest: "/site.webmanifest",
  openGraph: {
    title: "Sunaar Online Boutique — Jewellery, crafted to endure",
    description:
      "Explore Sunaar jewellery collections in a professional shop preview with synthetic product details and no real payment.",
    type: "website",
    images: [{ url: new URL("/og.png", metadataBase).toString(), width: 1200, height: 630 }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Sunaar Online Boutique — Jewellery, crafted to endure",
    description: "A professional Sunaar jewellery shop preview with no real payment.",
    images: [new URL("/og.png", metadataBase).toString()],
  },
};

const houseStructuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${siteUrl.origin}/#house`,
      name: "Sunaar The Jeweller",
      url: siteUrl.toString(),
      logo: absoluteUrl("/images/sunaar/sunaar-brand-lockup.png"),
      sameAs: [sunaarMainSiteUrl],
      slogan: "Jewellery, crafted to endure.",
      description:
        "A local technical demo catalogue for Sunaar The Jeweller. No real payment or order is accepted.",
    },
    {
      "@type": "WebSite",
      "@id": `${siteUrl.origin}/#website`,
      url: siteUrl.toString(),
      name: "Sunaar Online Boutique",
      publisher: { "@id": `${siteUrl.origin}/#house` },
      potentialAction: {
        "@type": "SearchAction",
        target: `${absoluteUrl("/search")}?q={search_term_string}`,
        "query-input": "required name=search_term_string",
      },
    },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link
          rel="preload"
          href="/images/sunaar/sunaar-brand-lockup.png"
          as="image"
          type="image/png"
        />
      </head>
      <body>
        <script
          dangerouslySetInnerHTML={{ __html: brandPreludeBootstrapScript() }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLd(houseStructuredData) }}
        />
        <BrandPrelude />
        <StoreProvider>
          <SiteMotion />
          <SiteHeader />
          <StyleQuiz />
          <SunaarAssistant />
          <main id="main-content" tabIndex={-1}>
            {children}
          </main>
          <SiteFooter />
        </StoreProvider>
      </body>
    </html>
  );
}
