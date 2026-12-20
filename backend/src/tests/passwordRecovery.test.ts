import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import express from "express";
import { UserRecord } from "../repositories/userRepository";
import { createAuthRouter } from "../routes/auth";
import { RecoveryEmailParams } from "../services/emailService";
import {
  PasswordRecoveryRepository,
  StoredPasswordReset,
} from "../services/passwordRecoveryService";
import { hashPassword } from "../utils/authCrypto";

function createInMemoryRecoveryRepo(initialUsers: UserRecord[]): PasswordRecoveryRepository {
  const users = new Map<string, UserRecord>(
    initialUsers.map((u) => [u.email.toLowerCase(), { ...u }])
  );
  const resets = new Map<string, StoredPasswordReset>();

  return {
    async findUserByEmail(email) {
      return users.get(email.toLowerCase()) ?? null;
    },
    async updateUserPassword(email, passwordHash) {
      const u = users.get(email.toLowerCase());
      if (!u) return false;
      u.passwordHash = passwordHash;
      return true;
    },
    async getResetRecord(email) {
      const r = resets.get(email.toLowerCase());
      return r ? { ...r } : null;
    },
    async findResetRecordByTokenHash(tokenHash) {
      for (const r of resets.values()) {
        if (r.tokenHash === tokenHash) return { ...r };
      }
      return null;
    },
    async upsertResetRecord(record) {
      resets.set(record.email.toLowerCase(), { ...record });
    },
    async incrementAttempts(email, nextAttempts) {
      const r = resets.get(email.toLowerCase());
      if (r) r.attempts = nextAttempts;
    },
    async setVerifiedSession(email, sessionHash, expiresAtIso) {
      const r = resets.get(email.toLowerCase());
      if (r) {
        r.verifiedSessionHash = sessionHash;
        r.verifiedSessionExpiresAt = expiresAtIso;
      }
    },
    async markUsed(email, usedAtIso) {
      const r = resets.get(email.toLowerCase());
      if (r) {
        r.codeHash = null;
        r.tokenHash = null;
        r.verifiedSessionHash = null;
        r.verifiedSessionExpiresAt = null;
        r.usedAt = usedAtIso;
      }
    },
  };
}

describe("Password Recovery, Email Reset Codes, One-Time Links & Auth Security", () => {
  let baseUrl = "";
  let server: http.Server;
  let currentTimeMs = Date.parse("2026-12-20T10:00:00Z");
  let sentEmails: RecoveryEmailParams[] = [];
  let repo: PasswordRecoveryRepository;

  async function bootServer() {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    sentEmails = [];
    currentTimeMs = Date.parse("2026-12-20T10:00:00Z");
    repo = createInMemoryRecoveryRepo([
      {
        id: "usr_local_1",
        email: "marnol@ambagup.dev",
        name: "Marnol",
        avatarColor: "#38bdf8",
        provider: "local",
        passwordHash: hashPassword("OldPass123"),
        createdAt: "2026-12-01T00:00:00Z",
      },
      {
        id: "google_sub_1",
        email: "googleuser@ambagup.dev",
        name: "Google User",
        avatarColor: "#ceff00",
        provider: "google",
        passwordHash: null,
        createdAt: "2026-12-01T00:00:00Z",
      },
    ]);

    const app = express();
    app.use(express.json());
    app.use(
      "/api/auth",
      createAuthRouter({
        recovery: {
          repo,
          nowFn: () => currentTimeMs,
          ttlMinutes: 15,
          cooldownSeconds: 60,
          maxAttempts: 5,
          emailSender: async (params) => {
            sentEmails.push(params);
            return { provider: "resend", messageId: `msg_${sentEmails.length}` };
          },
        },
        recoveryRateLimiter: (_req, _res, next) => next(),
        verifyRateLimiter: (_req, _res, next) => next(),
      })
    );

    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Bind failed");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  }

  before(async () => {
    process.env.FRONTEND_URL = "http://localhost:3000";
    process.env.ALLOWED_ORIGINS = "http://localhost:3000,https://app.ambagup.workers.dev";
    await bootServer();
  });

  beforeEach(async () => {
    await bootServer();
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("1. Valid recovery request sends real email with 6-digit code + link, hides devResetCode, stores only hashes", async () => {
    const res = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "marnol@ambagup.dev",
        redirectOrigin: "https://app.ambagup.workers.dev",
      }),
    });
    const body = (await res.json()) as any;

    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.devResetCode, undefined); // Dev shortcut completely removed!
    assert.equal(sentEmails.length, 1);
    assert.match(sentEmails[0].code, /^\d{6}$/);
    assert.ok(sentEmails[0].recoveryUrl.startsWith("https://app.ambagup.workers.dev/?recovery_token="));

    const stored = await repo.getResetRecord("marnol@ambagup.dev");
    assert.ok(stored?.codeHash && !stored.codeHash.includes(sentEmails[0].code));
    assert.ok(stored?.tokenHash);
  });

  it("2. Invalid email format returns 400 validation error", async () => {
    const res = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "not-an-email" }),
    });
    const body = (await res.json()) as any;
    assert.equal(res.status, 400);
    assert.equal(body.code, "INVALID_EMAIL");
    assert.equal(sentEmails.length, 0);
  });

  it("3. Unknown email returns safe generic 200 without sending email; registered Google-linked email receives OTP and keeps Google provider", async () => {
    const r1 = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "nobody@ambagup.dev" }),
    });
    assert.equal(r1.status, 200);
    assert.equal(sentEmails.length, 0);

    const r2 = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "googleuser@ambagup.dev" }),
    });
    assert.equal(r2.status, 200);
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].to, "googleuser@ambagup.dev");
    const googleUser = await repo.findUserByEmail("googleuser@ambagup.dev");
    assert.equal(googleUser?.provider, "google");
  });

  it("4. Unauthorized redirect origin is rejected with 400 INVALID_REDIRECT_ORIGIN", async () => {
    const res = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "marnol@ambagup.dev",
        redirectOrigin: "https://phishing.evil.example",
      }),
    });
    const body = (await res.json()) as any;
    assert.equal(res.status, 400);
    assert.equal(body.code, "INVALID_REDIRECT_ORIGIN");
    assert.equal(sentEmails.length, 0);
  });

  it("5. Repeated rapid recovery requests enforce 60s cooldown (429)", async () => {
    const first = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marnol@ambagup.dev" }),
    });
    assert.equal(first.status, 200);

    currentTimeMs += 15 * 1000; // Only 15s later
    const second = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marnol@ambagup.dev" }),
    });
    const body = (await second.json()) as any;
    assert.equal(second.status, 429);
    assert.equal(body.code, "RECOVERY_COOLDOWN");
    assert.ok(Number(second.headers.get("retry-after")) >= 40);
  });

  it("6. Valid code -> reset password -> login succeeds with new password & old password fails; code cannot be reused", async () => {
    await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marnol@ambagup.dev" }),
    });
    const code = sentEmails[0].code;

    // Wrong code first
    const wrongRes = await fetch(`${baseUrl}/api/auth/verify-reset-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marnol@ambagup.dev", code: code === "000000" ? "111111" : "000000" }),
    });
    assert.equal(wrongRes.status, 400);

    // Correct code
    const verifyRes = await fetch(`${baseUrl}/api/auth/verify-reset-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marnol@ambagup.dev", code }),
    });
    const verifyBody = (await verifyRes.json()) as any;
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyBody.verified, true);
    assert.ok(verifyBody.recoverySessionToken);

    // Weak password rejected
    const weakRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "marnol@ambagup.dev",
        recoverySessionToken: verifyBody.recoverySessionToken,
        newPassword: "weak",
        confirmPassword: "weak",
      }),
    });
    assert.equal(weakRes.status, 400);

    // Mismatched password rejected
    const mismatchRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "marnol@ambagup.dev",
        recoverySessionToken: verifyBody.recoverySessionToken,
        newPassword: "NewStrongPass9",
        confirmPassword: "DifferentPass9",
      }),
    });
    assert.equal(mismatchRes.status, 400);

    // Valid password reset
    const resetRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "marnol@ambagup.dev",
        recoverySessionToken: verifyBody.recoverySessionToken,
        newPassword: "NewStrongPass9",
        confirmPassword: "NewStrongPass9",
      }),
    });
    assert.equal(resetRes.status, 200);

    // Reusing the same code or recoverySessionToken fails (single use)
    const reuseCodeRes = await fetch(`${baseUrl}/api/auth/verify-reset-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marnol@ambagup.dev", code }),
    });
    assert.equal(reuseCodeRes.status, 400);
    assert.equal(((await reuseCodeRes.json()) as any).code, "RECOVERY_ALREADY_USED");

    // Old password rejected, new password succeeds
    const oldLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marnol@ambagup.dev", password: "OldPass123" }),
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marnol@ambagup.dev", password: "NewStrongPass9" }),
    });
    assert.equal(newLogin.status, 200);
    assert.ok(((await newLogin.json()) as any).token);
  });

  it("7. Expired reset code and expired recovery link are rejected (400 RECOVERY_EXPIRED)", async () => {
    await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marnol@ambagup.dev" }),
    });
    const code = sentEmails[0].code;
    const linkToken = new URL(sentEmails[0].recoveryUrl).searchParams.get("recovery_token");

    currentTimeMs += 16 * 60 * 1000; // Advance past 15-minute TTL

    const expCode = await fetch(`${baseUrl}/api/auth/verify-reset-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marnol@ambagup.dev", code }),
    });
    assert.equal(expCode.status, 400);
    assert.equal(((await expCode.json()) as any).code, "RECOVERY_EXPIRED");

    const expLink = await fetch(`${baseUrl}/api/auth/verify-recovery-link`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: linkToken, email: "marnol@ambagup.dev" }),
    });
    assert.equal(expLink.status, 400);
    assert.equal(((await expLink.json()) as any).code, "RECOVERY_EXPIRED");
  });

  it("8. Maximum failed verification attempts (5) locks the code (429 MAX_ATTEMPTS_EXCEEDED)", async () => {
    await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marnol@ambagup.dev" }),
    });
    const realCode = sentEmails[0].code;
    const wrongCode = realCode === "999999" ? "888888" : "999999";

    for (let i = 1; i <= 4; i++) {
      const res = await fetch(`${baseUrl}/api/auth/verify-reset-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "marnol@ambagup.dev", code: wrongCode }),
      });
      assert.equal(res.status, 400);
    }

    // 5th wrong attempt triggers lockout
    const fifth = await fetch(`${baseUrl}/api/auth/verify-reset-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marnol@ambagup.dev", code: wrongCode }),
    });
    assert.equal(fifth.status, 429);
    assert.equal(((await fifth.json()) as any).code, "MAX_ATTEMPTS_EXCEEDED");

    // Even the real code is now blocked
    const afterLock = await fetch(`${baseUrl}/api/auth/verify-reset-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marnol@ambagup.dev", code: realCode }),
    });
    assert.equal(afterLock.status, 429);
  });

  it("9. Valid one-time recovery link establishes recovery session, resets password, and rejects reuse", async () => {
    await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marnol@ambagup.dev" }),
    });
    const linkToken = new URL(sentEmails[0].recoveryUrl).searchParams.get("recovery_token");

    const linkRes = await fetch(`${baseUrl}/api/auth/verify-recovery-link`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: linkToken, email: "marnol@ambagup.dev" }),
    });
    const linkBody = (await linkRes.json()) as any;
    assert.equal(linkRes.status, 200);
    assert.equal(linkBody.email, "marnol@ambagup.dev");
    assert.ok(linkBody.recoverySessionToken);

    const resetRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "marnol@ambagup.dev",
        recoverySessionToken: linkBody.recoverySessionToken,
        newPassword: "LinkResetPass7",
        confirmPassword: "LinkResetPass7",
      }),
    });
    assert.equal(resetRes.status, 200);

    // Reusing the same link fails with RECOVERY_ALREADY_USED
    const reuseLink = await fetch(`${baseUrl}/api/auth/verify-recovery-link`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: linkToken, email: "marnol@ambagup.dev" }),
    });
    assert.equal(reuseLink.status, 400);
    assert.equal(((await reuseLink.json()) as any).code, "RECOVERY_ALREADY_USED");
  });

  it("10. Requesting a new recovery code invalidates previously issued code & link, and logout returns 200 no-store", async () => {
    await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marnol@ambagup.dev" }),
    });
    const firstCode = sentEmails[0].code;
    const firstLink = new URL(sentEmails[0].recoveryUrl).searchParams.get("recovery_token");

    currentTimeMs += 65 * 1000; // Past 60s cooldown
    await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marnol@ambagup.dev" }),
    });

    // Old link is invalidated
    const oldLinkRes = await fetch(`${baseUrl}/api/auth/verify-recovery-link`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: firstLink, email: "marnol@ambagup.dev" }),
    });
    assert.equal(oldLinkRes.status, 400);

    // Old code fails (unless random collision)
    if (firstCode !== sentEmails[1].code) {
      const oldCodeRes = await fetch(`${baseUrl}/api/auth/verify-reset-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "marnol@ambagup.dev", code: firstCode }),
      });
      assert.equal(oldCodeRes.status, 400);
    }

    // Logout endpoint clears cleanly with no-store
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, { method: "POST" });
    assert.equal(logoutRes.status, 200);
    assert.match(logoutRes.headers.get("cache-control") || "", /no-store/);
  });
});
