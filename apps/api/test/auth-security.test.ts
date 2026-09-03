import assert from "node:assert/strict";
import test from "node:test";

import { AdminAuthService, permissionsFor } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { DomainError, type GuestSession } from "../src/domain.js";
import { InMemoryCommerceRepository } from "../src/repository-memory.js";
import { isSafeProductImageGeometry } from "../src/media-storage.js";
import { generateTotp, randomToken, sha256 } from "../src/security.js";

const configuration = () =>
  loadConfig({
    nodeEnv: "test",
    logLevel: "silent",
    adminBootstrapEmail: "owner@sunaar.local",
    adminBootstrapPassword: "ChangeMe!123",
    adminBootstrapTotpSecret: "JBSWY3DPEHPK3PXP",
    adminMaxFailedAttempts: 5,
    adminLockMinutes: 15,
    loginChallengeMinutes: 5,
    adminSessionHours: 8,
    adminSessionIdleMinutes: 30,
  });

const expectDomainCode = async (operation: Promise<unknown>, code: string) => {
  await assert.rejects(operation, (error: unknown) => {
    assert.ok(error instanceof DomainError);
    assert.equal(error.code, code);
    return true;
  });
};

test("guest bearer tokens are separate from internal session IDs and indexed only by hash", async () => {
  const repository = new InMemoryCommerceRepository();
  const bearerToken = randomToken(32);
  const session: GuestSession = {
    id: repository.nextId("guest"),
    csrfTokenHash: sha256(randomToken(24)),
    createdAt: "2026-08-03T10:00:00.000Z",
    expiresAt: "2026-09-02T10:00:00.000Z",
  };

  await repository.saveGuestSession(session, bearerToken);
  assert.notEqual(session.id, bearerToken);
  assert.equal((await repository.getGuestSessionByToken(bearerToken))?.id, session.id);
  assert.equal(await repository.getGuestSessionByToken(session.id), null);
});

test("product image geometry rejects decompression bombs and animated files", () => {
  assert.equal(isSafeProductImageGeometry(10_000, 10_000), true);
  assert.equal(isSafeProductImageGeometry(10_001, 10_000), false);
  assert.equal(isSafeProductImageGeometry(20_000, 5_000), true);
  assert.equal(isSafeProductImageGeometry(20_001, 1), false);
  assert.equal(isSafeProductImageGeometry(1_600, 2_000, 2), false);
});

test("admin login challenges and sessions are single-use opaque bearer credentials", async () => {
  const repository = new InMemoryCommerceRepository();
  let nowMs = Date.parse("2026-08-03T10:00:00.000Z");
  const now = () => new Date(nowMs);
  const config = configuration();
  const auth = new AdminAuthService(repository, config, now);
  await auth.bootstrap();

  const login = await auth.beginLogin(config.adminBootstrapEmail, config.adminBootstrapPassword);
  const code = generateTotp(config.adminBootstrapTotpSecret, nowMs);
  const verified = await auth.verifyChallenge(login.challengeToken, code);

  assert.notEqual(verified.session.id, verified.sessionToken);
  assert.equal(await repository.getAdminSessionByToken(verified.session.id), null);
  assert.equal(
    (await repository.getAdminSessionByToken(verified.sessionToken))?.id,
    verified.session.id,
  );
  assert.ok(permissionsFor(verified.user.roles).includes("audit.read"));
  await expectDomainCode(
    auth.verifyChallenge(login.challengeToken, code),
    "INVALID_LOGIN_CHALLENGE",
  );

  nowMs += 31 * 60_000;
  await expectDomainCode(auth.authenticate(verified.sessionToken), "ADMIN_UNAUTHENTICATED");
  assert.equal(await repository.getAdminSessionByToken(verified.sessionToken), null);
});

test("five failed passwords lock admin login for fifteen minutes and success clears the counter", async () => {
  const repository = new InMemoryCommerceRepository();
  let nowMs = Date.parse("2026-08-03T10:00:00.000Z");
  const now = () => new Date(nowMs);
  const config = configuration();
  const auth = new AdminAuthService(repository, config, now);
  await auth.bootstrap();

  for (let attempt = 0; attempt < 5; attempt += 1) {
    await expectDomainCode(
      auth.beginLogin(config.adminBootstrapEmail, "incorrect-password"),
      "INVALID_CREDENTIALS",
    );
  }
  await expectDomainCode(
    auth.beginLogin(config.adminBootstrapEmail, config.adminBootstrapPassword),
    "ADMIN_LOCKED",
  );

  nowMs += 15 * 60_000 + 1;
  const login = await auth.beginLogin(config.adminBootstrapEmail, config.adminBootstrapPassword);
  const verified = await auth.verifyChallenge(
    login.challengeToken,
    generateTotp(config.adminBootstrapTotpSecret, nowMs),
  );
  const user = await repository.getAdminUserById(verified.user.id);
  assert.equal(user?.failedLoginCount, 0);
  assert.equal(user?.lockedUntil, null);
  assert.equal(user?.lastLoginAt, new Date(nowMs).toISOString());
});
