import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { request } from "node:http";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import nodemailer from "nodemailer";

const root = path.resolve(import.meta.dirname, "..");
const serviceScript = path.join(root, "scripts", "day10-mail-capture.mjs");
let temporaryRoot;
let smtpPort;
let httpPort;
let service;
let database;
let logFile;
let shutdownToken;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function launchService(options) {
  const logs = [];
  const child = spawn(
    process.execPath,
    [
      serviceScript,
      "--host",
      "127.0.0.1",
      "--smtp-port",
      String(options.smtpPort),
      "--http-port",
      String(options.httpPort),
      "--database",
      options.database,
      "--log-file",
      options.logFile,
      "--shutdown-token",
      options.shutdownToken,
    ],
    {
      cwd: root,
      env: { ...process.env, ...(options.env ?? {}) },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout.on("data", (chunk) => logs.push(chunk.toString()));
  child.stderr.on("data", (chunk) => logs.push(chunk.toString()));

  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Mail capture exited before readiness (${child.exitCode}): ${logs.join("")}`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${options.httpPort}/api/v1/info`);
      if (response.ok) return { child, logs, ...options };
    } catch {
      // The child is still opening its loopback listeners.
    }
    await new Promise((resolve) => setTimeout(resolve, 75));
  }
  throw new Error(`Timed out waiting for local mail capture: ${logs.join("")}`);
}

async function stopCapture(instance, { expectStopLog = true } = {}) {
  if (!instance || instance.child.exitCode !== null) return;
  const exitCode = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Mail capture did not stop")), 5_000);
    instance.child.once("exit", (code) => {
      clearTimeout(timeout);
      resolve(code);
    });
    void fetch(`http://127.0.0.1:${instance.httpPort}/api/v1/shutdown`, {
      method: "POST",
      headers: { "x-day10-shutdown-token": instance.shutdownToken },
    }).then((response) => {
      if (response.status !== 202) reject(new Error(`Graceful shutdown returned ${response.status}`));
    }, reject);
  });
  assert.equal(exitCode, 0, `graceful capture shutdown failed: ${instance.logs.join("")}`);
  const lifecycleLog = await readFile(instance.logFile, "utf8");
  if (expectStopLog) {
    assert.match(lifecycleLog, /"event":"stopping"/u);
    assert.match(lifecycleLog, /"signal":"authenticated-http"/u);
  } else {
    assert.doesNotMatch(lifecycleLog, /"event":"stopping"/u);
  }
}

async function startService() {
  service = await launchService({ smtpPort, httpPort, database, logFile, shutdownToken });
}

async function stopService() {
  await stopCapture(service);
}

function rawHttpStatus(port, requestPath) {
  return new Promise((resolve, reject) => {
    const outgoing = request(
      { host: "127.0.0.1", port, method: "GET", path: requestPath },
      (response) => {
        response.resume();
        response.once("end", () => resolve(response.statusCode));
      },
    );
    outgoing.once("error", reject);
    outgoing.end();
  });
}

before(async () => {
  temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "sunaar-mail-capture-"));
  smtpPort = await freePort();
  do {
    httpPort = await freePort();
  } while (httpPort === smtpPort);
  database = path.join(temporaryRoot, "mail.json");
  logFile = path.join(temporaryRoot, "capture.log");
  shutdownToken = randomUUID();
  await startService();
});

after(async () => {
  await stopService();
  if (temporaryRoot) await rm(temporaryRoot, { recursive: true, force: true });
});

test("captures SMTP, exposes the required Mailpit API subset, and survives restart", async () => {
  const transport = nodemailer.createTransport({
    host: "127.0.0.1",
    port: smtpPort,
    secure: false,
    connectionTimeout: 3_000,
  });
  await transport.sendMail({
    from: "Sunaar Orders <orders@sunaar.local>",
    to: "day10@example.test",
    subject: "Sunaar fallback proof",
    text: "Sunaar — Woven in light.",
    html: "<!doctype html><p>Sunaar — Woven in light.</p>",
  });
  transport.close();

  const listResponse = await fetch(`http://127.0.0.1:${httpPort}/api/v1/messages`);
  assert.equal(listResponse.status, 200);
  const list = await listResponse.json();
  assert.equal(list.total, 1);
  assert.equal(list.messages[0].Subject, "Sunaar fallback proof");
  assert.equal(list.messages[0].To[0].Address, "day10@example.test");

  const detailResponse = await fetch(
    `http://127.0.0.1:${httpPort}/api/v1/message/${list.messages[0].ID}`,
  );
  assert.equal(detailResponse.status, 200);
  const detail = await detailResponse.json();
  assert.match(detail.Text, /Sunaar — Woven in light/u);
  assert.match(detail.HTML, /<!doctype html>/u);
  assert.equal(
    (await fetch(`http://127.0.0.1:${httpPort}/api/v1/message/not-present`)).status,
    404,
  );
  assert.equal(await rawHttpStatus(httpPort, "/api/v1/message/%"), 400);
  const forbiddenShutdown = await fetch(`http://127.0.0.1:${httpPort}/api/v1/shutdown`, {
    method: "POST",
    headers: { "x-day10-shutdown-token": "not-the-owned-shutdown-token" },
  });
  assert.equal(forbiddenShutdown.status, 403);
  assert.equal((await fetch(`http://127.0.0.1:${httpPort}/api/v1/info`)).status, 200);

  const inboxResponse = await fetch(`http://127.0.0.1:${httpPort}/`);
  assert.equal(inboxResponse.status, 200);
  assert.match(await inboxResponse.text(), /Sunaar fallback proof/u);

  await stopService();
  await startService();
  const restarted = await fetch(`http://127.0.0.1:${httpPort}/api/v1/messages`).then((response) =>
    response.json(),
  );
  assert.equal(restarted.total, 1);
  assert.equal(restarted.messages[0].Subject, "Sunaar fallback proof");

  const afterRestartTransport = nodemailer.createTransport({
    host: "127.0.0.1",
    port: smtpPort,
    secure: false,
    connectionTimeout: 3_000,
  });
  await afterRestartTransport.sendMail({
    from: "Sunaar Orders <orders@sunaar.local>",
    to: "restart@example.test",
    subject: "Persistence remained writable",
    text: "Second message after restart.",
  });
  afterRestartTransport.close();
  const writableAfterRestart = await fetch(
    `http://127.0.0.1:${httpPort}/api/v1/messages`,
  ).then((response) => response.json());
  assert.equal(writableAfterRestart.total, 2);
  assert.equal(writableAfterRestart.messages[0].Subject, "Persistence remained writable");
});

test("a failed disk write publishes no phantom mail and does not poison later persistence", async (context) => {
  const faultRoot = await mkdtemp(path.join(os.tmpdir(), "sunaar-mail-fault-"));
  const faultSmtpPort = await freePort();
  let faultHttpPort;
  do {
    faultHttpPort = await freePort();
  } while (faultHttpPort === faultSmtpPort);
  const instance = await launchService({
    smtpPort: faultSmtpPort,
    httpPort: faultHttpPort,
    database: path.join(faultRoot, "mail.json"),
    logFile: path.join(faultRoot, "capture.log"),
    shutdownToken: randomUUID(),
    env: { NODE_ENV: "test", SUNAAR_TEST_MAIL_CAPTURE_FAIL_PERSIST_ONCE: "1" },
  });
  context.after(async () => {
    await stopCapture(instance);
    await rm(faultRoot, { recursive: true, force: true });
  });

  const transport = nodemailer.createTransport({
    host: "127.0.0.1",
    port: faultSmtpPort,
    secure: false,
    connectionTimeout: 3_000,
  });
  await assert.rejects(
    transport.sendMail({
      from: "orders@sunaar.local",
      to: "failed@example.test",
      subject: "Must not become visible",
      text: "This write is deliberately rejected.",
    }),
  );
  const afterFailure = await fetch(`http://127.0.0.1:${faultHttpPort}/api/v1/messages`).then(
    (response) => response.json(),
  );
  assert.equal(afterFailure.total, 0);
  const unhealthy = await fetch(`http://127.0.0.1:${faultHttpPort}/api/v1/info`).then((response) =>
    response.json(),
  );
  assert.equal(unhealthy.Persistent, false);

  await transport.sendMail({
    from: "orders@sunaar.local",
    to: "recovered@example.test",
    subject: "Persistence recovered",
    text: "A later write succeeds.",
  });
  transport.close();
  const afterRecovery = await fetch(`http://127.0.0.1:${faultHttpPort}/api/v1/messages`).then(
    (response) => response.json(),
  );
  assert.equal(afterRecovery.total, 1);
  assert.equal(afterRecovery.messages[0].Subject, "Persistence recovered");
  const healthyAgain = await fetch(`http://127.0.0.1:${faultHttpPort}/api/v1/info`).then((response) =>
    response.json(),
  );
  assert.equal(healthyAgain.Persistent, true);
});

test("shutdown still drains persisted mail when lifecycle logging fails", async (context) => {
  const failureRoot = await mkdtemp(path.join(os.tmpdir(), "sunaar-mail-shutdown-"));
  const failureSmtpPort = await freePort();
  let failureHttpPort;
  do {
    failureHttpPort = await freePort();
  } while (failureHttpPort === failureSmtpPort);
  const sharedDatabase = path.join(failureRoot, "mail.json");
  const sharedLog = path.join(failureRoot, "capture.log");
  const instances = [];
  context.after(async () => {
    for (const instance of instances) await stopCapture(instance).catch(() => undefined);
    await rm(failureRoot, { recursive: true, force: true });
  });

  const failingLogInstance = await launchService({
    smtpPort: failureSmtpPort,
    httpPort: failureHttpPort,
    database: sharedDatabase,
    logFile: sharedLog,
    shutdownToken: randomUUID(),
    env: { NODE_ENV: "test", SUNAAR_TEST_MAIL_CAPTURE_FAIL_SHUTDOWN_LOG_ONCE: "1" },
  });
  instances.push(failingLogInstance);
  const transport = nodemailer.createTransport({
    host: "127.0.0.1",
    port: failureSmtpPort,
    secure: false,
    connectionTimeout: 3_000,
  });
  await transport.sendMail({
    from: "orders@sunaar.local",
    to: "drain@example.test",
    subject: "Drain despite log failure",
    text: "This message must survive shutdown.",
  });
  transport.close();
  await stopCapture(failingLogInstance, { expectStopLog: false });
  assert.match(failingLogInstance.logs.join(""), /Shutdown logging failed/u);

  const restarted = await launchService({
    smtpPort: failureSmtpPort,
    httpPort: failureHttpPort,
    database: sharedDatabase,
    logFile: sharedLog,
    shutdownToken: randomUUID(),
  });
  instances.push(restarted);
  const afterRestart = await fetch(`http://127.0.0.1:${failureHttpPort}/api/v1/messages`).then(
    (response) => response.json(),
  );
  assert.equal(afterRestart.total, 1);
  assert.equal(afterRestart.messages[0].Subject, "Drain despite log failure");
  await stopCapture(restarted);
});
