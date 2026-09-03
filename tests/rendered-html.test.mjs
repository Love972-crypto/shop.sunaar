import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render(pathname) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-${pathname}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request(`http://localhost${pathname}`, { headers: { accept: "text/html" } }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the Sunaar homepage", async () => {
  const response = await render("/");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();
  assert.match(html, /Sunaar/u);
  assert.match(html, /Sunaar Antique Artistry/);
  assert.match(html, /A finish that feels inherited/);
  assert.match(html, /fashion-stage/);
  assert.match(html, /Jewellery edit 01/);
  assert.match(html, /Enamel Drop Earrings/);
  assert.match(html, /data-header-theme="dark"/);
  assert.match(html, /application\/ld\+json/);
  assert.match(html, /https:\/\/schema\.org/);
  assert.match(html, /Skip cinematic showcase/);
  assert.match(html, /A Sunaar bridal necklace presented in warm showroom light/);
  assert.match(html, /Heritage, without stillness/);
  assert.match(html, /The House Index/);
  assert.match(html, /Shop by category/);
  assert.match(html, /Sunaar main website/);
  assert.match(html, /href="\/shop\?productType=ring"/);
  assert.match(html, /href="\/shop\?productType=earring"/);
  assert.match(html, /href="\/shop\?productType=necklace"/);
  assert.match(html, /href="\/shop\?productType=bangle"/);
  assert.match(html, /href="\/shop\?productType=chain"/);
  assert.match(html, /href="\/shop\?productType=set"/);
  assert.match(html, /href="https:\/\/sunaarbystj\.com"/);
  assert.match(html, /shop\.sunaarbystj\.com/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape/);
});

test("world-class discovery, product confidence, and crawl controls stay source-controlled", async () => {
  const [search, detail, productRoute, sitemap, checkoutRoute, cartRoute, successRoute] = await Promise.all([
    readFile(new URL("../components/predictive-search.tsx", import.meta.url), "utf8"),
    readFile(new URL("../components/product-detail-view.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/product/[slug]/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/sitemap.xml/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/checkout/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/cart/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/order/success/page.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(search, /role="combobox"/);
  assert.match(search, /aria-autocomplete="list"/);
  assert.match(search, /trackCommerceEvent\("search"/);
  assert.match(detail, /Know what needs showroom confirmation/);
  assert.match(detail, /Demo delivery PIN code/);
  assert.match(detail, /product-lightbox/);
  assert.match(detail, /\("details"\)/);
  assert.match(detail, /View demo Bag/);
  assert.match(detail, /Demo availability/);
  assert.doesNotMatch(detail, /selectedAvailableQuantity\s*<=\s*3/);
  assert.match(productRoute, /"@type": "Product"/);
  assert.match(productRoute, /Specification status/);
  assert.doesNotMatch(productRoute, /"@type": "Offer"/);
  assert.doesNotMatch(productRoute, /priceCurrency/);
  assert.match(sitemap, /getPublishedProductSlugs\(controller\.signal, false\)/);
  assert.match(sitemap, /getCollections\(controller\.signal, false\)/);
  assert.match(sitemap, /Promise\.allSettled/);
  assert.match(sitemap, /static-fallback/);
  assert.doesNotMatch(sitemap, /path: "\/search"/);
  assert.match(checkoutRoute, /robots: \{ index: false, follow: false \}/);
  assert.match(cartRoute, /robots: \{ index: false, follow: true \}/);
  assert.match(successRoute, /robots: \{ index: false, follow: false \}/);
});

test("server-renders commerce and editorial routes", async () => {
  for (const pathname of [
    "/shop",
    "/collections/turkish-treasure",
    "/collections/bridal-edit",
    "/collections/daily-bling",
    "/product/turkish-treasure-01-enamel-drop-earrings",
    "/product/bridal-edit-01-bridal-styling-portrait",
    "/product/daily-bling-01-everyday-ring-and-bracelet-styling",
    "/stores",
    "/stores/chandigarh-sector-22",
    "/story",
    "/help",
  ]) {
    const response = await render(pathname);
    assert.equal(response.status, 200, pathname);
    const html = await response.text();
    assert.match(html, /Sunaar/u, pathname);
  }
});

test("catalogue shell keeps all jewellery collections and its checked-in API fallback", async () => {
  const response = await render("/shop?sort=newest");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /The complete edit/);
  assert.match(html, /Turkish Treasure/);
  assert.match(html, /Swarna Mohini/);
  assert.match(html, /Bridal Edit/);
  assert.match(html, /Daily Bling/);
  assert.match(html, /shop-mega-menu-trigger/);
  assert.match(html, /Explore 62 synthetic demo jewellery pieces/);
  assert.match(html, /Add to demo Bag/);
  assert.doesNotMatch(html, /The Sunaar catalogue is temporarily unavailable/u);
});

test("catalogue navigation and filtered result totals retain the full edit context", async () => {
  const shop = await render("/shop");
  assert.equal(shop.status, 200);
  const shopHtml = await shop.text();
  assert.match(shopHtml, /aria-label="Browse Sunaar collections"/);
  assert.match(shopHtml, /href="\/shop" aria-current="page"[^>]*>[\s\S]*?All jewellery/);

  const rings = await render("/shop?productType=ring");
  assert.equal(rings.status, 200);
  const ringsHtml = await rings.text();
  const ringsText = ringsHtml.replaceAll("<!-- -->", "");
  assert.match(ringsText, /<strong>14<\/strong>[\s\S]*?pieces found[\s\S]*?62 in the edit/i);

  const collection = await render(
    "/collections/turkish-treasure?productType=earring",
  );
  assert.equal(collection.status, 200);
  const collectionHtml = await collection.text();
  const collectionText = collectionHtml.replaceAll("<!-- -->", "");
  assert.match(collectionText, /<strong>05<\/strong>[\s\S]*?pieces found[\s\S]*?07 in the edit/i);
  assert.match(collectionHtml, /href="\/shop"[^>]*>[\s\S]*?All jewellery/);
});

test("collection routes retain active navigation and an accessible API fallback", async () => {
  const response = await render("/collections/turkish-treasure");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /aria-current="page"[^>]*>[\s\S]*Turkish Treasure/);
  assert.match(html, /Enamel drop earrings/i);
  assert.doesNotMatch(html, /The edit is being relit/);
});

test("static campaign frames stay complete while API routes fail safely", async () => {
  const brandPrelude = await readFile(
    new URL("../components/brand-prelude.tsx", import.meta.url),
    "utf8",
  );
  const home = await render("/");
  assert.equal(home.status, 200);
  const homeHtml = await home.text();
  assert.match(homeHtml, /thread-film-frame--full-look/);
  assert.match(homeHtml, /thread-film-frame-model/);
  assert.match(homeHtml, /data-hero-autoplay-media/);
  assert.match(brandPrelude, /sunaar-jewellery-logo-reveal-v2\.mp4/);
  assert.match(brandPrelude, /data-brand-prelude-video/);
  assert.match(brandPrelude, /presentation === "video"/);
  assert.match(homeHtml, /data-hero-autoplay-media[^>]*loop/);
  assert.match(homeHtml, /hero-cinema-studio-sharp-profile-v2\.mp4/);
  assert.match(homeHtml, /hero-autoplay-mobile-preview-v3\.mp4/);
  assert.doesNotMatch(homeHtml, /hero-autoplay-desktop-v1\.webm/);
  assert.doesNotMatch(homeHtml, /hero-autoplay-mobile-v1\.webm/);
  assert.ok(
    homeHtml.indexOf("hero-autoplay-mobile-preview-v3.mp4") <
      homeHtml.indexOf("hero-cinema-studio-sharp-profile-v2.mp4"),
    "The mobile Sunaar recut must remain the first responsive source",
  );
  assert.match(homeHtml, /data-hero-control="skip"/);
  assert.match(homeHtml, /final-campaign-backdrop/);
  assert.match(homeHtml, /final-campaign-model/);
  assert.match(homeHtml, /final-campaign-positioner/);

  const collection = await render("/collections/bridal-edit");
  assert.equal(collection.status, 200);
  const collectionHtml = await collection.text();
  assert.match(collectionHtml, /Bridal Edit/u);
  assert.match(collectionHtml, /demo pieces/u);

  const product = await render("/product/turkish-treasure-01-enamel-drop-earrings");
  assert.equal(product.status, 200);
  const productHtml = await product.text();
  assert.match(productHtml, /Enamel drop earrings/u);
  assert.match(productHtml, /Synthetic demo/u);
  assert.match(productHtml, /showroom confirmation required/iu);
  assert.match(productHtml, /aria-current="page"/u);
  assert.match(productHtml, /role="group" aria-label="Product views"|aria-label="Product views" role="group"/u);
  assert.doesNotMatch(productHtml, /fabric detail/iu);

  const story = await render("/story");
  assert.equal(story.status, 200);
  const storyHtml = await story.text();
  assert.match(storyHtml, /story-closing-backdrop/);
  assert.match(storyHtml, /story-closing-model/);
});

test("utility journeys use the Sunaar commerce and editorial shells", async () => {
  const cart = await render("/cart");
  assert.equal(cart.status, 200);
  const cartHtml = await cart.text();
  assert.match(cartHtml, /commerce-page--bag/);
  assert.match(cartHtml, /commerce-steps/);
  assert.match(cartHtml, /commerce-assurance/);

  const checkout = await render("/checkout");
  assert.equal(checkout.status, 200);
  const checkoutHtml = await checkout.text();
  assert.match(checkoutHtml, /commerce-page--checkout/);
  assert.match(checkoutHtml, /No card, UPI, or bank details are requested/);

  const story = await render("/story");
  assert.equal(story.status, 200);
  const storyHtml = await story.text();
  assert.match(storyHtml, /story-process/);
  assert.match(storyHtml, /story-quote/);

  const help = await render("/help");
  assert.equal(help.status, 200);
  const helpHtml = await help.text();
  assert.match(helpHtml, /help-quick-nav/);
  assert.match(helpHtml, /prototype-disclosure/);
});

test("the hero loops moving media with native page scroll and keeps later fashion motion scroll-driven", async () => {
  const component = await readFile(
    new URL("../components/cinematic-fashion-stage.tsx", import.meta.url),
    "utf8",
  );
  const threadComponent = await readFile(
    new URL("../components/thread-reveal-hero.tsx", import.meta.url),
    "utf8",
  );
  const styles = await readFile(
    new URL("../app/globals.css", import.meta.url),
    "utf8",
  );
  const threadSticky = styles.match(/\.thread-film-sticky \{([\s\S]*?)\}/)?.[1] ?? "";
  const fashionSticky = styles.match(/\.fashion-stage-sticky \{([\s\S]*?)\}/)?.[1] ?? "";

  assert.match(
    component,
    /const motionQuery = "\(prefers-reduced-motion: no-preference\)"/,
  );
  assert.match(component, /const compactLayoutQuery = "\(max-width: 960px\), \(max-height: 640px\)"/);
  assert.match(component, /Math\.floor\(self\.progress \* looks\.length\)/);
  assert.match(component, /ScrollTrigger\.config\(\{ ignoreMobileResize: true \}\)/);
  assert.match(component, /end: scrollDistance/g);
  assert.match(threadComponent, /ScrollTrigger\.config\(\{ ignoreMobileResize: true \}\)/);
  assert.match(threadComponent, /end: scrollDistance/);
  assert.match(threadComponent, /ScrollTrigger\.refresh\(true\)/);
  assert.match(threadComponent, /requestVideoFrameCallback/);
  assert.match(threadComponent, /heroAutoplayTimeToProgress/);
  assert.match(threadComponent, /data-hero-loop="true"/);
  assert.match(threadComponent, /hero-cinema-studio-sharp-profile-v2\.mp4/);
  assert.match(threadComponent, /setLegacySequenceEnabled\(true\)/);
  assert.match(threadComponent, /sunaar:hero-scroll-frame-ready/);
  assert.match(threadComponent, /pageshow/);
  assert.match(threadComponent, /orientationchange/);
  assert.doesNotMatch(styles, /body\s*\{[^}]*overflow-x:\s*clip/);
  assert.match(threadSticky, /position:\s*sticky/);
  assert.match(threadSticky, /overflow:\s*hidden/);
  assert.match(threadSticky, /isolation:\s*isolate/);
  assert.doesNotMatch(threadSticky, /contain:\s*layout paint/);
  assert.match(fashionSticky, /position:\s*sticky/);
  assert.match(fashionSticky, /overflow:\s*hidden/);
  assert.match(fashionSticky, /isolation:\s*isolate/);
  assert.doesNotMatch(fashionSticky, /contain:\s*layout paint/);
  assert.match(
    styles,
    /data-hero-playback="complete"[\s\S]*?height:\s*100svh/,
  );
  assert.match(
    styles,
    /data-hero-loop="true"[\s\S]*?height:\s*100svh/,
  );
  assert.match(
    styles,
    /@media \(max-width: 960px\), \(max-height: 640px\) \{[\s\S]*?\.fashion-stage \{[\s\S]*?height: 360svh;[\s\S]*?\.fashion-stage-sticky \{[\s\S]*?position: sticky;/,
  );
  assert.match(
    styles,
    /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.fashion-stage \{[\s\S]*?height: auto;[\s\S]*?\.fashion-stage-sticky \{[\s\S]*?position: relative;/,
  );
});

test("header theme follows the painted surface across cinematic and light sections", async () => {
  const header = await readFile(
    new URL("../components/site-header.tsx", import.meta.url),
    "utf8",
  );
  const home = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  const footer = await readFile(
    new URL("../components/site-footer.tsx", import.meta.url),
    "utf8",
  );

  assert.match(header, /document\.elementsFromPoint\(probeX, probeY\)/);
  assert.match(header, /window\.visualViewport\?\.addEventListener\("scroll"/);
  assert.match(header, /window\.addEventListener\("pageshow"/);
  assert.match(home, /className="kinetic-quote"[\s\S]*?data-header-theme="dark"/);
  assert.match(home, /className="final-campaign"[\s\S]*?data-header-theme="dark"/);
  assert.match(home, /className="trust-strip"[\s\S]*?data-header-theme="dark"/);
  assert.match(footer, /className="site-footer" data-header-theme="dark"/);
});

test("mobile catalogue controls and short-landscape scenes remain unclipped", async () => {
  const styles = await readFile(
    new URL("../app/globals.css", import.meta.url),
    "utf8",
  );

  assert.match(
    styles,
    /@media \(max-width: 540px\) \{[\s\S]*?\.catalogue-route \.catalogue-product-grid \{[\s\S]*?grid-template-columns: minmax\(0, 1fr\)/,
  );
  assert.match(
    styles,
    /\.filter-bar\.catalogue-refine\.is-mobile-open \{[\s\S]*?opacity:\s*1;/,
  );
  assert.match(
    styles,
    /#main-content:has\(\.filter-bar\.catalogue-refine\.is-mobile-open\) \{[\s\S]*?z-index:\s*4300;/,
  );
  assert.equal(
    styles.match(
      /@media \(min-width: 821px\) and \(max-height: 640px\) and \(orientation: landscape\)/g,
    )?.length,
    2,
  );
});
