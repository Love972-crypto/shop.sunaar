import { mkdir, readdir, stat } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const sourceDirectory = process.argv[2];

if (!sourceDirectory) {
  throw new Error("Pass the Google Flow download directory as the first argument.");
}

const outputDirectory = path.resolve("public/images/hero-flow-v1");
const files = await readdir(sourceDirectory);

const frames = [
  {
    key: "frame-01-thread",
    prefix: "Champagne_gold_zari_thread_photo",
    orientation: "landscape",
    width: 1600,
  },
  {
    key: "frame-02-needle",
    prefix: "Woman_sewing_with_gold_thread",
    orientation: "landscape",
    width: 1600,
  },
  {
    key: "frame-03-stitch",
    prefix: "Zari_embroidery_on_ivory_silk",
    orientation: "landscape",
    width: 1600,
  },
  {
    key: "frame-04-drape",
    prefix: "Woman_wearing_ivory_and_plum",
    orientation: "landscape",
    width: 1600,
  },
  {
    key: "frame-05-reveal",
    prefix: "Model_wearing_asymmetric_sculpte",
    orientation: "landscape",
    width: 1600,
  },
  {
    key: "frame-01-thread-mobile",
    prefix: "Macro_fashion_frame_with_fibers",
    orientation: "portrait",
    width: 900,
  },
  {
    key: "frame-02-needle-mobile",
    prefix: "Woman_sewing_with_gold_thread",
    orientation: "portrait",
    width: 900,
  },
  {
    key: "frame-03-stitch-mobile",
    prefix: "Recomposing_luxury_couture_campa",
    orientation: "portrait",
    width: 900,
  },
  {
    key: "frame-04-drape-mobile",
    prefix: "Woman_posing_behind_organza_curt",
    orientation: "portrait",
    width: 900,
  },
  {
    key: "frame-05-reveal-mobile",
    prefix: "Woman_posing_in_luxury_campaign",
    orientation: "portrait",
    width: 900,
  },
];

await mkdir(outputDirectory, { recursive: true });

for (const frame of frames) {
  const candidates = files.filter(
    (file) => file.startsWith(frame.prefix) && /\.jpe?g$/i.test(file),
  );

  const matches = [];
  for (const file of candidates) {
    const filePath = path.join(sourceDirectory, file);
    const metadata = await sharp(filePath).metadata();
    const isPortrait = (metadata.height ?? 0) > (metadata.width ?? 0);
    if ((frame.orientation === "portrait") === isPortrait) {
      matches.push({ file, filePath, modified: (await stat(filePath)).mtimeMs });
    }
  }

  const source = matches.sort((a, b) => b.modified - a.modified)[0];
  if (!source) {
    throw new Error(`Missing ${frame.orientation} Flow asset for ${frame.key}.`);
  }

  const outputPath = path.join(outputDirectory, `${frame.key}.webp`);
  await sharp(source.filePath)
    .rotate()
    .resize({ width: frame.width, withoutEnlargement: true })
    .webp({ quality: frame.orientation === "portrait" ? 82 : 84, effort: 6 })
    .toFile(outputPath);

  const output = await stat(outputPath);
  console.log(`${frame.key}: ${source.file} -> ${Math.round(output.size / 1024)} KB`);
}

