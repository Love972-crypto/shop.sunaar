import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const apiRoot = resolve(import.meta.dirname, "..");
const closurePath = "/__sunaar/closure/shutdown";
const closureHeader = "x-sunaar-closure-secret";
const closureSecret = "closure-compiled-test-1234567890abcdef";
const repositoryModuleUrl = pathToFileURL(
  resolve(apiRoot, "dist", "repository-memory.js"),
).href;
const injectedCloseFailureImport = `data:text/javascript,${encodeURIComponent(`
  import { InMemoryCommerceRepository } from ${JSON.stringify(repositoryModuleUrl)};
  const originalClose = InMemoryCommerceRepository.prototype.close;
  InMemoryCommerceRepository.prototype.close = async function injectedCloseFailure() {
    await originalClose.call(this);
    throw new Error("injected-close-failure");
  };
  setInterval(() => {}, 60_000);
`)}`;
const artifact = JSON.parse(
  await readFile(resolve(apiRoot, "dist", "build-identity.json"), "utf8"),
);

const availablePort = async () => {
  for (;;) {
    const probe = createServer();
    await new Promise((resolveListen, reject) => {
      probe.once("error", reject);
      probe.listen(0, "127.0.0.1", resolveListen);
    });
    const address = probe.address();
    assert.ok(address && typeof address !== "string");
    const port = address.port;
    await new Promise((resolveClose, reject) =>
      probe.close((error) => (error ? reject(error) : resolveClose())),
    );
    if (port !== 4000 && port !== 4001) return port;
  }
};

const spawnCompiled = (entry, environment, options = {}) => {
  const child = spawn(
    process.execPath,
    [...(options.injectCloseFailure ? ["--import", injectedCloseFailureImport] : []), entry],
    {
      cwd: apiRoot,
      env: {
        ...process.env,
        NODE_ENV: "test",
        STORE_DRIVER: "memory",
        EMAIL_DRIVER: "memory",
        LOG_LEVEL: "info",
        RELEASE_COMMIT: `runtime-spoof-${Date.now()}`,
        SUNAAR_BUILD_ID: `runtime-spoof-${process.pid}`,
        SUNAAR_CLOSURE_SHUTDOWN_SECRET: closureSecret,
        ...environment,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  let closeResult = null;
  const closed = new Promise((resolveClose) => {
    child.once("close", (code, signal) => {
      closeResult = { code, signal };
      resolveClose(closeResult);
    });
  });
  child.stdout.setEncoding("utf8").on("data", (chunk) => output += chunk);
  child.stderr.setEncoding("utf8").on("data", (chunk) => output += chunk);
  return { child, closed, closeResult: () => closeResult, output: () => output };
};

const waitForReady = async (child, output, url) => {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (child.exitCode !== null) break;
    try {
      const response = await fetch(url);
      if (response.ok) {
        const body = await response.json();
        assert.equal(body.ok, true);
        assert.equal(body.data.releaseCommit, artifact.releaseCommit);
        assert.equal(body.data.buildId, artifact.buildId);
        return;
      }
    } catch {
      // Compiled services need a short startup window before their socket opens.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  assert.fail(`Compiled process did not become ready.\n${output()}`);
};

const waitForClose = async (processRecord, timeoutMs = 10_000) =>
  new Promise((resolveClose, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Compiled process did not close.\n${processRecord.output()}`));
    }, timeoutMs);
    processRecord.closed.then(
      (result) => {
        clearTimeout(timeout);
        resolveClose(result);
      },
      (error) => {
        clearTimeout(timeout);
        reject(error);
      },
    );
  });

const forceCleanup = async (processRecord) => {
  if (processRecord.closeResult()) return processRecord.closeResult();
  if (processRecord.child.exitCode === null && processRecord.child.signalCode === null) {
    processRecord.child.kill("SIGKILL");
  }
  return waitForClose(processRecord, 5_000);
};

const requestShutdown = async (processRecord, origin) => {
  const stopping = await fetch(`${origin}${closurePath}`, {
    method: "POST",
    headers: { [closureHeader]: closureSecret },
  });
  assert.equal(stopping.status, 202);
  return waitForClose(processRecord);
};

const requestGracefulShutdown = async (processRecord, origin) => {
  const unauthorized = await fetch(`${origin}${closurePath}`, {
    method: "POST",
    headers: { "x-internal-secret": "local_internal_job_secret" },
  });
  assert.equal(unauthorized.status, 401);

  const closed = await requestShutdown(processRecord, origin);
  assert.equal(closed.code, 0, processRecord.output());
  assert.equal(closed.signal, null, processRecord.output());
};

const proveCloseFailureFailSafe = async ({
  entry,
  environment,
  portEnvironmentKey,
  readyPath,
  failureEvent,
}) => {
  const port = await availablePort();
  const processRecord = spawnCompiled(
    entry,
    {
      ...environment,
      [portEnvironmentKey]: String(port),
      GRACEFUL_SHUTDOWN_TIMEOUT_MS: "1000",
    },
    { injectCloseFailure: true },
  );
  const origin = `http://127.0.0.1:${port}`;
  try {
    await waitForReady(processRecord.child, processRecord.output, `${origin}${readyPath}`);
    const closed = await requestShutdown(processRecord, origin);
    assert.equal(closed.code, 1, processRecord.output());
    assert.equal(closed.signal, null, processRecord.output());
    assert.match(processRecord.output(), failureEvent);
    assert.match(processRecord.output(), /injected-close-failure/u);
    assert.doesNotMatch(processRecord.output(), /shutdown\.completed/u);
    assert.match(processRecord.output(), /shutdown\.timeout/u);
  } finally {
    await forceCleanup(processRecord);
  }
};

test("compiled API rejects runtime identity spoofing and closes through authenticated loopback control", async () => {
  const port = await availablePort();
  const processRecord = spawnCompiled("dist/server.js", {
    HOST: "127.0.0.1",
    PORT: String(port),
  });
  try {
    await waitForReady(
      processRecord.child,
      processRecord.output,
      `http://127.0.0.1:${port}/v1/ready`,
    );
    await requestGracefulShutdown(
      processRecord,
      `http://127.0.0.1:${port}`,
    );
    assert.match(processRecord.output(), /api\.shutdown\.completed/u);
  } finally {
    await forceCleanup(processRecord);
  }

  await proveCloseFailureFailSafe({
    entry: "dist/server.js",
    environment: { HOST: "127.0.0.1" },
    portEnvironmentKey: "PORT",
    readyPath: "/v1/ready",
    failureEvent: /api\.shutdown\.failed/u,
  });
});

test("compiled worker reports artifact identity and closes its repository through loopback control", async () => {
  const port = await availablePort();
  const processRecord = spawnCompiled("dist/worker.js", {
    WORKER_HEALTH_PORT: String(port),
    OUTBOX_POLL_INTERVAL_MS: "300000",
    RESERVATION_POLL_INTERVAL_MS: "60000",
    CLEANUP_POLL_INTERVAL_MS: "3600000",
  });
  try {
    await waitForReady(
      processRecord.child,
      processRecord.output,
      `http://127.0.0.1:${port}/ready`,
    );
    await requestGracefulShutdown(
      processRecord,
      `http://127.0.0.1:${port}`,
    );
    assert.match(processRecord.output(), /worker\.shutdown\.completed/u);
  } finally {
    await forceCleanup(processRecord);
  }

  await proveCloseFailureFailSafe({
    entry: "dist/worker.js",
    environment: {
      OUTBOX_POLL_INTERVAL_MS: "300000",
      RESERVATION_POLL_INTERVAL_MS: "60000",
      CLEANUP_POLL_INTERVAL_MS: "3600000",
    },
    portEnvironmentKey: "WORKER_HEALTH_PORT",
    readyPath: "/ready",
    failureEvent: /worker\.shutdown\.failed/u,
  });
});
