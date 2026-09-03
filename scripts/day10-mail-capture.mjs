import { randomUUID, timingSafeEqual } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

import PostalMime from "postal-mime";
import smtpServer from "smtp-server";

const { SMTPServer } = smtpServer;

const MAX_MESSAGE_BYTES = 12 * 1024 * 1024;
const DEFAULT_MAX_MESSAGES = 500;

function parseArguments(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith("--")) throw new Error(`Unexpected argument: ${key}`);
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${key}`);
    values.set(key.slice(2), value);
    index += 1;
  }

  const number = (key, fallback) => {
    const value = Number(values.get(key) ?? fallback);
    if (!Number.isInteger(value) || value < 1 || value > 65_535) {
      throw new Error(`${key} must be an integer from 1 to 65535`);
    }
    return value;
  };

  const host = values.get("host") ?? "127.0.0.1";
  if (host !== "127.0.0.1") {
    throw new Error("The local mail capture service may bind only to 127.0.0.1");
  }
  const shutdownToken = values.get("shutdown-token") ?? "";
  if (shutdownToken.length < 32) {
    throw new Error("shutdown-token must contain at least 32 characters");
  }

  return {
    host,
    smtpPort: number("smtp-port", 1025),
    httpPort: number("http-port", 8025),
    maxMessages: number("max-messages", DEFAULT_MAX_MESSAGES),
    database: path.resolve(values.get("database") ?? ".day10-mail-capture.json"),
    logFile: path.resolve(values.get("log-file") ?? ".day10-mail-capture.log"),
    shutdownToken,
  };
}

const config = parseArguments(process.argv.slice(2));
let messages = [];
let persistenceQueue = Promise.resolve();
let shutdownPromise = null;
let persistenceHealthy = true;
let lastPersistenceError = null;
let persistenceFaultInjected = false;
let shutdownLogFaultInjected = false;
const injectPersistenceFault =
  process.env.NODE_ENV === "test" && process.env.SUNAAR_TEST_MAIL_CAPTURE_FAIL_PERSIST_ONCE === "1";
const injectShutdownLogFault =
  process.env.NODE_ENV === "test" && process.env.SUNAAR_TEST_MAIL_CAPTURE_FAIL_SHUTDOWN_LOG_ONCE === "1";

async function log(event, detail = {}) {
  if (injectShutdownLogFault && event === "stopping" && !shutdownLogFaultInjected) {
    shutdownLogFaultInjected = true;
    throw new Error("Injected one-time shutdown log failure");
  }
  const record = `${JSON.stringify({ timestamp: new Date().toISOString(), event, ...detail })}\n`;
  await mkdir(path.dirname(config.logFile), { recursive: true });
  await writeFile(config.logFile, record, { encoding: "utf8", flag: "a" });
}

async function loadDatabase() {
  try {
    const parsed = JSON.parse(await readFile(config.database, "utf8"));
    if (!Array.isArray(parsed.messages)) throw new Error("messages must be an array");
    messages = parsed.messages.slice(0, config.maxMessages);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw new Error(`Cannot load local mail capture database: ${error.message}`);
  }
}

async function persistDatabase(candidateMessages) {
  if (injectPersistenceFault && !persistenceFaultInjected) {
    persistenceFaultInjected = true;
    throw new Error("Injected one-time persistence failure");
  }
  await mkdir(path.dirname(config.database), { recursive: true });
  const temporary = `${config.database}.${process.pid}.tmp`;
  await writeFile(
    temporary,
    `${JSON.stringify({ schemaVersion: 1, messages: candidateMessages }, null, 2)}\n`,
    "utf8",
  );
  await rename(temporary, config.database);
}

function addressList(value) {
  const entries = Array.isArray(value) ? value : value ? [value] : [];
  return entries.flatMap((entry) => {
    if (Array.isArray(entry.group)) return addressList(entry.group);
    return [{ Address: entry.address ?? "", Name: entry.name ?? "" }];
  });
}

function serializePersistence(operation) {
  const result = persistenceQueue.then(operation);
  persistenceQueue = result.catch(async (error) => {
    persistenceHealthy = false;
    lastPersistenceError = error.message;
    await log("persistence-failed", { reason: error.message }).catch(() => undefined);
  });
  return result;
}

function enqueueMessage(message) {
  return serializePersistence(async () => {
    const candidateMessages = [message, ...messages].slice(0, config.maxMessages);
    await persistDatabase(candidateMessages);
    messages = candidateMessages;
    persistenceHealthy = true;
    lastPersistenceError = null;
  });
}

function collectStream(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    let rejected = false;
    stream.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > MAX_MESSAGE_BYTES) {
        if (!rejected) {
          rejected = true;
          const error = new Error("Message exceeds the 12 MiB local capture limit");
          error.responseCode = 552;
          reject(error);
        }
        return;
      }
      chunks.push(chunk);
    });
    stream.once("error", reject);
    stream.once("end", () => {
      if (!rejected) resolve(Buffer.concat(chunks));
    });
  });
}

const smtp = new SMTPServer({
  authOptional: true,
  disabledCommands: ["AUTH"],
  hideSTARTTLS: true,
  logger: false,
  size: MAX_MESSAGE_BYTES,
  onData(stream, _session, callback) {
    void (async () => {
      const raw = await collectStream(stream);
      const parsed = await PostalMime.parse(raw);
      const message = {
        ID: randomUUID(),
        MessageID: parsed.messageId ?? "",
        Subject: parsed.subject ?? "(no subject)",
        From: addressList(parsed.from),
        To: addressList(parsed.to),
        Cc: addressList(parsed.cc),
        Created: new Date().toISOString(),
        Text: parsed.text ?? "",
        HTML: typeof parsed.html === "string" ? parsed.html : "",
      };
      await enqueueMessage(message);
      await log("message-captured", { id: message.ID, bytes: raw.length });
      callback();
    })().catch((error) => {
      void log("message-rejected", { reason: error.message });
      callback(error);
    });
  },
});

function sendJson(response, status, body) {
  response.writeHead(status, {
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
  });
  response.end(`${JSON.stringify(body)}\n`);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function inboxHtml() {
  const rows = messages
    .map(
      (message) => `<article><p>${escapeHtml(message.To.map((entry) => entry.Address).join(", "))}</p><h2>${escapeHtml(message.Subject)}</h2><time>${escapeHtml(message.Created)}</time></article>`,
    )
    .join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="4"><title>Sunaar local inbox</title><style>html{color-scheme:dark}body{font:15px system-ui;margin:0;background:#171014;color:#f7f2e9}header{padding:2rem;border-bottom:1px solid #4b3943}main{max-width:900px;margin:auto;padding:1rem}article{padding:1.25rem 0;border-bottom:1px solid #4b3943}p,time{color:#c7b7bf}h1,h2{font-weight:500}</style><header><h1>Sunaar local mail capture</h1><p>Policy-safe Mailpit API-compatible fallback · ${messages.length} message(s)</p></header><main>${rows || "<p>No messages captured yet.</p>"}</main></html>`;
}

const http = createHttpServer((request, response) => {
  const url = new URL(request.url ?? "/", `http://${config.host}:${config.httpPort}`);
  if (request.method === "GET" && (url.pathname === "/api/v1/info" || url.pathname === "/healthz")) {
    sendJson(response, 200, {
      Name: "Sunaar local mail capture",
      Version: "1.0.0",
      Runtime: "node",
      Compatibility: "Mailpit API v1 subset",
      Persistent: persistenceHealthy,
      PersistenceConfigured: true,
      LastPersistenceError: lastPersistenceError,
      Messages: messages.length,
    });
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/v1/messages") {
    sendJson(response, 200, {
      total: messages.length,
      messages: messages.map(({ ID, MessageID, Subject, From, To, Cc, Created }) => ({
        ID,
        MessageID,
        Subject,
        From,
        To,
        Cc,
        Created,
      })),
    });
    return;
  }
  if (request.method === "GET" && url.pathname.startsWith("/api/v1/message/")) {
    let id;
    try {
      id = decodeURIComponent(url.pathname.slice("/api/v1/message/".length));
    } catch {
      sendJson(response, 400, { error: "malformed_message_id" });
      return;
    }
    const message = messages.find((entry) => entry.ID === id);
    if (!message) sendJson(response, 404, { error: "message_not_found" });
    else sendJson(response, 200, message);
    return;
  }
  if (request.method === "DELETE" && url.pathname === "/api/v1/messages") {
    const deletion = serializePersistence(async () => {
      const candidateMessages = [];
      await persistDatabase(candidateMessages);
      messages = candidateMessages;
      persistenceHealthy = true;
      lastPersistenceError = null;
    });
    void deletion.then(
      () => sendJson(response, 200, { deleted: true }),
      (error) => sendJson(response, 500, { error: "persistence_failed", message: error.message }),
    );
    return;
  }
  if (request.method === "POST" && url.pathname === "/api/v1/shutdown") {
    const supplied = request.headers["x-day10-shutdown-token"];
    const expectedBuffer = Buffer.from(config.shutdownToken);
    const suppliedBuffer = Buffer.from(typeof supplied === "string" ? supplied : "");
    const authorized =
      suppliedBuffer.length === expectedBuffer.length && timingSafeEqual(suppliedBuffer, expectedBuffer);
    if (!authorized) {
      sendJson(response, 403, { error: "shutdown_forbidden" });
      return;
    }
    sendJson(response, 202, { stopping: true });
    setImmediate(() => {
      void exitAfterShutdown("authenticated-http");
    });
    return;
  }
  if (request.method === "GET" && url.pathname === "/") {
    response.writeHead(200, { "cache-control": "no-store", "content-type": "text/html; charset=utf-8" });
    response.end(inboxHtml());
    return;
  }
  sendJson(response, 404, { error: "not_found" });
});

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

function close(server) {
  return new Promise((resolve, reject) => {
    try {
      server.close((error) => {
        if (error && error.code !== "ERR_SERVER_NOT_RUNNING") reject(error);
        else resolve();
      });
    } catch (error) {
      if (error?.code === "ERR_SERVER_NOT_RUNNING") resolve();
      else reject(error);
    }
  });
}

function shutdown(signal) {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    let loggingError = null;
    try {
      await log("stopping", { signal });
    } catch (error) {
      loggingError = error;
    }
    const drained = await Promise.allSettled([close(smtp), close(http), persistenceQueue]);
    const drainFailures = drained.filter((result) => result.status === "rejected");
    if (loggingError) {
      process.stderr.write(`Shutdown logging failed: ${loggingError.message}\n`);
    }
    for (const failure of drainFailures) {
      process.stderr.write(`Shutdown drain failed: ${failure.reason?.message ?? failure.reason}\n`);
    }
    return { ok: drainFailures.length === 0, loggingError: Boolean(loggingError) };
  })();
  return shutdownPromise;
}

async function exitAfterShutdown(signal) {
  try {
    const result = await shutdown(signal);
    process.exit(result.ok ? 0 : 1);
  } catch (error) {
    process.stderr.write(`Shutdown failed: ${error.stack ?? error.message}\n`);
    process.exit(1);
  }
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    void exitAfterShutdown(signal);
  });
}

try {
  await loadDatabase();
  await listen(smtp, config.smtpPort, config.host);
  await listen(http, config.httpPort, config.host);
  await log("ready", {
    smtp: `${config.host}:${config.smtpPort}`,
    http: `${config.host}:${config.httpPort}`,
    database: config.database,
  });
  process.stdout.write(`${JSON.stringify({ ok: true, smtpPort: config.smtpPort, httpPort: config.httpPort })}\n`);
} catch (error) {
  await Promise.allSettled([close(smtp), close(http)]);
  await log("startup-failed", { reason: error.message }).catch(() => undefined);
  process.stderr.write(`${error.stack ?? error.message}\n`);
  process.exitCode = 1;
}
