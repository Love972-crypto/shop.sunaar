import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const packagePath = path.join(root, "node_modules", "vinext", "package.json");
const runtimePath = path.join(
  root,
  "node_modules",
  "vinext",
  "dist",
  "server",
  "prod-server.js",
);
const checkOnly = process.argv.includes("--check");
const expectedVersion = "0.2.1";
// Vinext's pristine runtime first receives patch-vinext-static-stream.mjs.
const expectedBaseSha256 =
  "2ce53dc3ba31861e57921c404d30c2817d60de7f82667f9cac15f1cb1e96a9f5";
const expectedPatchedSha256 =
  "2d4a82399155cbed982a614da311f8052fa94a6b278bbd5b43ade4dc1960f449";
const helperMarker = "function parseVideoByteRangeRequest(req, size, etag)";
const cachedRangeMarker =
  '"Content-Range": `bytes ${videoRange.start}-${videoRange.end}/${variant.size}`';
const fallbackRangeMarker =
  '"Content-Range": `bytes ${videoRange.start}-${videoRange.end}/${resolved.size}`';
const streamGuardMarker =
  'err && !(err.code === "ERR_STREAM_PREMATURE_CLOSE" && res.destroyed)';
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

const packageJson = JSON.parse(await readFile(packagePath, "utf8"));
if (packageJson.version !== expectedVersion) {
  throw new Error(
    `Refusing to patch vinext ${packageJson.version}; video-range patch is frozen to ${expectedVersion}`,
  );
}

const sourceBytes = await readFile(runtimePath);
const source = sourceBytes.toString("utf8");
const sourceSha256 = sha256(sourceBytes);
const markerCounts = {
  helper: source.split(helperMarker).length - 1,
  cached: source.split(cachedRangeMarker).length - 1,
  fallback: source.split(fallbackRangeMarker).length - 1,
  guardedPipelines: source.split(streamGuardMarker).length - 1,
};

if (
  markerCounts.helper === 1 &&
  markerCounts.cached === 1 &&
  markerCounts.fallback === 1 &&
  markerCounts.guardedPipelines === 5 &&
  sourceSha256 === expectedPatchedSha256
) {
  process.stdout.write(
    `${JSON.stringify({ ok: true, mode: checkOnly ? "check" : "already-patched", version: expectedVersion, videoRanges: ["mp4", "webm"], sha256: sourceSha256 })}\n`,
  );
  process.exit(0);
}

if (checkOnly) {
  throw new Error(
    `Vinext video-range patch is not installed exactly: ${JSON.stringify({ markerCounts, expectedSha256: expectedPatchedSha256, receivedSha256: sourceSha256 })}`,
  );
}
if (
  sourceSha256 !== expectedBaseSha256 ||
  markerCounts.helper !== 0 ||
  markerCounts.cached !== 0 ||
  markerCounts.fallback !== 0 ||
  markerCounts.guardedPipelines !== 3
) {
  throw new Error(
    `Vinext static runtime drifted; refusing a partial video-range patch: ${JSON.stringify({ markerCounts, expectedSha256: expectedBaseSha256, receivedSha256: sourceSha256 })}`,
  );
}

const replaceExactlyOnce = (value, anchor, replacement, label) => {
  const count = value.split(anchor).length - 1;
  if (count !== 1) {
    throw new Error(
      `Vinext video-range ${label} anchor drifted: ${JSON.stringify({ count })}`,
    );
  }
  return value.replace(anchor, replacement);
};

const staticHandlerComment = `/**
* Try to serve a static file from the client build directory.`;
const rangeHelpers = `const VIDEO_RANGE_CONTENT_TYPES = new Set(["video/mp4", "video/webm"]);
/**
* Parse one RFC 9110 byte range for an identity-encoded video representation.
* Range is defined for GET. Unknown units, malformed fields, multipart ranges,
* and unvalidated If-Range requests fall back to the normal full response.
*/
function parseVideoByteRangeRequest(req, size, etag) {
	if (req.method !== "GET") return null;
	const rawRange = req.headers.range;
	if (typeof rawRange !== "string") return null;
	const rawIfRange = req.headers["if-range"];
	if (rawIfRange !== void 0) {
		if (typeof rawIfRange !== "string" || rawIfRange.trim() === "") return null;
		const validator = rawIfRange.trim();
		if (validator.startsWith("W/") || etag.startsWith("W/") || validator !== etag) return null;
	}
	if (!Number.isSafeInteger(size) || size <= 0) return { satisfiable: false };
	const separator = rawRange.indexOf("=");
	if (separator === -1 || rawRange.slice(0, separator).trim().toLowerCase() !== "bytes") return null;
	const rangeSpec = rawRange.slice(separator + 1).trim();
	if (rangeSpec.includes(",")) return null;
	const match = /^(\\d*)-(\\d*)$/.exec(rangeSpec);
	if (!match || match[1] === "" && match[2] === "") return { satisfiable: false };
	const representationSize = BigInt(size);
	let start;
	let end;
	if (match[1] === "") {
		const suffixLength = BigInt(match[2]);
		if (suffixLength === 0n) return { satisfiable: false };
		start = suffixLength >= representationSize ? 0 : Number(representationSize - suffixLength);
		end = size - 1;
	} else {
		const parsedStart = BigInt(match[1]);
		if (parsedStart >= representationSize) return { satisfiable: false };
		start = Number(parsedStart);
		if (match[2] === "") end = size - 1;
		else {
			const parsedEnd = BigInt(match[2]);
			if (parsedEnd < parsedStart) return { satisfiable: false };
			end = parsedEnd >= representationSize ? size - 1 : Number(parsedEnd);
		}
	}
	return {
		satisfiable: true,
		start,
		end
	};
}
/** Own range-sensitive fields case-insensitively to avoid contradictory headers. */
function createVideoResponseHeaders(headers, overrides = {}) {
	const owned = new Set([
		"accept-ranges",
		"content-encoding",
		"content-range",
		...Object.keys(overrides).map((name) => name.toLowerCase())
	]);
	const result = {};
	for (const [name, value] of Object.entries(headers)) if (!owned.has(name.toLowerCase())) result[name] = value;
	result["Accept-Ranges"] = "bytes";
	return Object.assign(result, overrides);
}
${staticHandlerComment}`;

const cachedSelectionAnchor = `		const variesByEncoding = compress && availableVariants.length > 0;
		const selected = parsed ? selectContentEncoding(parsed, availableVariants) : "identity";`;
const cachedSelectionReplacement = `		const videoContentType = entry.original.headers["Content-Type"].split(";")[0].trim();
		const supportsVideoRanges = VIDEO_RANGE_CONTENT_TYPES.has(videoContentType);
		const variesByEncoding = !supportsVideoRanges && compress && availableVariants.length > 0;
		const selected = supportsVideoRanges ? "identity" : parsed ? selectContentEncoding(parsed, availableVariants) : "identity";`;

const cachedResponseAnchor = `		const responseHeaders = {
			...variant.headers,
			...extraHeaders
		};
		res.writeHead(responseStatus, variesByEncoding ? mergeVaryHeader(responseHeaders, "Accept-Encoding") : responseHeaders);`;
const cachedResponseReplacement = `		const videoRange = responseStatus === 200 && supportsVideoRanges ? parseVideoByteRangeRequest(req, entry.original.size, entry.etag) : null;
		const responseHeaders = {
			...variant.headers,
			...extraHeaders
		};
		const videoResponseHeaders = supportsVideoRanges ? createVideoResponseHeaders(responseHeaders) : responseHeaders;
		if (videoRange) {
			if (!videoRange.satisfiable) {
				res.writeHead(416, createVideoResponseHeaders(videoResponseHeaders, {
					"Content-Range": \`bytes */\${variant.size}\`,
					"Content-Length": "0"
				}));
				res.end();
				return true;
			}
			const rangeHeaders = createVideoResponseHeaders(videoResponseHeaders, {
				"Content-Range": \`bytes \${videoRange.start}-\${videoRange.end}/\${variant.size}\`,
				"Content-Length": String(videoRange.end - videoRange.start + 1)
			});
			res.writeHead(206, variesByEncoding ? mergeVaryHeader(rangeHeaders, "Accept-Encoding") : rangeHeaders);
			if (omitBody || req.method === "HEAD") {
				res.end();
				return true;
			}
			if (variant.buffer) res.end(variant.buffer.subarray(videoRange.start, videoRange.end + 1));
			else pipeline(fs.createReadStream(variant.path, {
				start: videoRange.start,
				end: videoRange.end
			}), res, (err) => {
				if (${streamGuardMarker}) {
					console.warn(\`[vinext] Static video range stream error for \${variant.path}:\`, err.message);
					res.destroy(err);
				}
			});
			return true;
		}
		res.writeHead(responseStatus, variesByEncoding ? mergeVaryHeader(videoResponseHeaders, "Accept-Encoding") : videoResponseHeaders);`;

const fallbackTypeAnchor = `	const baseType = ct.split(";")[0].trim();
	const isCompressible = compress && COMPRESSIBLE_TYPES.has(baseType);`;
const fallbackTypeReplacement = `	const baseType = ct.split(";")[0].trim();
	const supportsVideoRanges = VIDEO_RANGE_CONTENT_TYPES.has(baseType);
	const isCompressible = compress && COMPRESSIBLE_TYPES.has(baseType);`;

const fallbackHeadersAnchor = `		ETag: etag,
		...extraHeaders
	};`;
const fallbackHeadersReplacement = `		ETag: etag,
		...extraHeaders
	};
	const identityBaseHeaders = supportsVideoRanges ? createVideoResponseHeaders(baseHeaders) : baseHeaders;`;

const fallbackNotModifiedAnchor = `		res.writeHead(304, isCompressible ? mergeVaryHeader(baseHeaders, "Accept-Encoding") : baseHeaders);`;
const fallbackNotModifiedReplacement = `		res.writeHead(304, isCompressible ? mergeVaryHeader(baseHeaders, "Accept-Encoding") : identityBaseHeaders);`;

const fallbackResponseAnchor = `	const identityHeaders = {
		...baseHeaders,
		"Content-Length": String(resolved.size)
	};`;
const fallbackResponseReplacement = `	const videoRange = responseStatus === 200 && supportsVideoRanges ? parseVideoByteRangeRequest(req, resolved.size, etag) : null;
	if (videoRange) {
		if (!videoRange.satisfiable) {
			res.writeHead(416, createVideoResponseHeaders(identityBaseHeaders, {
				"Content-Range": \`bytes */\${resolved.size}\`,
				"Content-Length": "0"
			}));
			res.end();
			return true;
		}
		res.writeHead(206, createVideoResponseHeaders(identityBaseHeaders, {
			"Content-Range": \`bytes \${videoRange.start}-\${videoRange.end}/\${resolved.size}\`,
			"Content-Length": String(videoRange.end - videoRange.start + 1)
		}));
		if (omitBody || req.method === "HEAD") {
			res.end();
			return true;
		}
		pipeline(fs.createReadStream(resolved.path, {
			start: videoRange.start,
			end: videoRange.end
		}), res, (err) => {
			if (${streamGuardMarker}) {
				console.warn(\`[vinext] Static video range stream error for \${resolved.path}:\`, err.message);
				res.destroy(err);
			}
		});
		return true;
	}
	const identityHeaders = {
		...identityBaseHeaders,
		"Content-Length": String(resolved.size)
	};`;

let patched = replaceExactlyOnce(
  source,
  staticHandlerComment,
  rangeHelpers,
  "helper",
);
patched = replaceExactlyOnce(
  patched,
  cachedSelectionAnchor,
  cachedSelectionReplacement,
  "cached selection",
);
patched = replaceExactlyOnce(
  patched,
  cachedResponseAnchor,
  cachedResponseReplacement,
  "cached response",
);
patched = replaceExactlyOnce(
  patched,
  fallbackTypeAnchor,
  fallbackTypeReplacement,
  "fallback type",
);
patched = replaceExactlyOnce(
  patched,
  fallbackHeadersAnchor,
  fallbackHeadersReplacement,
  "fallback headers",
);
patched = replaceExactlyOnce(
  patched,
  fallbackNotModifiedAnchor,
  fallbackNotModifiedReplacement,
  "fallback not-modified response",
);
patched = replaceExactlyOnce(
  patched,
  fallbackResponseAnchor,
  fallbackResponseReplacement,
  "fallback response",
);

const patchedSha256 = sha256(patched);
const patchedCounts = {
  helper: patched.split(helperMarker).length - 1,
  cached: patched.split(cachedRangeMarker).length - 1,
  fallback: patched.split(fallbackRangeMarker).length - 1,
  guardedPipelines: patched.split(streamGuardMarker).length - 1,
};
if (
  patchedCounts.helper !== 1 ||
  patchedCounts.cached !== 1 ||
  patchedCounts.fallback !== 1 ||
  patchedCounts.guardedPipelines !== 5 ||
  patchedSha256 !== expectedPatchedSha256
) {
  throw new Error(
    `Vinext video-range patch output drifted: ${JSON.stringify({ patchedCounts, expectedSha256: expectedPatchedSha256, receivedSha256: patchedSha256 })}`,
  );
}

const temporary = `${runtimePath}.${process.pid}.tmp`;
await writeFile(temporary, patched, "utf8");
await rename(temporary, runtimePath);
process.stdout.write(
  `${JSON.stringify({ ok: true, mode: "patched", version: expectedVersion, videoRanges: ["mp4", "webm"], sha256: patchedSha256 })}\n`,
);
