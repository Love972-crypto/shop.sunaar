import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const origin = (
  process.argv[2] ??
  process.env.VINEXT_VIDEO_RANGE_ORIGIN ??
  "http://127.0.0.1:3200"
).replace(/\/$/, "");
const videos = [
  ["/videos/sunaar-hero-v5/hero-cinema-studio-sharp-profile-v2.mp4", "video/mp4"],
  ["/videos/sunaar-hero-v3/hero-autoplay-mobile-preview-v3.mp4", "video/mp4"],
];

const request = async (pathname, init = {}) => {
  const response = await fetch(`${origin}${pathname}`, {
    cache: "no-store",
    ...init,
  });
  return {
    response,
    body: Buffer.from(await response.arrayBuffer()),
  };
};

const assertRangeHeaders = (response, start, end, size) => {
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  assert.equal(
    response.headers.get("content-range"),
    `bytes ${start}-${end}/${size}`,
  );
  assert.equal(response.headers.get("content-length"), String(end - start + 1));
  assert.equal(response.headers.get("content-encoding"), null);
};

for (const [pathname, contentType] of videos) {
  const fileName = path.basename(pathname);
  const bytes = await readFile(path.join(root, "public", pathname));
  const full = await request(pathname);
  assert.equal(full.response.status, 200, `${fileName}: full status`);
  assert.equal(
    full.response.headers.get("content-type"),
    contentType,
    `${fileName}: MIME`,
  );
  assert.equal(
    full.response.headers.get("content-length"),
    String(bytes.length),
    `${fileName}: full length`,
  );
  assert.equal(
    full.response.headers.get("accept-ranges"),
    "bytes",
    `${fileName}: advertised ranges`,
  );
  assert.deepEqual(full.body, bytes, `${fileName}: full body`);

  const fixed = await request(pathname, {
    headers: { Range: "bytes=0-1023" },
  });
  assertRangeHeaders(fixed.response, 0, 1023, bytes.length);
  assert.equal(fixed.response.headers.get("content-type"), contentType);
  assert.deepEqual(fixed.body, bytes.subarray(0, 1024), `${fileName}: fixed body`);
}

const [contractPath, contractType] = videos[1];
const contractBytes = await readFile(path.join(root, "public", contractPath));
const size = contractBytes.length;

const cases = [
  ["first byte", "bytes=0-0", 0, 0],
  ["open ended", "bytes=1024-", 1024, size - 1],
  ["suffix", "bytes=-257", size - 257, size - 1],
  ["clamped end", "bytes=0-999999999999999999999999", 0, size - 1],
  ["huge suffix", "bytes=-999999999999999999999999", 0, size - 1],
];
for (const [label, range, start, end] of cases) {
  const result = await request(contractPath, { headers: { Range: range } });
  assertRangeHeaders(result.response, start, end, size);
  assert.deepEqual(
    result.body,
    contractBytes.subarray(start, end + 1),
    `${label}: body`,
  );
}

for (const range of [
  `bytes=${size}-`,
  "bytes=10-9",
  "bytes=-0",
  "bytes=-",
  "bytes=not-a-range",
]) {
  const result = await request(contractPath, { headers: { Range: range } });
  assert.equal(result.response.status, 416, `${range}: status`);
  assert.equal(result.response.headers.get("accept-ranges"), "bytes");
  assert.equal(result.response.headers.get("content-range"), `bytes */${size}`);
  assert.equal(result.response.headers.get("content-length"), "0");
  assert.equal(result.response.headers.get("content-encoding"), null);
  assert.equal(result.body.length, 0, `${range}: empty body`);
}

for (const range of ["items=0-1", "bytes=0-0,2-2"]) {
  const result = await request(contractPath, { headers: { Range: range } });
  assert.equal(result.response.status, 200, `${range}: ignored status`);
  assert.equal(result.response.headers.get("content-length"), String(size));
  assert.deepEqual(result.body, contractBytes, `${range}: ignored full body`);
}

const head = await request(contractPath, {
  method: "HEAD",
  headers: { Range: "bytes=0-0" },
});
assert.equal(head.response.status, 200, "HEAD ignores Range");
assert.equal(head.response.headers.get("content-length"), String(size));
assert.equal(head.response.headers.get("accept-ranges"), "bytes");
assert.equal(head.body.length, 0, "HEAD has no body");

const initial = await request(contractPath);
const etag = initial.response.headers.get("etag");
assert.ok(etag, "video response has ETag");
const conditional = await request(contractPath, {
  headers: { Range: "bytes=0-0", "If-None-Match": etag },
});
assert.equal(conditional.response.status, 304, "If-None-Match precedes Range");
assert.equal(conditional.body.length, 0, "304 has no body");

for (const ifRange of [
  etag,
  '"definitely-not-current"',
  "",
  "Wed, 21 Oct 2015 07:28:00 GMT",
]) {
  const result = await request(contractPath, {
    headers: { Range: "bytes=0-0", "If-Range": ifRange },
  });
  assert.equal(result.response.status, 200, `If-Range ${ifRange}: full status`);
  assert.deepEqual(result.body, contractBytes, `If-Range ${ifRange}: full body`);
}

const nonVideoPath = "/images/sunaar/flow-frames/hero-desktop-step-05-v4.webp";
const nonVideoFull = await request(nonVideoPath);
assert.equal(nonVideoFull.response.status, 200, "non-video fixture exists");
const nonVideoRange = await request(nonVideoPath, {
  headers: { Range: "bytes=0-0" },
});
assert.equal(nonVideoRange.response.status, 200, "non-video ignores Range");
assert.equal(nonVideoRange.response.headers.get("accept-ranges"), null);
assert.deepEqual(nonVideoRange.body, nonVideoFull.body, "non-video body unchanged");

process.stdout.write(
  `${JSON.stringify({ ok: true, origin, videos: videos.length, contractContentType: contractType, byteRangeCases: cases.length })}\n`,
);
