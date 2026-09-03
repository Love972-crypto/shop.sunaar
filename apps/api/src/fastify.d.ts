import "fastify";
import type { AdminPermission, AdminSession, AdminUser, GuestSession } from "./domain.js";
import type { CommerceRepository } from "./repository.js";
import type { CommerceService } from "./service.js";
import type { AdminAuthService } from "./auth.js";
import type { PaymentProvider } from "./adapters/payment.js";
import type { ShippingProvider } from "./adapters/shipping.js";
import type { NotificationProvider, OutboxProcessor } from "./adapters/notification.js";

declare module "fastify" {
  interface FastifyRequest {
    rawBody: Buffer | null;
    guestSession: GuestSession | null;
    adminContext: {
      session: AdminSession;
      user: AdminUser;
      permissions: AdminPermission[];
    } | null;
  }

  interface FastifyInstance {
    sunaar: {
      repository: CommerceRepository;
      commerce: CommerceService;
      adminAuth: AdminAuthService;
      paymentProvider: PaymentProvider;
      shippingProvider: ShippingProvider;
      notificationProvider: NotificationProvider;
      outbox: OutboxProcessor;
    };
  }
}
