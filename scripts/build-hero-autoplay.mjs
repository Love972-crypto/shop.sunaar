import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDirectory, "..");
const sourceRoot = path.join(
  projectRoot,
  "docs",
  "evidence",
  "day23-flow",
  "source-archive",
  "video-masters",
);
const outputRoot = path.join(projectRoot, "public", "videos", "hero-autoplay-v1");

const sources = {
  flow01: path.join(sourceRoot, "flow-01-thread-to-stitch.mp4"),
  flow02: path.join(sourceRoot, "flow-02-stitch-to-drape.mp4"),
  flow03: path.join(sourceRoot, "flow-03-drape-to-reveal.mp4"),
  finalDesktop: path.join(
    projectRoot,
    "public",
    "images",
    "hero-flow-v1",
    "frame-05-reveal.webp",
  ),
  finalMobile: path.join(
    projectRoot,
    "public",
    "images",
    "hero-flow-v1",
    "frame-05-reveal-mobile.webp",
  ),
};

const layouts = {
  desktop: {
    finalStill: sources.finalDesktop,
    filter: desktopFilter(),
  },
  mobile: {
    finalStill: sources.finalMobile,
    filter: mobileFilter(),
  },
};

const encodes = {
  mp4: (layoutName) => [
    "-c:v",
    "libx264",
    "-preset",
    "slow",
    "-crf",
    layoutName === "mobile" ? "28" : "25",
    "-profile:v",
    "high",
    "-level:v",
    "4.0",
    "-pix_fmt",
    "yuv420p",
    "-g",
    "48",
    "-keyint_min",
    "24",
    "-sc_threshold",
    "0",
    "-movflags",
    "+faststart",
  ],
  webm: (layoutName) => [
    "-c:v",
    "libvpx-vp9",
    "-crf",
    layoutName === "mobile" ? "41" : "38",
    "-b:v",
    "0",
    "-deadline",
    "good",
    "-cpu-used",
    "2",
    "-row-mt",
    "1",
    "-tile-columns",
    "2",
    "-threads",
    String(Math.max(2, Math.min(8, Number(process.env.NUMBER_OF_PROCESSORS) || 4))),
    "-pix_fmt",
    "yuv420p",
    "-g",
    "48",
  ],
};

function runFfmpeg(args) {
  const result = spawnSync("ffmpeg", args, {
    cwd: projectRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

  if (result.status !== 0) {
    process.stderr.write(result.stdout ?? "");
    process.stderr.write(result.stderr ?? "");
    throw new Error(`ffmpeg exited with code ${result.status ?? "unknown"}`);
  }
}

function commonInputArguments(finalStill) {
  return [
    "-hide_banner",
    "-loglevel",
    "warning",
    "-y",
    "-i",
    sources.flow01,
    "-i",
    sources.flow02,
    "-i",
    sources.flow03,
    "-loop",
    "1",
    "-framerate",
    "24",
    "-i",
    finalStill,
  ];
}

function timedSegment(input, trim, speed, treatment, output) {
  return [
    `[${input}:v]trim=${trim},setpts=(PTS-STARTPTS)*${speed},`,
    "fps=24,trim=start_frame=0:end_frame=108,setpts=N/(24*TB),",
    `${treatment},setsar=1,format=yuv420p[${output}]`,
  ].join("");
}

function finalSegment(treatment) {
  return [
    "[3:v]fps=24,trim=start_frame=0:end_frame=36,setpts=N/(24*TB),",
    `${treatment},setsar=1,format=yuv420p[hold]`,
  ].join("");
}

function concatFilter() {
  return [
    "[clip01][clip02][clip03][hold]concat=n=4:v=1:a=0,",
    "fps=24,trim=start_frame=0:end_frame=360,setpts=N/(24*TB),",
    "format=yuv420p[outv]",
  ].join("");
}

function desktopFilter() {
  const treatment =
    "scale=1280:720:force_original_aspect_ratio=increase:flags=lanczos,crop=1280:720";

  return [
    timedSegment(0, "start_frame=0:end_frame=192", "9/16", treatment, "clip01"),
    timedSegment(1, "start_frame=0:end_frame=192", "9/16", treatment, "clip02"),
    timedSegment(2, "start_frame=22:end_frame=192", "54/85", treatment, "clip03"),
    finalSegment(treatment),
    concatFilter(),
  ].join(";");
}

function mobileTreatment(focalExpression) {
  return [
    "scale=-2:1280:flags=lanczos,",
    `crop=720:1280:x='(iw-ow)*(${focalExpression})':y='(ih-oh)/2'`,
  ].join("");
}

function mobileFilter() {
  // These ramps reproduce the canvas crop policy in thread-reveal-hero.tsx:
  // chapter focal points 0.50 -> 0.69 -> 0.64, with each change spread
  // evenly over 1.125 seconds across the adjacent chapter boundary.
  const ramp = (expression) => `clip(${expression}\\,0\\,1)`;
  const clip01Focal = `0.50+0.19*${ramp("(t-3.9375)/1.125")}`;
  const clip02Focal = [
    `0.50+0.19*${ramp("(t+0.5625)/1.125")}`,
    `-0.05*${ramp("(t-3.9375)/1.125")}`,
  ].join("");
  const clip03Focal = `0.69-0.05*${ramp("(t+0.5625)/1.125")}`;
  const finalTreatment =
    "scale=720:1280:force_original_aspect_ratio=increase:flags=lanczos,crop=720:1280";

  return [
    timedSegment(
      0,
      "start_frame=0:end_frame=192",
      "9/16",
      mobileTreatment(clip01Focal),
      "clip01",
    ),
    timedSegment(
      1,
      "start_frame=0:end_frame=192",
      "9/16",
      mobileTreatment(clip02Focal),
      "clip02",
    ),
    timedSegment(
      2,
      "start_frame=22:end_frame=192",
      "54/85",
      mobileTreatment(clip03Focal),
      "clip03",
    ),
    finalSegment(finalTreatment),
    concatFilter(),
  ].join(";");
}

await mkdir(outputRoot, { recursive: true });

for (const [layoutName, layout] of Object.entries(layouts)) {
  for (const [extension, codecArgumentsForLayout] of Object.entries(encodes)) {
    const codecArguments = codecArgumentsForLayout(layoutName);
    const outputPath = path.join(
      outputRoot,
      `hero-autoplay-${layoutName}-v1.${extension}`,
    );

    console.log(`Encoding ${path.relative(projectRoot, outputPath)}...`);
    runFfmpeg([
      ...commonInputArguments(layout.finalStill),
      "-filter_complex",
      layout.filter,
      "-map",
      "[outv]",
      "-an",
      ...codecArguments,
      outputPath,
    ]);
  }
}

console.log("Hero autoplay media packaging complete.");
