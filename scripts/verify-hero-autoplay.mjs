import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDirectory, "..");
const outputRoot = path.join(projectRoot, "public", "videos");

const expectations = [
  {
    file: "sunaar-hero-v5/hero-cinema-studio-sharp-profile-v2.mp4",
    codec: "h264",
    width: 1280,
    height: 720,
    fps: "24/1",
    frames: 193,
    durationSeconds: 193 / 24,
    maxBytes: 2_000_000,
    fastStart: true,
  },
  {
    file: "sunaar-hero-v3/hero-autoplay-mobile-preview-v3.mp4",
    codec: "h264",
    width: 720,
    height: 1280,
    fps: "30/1",
    frames: 450,
    durationSeconds: 15,
    maxBytes: 3_000_000,
    fastStart: true,
  },
];

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function probe(filePath) {
  const result = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-count_frames",
      "-show_entries",
      "format=duration,size:stream=index,codec_name,codec_type,width,height,pix_fmt,r_frame_rate,avg_frame_rate,nb_read_frames",
      "-of",
      "json",
      filePath,
    ],
    { encoding: "utf8" },
  );

  if (result.status !== 0) {
    throw new Error(result.stderr || `ffprobe failed for ${filePath}`);
  }

  return JSON.parse(result.stdout);
}

for (const expected of expectations) {
  const filePath = path.join(outputRoot, expected.file);
  const metadata = await stat(filePath);
  const probeResult = probe(filePath);
  const videoStreams = probeResult.streams.filter(
    (stream) => stream.codec_type === "video",
  );
  const audioStreams = probeResult.streams.filter(
    (stream) => stream.codec_type === "audio",
  );

  invariant(videoStreams.length === 1, `${expected.file}: expected one video stream`);
  invariant(audioStreams.length === 0, `${expected.file}: audio stream is not allowed`);

  const video = videoStreams[0];
  invariant(video.codec_name === expected.codec, `${expected.file}: wrong codec`);
  invariant(video.width === expected.width, `${expected.file}: wrong width`);
  invariant(video.height === expected.height, `${expected.file}: wrong height`);
  invariant(video.pix_fmt === "yuv420p", `${expected.file}: wrong pixel format`);
  invariant(
    video.r_frame_rate === expected.fps,
    `${expected.file}: expected ${expected.fps}, got ${video.r_frame_rate}`,
  );
  invariant(
    video.avg_frame_rate === expected.fps,
    `${expected.file}: variable frame rate`,
  );
  invariant(
    Number(video.nb_read_frames) === expected.frames,
    `${expected.file}: expected ${expected.frames} decoded frames, got ${video.nb_read_frames}`,
  );
  invariant(
    Math.abs(Number(probeResult.format.duration) - expected.durationSeconds) <= 0.002,
    `${expected.file}: expected ${expected.durationSeconds.toFixed(3)}s, got ${probeResult.format.duration}s`,
  );
  invariant(
    metadata.size <= expected.maxBytes,
    `${expected.file}: ${metadata.size} bytes exceeds ${expected.maxBytes}`,
  );

  if (expected.fastStart) {
    const bytes = await readFile(filePath);
    const moovOffset = bytes.indexOf(Buffer.from("moov", "ascii"));
    const mdatOffset = bytes.indexOf(Buffer.from("mdat", "ascii"));
    invariant(moovOffset > 0, `${expected.file}: missing moov atom`);
    invariant(mdatOffset > 0, `${expected.file}: missing mdat atom`);
    invariant(moovOffset < mdatOffset, `${expected.file}: MP4 is not fast-start`);
  }

  console.log(
    [
      expected.file,
      `${expected.width}x${expected.height}`,
      `${expected.fps.replace("/1", "")}fps`,
      `${expected.durationSeconds.toFixed(3)}s`,
      `${metadata.size} bytes`,
      "fast-start",
      "PASS",
    ].join(" | "),
  );
}

console.log("Hero autoplay media verification passed.");
