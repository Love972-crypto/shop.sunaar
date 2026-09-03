import { readdir, rename, stat } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const imageRoot = path.resolve("public/images");

async function collectPngs(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) return collectPngs(entryPath);
      return entry.name.toLowerCase().endsWith(".png") ? [entryPath] : [];
    }),
  );
  return files.flat();
}

function profileFor(filePath) {
  const normalized = filePath.replaceAll("\\", "/");

  if (
    (normalized.includes("/hero/") ||
      normalized.includes("/hero-v2/") ||
      normalized.includes("/hero-flow-v1/")) &&
    normalized.includes("-mobile")
  ) {
    return { width: 900, quality: 79 };
  }

  if (
    normalized.includes("/hero/") ||
    normalized.includes("/hero-v2/") ||
    normalized.includes("/hero-flow-v1/")
  ) {
    return { width: 1600, quality: 81 };
  }

  if (normalized.includes("/products/") || normalized.includes("/products-v2/")) {
    return { width: 960, quality: 80 };
  }

  return { width: 1600, quality: 82 };
}

const pngs = await collectPngs(imageRoot);
let sourceBytes = 0;
let outputBytes = 0;

for (const inputPath of pngs) {
  const outputPath = inputPath.replace(/\.png$/i, ".webp");
  const { width, quality } = profileFor(inputPath);
  const source = await stat(inputPath);

  await sharp(inputPath)
    .rotate()
    .resize({ width, withoutEnlargement: true })
    .webp({ quality, effort: 6, smartSubsample: true })
    .toFile(outputPath);

  const output = await stat(outputPath);
  sourceBytes += source.size;
  outputBytes += output.size;
  console.log(
    `${path.relative(imageRoot, inputPath)} → ${path.relative(imageRoot, outputPath)} (${Math.round(output.size / 1024)} KB)`,
  );
}

const saved = sourceBytes === 0 ? 0 : Math.round((1 - outputBytes / sourceBytes) * 100);
console.log(`Optimized ${pngs.length} images; reduced transfer size by ${saved}%.`);

const socialCard = path.resolve("public/og.png");
const socialCardOutput = path.resolve("public/.og-optimized.png");

await sharp(socialCard)
  .resize(1200, 630, { fit: "cover", position: "centre" })
  .png({ compressionLevel: 9, adaptiveFiltering: true })
  .toFile(socialCardOutput);
await rename(socialCardOutput, socialCard);
console.log("Optimized the Sunaar social card to 1200×630.");
