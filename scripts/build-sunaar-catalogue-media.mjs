import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import sharp from "sharp";

const sourceRoot = path.resolve("public/images/sunaar/collections");
const outputRoot = path.resolve("public/images/sunaar/products");

await mkdir(outputRoot, { recursive: true });

const collectionFolders = (await readdir(sourceRoot, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort((left, right) => {
    const order = [
      "turkish-treasure", "swarna-mohini", "luxe-gents", "mangalam",
      "bridal-edit", "diamond-love", "kundan-glory", "daily-bling",
    ];
    return order.indexOf(left) - order.indexOf(right);
  });

let globalIndex = 0;
const manifest = [];

for (const collectionSlug of collectionFolders) {
  const collectionRoot = path.join(sourceRoot, collectionSlug);
  const files = (await readdir(collectionRoot))
    .filter((file) => /^\d{2}\.webp$/i.test(file))
    .sort();

  for (const file of files) {
    globalIndex += 1;
    const id = `sun-${String(globalIndex).padStart(3, "0")}`;
    const source = path.join(collectionRoot, file);
    const full = path.join(outputRoot, `${id}-full.webp`);
    const detail = path.join(outputRoot, `${id}-detail.webp`);

    await sharp(source)
      .rotate()
      .resize(1200, 1500, {
        fit: "contain",
        background: "#f7f2e9",
        withoutEnlargement: false,
      })
      .webp({ quality: 90, effort: 5 })
      .toFile(full);

    await sharp(source)
      .rotate()
      .resize(1200, 1500, { fit: "cover", position: "attention" })
      .webp({ quality: 90, effort: 5 })
      .toFile(detail);

    const sourceBuffer = await readFile(source);
    manifest.push({
      id,
      collectionSlug,
      source: `/images/sunaar/collections/${collectionSlug}/${file}`,
      full: `/images/sunaar/products/${id}-full.webp`,
      detail: `/images/sunaar/products/${id}-detail.webp`,
      detailTreatment: "Sharp attention crop from the same official image; not an alternate angle",
      sourceSha256: createHash("sha256").update(sourceBuffer).digest("hex"),
    });
  }

  const heroSource = path.join(collectionRoot, files[Math.floor(files.length / 2)]);
  await sharp(heroSource)
    .rotate()
    .resize(1600, 1100, { fit: "cover", position: "attention" })
    .webp({ quality: 91, effort: 5 })
    .toFile(path.join(outputRoot, `${collectionSlug}-collection.webp`));
}

await writeFile(
  path.resolve("docs/provenance/sunaar-generated-media.json"),
  `${JSON.stringify({ generatedAt: new Date().toISOString(), count: manifest.length, products: manifest }, null, 2)}\n`,
  "utf8",
);

if (manifest.length !== 62) {
  throw new Error(`Expected 62 imported products, received ${manifest.length}`);
}

console.log(JSON.stringify({ ok: true, products: manifest.length, outputRoot }));
