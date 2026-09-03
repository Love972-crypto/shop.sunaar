import nodemailer from "nodemailer";

import type { AppConfig } from "../config.js";
import type { OutboxMessage } from "../domain.js";
import type { CommerceRepository } from "../repository.js";

export interface NotificationProvider {
  send(message: OutboxMessage): Promise<void>;
  close?(): void | Promise<void>;
}

export class MemoryNotificationProvider implements NotificationProvider {
  readonly sent: OutboxMessage[] = [];
  failuresRemaining = 0;

  async send(message: OutboxMessage): Promise<void> {
    if (this.failuresRemaining > 0) {
      this.failuresRemaining -= 1;
      throw new Error("Simulated notification transport failure");
    }
    this.sent.push(structuredClone(message));
  }
}

class ConsoleNotificationProvider implements NotificationProvider {
  async send(message: OutboxMessage): Promise<void> {
    process.stdout.write(
      `${JSON.stringify({ event: "notification.sent", id: message.id, topic: message.topic })}\n`,
    );
  }
}

export type MailTransport = {
  sendMail(message: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
    headers: Record<string, string>;
  }): Promise<unknown>;
  close?(): void;
};

export type RenderedNotification = {
  subject: string;
  text: string;
  html: string;
};

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/gu, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character] ?? character;
  });

const label = (key: string): string =>
  key
    .replace(/([a-z])([A-Z])/gu, "$1 $2")
    .replaceAll("_", " ")
    .replace(/^./u, (character) => character.toUpperCase());

const formatValue = (key: string, value: unknown): string => {
  if (typeof value === "number" && key.toLowerCase().endsWith("paise")) {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: 2,
    }).format(value / 100);
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
};

const demoDisclaimer =
  "Local technical demo only. No real payment, order, shipment, pickup, refund, delivery or stock promise was created.";

const topicCopy: Record<string, { subject: string; heading: string; intro: string }> = {
  "order.confirmed": {
    subject: "[Sunaar demo] Demo order recorded",
    heading: "Demo order recorded",
    intro: "No payment was collected and no fulfilment was initiated.",
  },
  "order.cancelled": {
    subject: "[Sunaar demo] Demo order marked cancelled",
    heading: "Demo cancellation recorded",
    intro: "The local demo state changed only; no refund or provider action occurred.",
  },
  "order.reservation_expired": {
    subject: "[Sunaar demo] Synthetic reservation released",
    heading: "Synthetic demo stock released",
    intro: "The local reservation window ended and only synthetic stock was released.",
  },
  "order.shipped": {
    subject: "[Sunaar demo] Demo shipment state recorded",
    heading: "Mock shipment update",
    intro: "A local shipment state was recorded; no courier shipment was created.",
  },
  "payment.failed": {
    subject: "[Sunaar demo] Test payment intent not completed",
    heading: "Test payment intent not completed",
    intro: "No charge was made. This update belongs only to the local test flow.",
  },
  "payment.refunded": {
    subject: "[Sunaar demo] Demo refund state recorded",
    heading: "Demo refund state recorded",
    intro: "No bank or payment-provider refund was initiated.",
  },
  "return.requested": {
    subject: "[Sunaar demo] Mock return requested",
    heading: "Mock return request recorded",
    intro: "No pickup, parcel movement or real return was created.",
  },
  "return.approved": {
    subject: "[Sunaar demo] Mock return approved",
    heading: "Mock return approval recorded",
    intro: "No pickup instruction or courier action was created.",
  },
  "return.received": {
    subject: "[Sunaar demo] Mock return marked received",
    heading: "Mock return received state",
    intro: "This is a simulated receipt for local item-level QA only.",
  },
  "return.inspected": {
    subject: "[Sunaar demo] Mock return inspected",
    heading: "Mock inspection complete",
    intro: "The simulated item resolution is included below; no real goods were inspected.",
  },
  "return.refunded": {
    subject: "[Sunaar demo] Mock return refund state recorded",
    heading: "Mock return refund state",
    intro: "No money movement or provider refund occurred.",
  },
  "return.closed": {
    subject: "[Sunaar demo] Mock return closed",
    heading: "Mock return closed",
    intro: "The local simulation reached its final state.",
  },
  "payment.reconciliation_required": {
    subject: "[Sunaar demo] Test-payment reconciliation required",
    heading: "Test-provider reconciliation required",
    intro: "Compare only the local demo state with the configured test provider.",
  },
  "refund.reconciliation_required": {
    subject: "[Sunaar demo] Test-refund reconciliation required",
    heading: "Test-provider reconciliation required",
    intro: "Review the local demo and test-provider states; no real money or stock is involved.",
  },
};

export const renderNotification = (message: OutboxMessage): RenderedNotification => {
  const fallbackTitle = message.topic.split(".").map(label).join(" · ");
  const copy = topicCopy[message.topic] ?? {
    subject: `[Sunaar demo] ${fallbackTitle}`,
    heading: fallbackTitle,
    intro: "A local demo state changed. The reference details are included below.",
  };
  const entries = Object.entries(message.payload).filter(([key]) => !key.startsWith("__"));
  const textDetails = entries.length
    ? entries.map(([key, value]) => `${label(key)}: ${formatValue(key, value)}`).join("\n")
    : `Reference: ${message.id}`;
  const rows = entries.length
    ? entries
        .map(
          ([key, value]) =>
            `<tr><th style="padding:8px 12px;text-align:left;color:#6b2f45;font-weight:600;vertical-align:top">${escapeHtml(label(key))}</th><td style="padding:8px 12px;color:#21171d">${escapeHtml(formatValue(key, value))}</td></tr>`,
        )
        .join("")
    : `<tr><th style="padding:8px 12px;text-align:left;color:#6b2f45">Reference</th><td style="padding:8px 12px;color:#21171d">${escapeHtml(message.id)}</td></tr>`;

  return {
    subject: copy.subject,
    text: [
      "Sunaar The Jeweller — Jewellery, crafted to endure.",
      "",
      copy.heading,
      copy.intro,
      demoDisclaimer,
      "",
      textDetails,
      "",
      `Notification reference: ${message.id}`,
      "This is an automated local demo update. Please do not share payment credentials by email.",
    ].join("\n"),
    html: `<!doctype html><html lang="en"><body style="margin:0;background:#f7f2e9;color:#21171d;font-family:Arial,sans-serif"><div style="max-width:640px;margin:0 auto;padding:32px 20px"><div style="background:#21171d;color:#f7f2e9;padding:24px 28px;letter-spacing:.18em;font-size:18px">Sunaar The Jeweller</div><main style="background:#fff;padding:32px 28px;border:1px solid #eadfd5"><p style="margin:0 0 10px;color:#b9975b;font-size:12px;letter-spacing:.18em;text-transform:uppercase">Jewellery, crafted to endure</p><h1 style="margin:0 0 16px;font-size:28px;font-weight:500">${escapeHtml(copy.heading)}</h1><p style="line-height:1.6;color:#4c4047">${escapeHtml(copy.intro)}</p><p style="padding:12px;background:#fff6dd;border:1px solid #d9b96e;line-height:1.5;color:#4c4047"><strong>Demo notice:</strong> ${escapeHtml(demoDisclaimer)}</p><table role="presentation" style="width:100%;border-collapse:collapse;margin:24px 0;background:#f7f2e9">${rows}</table><p style="font-size:12px;color:#766970">Notification reference: ${escapeHtml(message.id)}</p></main></div></body></html>`,
  };
};

export class SmtpNotificationProvider implements NotificationProvider {
  private readonly transport: MailTransport;

  constructor(
    private readonly config: Pick<
      AppConfig,
      | "smtpHost"
      | "smtpPort"
      | "smtpSecure"
      | "smtpUser"
      | "smtpPassword"
      | "smtpFrom"
    >,
    transport?: MailTransport,
  ) {
    this.transport =
      transport ??
      (nodemailer.createTransport({
        host: config.smtpHost,
        port: config.smtpPort,
        secure: config.smtpSecure,
        ...(config.smtpUser
          ? { auth: { user: config.smtpUser, pass: config.smtpPassword } }
          : {}),
        pool: true,
        connectionTimeout: 5_000,
        greetingTimeout: 5_000,
        socketTimeout: 10_000,
      }) as MailTransport);
  }

  async send(message: OutboxMessage): Promise<void> {
    const rendered = renderNotification(message);
    await this.transport.sendMail({
      from: this.config.smtpFrom,
      to: message.recipient,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      headers: {
        "X-Sunaar-Outbox-Id": message.id,
        "X-Sunaar-Topic": message.topic,
      },
    });
  }

  close(): void {
    this.transport.close?.();
  }
}

export const createNotificationProvider = (config: AppConfig): NotificationProvider =>
  config.emailDriver === "memory"
    ? new MemoryNotificationProvider()
    : config.emailDriver === "mailpit" || config.emailDriver === "smtp"
      ? new SmtpNotificationProvider(config)
      : new ConsoleNotificationProvider();

export class OutboxProcessor {
  private readonly workerId: string;
  private readonly staleClaimMinutes: number;
  private readonly maxAttempts: number;

  constructor(
    private readonly repository: CommerceRepository,
    private readonly provider: NotificationProvider,
    private readonly now: () => Date,
    options: { staleClaimMinutes?: number; maxAttempts?: number } = {},
  ) {
    this.workerId = `outbox-worker-${this.repository.nextId("worker")}`;
    this.staleClaimMinutes = options.staleClaimMinutes ?? 5;
    this.maxAttempts = options.maxAttempts ?? 6;
  }

  prepare(topic: string, recipient: string, payload: Record<string, unknown>): OutboxMessage {
    const timestamp = this.now().toISOString();
    return {
      id: this.repository.nextId("outbox"),
      topic,
      recipient,
      payload,
      status: "pending",
      attempts: 0,
      nextAttemptAt: timestamp,
      lastError: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
  }

  async enqueue(
    topic: string,
    recipient: string,
    payload: Record<string, unknown>,
  ): Promise<OutboxMessage> {
    const message = this.prepare(topic, recipient, payload);
    await this.repository.saveOutboxMessage(message);
    return message;
  }

  async processDue(
    limit = 25,
  ): Promise<{ processed: number; sent: number; failed: number; deadLettered: number }> {
    const now = this.now();
    const due = await this.repository.claimOutboxMessages({
      workerId: this.workerId,
      limit,
      now,
      staleBefore: new Date(now.getTime() - this.staleClaimMinutes * 60_000),
    });
    let sent = 0;
    let failed = 0;
    let deadLettered = 0;
    for (const message of due) {
      try {
        await this.provider.send(message);
        const completed = await this.repository.completeOutboxMessage({
          id: message.id,
          workerId: this.workerId,
          expectedAttempts: message.attempts,
          status: "sent",
          nextAttemptAt: new Date(message.nextAttemptAt),
          lastError: null,
          now: this.now(),
        });
        if (completed) sent += 1;
        else failed += 1;
      } catch (error) {
        const delayMinutes = Math.min(60, 2 ** Math.min(message.attempts, 5));
        const terminal = message.attempts >= this.maxAttempts;
        const completed = await this.repository.completeOutboxMessage({
          id: message.id,
          workerId: this.workerId,
          expectedAttempts: message.attempts,
          status: terminal ? "dead_letter" : "failed",
          lastError: error instanceof Error ? error.message : "Unknown notification error",
          nextAttemptAt: new Date(this.now().getTime() + delayMinutes * 60_000),
          now: this.now(),
        });
        if (completed) {
          if (terminal) deadLettered += 1;
          else failed += 1;
        }
      }
    }
    return { processed: due.length, sent, failed, deadLettered };
  }

  async retry(id: string): Promise<OutboxMessage | null> {
    return this.repository.retryOutboxMessage(id, this.now());
  }
}
