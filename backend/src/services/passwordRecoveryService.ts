import crypto from "node:crypto";
import { supabaseAdmin } from "../lib/supabase";
import { UserRecord, userRepository } from "../repositories/userRepository";
import { hashPassword } from "../utils/authCrypto";
import { EmailSenderFn, sendRecoveryEmail } from "./emailService";

export const DEFAULT_RESET_TTL_MINUTES = 15;
export const DEFAULT_MAX_ATTEMPTS = 5;
export const DEFAULT_COOLDOWN_SECONDS = 60;
export const RECOVERY_SESSION_TTL_MINUTES = 10;

export class RecoveryError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "RecoveryError";
  }
}

export interface StoredPasswordReset {
  email: string;
  codeHash: string | null;
  tokenHash: string | null;
  expiresAt: string; // ISO
  attempts: number;
  maxAttempts: number;
  usedAt: string | null;
  requestedAt: string; // ISO
  verifiedSessionHash: string | null;
  verifiedSessionExpiresAt: string | null;
}

export interface PasswordRecoveryRepository {
  findUserByEmail(email: string): Promise<UserRecord | null>;
  updateUserPassword(email: string, passwordHash: string, plainPasswordForSupabaseAuth?: string): Promise<boolean>;
  getResetRecord(email: string): Promise<StoredPasswordReset | null>;
  findResetRecordByTokenHash(tokenHash: string): Promise<StoredPasswordReset | null>;
  upsertResetRecord(record: StoredPasswordReset): Promise<void>;
  incrementAttempts(email: string, nextAttempts: number): Promise<void>;
  setVerifiedSession(email: string, sessionHash: string, expiresAtIso: string): Promise<void>;
  markUsed(email: string, usedAtIso: string): Promise<void>;
}

const DEFAULT_SAFE_RECOVERY_MESSAGE =
  "If an account exists for that email, we've sent a 6-digit recovery code and link. Please check your inbox.";

export function validateEmailFormat(email: unknown): string | null {
  if (typeof email !== "string") return null;
  const normalized = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalized) || normalized.length > 254) {
    return null;
  }
  return normalized;
}

export function validateStrongPassword(
  password: unknown,
  confirmPassword?: unknown
): { valid: boolean; error?: string; code?: string } {
  if (typeof password !== "string" || password.length < 8) {
    return {
      valid: false,
      code: "WEAK_PASSWORD",
      error: "Password must be at least 8 characters long.",
    };
  }
  if (password.length > 128) {
    return {
      valid: false,
      code: "WEAK_PASSWORD",
      error: "Password must be 128 characters or fewer.",
    };
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
    return {
      valid: false,
      code: "WEAK_PASSWORD",
      error: "Password must include at least one uppercase letter, one lowercase letter, and one number.",
    };
  }
  if (confirmPassword !== undefined && password !== confirmPassword) {
    return {
      valid: false,
      code: "PASSWORD_MISMATCH",
      error: "Passwords do not match.",
    };
  }
  return { valid: true };
}

export function getAllowedOrigins(): string[] {
  const configured = [
    process.env.FRONTEND_URL,
    ...(process.env.ALLOWED_ORIGINS || "").split(","),
  ]
    .map((o) => o?.trim())
    .filter((o): o is string => Boolean(o));

  const origins = new Set<string>();
  for (const raw of configured) {
    try {
      origins.add(new URL(raw).origin);
    } catch {
      // ignore malformed entries
    }
  }
  if (origins.size === 0) origins.add("http://localhost:3000");
  return Array.from(origins);
}

export function resolveAllowedRedirectOrigin(requestedOrigin?: string): string {
  const allowed = getAllowedOrigins();
  if (requestedOrigin) {
    try {
      const parsed = new URL(requestedOrigin).origin;
      if (allowed.includes(parsed)) return parsed;
    } catch {
      // reject invalid origin below
    }
    throw new RecoveryError(
      400,
      "INVALID_REDIRECT_ORIGIN",
      "Redirect destination is not allowed."
    );
  }
  return allowed[0];
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function hashSixDigitCode(code: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const digest = sha256Hex(`${salt}:${code}`);
  return `${salt}:${digest}`;
}

function verifySixDigitCodeHash(code: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(":");
  if (!salt || !expectedHex) return false;
  const actualBuf = Buffer.from(sha256Hex(`${salt}:${code}`), "hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function generateSecureCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

function generateSecureToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

function mapDbResetRow(row: Record<string, unknown>): StoredPasswordReset {
  return {
    email: String(row.email),
    codeHash: typeof row.code_hash === "string" ? row.code_hash : null,
    tokenHash: typeof row.token_hash === "string" ? row.token_hash : null,
    expiresAt: String(row.expires_at),
    attempts: Number(row.attempts ?? 0),
    maxAttempts: Number(row.max_attempts ?? DEFAULT_MAX_ATTEMPTS),
    usedAt: typeof row.used_at === "string" ? row.used_at : null,
    requestedAt: String(row.requested_at || row.created_at || new Date().toISOString()),
    verifiedSessionHash:
      typeof row.verified_session_hash === "string" ? row.verified_session_hash : null,
    verifiedSessionExpiresAt:
      typeof row.verified_session_expires_at === "string" ? row.verified_session_expires_at : null,
  };
}

export const supabasePasswordRecoveryRepo: PasswordRecoveryRepository = {
  async findUserByEmail(email) {
    return userRepository.findByEmail(email);
  },

  async updateUserPassword(email, passwordHash, plainPasswordForSupabaseAuth) {
    const updated = await userRepository.updatePassword(email, passwordHash);
    // Also sync Supabase Auth password if a matching auth.users record exists
    if (updated && supabaseAdmin && plainPasswordForSupabaseAuth) {
      try {
        const { data } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 });
        const authUser = data?.users?.find(
          (u) => u.email?.toLowerCase() === email.toLowerCase() && u.app_metadata?.provider === "email"
        );
        if (authUser) {
          await supabaseAdmin.auth.admin.updateUserById(authUser.id, {
            password: plainPasswordForSupabaseAuth,
          });
        }
      } catch {
        // Non-fatal if user only exists in public.users
      }
    }
    return updated;
  },

  async getResetRecord(email) {
    const db = supabaseAdmin;
    if (!db) throw new RecoveryError(503, "DB_UNAVAILABLE", "Database is not configured.");
    const { data, error } = await db
      .from("password_resets")
      .select(
        "email, code_hash, token_hash, expires_at, attempts, max_attempts, used_at, requested_at, verified_session_hash, verified_session_expires_at"
      )
      .eq("email", email.toLowerCase())
      .maybeSingle();
    if (error) throw new RecoveryError(503, "DB_UNAVAILABLE", "Could not query recovery status.");
    return data ? mapDbResetRow(data) : null;
  },

  async findResetRecordByTokenHash(tokenHash) {
    const db = supabaseAdmin;
    if (!db) throw new RecoveryError(503, "DB_UNAVAILABLE", "Database is not configured.");
    const { data, error } = await db
      .from("password_resets")
      .select(
        "email, code_hash, token_hash, expires_at, attempts, max_attempts, used_at, requested_at, verified_session_hash, verified_session_expires_at"
      )
      .eq("token_hash", tokenHash)
      .maybeSingle();
    if (error) throw new RecoveryError(503, "DB_UNAVAILABLE", "Could not query recovery link.");
    return data ? mapDbResetRow(data) : null;
  },

  async upsertResetRecord(record) {
    const db = supabaseAdmin;
    if (!db) throw new RecoveryError(503, "DB_UNAVAILABLE", "Database is not configured.");
    const { error } = await db.from("password_resets").upsert(
      {
        email: record.email.toLowerCase(),
        code: null, // Never store plaintext codes
        code_hash: record.codeHash,
        token_hash: record.tokenHash,
        expires_at: record.expiresAt,
        attempts: record.attempts,
        max_attempts: record.maxAttempts,
        used_at: record.usedAt,
        requested_at: record.requestedAt,
        verified_session_hash: record.verifiedSessionHash,
        verified_session_expires_at: record.verifiedSessionExpiresAt,
      },
      { onConflict: "email" }
    );
    if (error) throw new RecoveryError(503, "DB_UNAVAILABLE", "Could not save recovery request.");
  },

  async incrementAttempts(email, nextAttempts) {
    const db = supabaseAdmin;
    if (!db) throw new RecoveryError(503, "DB_UNAVAILABLE", "Database is not configured.");
    await db
      .from("password_resets")
      .update({ attempts: nextAttempts })
      .eq("email", email.toLowerCase());
  },

  async setVerifiedSession(email, sessionHash, expiresAtIso) {
    const db = supabaseAdmin;
    if (!db) throw new RecoveryError(503, "DB_UNAVAILABLE", "Database is not configured.");
    const { error } = await db
      .from("password_resets")
      .update({
        verified_session_hash: sessionHash,
        verified_session_expires_at: expiresAtIso,
      })
      .eq("email", email.toLowerCase());
    if (error) throw new RecoveryError(503, "DB_UNAVAILABLE", "Could not initialize recovery session.");
  },

  async markUsed(email, usedAtIso) {
    const db = supabaseAdmin;
    if (!db) throw new RecoveryError(503, "DB_UNAVAILABLE", "Database is not configured.");
    const { error } = await db
      .from("password_resets")
      .update({
        code: null,
        code_hash: null,
        token_hash: null,
        verified_session_hash: null,
        verified_session_expires_at: null,
        used_at: usedAtIso,
      })
      .eq("email", email.toLowerCase());
    if (error) throw new RecoveryError(503, "DB_UNAVAILABLE", "Could not finalize recovery consumption.");
  },
};

export interface RecoveryServiceDeps {
  repo?: PasswordRecoveryRepository;
  emailSender?: EmailSenderFn;
  nowFn?: () => number;
  ttlMinutes?: number;
  cooldownSeconds?: number;
  maxAttempts?: number;
}

export function createPasswordRecoveryService(deps: RecoveryServiceDeps = {}) {
  const repo = deps.repo ?? supabasePasswordRecoveryRepo;
  const emailSender = deps.emailSender ?? sendRecoveryEmail;
  const nowFn = deps.nowFn ?? (() => Date.now());
  const ttlMinutes =
    deps.ttlMinutes ??
    (Number(process.env.PASSWORD_RESET_TTL_MINUTES) || DEFAULT_RESET_TTL_MINUTES);
  const cooldownSeconds =
    deps.cooldownSeconds ??
    (Number(process.env.PASSWORD_RESET_COOLDOWN_SECONDS) || DEFAULT_COOLDOWN_SECONDS);
  const maxAttempts = deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;

  return {
    /**
     * Step 1: Request a password recovery code & one-time link.
     * Enforces email validation, allowlisted origin, per-email cooldown, and no account enumeration.
     */
    async requestRecovery(params: { email: unknown; redirectOrigin?: string }) {
      const normalized = validateEmailFormat(params.email);
      if (!normalized) {
        throw new RecoveryError(400, "INVALID_EMAIL", "Please enter a valid email address.");
      }

      const origin = resolveAllowedRedirectOrigin(params.redirectOrigin);
      const user = await repo.findUserByEmail(normalized);

      // Do not reveal whether the email exists. Allow both local and OAuth-linked
      // registered accounts to set/reset a password without breaking Google OAuth.
      if (!user) {
        return {
          message: DEFAULT_SAFE_RECOVERY_MESSAGE,
          expiresInMinutes: ttlMinutes,
          cooldownSeconds,
        };
      }

      const now = nowFn();
      const existing = await repo.getResetRecord(normalized);
      if (existing) {
        const elapsedMs = now - Date.parse(existing.requestedAt);
        if (elapsedMs < cooldownSeconds * 1000) {
          const waitSec = Math.max(1, Math.ceil((cooldownSeconds * 1000 - elapsedMs) / 1000));
          throw new RecoveryError(
            429,
            "RECOVERY_COOLDOWN",
            `Please wait ${waitSec} seconds before requesting another recovery code.`,
            waitSec
          );
        }
      }

      // Generate fresh cryptographically secure code + one-time link token (invalidates prior ones)
      const code = generateSecureCode();
      const rawLinkToken = generateSecureToken();
      const expiresAt = new Date(now + ttlMinutes * 60 * 1000).toISOString();
      const recoveryUrl = `${origin}/?recovery_token=${encodeURIComponent(rawLinkToken)}&email=${encodeURIComponent(normalized)}`;

      // Deliver email first so failed sends do not trigger a false 60s cooldown lockout
      await emailSender({
        to: normalized,
        recipientName: user.name,
        code,
        recoveryUrl,
        expiresMinutes: ttlMinutes,
      });

      await repo.upsertResetRecord({
        email: normalized,
        codeHash: hashSixDigitCode(code),
        tokenHash: sha256Hex(rawLinkToken),
        expiresAt,
        attempts: 0,
        maxAttempts,
        usedAt: null,
        requestedAt: new Date(now).toISOString(),
        verifiedSessionHash: null,
        verifiedSessionExpiresAt: null,
      });

      return {
        message: DEFAULT_SAFE_RECOVERY_MESSAGE,
        expiresInMinutes: ttlMinutes,
        cooldownSeconds,
      };
    },

    /**
     * Step 2A: Verify 6-digit recovery code and issue a short-lived server-verified recovery session.
     */
    async verifyCode(params: { email: unknown; code: unknown }) {
      const normalized = validateEmailFormat(params.email);
      const cleanCode = typeof params.code === "string" ? params.code.trim() : "";

      if (!normalized) {
        throw new RecoveryError(400, "INVALID_EMAIL", "Please enter a valid email address.");
      }
      if (!/^\d{6}$/.test(cleanCode)) {
        throw new RecoveryError(400, "INVALID_CODE", "Please enter the 6-digit verification code.");
      }

      const record = await repo.getResetRecord(normalized);
      if (!record) {
        throw new RecoveryError(400, "INVALID_CODE", "Invalid or expired recovery code.");
      }
      if (record.usedAt || !record.codeHash) {
        throw new RecoveryError(
          400,
          "RECOVERY_ALREADY_USED",
          "This recovery code has already been used. Please request a new one."
        );
      }

      const now = nowFn();
      if (now > Date.parse(record.expiresAt)) {
        throw new RecoveryError(
          400,
          "RECOVERY_EXPIRED",
          "This recovery code has expired. Please request a new one."
        );
      }
      if (record.attempts >= record.maxAttempts) {
        throw new RecoveryError(
          429,
          "MAX_ATTEMPTS_EXCEEDED",
          "Too many incorrect attempts. Please request a new recovery code."
        );
      }

      const valid = verifySixDigitCodeHash(cleanCode, record.codeHash);
      if (!valid) {
        const nextAttempts = record.attempts + 1;
        await repo.incrementAttempts(normalized, nextAttempts);
        const remaining = Math.max(0, record.maxAttempts - nextAttempts);
        if (remaining === 0) {
          throw new RecoveryError(
            429,
            "MAX_ATTEMPTS_EXCEEDED",
            "Maximum verification attempts reached. Please request a new recovery code."
          );
        }
        throw new RecoveryError(
          400,
          "INVALID_CODE",
          `Incorrect verification code. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`
        );
      }

      const sessionToken = generateSecureToken();
      const sessionExpires = new Date(now + RECOVERY_SESSION_TTL_MINUTES * 60 * 1000).toISOString();
      await repo.setVerifiedSession(normalized, sha256Hex(sessionToken), sessionExpires);

      return {
        email: normalized,
        recoverySessionToken: sessionToken,
        expiresAt: sessionExpires,
      };
    },

    /**
     * Step 2B: Verify a one-time recovery link token from the recovery email.
     */
    async verifyRecoveryLink(params: { token: unknown; email?: unknown }) {
      const rawToken = typeof params.token === "string" ? params.token.trim() : "";
      if (!rawToken || rawToken.length < 20) {
        throw new RecoveryError(400, "INVALID_RECOVERY_LINK", "This recovery link is invalid.");
      }

      const tokenHash = sha256Hex(rawToken);
      const record = await repo.findResetRecordByTokenHash(tokenHash);
      if (!record) {
        // Distinguish already-used link if email was provided and has usedAt set
        const maybeEmail = validateEmailFormat(params.email);
        if (maybeEmail) {
          const byEmail = await repo.getResetRecord(maybeEmail);
          if (byEmail?.usedAt) {
            throw new RecoveryError(
              400,
              "RECOVERY_ALREADY_USED",
              "This recovery link has already been used. Please request a new one."
            );
          }
        }
        throw new RecoveryError(
          400,
          "INVALID_RECOVERY_LINK",
          "This recovery link is invalid or has been replaced by a newer request."
        );
      }

      if (record.usedAt) {
        throw new RecoveryError(
          400,
          "RECOVERY_ALREADY_USED",
          "This recovery link has already been used. Please request a new one."
        );
      }

      const now = nowFn();
      if (now > Date.parse(record.expiresAt)) {
        throw new RecoveryError(
          400,
          "RECOVERY_EXPIRED",
          "This recovery link has expired. Please request a new password reset."
        );
      }

      const sessionToken = generateSecureToken();
      const sessionExpires = new Date(now + RECOVERY_SESSION_TTL_MINUTES * 60 * 1000).toISOString();
      await repo.setVerifiedSession(record.email, sha256Hex(sessionToken), sessionExpires);

      return {
        email: record.email,
        recoverySessionToken: sessionToken,
        expiresAt: sessionExpires,
      };
    },

    /**
     * Step 3: Complete password reset using a verified recoverySessionToken (or valid 6-digit code).
     * Atomically consumes the recovery record so it can never be reused.
     */
    async resetPassword(params: {
      email: unknown;
      recoverySessionToken?: unknown;
      code?: unknown;
      newPassword: unknown;
      confirmPassword?: unknown;
    }) {
      const normalized = validateEmailFormat(params.email);
      if (!normalized) {
        throw new RecoveryError(400, "INVALID_EMAIL", "Please enter a valid email address.");
      }

      const pwCheck = validateStrongPassword(params.newPassword, params.confirmPassword);
      if (!pwCheck.valid) {
        throw new RecoveryError(400, pwCheck.code || "WEAK_PASSWORD", pwCheck.error || "Invalid password.");
      }

      const record = await repo.getResetRecord(normalized);
      if (!record) {
        throw new RecoveryError(400, "INVALID_RECOVERY_SESSION", "Recovery session not found. Please start again.");
      }
      if (record.usedAt) {
        throw new RecoveryError(
          400,
          "RECOVERY_ALREADY_USED",
          "This recovery request has already been used. Please request a new code."
        );
      }

      const now = nowFn();
      if (now > Date.parse(record.expiresAt)) {
        throw new RecoveryError(
          400,
          "RECOVERY_EXPIRED",
          "This recovery request has expired. Please request a new code."
        );
      }

      const rawSession =
        typeof params.recoverySessionToken === "string" ? params.recoverySessionToken.trim() : "";

      if (rawSession) {
        if (
          !record.verifiedSessionHash ||
          !record.verifiedSessionExpiresAt ||
          now > Date.parse(record.verifiedSessionExpiresAt)
        ) {
          throw new RecoveryError(
            400,
            "RECOVERY_EXPIRED",
            "Your recovery session has expired. Please verify a new code."
          );
        }
        const expectedBuf = Buffer.from(record.verifiedSessionHash, "hex");
        const actualBuf = Buffer.from(sha256Hex(rawSession), "hex");
        if (
          expectedBuf.length !== actualBuf.length ||
          !crypto.timingSafeEqual(expectedBuf, actualBuf)
        ) {
          throw new RecoveryError(
            401,
            "INVALID_RECOVERY_SESSION",
            "Invalid recovery session. Please verify your code again."
          );
        }
      } else if (typeof params.code === "string" && params.code.trim()) {
        // Also allow direct single-step verified code reset while enforcing attempt limits
        await this.verifyCode({ email: normalized, code: params.code });
      } else {
        throw new RecoveryError(
          401,
          "INVALID_RECOVERY_SESSION",
          "Verification is required before updating your password."
        );
      }

      const plainPassword = String(params.newPassword);
      const updated = await repo.updateUserPassword(
        normalized,
        hashPassword(plainPassword),
        plainPassword
      );
      if (!updated) {
        throw new RecoveryError(404, "ACCOUNT_NOT_FOUND", "Account not found.");
      }

      // Single-use consumption: clear all hashes and record used_at
      await repo.markUsed(normalized, new Date(now).toISOString());

      return {
        message: "Password updated successfully. You can now sign in with your new password.",
      };
    },
  };
}
