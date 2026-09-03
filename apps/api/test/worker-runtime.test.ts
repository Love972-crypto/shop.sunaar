import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  MemoryNotificationProvider,
  OutboxProcessor,
  renderNotification,
} from "../src/adapters/notification.js";
import { loadConfig } from "../src/config.js";
import type { OutboxMessage } from "../src/domain.js";
import { InMemoryCommerceRepository } from "../src/repository-memory.js";
import { DurableCommerceWorker } from "../src/worker-runtime.js";

const clock = (initial = "2026-08-03T10:00:00.000Z") => {
  let current = new Date(initial);
  return {
    now: () => new Date(current),
    advance: (milliseconds: number) => {
      current = new Date(current.getTime() + milliseconds);
    },
  };
};

const message = (
  topic: string,
  payload: Record<string, unknown>,
): OutboxMessage => ({
  id: "50000000-0000-4000-8000-000000000001",
  topic,
  recipient: "aarohi@example.com",
  payload,
  status: "pending",
  attempts: 0,
  nextAttemptAt: "2026-08-03T10:00:00.000Z",
  lastError: null,
  createdAt: "2026-08-03T10:00:00.000Z",
  updatedAt: "2026-08-03T10:00:00.000Z",
});

describe("durable notification worker", () => {
  it("renders readable, escaped transactional email for every declared customer journey", () => {
    const topics: Array<[string, Record<string, unknown>]> = [
      ["order.confirmed", { orderNumber: "SUN-2026-000001", totalPaise: 314_900 }],
      ["order.cancelled", { orderNumber: "SUN-2026-000001", reason: "Customer request" }],
      ["payment.failed", { orderNumber: "SUN-2026-000001" }],
      ["payment.refunded", { orderNumber: "SUN-2026-000001", amountPaise: 249_900 }],
      ["return.requested", { returnNumber: "RET-2026-000001" }],
      ["return.approved", { returnNumber: "RET-2026-000001" }],
      ["return.received", { returnNumber: "RET-2026-000001" }],
      ["return.inspected", { returnNumber: "RET-2026-000001" }],
      ["return.refunded", { returnNumber: "RET-2026-000001", amountPaise: 249_900 }],
      ["return.closed", { returnNumber: "RET-2026-000001" }],
    ];

    for (const [topic, payload] of topics) {
      const rendered = renderNotification(message(topic, payload));
      assert.match(rendered.subject, /Sunaar|payment|return/iu);
      assert.match(rendered.subject, /^\[Sunaar demo\]/u);
      assert.match(rendered.text, /Local technical demo only/u);
      assert.match(rendered.text, /Jewellery, crafted to endure/u);
      assert.match(rendered.html, /<!doctype html>/u);
      assert.match(rendered.html, /Sunaar/u);
      assert.match(rendered.html, /Demo notice/u);
      assert.doesNotMatch(`${rendered.subject}${rendered.text}`, /Â|â€”/u);
    }

    const escaped = renderNotification(
      message("order.cancelled", {
        orderNumber: "SUN-2026-000001",
        reason: "<script>alert('unsafe')</script>",
      }),
    );
    assert.doesNotMatch(escaped.html, /<script>/u);
    assert.match(escaped.html, /&lt;script&gt;/u);
    assert.match(
      renderNotification(message("payment.refunded", { amountPaise: 249_900 })).text,
      /₹2,499/u,
    );
  });

  it("moves repeated failures to dead letter and permits an explicit safe retry", async () => {
    const time = clock();
    const repository = new InMemoryCommerceRepository();
    const provider = new MemoryNotificationProvider();
    provider.failuresRemaining = 2;
    const processor = new OutboxProcessor(repository, provider, time.now, {
      staleClaimMinutes: 5,
      maxAttempts: 2,
    });
    const queued = await processor.enqueue("order.confirmed", "aarohi@example.com", {
      orderNumber: "SUN-2026-000001",
    });

    assert.deepEqual(await processor.processDue(), {
      processed: 1,
      sent: 0,
      failed: 1,
      deadLettered: 0,
    });
    time.advance(3 * 60_000);
    assert.deepEqual(await processor.processDue(), {
      processed: 1,
      sent: 0,
      failed: 0,
      deadLettered: 1,
    });
    assert.equal((await repository.getOutboxMessage(queued.id))?.status, "dead_letter");
    time.advance(2 * 60 * 60_000);
    assert.equal((await processor.processDue()).processed, 0);

    const retried = await processor.retry(queued.id);
    assert.equal(retried?.status, "pending");
    assert.equal(retried?.attempts, 0);
    assert.equal((await processor.processDue()).sent, 1);
    assert.equal((await repository.getOutboxMessage(queued.id))?.status, "sent");
  });

  it("cleans only expired/terminal data and reports a healthy graceful lifecycle", async () => {
    const time = clock("2026-08-20T10:00:00.000Z");
    const repository = new InMemoryCommerceRepository();
    const old = "2026-07-01T10:00:00.000Z";
    await repository.saveGuestSession(
      {
        id: "10000000-0000-4000-8000-000000000001",
        csrfTokenHash: "guest-csrf-hash",
        createdAt: old,
        expiresAt: old,
      },
      "expired-guest-token",
    );
    await repository.saveAdminSession(
      {
        id: "20000000-0000-4000-8000-000000000001",
        adminUserId: "30000000-0000-4000-8000-000000000001",
        csrfTokenHash: "admin-csrf-hash",
        createdAt: old,
        lastSeenAt: old,
        expiresAt: old,
      },
      "expired-admin-token",
    );
    await repository.saveAdminLoginChallenge(
      {
        id: "40000000-0000-4000-8000-000000000001",
        adminUserId: "30000000-0000-4000-8000-000000000001",
        createdAt: old,
        expiresAt: old,
        consumedAt: null,
      },
      "expired-challenge-token",
    );
    await repository.claimIdempotency({
      scope: "checkout",
      key: "expired-idempotency-key",
      requestHash: "request-hash",
      resourceId: "resource-id",
      createdAt: old,
    });
    const webhook = {
      id: "60000000-0000-4000-8000-000000000001",
      provider: "razorpay" as const,
      externalId: "evt_cleanup_0001",
      eventType: "payment.captured",
      payload: { id: "pay_cleanup_0001" },
      status: "processing" as const,
      processedAt: null,
      lastError: null,
    };
    assert.equal(await repository.claimWebhookEvent(webhook, new Date(old)), true);
    await repository.completeWebhookEvent("razorpay", webhook.externalId, {
      status: "processed",
      processedAt: old,
      lastError: null,
    });

    const cleaned = await repository.cleanupExpiredData({
      now: time.now(),
      webhookRetentionBefore: new Date("2026-07-20T10:00:00.000Z"),
      revokedSessionRetentionBefore: new Date("2026-08-13T10:00:00.000Z"),
    });
    assert.deepEqual(cleaned, {
      guestSessions: 1,
      adminSessions: 1,
      loginChallenges: 1,
      idempotencyKeys: 1,
      webhookEvents: 1,
    });
    assert.equal(await repository.getGuestSessionByToken("expired-guest-token"), null);
    assert.equal(await repository.getAdminSessionByToken("expired-admin-token"), null);

    const notifications = new MemoryNotificationProvider();
    const processor = new OutboxProcessor(repository, notifications, time.now);
    await processor.enqueue("order.confirmed", "aarohi@example.com", {
      orderNumber: "SUN-2026-000001",
    });
    const config = loadConfig({
      nodeEnv: "test",
      releaseCommit: "worker-test-commit",
      buildId: "worker-test-build",
      logLevel: "silent",
      outboxPollIntervalMs: 5 * 60_000,
      reservationPollIntervalMs: 60 * 60_000,
      cleanupPollIntervalMs: 24 * 60 * 60_000,
    });
    const worker = new DurableCommerceWorker(repository, processor, config, time.now);
    await worker.start();
    const running = worker.snapshot();
    assert.equal(running.ready, true);
    assert.equal(running.status, "running");
    assert.equal(running.releaseCommit, "worker-test-commit");
    assert.equal(running.buildId, "worker-test-build");
    assert.equal(running.jobs.outbox.runs, 1);
    assert.equal(notifications.sent.length, 1);
    await worker.stop();
    assert.equal(worker.snapshot().status, "stopped");
    assert.equal(worker.snapshot().ready, false);
  });
});
