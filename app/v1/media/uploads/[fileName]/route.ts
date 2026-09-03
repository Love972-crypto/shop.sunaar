import type { NextRequest } from "next/server";

const mediaFilePattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:jpg|png|webp|avif)$/u;
const supportedContentTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);

function commerceApiBase(): URL {
  const configured = (
    process.env.COMMERCE_API_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    "http://127.0.0.1:4200/v1"
  ).replace(/\/$/u, "");
  const url = new URL(`${configured}/`);
  if (!new Set(["http:", "https:"]).has(url.protocol)) {
    throw new Error("The commerce API URL must use HTTP or HTTPS");
  }
  return url;
}

async function proxyMedia(
  request: NextRequest,
  context: { params: Promise<{ fileName: string }> },
): Promise<Response> {
  const { fileName } = await context.params;
  if (!mediaFilePattern.test(fileName)) {
    return new Response(null, { status: 404 });
  }

  let upstream: Response;
  try {
    const url = new URL(`media/uploads/${encodeURIComponent(fileName)}`, commerceApiBase());
    upstream = await fetch(url, {
      method: request.method,
      cache: "no-store",
      redirect: "error",
      signal: request.signal,
    });
  } catch {
    return new Response(null, { status: 502 });
  }

  if (!upstream.ok) {
    return new Response(null, { status: upstream.status });
  }
  const contentType = upstream.headers.get("content-type")?.split(";", 1)[0]?.trim() ?? "";
  if (!supportedContentTypes.has(contentType)) {
    return new Response(null, { status: 502 });
  }

  const headers = new Headers({
    "Cache-Control": "public, max-age=31536000, immutable",
    "Content-Type": contentType,
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
  });
  const contentLength = upstream.headers.get("content-length");
  if (contentLength) headers.set("Content-Length", contentLength);
  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: 200,
    headers,
  });
}

export const GET = proxyMedia;
export const HEAD = proxyMedia;
