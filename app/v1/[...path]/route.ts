// The Fastify commerce service remains a separately hosted service. Never create
// fake orders or browser-local stock when only the storefront has been deployed.
function unavailable() {
  return Response.json(
    {
      ok: false,
      error: {
        code: "CATALOGUE_PREVIEW_ONLY",
        message: "This is a catalogue preview. Online Bag, wishlist and checkout are not connected yet.",
      },
    },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}

export const GET = unavailable;
export const POST = unavailable;
export const PUT = unavailable;
export const PATCH = unavailable;
export const DELETE = unavailable;
