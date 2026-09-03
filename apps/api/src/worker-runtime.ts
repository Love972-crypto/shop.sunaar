import type { AppConfig } from "./config.js";
import type { OutboxProcessor } from "./adapters/notification.js";
import type { CleanupResult, CommerceRepository } from "./repository.js";

type JobName = "outbox" | "reservations" | "cleanup";

export type WorkerJobState = {
  running: boolean;
  runs: number;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
  lastError: string | null;
  lastResult: unknown;
};

export type WorkerSnapshot = {
  service: "sunaar-worker";
  status: "starting" | "running" | "degraded" | "stopping" | "stopped";
  ready: boolean;
  serviceVersion: string;
  releaseCommit: string;
  buildId: string;
  storeDriver: AppConfig["storeDriver"];
  startedAt: string | null;
  checkedAt: string;
  jobs: Record<JobName, WorkerJobState>;
};

const initialJobState = (): WorkerJobState => ({
  running: false,
  runs: 0,
  lastStartedAt: null,
  lastCompletedAt: null,
  lastError: null,
  lastResult: null,
});

export class DurableCommerceWorker {
  private status: WorkerSnapshot["status"] = "starting";
  private startedAt: string | null = null;
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly active = new Map<JobName, Promise<unknown>>();
  private readonly jobs: Record<JobName, WorkerJobState> = {
    outbox: initialJobState(),
    reservations: initialJobState(),
    cleanup: initialJobState(),
  };

  constructor(
    private readonly repository: CommerceRepository,
    private readonly outbox: OutboxProcessor,
    private readonly config: Pick<
      AppConfig,
      | "serviceVersion"
      | "releaseCommit"
      | "buildId"
      | "storeDriver"
      | "outboxPollIntervalMs"
      | "reservationPollIntervalMs"
      | "cleanupPollIntervalMs"
      | "workerBatchSize"
      | "webhookRetentionDays"
      | "sessionRetentionDays"
    >,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async runJob<T>(name: JobName, operation: () => Promise<T>): Promise<T | null> {
    const existing = this.active.get(name);
    if (existing) {
      await existing;
      return null;
    }
    const state = this.jobs[name];
    state.running = true;
    state.lastStartedAt = this.now().toISOString();
    const work = (async () => {
      try {
        const result = await operation();
        state.runs += 1;
        state.lastResult = structuredClone(result);
        state.lastError = null;
        return result;
      } catch (error) {
        state.runs += 1;
        state.lastError = error instanceof Error ? error.message : "Unknown worker failure";
        this.status = "degraded";
        return null;
      } finally {
        state.running = false;
        state.lastCompletedAt = this.now().toISOString();
      }
    })();
    this.active.set(name, work);
    try {
      return await work;
    } finally {
      this.active.delete(name);
      if (
        this.status !== "stopping" &&
        this.status !== "stopped" &&
        Object.values(this.jobs).every((job) => job.lastError === null)
      ) {
        this.status = "running";
      }
    }
  }

  runOutbox(): Promise<unknown> {
    return this.runJob("outbox", () => this.outbox.processDue(this.config.workerBatchSize));
  }

  runReservations(): Promise<unknown> {
    return this.runJob("reservations", async () => ({
      expiredOrderIds: await this.repository.expireReservations(this.now()),
    }));
  }

  runCleanup(): Promise<CleanupResult | null> {
    return this.runJob("cleanup", () => {
      const now = this.now();
      return this.repository.cleanupExpiredData({
        now,
        webhookRetentionBefore: new Date(
          now.getTime() - this.config.webhookRetentionDays * 24 * 60 * 60_000,
        ),
        revokedSessionRetentionBefore: new Date(
          now.getTime() - this.config.sessionRetentionDays * 24 * 60 * 60_000,
        ),
      });
    });
  }

  async runOnce(): Promise<void> {
    await Promise.all([this.runOutbox(), this.runReservations(), this.runCleanup()]);
  }

  private schedule(intervalMs: number, operation: () => Promise<unknown>): void {
    const timer = setInterval(() => void operation(), intervalMs);
    timer.unref();
    this.timers.push(timer);
  }

  async start(): Promise<void> {
    if (this.status === "running" || this.status === "degraded") return;
    this.status = "starting";
    await this.repository.ping();
    this.startedAt = this.now().toISOString();
    this.status = "running";
    await this.runOnce();
    this.schedule(this.config.outboxPollIntervalMs, () => this.runOutbox());
    this.schedule(this.config.reservationPollIntervalMs, () => this.runReservations());
    this.schedule(this.config.cleanupPollIntervalMs, () => this.runCleanup());
  }

  async stop(): Promise<void> {
    if (this.status === "stopped") return;
    this.status = "stopping";
    for (const timer of this.timers.splice(0)) clearInterval(timer);
    await Promise.allSettled([...this.active.values()]);
    this.status = "stopped";
  }

  snapshot(): WorkerSnapshot {
    return {
      service: "sunaar-worker",
      status: this.status,
      ready: this.status === "running",
      serviceVersion: this.config.serviceVersion,
      releaseCommit: this.config.releaseCommit,
      buildId: this.config.buildId,
      storeDriver: this.config.storeDriver,
      startedAt: this.startedAt,
      checkedAt: this.now().toISOString(),
      jobs: structuredClone(this.jobs),
    };
  }
}
