import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const probe = String.raw`
  import { imageSize } from "image-size";
  const input = Buffer.from(process.env.SUNAAR_IMAGE_PROBE, "base64");
  try {
    imageSize(input);
    process.exit(2);
  } catch {
    process.exit(0);
  }
`;

function writeBox(buffer, offset, size, name) {
  buffer.writeUInt32BE(size, offset);
  buffer.write(name, offset + 4, 4, "ascii");
}

function icnsZeroEntry() {
  const input = Buffer.alloc(16);
  input.write("icns", 0, 4, "ascii");
  input.writeUInt32BE(input.length, 4);
  input.write("ic07", 8, 4, "ascii");
  input.writeUInt32BE(0, 12);
  return input;
}

function jxlZeroBox() {
  const input = Buffer.alloc(36);
  writeBox(input, 0, 12, "JXL ");
  writeBox(input, 12, 16, "ftyp");
  input.write("jxl ", 20, 4, "ascii");
  writeBox(input, 28, 0, "jxlp");
  return input;
}

function heifZeroBox() {
  const input = Buffer.alloc(68);
  writeBox(input, 0, 16, "ftyp");
  input.write("mif1", 8, 4, "ascii");
  writeBox(input, 16, 52, "meta");
  writeBox(input, 28, 40, "iprp");
  writeBox(input, 36, 24, "ipco");
  writeBox(input, 44, 0, "ispe");
  return input;
}

for (const [name, fixture] of [
  ["ICNS", icnsZeroEntry],
  ["JXL", jxlZeroBox],
  ["HEIF", heifZeroBox],
]) {
  test(`image-size rejects malformed ${name} zero-length structures without blocking`, () => {
    const result = spawnSync(process.execPath, ["--input-type=module", "--eval", probe], {
      encoding: "utf8",
      env: { ...process.env, SUNAAR_IMAGE_PROBE: fixture().toString("base64") },
      timeout: 1_500,
      windowsHide: true,
    });
    assert.notEqual(result.error?.code, "ETIMEDOUT", `${name} parser blocked the event loop`);
    assert.equal(result.status, 0, result.stderr || result.stdout || `${name} probe failed`);
  });
}
