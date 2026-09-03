import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { it } from "node:test";

import {
  CLOSURE_SHUTDOWN_HEADER,
  CLOSURE_SHUTDOWN_PATH,
} from "../src/closure-control.js";

const apiRoot = resolve(import.meta.dirname, "..");
const closureSecret = "closure-test-secret-1234567890abcdef";
const workerStartupTimeoutMs = 10_000;
const workerStartupPollMs = 50;

const availablePort = async (): Promise<number> => {
  const probe = createServer();
  await new Promise<void>((resolveListen, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolveListen);
  });
  const address = probe.address();
  assert.ok(address && typeof address !== "string");
  const port = address.port;
  await new Promise<void>((resolveClose, reject) =>
    probe.close((error) => (error ? reject(error) : resolveClose())),
  );
  return port;
};

const runWorkerRound = async (port: number): Promise<string> => {
  const child = spawn(process.execPath, ["--import", "tsx", "src/worker.ts"], {
    cwd: apiRoot,
    env: {
      ...process.env,
      NODE_ENV: "test",
      STORE_DRIVER: "memory",
      EMAIL_DRIVER: "memory",
      LOG_LEVEL: "silent",
      WORKER_HEALTH_PORT: String(port),
      OUTBOX_POLL_INTERVAL_MS: "5000",
      RESERVATION_POLL_INTERVAL_MS: "60000",
      CLEANUP_POLL_INTERVAL_MS: "3600000",
      RELEASE_COMMIT: "worker-source-test-commit",
      SUNAAR_BUILD_ID: "worker-source-test-build",
      SUNAAR_CLOSURE_SHUTDOWN_SECRET: closureSecret,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    output += chunk;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    output += chunk;
  });

  try {
    let ready = false;
    const startupDeadline = Date.now() + workerStartupTimeoutMs;
    while (Date.now() < startupDeadline) {
      if (child.exitCode !== null) break;
      try {
        const response = await fetch(`http://127.0.0.1:${port}/ready`);
        if (response.ok) {
          const body = (await response.json()) as {
            ok?: boolean;
            data?: { releaseCommit?: string; buildId?: string };
          };
          ready = body.ok === true;
          if (ready) {
            assert.equal(body.data?.releaseCommit, "worker-source-test-commit");
            assert.equal(body.data?.buildId, "worker-source-test-build");
          }
          if (ready) break;
        }
      } catch {
        // The loop intentionally waits through connection-refused during startup.
      }
      await new Promise((resolveWait) => setTimeout(resolveWait, workerStartupPollMs));
    }
    assert.equal(ready, true, output);
    const unauthorized = await fetch(`http://127.0.0.1:${port}${CLOSURE_SHUTDOWN_PATH}`, {
      method: "POST",
      headers: { "x-internal-secret": "local_internal_job_secret" },
    });
    assert.equal(unauthorized.status, 401);
    const shutdown = await fetch(`http://127.0.0.1:${port}${CLOSURE_SHUTDOWN_PATH}`, {
      method: "POST",
      headers: { [CLOSURE_SHUTDOWN_HEADER]: closureSecret },
    });
    assert.equal(shutdown.status, 202);
    const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolveExit) => child.once("exit", (code, signal) => resolveExit({ code, signal })),
    );
    assert.equal(exit.code, 0, `${output}\nsignal=${exit.signal}`);
    assert.match(output, /worker\.shutdown\.completed/u);
    return output;
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
};

it("starts, reports ready, shuts down gracefully, and restarts on the same health port", async () => {
  const port = await availablePort();
  const first = await runWorkerRound(port);
  const second = await runWorkerRound(port);
  assert.match(first, /worker\.started/u);
  assert.match(second, /worker\.started/u);
});
