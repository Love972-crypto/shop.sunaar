import { createServer, type Server } from "node:http";

import {
  createNotificationProvider,
  type NotificationProvider,
  OutboxProcessor,
} from "./adapters/notification.js";
import { loadBuildIdentity } from "./build-identity.js";
import {
  CLOSURE_SHUTDOWN_HEADER,
  CLOSURE_SHUTDOWN_PATH,
  closureSecretMatches,
  isLoopbackAddress,
} from "./closure-control.js";
import { loadConfig, type AppConfig } from "./config.js";
import { createRepository, type CommerceRepository } from "./repository.js";
import { DurableCommerceWorker } from "./worker-runtime.js";

let config: AppConfig | null = null;
let repository: CommerceRepository | null = null;
let worker: DurableCommerceWorker | null = null;
let notificationProvider: NotificationProvider | null = null;
let healthServer: Server | null = null;
let shutdownPromise: Promise<void> | null = null;

const log = (level: "info" | "error", event: string, detail: Record<string, unknown> = {}): void => {
  const target = level === "error" ? process.stderr : process.stdout;
  target.write(
    `${JSON.stringify({ level, event, service: "sunaar-worker", timestamp: new Date().toISOString(), ...detail })}\n`,
  );
};

const closeServer = (server: Server): Promise<void> =>
  new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });

const shutdown = (
  signal: NodeJS.Signals | "startup-failure" | "closure-request",
): Promise<void> => {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    const timeoutMs = config?.gracefulShutdownTimeoutMs ?? 10_000;
    const failSafe = setTimeout(() => {
      log("error", "worker.shutdown.timeout", { signal });
      process.exit(1);
    }, timeoutMs);
    try {
      log("info", "worker.shutdown.started", { signal });
      // Order is intentional: stop ingress, drain active scheduler work while
      // its dependencies remain available, then close provider and repository.
      // Each rejection is recorded so a later phase still gets its close attempt.
      const resources = [
        {
          name: "health-server",
          close: async () => {
            if (healthServer?.listening) await closeServer(healthServer);
          },
        },
        {
          name: "scheduler",
          close: async () => {
            if (worker) await worker.stop();
          },
        },
        {
          name: "notification-provider",
          close: async () => {
            await notificationProvider?.close?.();
          },
        },
        {
          name: "repository",
          close: async () => {
            if (repository) await repository.close();
          },
        },
      ] as const;
      const failures: Array<{
        resource: (typeof resources)[number]["name"];
        errorName: string;
        errorMessage: string;
      }> = [];
      for (const resource of resources) {
        try {
          await resource.close();
        } catch (error) {
          failures.push({
            resource: resource.name,
            errorName: error instanceof Error ? error.name : "UnknownError",
            errorMessage: error instanceof Error ? error.message : "Unknown shutdown failure",
          });
        }
      }
      if (failures.length > 0) {
        process.exitCode = 1;
        log("error", "worker.shutdown.failed", { signal, failures });
        return;
      }
      log("info", "worker.shutdown.completed", { signal });
    } catch (error) {
      process.exitCode = 1;
      log("error", "worker.shutdown.failed", {
        signal,
        errorName: error instanceof Error ? error.name : "UnknownError",
        errorMessage: error instanceof Error ? error.message : "Unknown shutdown failure",
      });
    } finally {
      // The referenced deadline above bounds a never-settling close. Once every
      // close settles, unref it so a clean process exits naturally; any leaked
      // resource handle keeps the loop alive long enough for forced exit 1.
      failSafe.unref();
    }
  })();
  return shutdownPromise;
};

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

try {
  config = loadConfig(await loadBuildIdentity());
  repository = await createRepository(config);
  notificationProvider = createNotificationProvider(config);
  const outbox = new OutboxProcessor(repository, notificationProvider, () => new Date(), {
    staleClaimMinutes: config.staleClaimMinutes,
    maxAttempts: config.outboxMaxAttempts,
  });
  worker = new DurableCommerceWorker(repository, outbox, config);
  await worker.start();

  healthServer = createServer((request, response) => {
    const snapshot = worker?.snapshot();
    response.setHeader("content-type", "application/json; charset=utf-8");
    response.setHeader("cache-control", "no-store");
    if (
      request.method === "POST" &&
      request.url === CLOSURE_SHUTDOWN_PATH &&
      config?.closureShutdownSecret
    ) {
      if (!isLoopbackAddress(request.socket.remoteAddress)) {
        response.statusCode = 403;
        response.end(JSON.stringify({ ok: false, code: "CLOSURE_CONTROL_LOOPBACK_ONLY" }));
        return;
      }
      if (
        !closureSecretMatches(
          request.headers[CLOSURE_SHUTDOWN_HEADER],
          config.closureShutdownSecret,
        )
      ) {
        response.statusCode = 401;
        response.end(
          JSON.stringify({ ok: false, code: "CLOSURE_CONTROL_UNAUTHENTICATED" }),
        );
        return;
      }
      response.statusCode = 202;
      response.end(JSON.stringify({ ok: true, status: "stopping" }));
      setImmediate(() => void shutdown("closure-request"));
      return;
    }
    if (request.method !== "GET" || (request.url !== "/health" && request.url !== "/ready")) {
      response.statusCode = 404;
      response.end(JSON.stringify({ ok: false, code: "ROUTE_NOT_FOUND" }));
      return;
    }
    const ready = snapshot?.ready === true;
    response.statusCode = request.url === "/ready" && !ready ? 503 : 200;
    response.end(JSON.stringify({ ok: ready, data: snapshot }));
  });
  await new Promise<void>((resolve, reject) => {
    healthServer?.once("error", reject);
    healthServer?.listen(config?.workerHealthPort, "127.0.0.1", () => resolve());
  });
  log("info", "worker.started", {
    healthHost: "127.0.0.1",
    healthPort: config.workerHealthPort,
    serviceVersion: config.serviceVersion,
    releaseCommit: config.releaseCommit,
    buildId: config.buildId,
    storeDriver: config.storeDriver,
  });
} catch (error) {
  process.exitCode = 1;
  log("error", "worker.startup.failed", {
    errorName: error instanceof Error ? error.name : "UnknownError",
    errorMessage: error instanceof Error ? error.message : "Unknown startup failure",
  });
  await shutdown("startup-failure");
}
