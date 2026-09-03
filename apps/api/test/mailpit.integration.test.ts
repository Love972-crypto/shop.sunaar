import assert from "node:assert/strict";
import { it } from "node:test";

import { SmtpNotificationProvider } from "../src/adapters/notification.js";
import type { OutboxMessage } from "../src/domain.js";

const mailpitOrigin = process.env.MAILPIT_HTTP_ORIGIN ?? "http://127.0.0.1:8025";

it(
  "renders real order, cancellation, payment, refund, and return email through the active Mailpit-compatible capture provider",
  async () => {
    const recipient = `day10-${Date.now()}@example.test`;
    const provider = new SmtpNotificationProvider({
      smtpHost: process.env.SMTP_HOST ?? "127.0.0.1",
      smtpPort: Number(process.env.SMTP_PORT ?? 1025),
      smtpSecure: false,
      smtpUser: "",
      smtpPassword: "",
      smtpFrom: "Sunaar Orders <orders@sunaar.local>",
    });
    const topics: Array<[string, Record<string, unknown>]> = [
      ["order.confirmed", { orderNumber: "SUN-2026-000001", totalPaise: 314_900 }],
      ["order.cancelled", { orderNumber: "SUN-2026-000001", reason: "Customer request" }],
      ["payment.failed", { orderNumber: "SUN-2026-000001" }],
      ["payment.refunded", { orderNumber: "SUN-2026-000001", amountPaise: 249_900 }],
      ["return.approved", { orderNumber: "SUN-2026-000001", returnNumber: "RET-2026-000001" }],
    ];
    const baseTime = new Date().toISOString();
    for (const [index, [topic, payload]] of topics.entries()) {
      const message: OutboxMessage = {
        id: `70000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
        topic,
        recipient,
        payload,
        status: "processing",
        attempts: 1,
        nextAttemptAt: baseTime,
        lastError: null,
        createdAt: baseTime,
        updatedAt: baseTime,
      };
      await provider.send(message);
    }

    type MailpitSummary = {
      ID: string;
      Subject: string;
      To?: Array<{ Address?: string }>;
    };
    let matching: MailpitSummary[] = [];
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const response = await fetch(`${mailpitOrigin}/api/v1/messages`);
      assert.equal(response.ok, true, `Mailpit list failed with ${response.status}`);
      const body = (await response.json()) as { messages?: MailpitSummary[] };
      matching = (body.messages ?? []).filter((entry) =>
        entry.To?.some((address) => address.Address === recipient),
      );
      if (matching.length >= topics.length) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(matching.length, topics.length);
    assert.deepEqual(
      new Set(matching.map((entry) => entry.Subject)),
      new Set([
        "Your Sunaar order is confirmed",
        "Your Sunaar order was cancelled",
        "Payment could not be completed",
        "Your Sunaar refund was processed",
        "Your Sunaar return was approved",
      ]),
    );

    for (const summary of matching) {
      const response = await fetch(`${mailpitOrigin}/api/v1/message/${summary.ID}`);
      assert.equal(response.ok, true, `Mailpit message read failed with ${response.status}`);
      const detail = (await response.json()) as { Text?: string; HTML?: string };
      assert.match(detail.Text ?? "", /Sunaar — Woven in light/u);
      assert.match(detail.HTML ?? "", /<!doctype html>/u);
      assert.match(detail.HTML ?? "", /Sunaar/u);
      assert.doesNotMatch(`${detail.Text}${detail.HTML}`, /Â|â€”/u);
    }
    provider.close();
  },
);
