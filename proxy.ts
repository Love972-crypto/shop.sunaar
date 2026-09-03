import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const response = NextResponse.next();

  if (request.method === "GET" || request.method === "HEAD") {
    // Every storefront view is rendered from versioned public catalogue data;
    // guest state stays in an isolated server session. Revalidate instead of `no-store` so
    // native browser back/forward restoration remains eligible while ordinary
    // HTTP navigations still check the current server response.
    response.headers.set("Cache-Control", "private, max-age=0, must-revalidate");
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|assets|fonts|images|v1/media|favicon.ico|favicon.svg|apple-touch-icon.png|site.webmanifest|og.png).*)",
  ],
};
