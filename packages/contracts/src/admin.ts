import { z } from "zod";
import {
  EmailSchema,
  EntityIdSchema,
  IsoDateTimeSchema,
  OpaqueTokenSchema,
} from "./primitives.js";

export const ADMIN_ROLES = [
  "owner",
  "manager",
  "catalogue",
  "fulfilment",
  "support",
  "analyst",
] as const;

export const ADMIN_PERMISSIONS = [
  "admin.users.read",
  "admin.users.write",
  "catalogue.read",
  "catalogue.write",
  "catalogue.publish",
  "inventory.read",
  "inventory.adjust",
  "orders.read",
  "orders.manage",
  "payments.read",
  "payments.refund",
  "shipments.read",
  "shipments.manage",
  "returns.read",
  "returns.manage",
  "reports.read",
  "audit.read",
  "settings.read",
  "settings.write",
] as const;

export const AdminRoleSchema = z.enum(ADMIN_ROLES);
export const AdminPermissionSchema = z.enum(ADMIN_PERMISSIONS);

export type AdminRole = z.infer<typeof AdminRoleSchema>;
export type AdminPermission = z.infer<typeof AdminPermissionSchema>;

export const ROLE_PERMISSIONS = {
  owner: ADMIN_PERMISSIONS,
  manager: [
    "catalogue.read",
    "catalogue.write",
    "catalogue.publish",
    "inventory.read",
    "inventory.adjust",
    "orders.read",
    "orders.manage",
    "payments.read",
    "payments.refund",
    "shipments.read",
    "shipments.manage",
    "returns.read",
    "returns.manage",
    "reports.read",
    "audit.read",
    "settings.read",
  ],
  catalogue: [
    "catalogue.read",
    "catalogue.write",
    "catalogue.publish",
    "inventory.read",
  ],
  fulfilment: [
    "inventory.read",
    "inventory.adjust",
    "orders.read",
    "orders.manage",
    "shipments.read",
    "shipments.manage",
    "returns.read",
    "returns.manage",
  ],
  support: [
    "orders.read",
    "orders.manage",
    "payments.read",
    "shipments.read",
    "returns.read",
    "returns.manage",
  ],
  analyst: [
    "catalogue.read",
    "inventory.read",
    "orders.read",
    "payments.read",
    "shipments.read",
    "returns.read",
    "reports.read",
  ],
} as const satisfies Record<AdminRole, readonly AdminPermission[]>;

/**
 * Resolve the effective permission set for one or more roles. Both the API
 * authorizer and the database seed consume this registry so role behavior
 * cannot drift between runtime and persistence.
 */
export function permissionsForRoles(
  roles: readonly AdminRole[],
): readonly AdminPermission[] {
  return [...new Set(roles.flatMap((role) => ROLE_PERMISSIONS[role]))];
}

export const AdminLoginRequestSchema = z.strictObject({
  email: EmailSchema,
  password: z.string().min(12).max(128),
});

export const AdminTwoFactorCodeSchema = z
  .string()
  .regex(/^[0-9]{6}$/)
  .describe("Six-digit TOTP code");

export const AdminLoginChallengeSchema = z.strictObject({
  challengeToken: OpaqueTokenSchema,
  expiresAt: IsoDateTimeSchema,
  method: z.literal("totp"),
});

export const AdminVerifyTwoFactorRequestSchema = z.strictObject({
  challengeToken: OpaqueTokenSchema,
  code: AdminTwoFactorCodeSchema,
});

export const AdminUserSchema = z.strictObject({
  id: EntityIdSchema,
  email: EmailSchema,
  displayName: z.string().trim().min(2).max(100),
  roles: z.array(AdminRoleSchema).min(1).max(AdminRoleSchema.options.length),
  permissions: z.array(AdminPermissionSchema),
  twoFactorEnabled: z.boolean(),
  active: z.boolean(),
  lastLoginAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

export const AdminSessionSchema = z.strictObject({
  id: EntityIdSchema,
  user: AdminUserSchema,
  expiresAt: IsoDateTimeSchema,
  idleExpiresAt: IsoDateTimeSchema,
});

export const AdminAuditLogSchema = z.strictObject({
  id: EntityIdSchema,
  actorId: EntityIdSchema,
  action: z.string().min(3).max(120),
  resourceType: z.string().min(1).max(100),
  resourceId: z.string().min(1).max(160),
  requestId: z.string().min(8).max(128),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: IsoDateTimeSchema,
});
