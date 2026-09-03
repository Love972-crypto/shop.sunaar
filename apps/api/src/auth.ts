import type { AppConfig } from "./config.js";
import { permissionsForRoles } from "@sunaar/contracts";
import {
  DomainError,
  type AdminPermission,
  type AdminRole,
  type AdminSession,
  type AdminUser,
} from "./domain.js";
import type { CommerceRepository } from "./repository.js";
import { hashPassword, randomToken, sha256, verifyPassword, verifyTotp } from "./security.js";

export const permissionsFor = (roles: AdminRole[]): AdminPermission[] =>
  permissionsForRoles(roles) as AdminPermission[];

export class AdminAuthService {
  constructor(
    private readonly repository: CommerceRepository,
    private readonly config: AppConfig,
    private readonly now: () => Date,
  ) {}

  async bootstrap(): Promise<void> {
    const existing = await this.repository.getAdminUserByEmail(this.config.adminBootstrapEmail);
    if (existing) return;
    const password = hashPassword(this.config.adminBootstrapPassword);
    const user: AdminUser = {
      id: this.repository.nextId("admin"),
      email: this.config.adminBootstrapEmail.toLowerCase(),
      displayName: "Sunaar Owner",
      passwordSalt: password.salt,
      passwordHash: password.hash,
      totpSecret: this.config.adminBootstrapTotpSecret,
      roles: ["owner"],
      active: true,
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      createdAt: this.now().toISOString(),
    };
    await this.repository.saveAdminUser(user);
  }

  async beginLogin(email: string, password: string): Promise<{ challengeToken: string; expiresAt: string; method: "totp" }> {
    const user = await this.repository.getAdminUserByEmail(email.toLowerCase());
    const now = this.now();
    if (user?.lockedUntil && Date.parse(user.lockedUntil) > now.getTime()) {
      throw new DomainError(423, "ADMIN_LOCKED", "Administrator login is temporarily locked", {
        lockedUntil: user.lockedUntil,
      });
    }
    if (!user || !user.active || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      if (user?.active) {
        await this.repository.recordAdminLoginFailure(
          user.id,
          now,
          this.config.adminMaxFailedAttempts,
          this.config.adminLockMinutes,
        );
      }
      throw new DomainError(401, "INVALID_CREDENTIALS", "Email or password is incorrect");
    }
    const challengeToken = randomToken(32);
    const challenge = {
      id: this.repository.nextId("admin_challenge"),
      adminUserId: user.id,
      createdAt: now.toISOString(),
      expiresAt: new Date(
        now.getTime() + this.config.loginChallengeMinutes * 60_000,
      ).toISOString(),
      consumedAt: null,
    };
    await this.repository.saveAdminLoginChallenge(challenge, challengeToken);
    return { challengeToken, expiresAt: challenge.expiresAt, method: "totp" };
  }

  async verifyChallenge(challengeToken: string, code: string): Promise<{
    session: AdminSession;
    sessionToken: string;
    user: AdminUser;
    csrfToken: string;
  }> {
    const challenge = await this.repository.consumeAdminLoginChallenge(challengeToken, this.now());
    if (!challenge) throw new DomainError(401, "INVALID_LOGIN_CHALLENGE", "Login challenge is invalid or expired");
    const user = await this.repository.getAdminUserById(challenge.adminUserId);
    const now = this.now();
    if (user?.lockedUntil && Date.parse(user.lockedUntil) > now.getTime()) {
      throw new DomainError(423, "ADMIN_LOCKED", "Administrator login is temporarily locked", {
        lockedUntil: user.lockedUntil,
      });
    }
    if (!user || !user.active || !verifyTotp(user.totpSecret, code, this.now().getTime())) {
      if (user?.active) {
        await this.repository.recordAdminLoginFailure(
          user.id,
          now,
          this.config.adminMaxFailedAttempts,
          this.config.adminLockMinutes,
        );
      }
      throw new DomainError(401, "INVALID_TOTP", "The authentication code is invalid");
    }
    const sessionToken = randomToken(32);
    const csrfToken = randomToken(24);
    const session: AdminSession = {
      id: this.repository.nextId("admin_session"),
      adminUserId: user.id,
      csrfTokenHash: sha256(csrfToken),
      createdAt: now.toISOString(),
      lastSeenAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + this.config.adminSessionHours * 60 * 60_000).toISOString(),
    };
    await this.repository.recordAdminLoginSuccess(user.id, now);
    await this.repository.saveAdminSession(session, sessionToken);
    return { session, sessionToken, user, csrfToken };
  }

  async authenticate(sessionToken: string): Promise<{ session: AdminSession; user: AdminUser; permissions: AdminPermission[] }> {
    const now = this.now();
    const session = await this.repository.getAdminSessionByToken(sessionToken);
    const idleExpiresAt = session
      ? Date.parse(session.lastSeenAt) + this.config.adminSessionIdleMinutes * 60_000
      : 0;
    if (
      !session ||
      Date.parse(session.expiresAt) <= now.getTime() ||
      idleExpiresAt <= now.getTime()
    ) {
      if (session) await this.repository.revokeAdminSession(session.id, now);
      throw new DomainError(401, "ADMIN_UNAUTHENTICATED", "Admin session is missing or expired");
    }
    const user = await this.repository.getAdminUserById(session.adminUserId);
    if (!user || !user.active) throw new DomainError(401, "ADMIN_UNAUTHENTICATED", "Admin account is inactive");
    await this.repository.touchAdminSession(session.id, now);
    session.lastSeenAt = now.toISOString();
    return { session, user, permissions: permissionsFor(user.roles) };
  }

  assertPermission(permissions: AdminPermission[], required: AdminPermission): void {
    if (!permissions.includes(required)) {
      throw new DomainError(403, "ADMIN_FORBIDDEN", "Admin role does not allow this action", { required });
    }
  }
}
