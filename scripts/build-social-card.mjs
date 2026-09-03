import sharp from "sharp";

const width = 1200;
const height = 630;
const background = "public/images/sunaar/social/og-background.webp";
const product = "public/images/sunaar/products/sun-031-full.webp";
const logo = "public/images/sunaar/sunaar-brand-lockup.png";
const output = "public/og.png";

const productWidth = 480;
const productHeight = 540;
const productMask = Buffer.from(`
  <svg width="${productWidth}" height="${productHeight}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${productWidth}" height="${productHeight}" rx="24" fill="#fff"/>
  </svg>
`);

const productCard = await sharp(product)
  .resize(productWidth, productHeight, { fit: "cover", position: "centre" })
  .composite([{ input: productMask, blend: "dest-in" }])
  .png()
  .toBuffer();

const brandLockup = await sharp(logo)
  .resize({ width: 320, withoutEnlargement: false })
  .png()
  .toBuffer();

const chrome = Buffer.from(`
  <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="shade" x1="0" x2="1">
        <stop offset="0" stop-color="#2A0714" stop-opacity="0.45"/>
        <stop offset="1" stop-color="#2A0714" stop-opacity="0.08"/>
      </linearGradient>
      <filter id="shadow" x="-30%" y="-30%" width="160%" height="160%">
        <feDropShadow dx="0" dy="16" stdDeviation="20" flood-color="#21040D" flood-opacity="0.30"/>
      </filter>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#shade)"/>
    <rect x="60" y="45" width="510" height="540" rx="24"
      fill="#FBF4E9" fill-opacity="0.96" stroke="#C69237" stroke-opacity="0.56"
      filter="url(#shadow)"/>
    <rect x="650" y="45" width="480" height="540" rx="24"
      fill="none" stroke="#D7AD58" stroke-width="2" stroke-opacity="0.82"/>
  </svg>
`);

const copy = Buffer.from(`
  <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <text x="112" y="385" fill="#5B0B22" font-family="Georgia, serif"
      font-size="40" font-weight="500">Jewellery, crafted</text>
    <text x="112" y="432" fill="#5B0B22" font-family="Georgia, serif"
      font-size="40" font-weight="500">to endure.</text>
    <line x1="112" y1="464" x2="518" y2="464" stroke="#C69237" stroke-width="2"/>
    <text x="112" y="504" fill="#6D3343" font-family="Arial, Helvetica, sans-serif"
      font-size="13" font-weight="700" letter-spacing="2">62 SYNTHETIC DEMO PIECES · 8 COLLECTIONS</text>
    <text x="112" y="545" fill="#765E64" font-family="Arial, Helvetica, sans-serif"
      font-size="12" font-weight="700" letter-spacing="1.8">LOCAL TECHNICAL DEMO · NO REAL PAYMENT</text>
  </svg>
`);

await sharp(background)
  .resize(width, height, { fit: "cover", position: "centre" })
  .composite([
    { input: chrome },
    { input: productCard, left: 650, top: 45 },
    { input: brandLockup, left: 155, top: 80 },
    { input: copy },
  ])
  .png({ compressionLevel: 9, adaptiveFiltering: true })
  .toFile(output);

console.log(`Built ${output} at ${width}×${height} with the exact Sunaar Bot brand lockup.`);
