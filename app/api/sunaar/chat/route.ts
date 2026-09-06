const noStoreHeaders = { "cache-control": "no-store, max-age=0" };

function failure(status: number, code: string, message: string) {
  return Response.json({ ok: false, error: { code, message } }, { status, headers: noStoreHeaders });
}

function sessionValue(value: unknown) {
  return typeof value === "string" && value.trim().length >= 1 && value.trim().length <= 200
    ? value.trim()
    : undefined;
}

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    return failure(415, "JSON_REQUIRED", "Send a JSON request.");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return failure(400, "INVALID_JSON", "The request body is not valid JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return failure(400, "INVALID_REQUEST", "A message is required.");
  }

  const input = body as Record<string, unknown>;
  const message = typeof input.message === "string" ? input.message.trim() : "";
  if (message.length < 1 || message.length > 2_000) {
    return failure(400, "INVALID_MESSAGE", "Message length must be between 1 and 2000 characters.");
  }
  const sessionId = sessionValue(input.sessionId);
  const sessionToken = sessionValue(input.sessionToken);
  if (Boolean(sessionId) !== Boolean(sessionToken)) {
    return failure(400, "INVALID_SESSION", "Session ID and token must be supplied together.");
  }
  if (process.env.VERCEL === "1" && !process.env.SUNAAR_BOT_API_URL) {
    return failure(503, "ASSISTANT_OFFLINE", "Sunaar's assistant is temporarily unavailable. Please use WhatsApp.");
  }

  const approvedBody = {
    message,
    ...(sessionId && sessionToken ? { sessionId, sessionToken } : {}),
  };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  const baseUrl = (process.env.SUNAAR_BOT_API_URL ?? "http://127.0.0.1:4000").replace(/\/+$/u, "");

  try {
    const upstream = await fetch(`${baseUrl}/api/public/chat`, {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(approvedBody),
    });
    if (upstream.status === 429) return failure(429, "ASSISTANT_BUSY", "Sunaar's assistant is receiving too many requests.");
    if (!upstream.ok) return failure(503, "ASSISTANT_UNAVAILABLE", "Sunaar's assistant is temporarily unavailable.");
    const payload = await upstream.json() as Record<string, unknown>;
    const answer = typeof payload.answer === "string" ? payload.answer.trim() : "";
    const nextSessionId = sessionValue(payload.sessionId);
    const nextSessionToken = sessionValue(payload.sessionToken);
    if (!answer || !nextSessionId || !nextSessionToken) {
      return failure(503, "ASSISTANT_RESPONSE_INVALID", "Sunaar's assistant returned an invalid response.");
    }
    return Response.json({
      ok: true,
      data: {
        answer,
        sessionId: nextSessionId,
        sessionToken: nextSessionToken,
        whatsappHandoffAvailable: Boolean(payload.whatsapp_handoff_available),
      },
    }, { headers: noStoreHeaders });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return failure(504, "ASSISTANT_TIMEOUT", "Sunaar's assistant took too long to respond.");
    }
    return failure(503, "ASSISTANT_OFFLINE", "Sunaar's assistant is temporarily unavailable.");
  } finally {
    clearTimeout(timeout);
  }
}
