import { Request, RequestHandler, Response, Router } from "express";
import { isSupabaseConfigured } from "../lib/supabase";
import { createRateLimiter } from "../middleware/auth";
import {
  AuthProvider,
  DEFAULT_PRIVACY_SETTINGS,
  normalizePrivacySettings,
  PrivacySettings,
  UserRecord,
  userRepository,
  validateAvatarUrl,
  validateGcashNumber,
  validateGcashQrUrl,
} from "../repositories/userRepository";
import { EmailDeliveryError } from "../services/emailService";
import {
  createPasswordRecoveryService,
  RecoveryError,
  RecoveryServiceDeps,
  validateStrongPassword,
} from "../services/passwordRecoveryService";
import {
  hashPassword,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from "../utils/authCrypto";

export interface AuthRouterDeps {
  recovery?: RecoveryServiceDeps;
  recoveryRateLimiter?: RequestHandler;
  verifyRateLimiter?: RequestHandler;
  loginRateLimiter?: RequestHandler;
  registerRateLimiter?: RequestHandler;
  changePasswordRateLimiter?: RequestHandler;
}

function handle(action: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    action(req, res).catch((err: unknown) => {
      if (res.headersSent) return;
      if (err instanceof RecoveryError) {
        if (err.retryAfterSeconds) {
          res.set("Retry-After", String(err.retryAfterSeconds));
        }
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      if (err instanceof EmailDeliveryError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      res
        .status(503)
        .json({ error: "Account service unavailable. Please try again shortly." });
    });
  };
}

function toSafeUser(user: UserRecord) {
  const normalizedPrivacy = normalizePrivacySettings(user.privacySettings);
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatarColor: user.avatarColor,
    avatarUrl: user.avatarUrl ?? null,
    privacySettings: normalizedPrivacy,
    themePreference: normalizedPrivacy.themePreference ?? "system",
    gcashQr: {
      qrUrl: user.gcashQrUrl ?? null,
      accountName: user.gcashAccountName ?? null,
      number: user.gcashNumber ?? null,
      updatedAt: user.gcashQrUpdatedAt ?? null,
    },
    hasPassword: Boolean(user.passwordHash),
    provider: user.provider,
    createdAt: user.createdAt,
  };
}

export function createAuthRouter(deps: AuthRouterDeps = {}): Router {
  const router = Router();
  const recoveryService = createPasswordRecoveryService(deps.recovery);
  const recoveryRepo = deps.recovery?.repo;

  const recoveryRateLimiter =
    deps.recoveryRateLimiter ??
    createRateLimiter({
      windowMs: 15 * 60 * 1000,
      maxRequests: 5,
      code: "RATE_LIMIT_EXCEEDED",
      message: "Too many password recovery requests. Please wait a few minutes before trying again.",
    });

  const verifyRateLimiter =
    deps.verifyRateLimiter ??
    createRateLimiter({
      windowMs: 15 * 60 * 1000,
      maxRequests: 15,
      code: "RATE_LIMIT_EXCEEDED",
      message: "Too many verification attempts. Please wait a few minutes before trying again.",
    });

  const loginRateLimiter =
    deps.loginRateLimiter ??
    createRateLimiter({
      windowMs: 15 * 60 * 1000,
      maxRequests: 20,
      code: "RATE_LIMIT_EXCEEDED",
      message: "Too many login attempts. Please wait a few minutes before trying again.",
    });

  const registerRateLimiter =
    deps.registerRateLimiter ??
    createRateLimiter({
      windowMs: 15 * 60 * 1000,
      maxRequests: 10,
      code: "RATE_LIMIT_EXCEEDED",
      message: "Too many registration attempts. Please wait a few minutes before trying again.",
    });

  const changePasswordRateLimiter =
    deps.changePasswordRateLimiter ??
    createRateLimiter({
      windowMs: 15 * 60 * 1000,
      maxRequests: 10,
      code: "RATE_LIMIT_EXCEEDED",
      message: "Too many password change attempts. Please wait a few minutes before trying again.",
    });

  // POST /api/auth/register
  router.post("/register", registerRateLimiter, handle(async (req, res) => {
    const { email, password, name, avatarColor } = req.body ?? {};

    if (!email || typeof email !== "string" || !email.includes("@")) {
      res.status(400).json({ error: "Please enter a valid email address." });
      return;
    }
    if (!password || typeof password !== "string" || password.length < 6) {
      res
        .status(400)
        .json({ error: "Password must be at least 6 characters long." });
      return;
    }

    const existing = await (recoveryRepo
      ? recoveryRepo.findUserByEmail(email.trim())
      : userRepository.findByEmail(email.trim()));
    if (existing) {
      res.status(409).json({ error: "An account with this email already exists." });
      return;
    }

    const displayName =
      typeof name === "string" && name.trim().length > 0
        ? name.trim()
        : email.split("@")[0];

    const user = await userRepository.createUser({
      email: email.trim().toLowerCase(),
      name: displayName,
      avatarColor: typeof avatarColor === "string" ? avatarColor : "#38bdf8",
      provider: "local",
      passwordHash: hashPassword(password),
    });

    const token = signSessionToken({
      sub: user.id,
      email: user.email,
      name: user.name,
      avatarColor: user.avatarColor,
      provider: user.provider,
    });

    res.status(201).json({ token, user: toSafeUser(user) });
  }));

  // POST /api/auth/login
  router.post("/login", loginRateLimiter, handle(async (req, res) => {
    const { email, password } = req.body ?? {};

    if (!email || !password) {
      res.status(400).json({ error: "Email and password are required." });
      return;
    }

    const user = await (recoveryRepo
      ? recoveryRepo.findUserByEmail(String(email).trim())
      : userRepository.findByEmail(String(email).trim()));
    if (!user || !user.passwordHash || !verifyPassword(String(password), user.passwordHash)) {
      res.status(401).json({ error: "Invalid email or password." });
      return;
    }

    const token = signSessionToken({
      sub: user.id,
      email: user.email,
      name: user.name,
      avatarColor: user.avatarColor,
      provider: user.provider,
    });

    res.json({ token, user: toSafeUser(user) });
  }));

  // POST /api/auth/logout
  router.post("/logout", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.status(200).json({ success: true, message: "Signed out." });
  });

  // Development-only isolated preview (strictly disabled whenever Supabase is configured or in production)
  router.post("/oauth", handle(async (req, res) => {
    if (isSupabaseConfigured || process.env.NODE_ENV === "production") {
      res.status(503).json({ error: "Social sign-in is not configured yet." });
      return;
    }
    const { provider } = req.body ?? {};
    const allowed: AuthProvider[] = ["google", "discord"];

    if (!allowed.includes(provider)) {
      res.status(400).json({ error: "Unsupported OAuth provider." });
      return;
    }

    const resolvedEmail = `preview.${provider}@ambagup.invalid`;

    let user = await userRepository.findByEmail(resolvedEmail);
    if (user && user.provider !== provider) {
      res.status(409).json({ error: "This preview is unavailable." });
      return;
    }
    if (!user) {
      user = await userRepository.createUser({
        email: resolvedEmail,
        name: `${provider[0].toUpperCase()}${provider.slice(1)} Preview`,
        avatarColor: "#ceff00",
        provider,
        passwordHash: null,
      });
    }

    const token = signSessionToken({
      sub: user.id,
      email: user.email,
      name: user.name,
      avatarColor: user.avatarColor,
      provider: user.provider,
    });

    res.json({ token, user: toSafeUser(user) });
  }));

  // POST /api/auth/forgot-password — Sends real recovery email (no devResetCode shortcut, no enumeration)
  router.post(
    "/forgot-password",
    recoveryRateLimiter,
    handle(async (req, res) => {
      const { email, redirectOrigin } = req.body ?? {};
      const result = await recoveryService.requestRecovery({
        email,
        redirectOrigin: typeof redirectOrigin === "string" ? redirectOrigin : undefined,
      });
      res.status(200).json({
        success: true,
        message: result.message,
        expiresInMinutes: result.expiresInMinutes,
        cooldownSeconds: result.cooldownSeconds,
      });
    })
  );

  // POST /api/auth/verify-reset-code — Verifies 6-digit code & returns short-lived recoverySessionToken
  router.post(
    "/verify-reset-code",
    verifyRateLimiter,
    handle(async (req, res) => {
      const { email, code } = req.body ?? {};
      const verified = await recoveryService.verifyCode({ email, code });
      res.status(200).json({
        success: true,
        verified: true,
        email: verified.email,
        recoverySessionToken: verified.recoverySessionToken,
        expiresAt: verified.expiresAt,
      });
    })
  );

  // POST /api/auth/verify-recovery-link — Validates one-time recovery link token from email
  router.post(
    "/verify-recovery-link",
    verifyRateLimiter,
    handle(async (req, res) => {
      const { token, email } = req.body ?? {};
      const verified = await recoveryService.verifyRecoveryLink({ token, email });
      res.status(200).json({
        success: true,
        verified: true,
        email: verified.email,
        recoverySessionToken: verified.recoverySessionToken,
        expiresAt: verified.expiresAt,
      });
    })
  );

  // POST /api/auth/reset-password — Updates password with verified recovery session & consumes single-use record
  router.post(
    "/reset-password",
    verifyRateLimiter,
    handle(async (req, res) => {
      const { email, recoverySessionToken, code, newPassword, confirmPassword } = req.body ?? {};

      // Enforce strong password & confirmation match
      const check = validateStrongPassword(newPassword, confirmPassword);
      if (!check.valid) {
        res.status(400).json({ error: check.error, code: check.code });
        return;
      }

      const result = await recoveryService.resetPassword({
        email,
        recoverySessionToken,
        code,
        newPassword,
        confirmPassword,
      });

      res.status(200).json({
        success: true,
        message: result.message,
      });
    })
  );

  // GET /api/auth/me
  router.get("/me", handle(async (req, res) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) {
      res.status(401).json({ error: "Missing authorization token." });
      return;
    }

    const payload = verifySessionToken(header.slice(7));
    if (!payload) {
      res.status(401).json({ error: "Invalid or expired session token." });
      return;
    }

    const user =
      (await (!recoveryRepo ? userRepository.findById(payload.sub) : Promise.resolve(null))) ??
      (await (recoveryRepo
        ? recoveryRepo.findUserByEmail(payload.email)
        : userRepository.findByEmail(payload.email)));
    res.json({
      user: user
        ? toSafeUser(user)
        : {
            id: payload.sub,
            email: payload.email,
            name: payload.name,
            avatarColor: payload.avatarColor,
            avatarUrl: null,
            privacySettings: DEFAULT_PRIVACY_SETTINGS,
            hasPassword: payload.provider === "local",
            provider: payload.provider,
          },
    });
  }));

  // PATCH /api/auth/me — Updates the signed-in user's display name, profile picture, and privacy settings
  router.patch("/me", handle(async (req, res) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) {
      res.status(401).json({ error: "Missing authorization token." });
      return;
    }

    const payload = verifySessionToken(header.slice(7));
    if (!payload) {
      res.status(401).json({ error: "Invalid or expired session token." });
      return;
    }

    const {
      name,
      avatarColor,
      avatarUrl,
      privacySettings,
      themePreference,
      gcashQrUrl,
      gcashAccountName,
      gcashNumber,
    } = req.body ?? {};
    const cleanName = typeof name === "string" ? name.trim().slice(0, 40) : undefined;
    const cleanColor = typeof avatarColor === "string" ? avatarColor.trim() : undefined;

    if (cleanName !== undefined && cleanName.length === 0) {
      res.status(400).json({ error: "Display name cannot be empty." });
      return;
    }
    if (cleanColor !== undefined && !/^#[0-9a-fA-F]{6}$/.test(cleanColor)) {
      res.status(400).json({ error: "Please select a valid avatar color." });
      return;
    }

    let validatedAvatar: string | null | undefined = undefined;
    if (avatarUrl !== undefined) {
      const check = validateAvatarUrl(avatarUrl);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      validatedAvatar = check.value;
    }

    let validatedGcashQr: string | null | undefined = undefined;
    if (gcashQrUrl !== undefined) {
      const check = validateGcashQrUrl(gcashQrUrl);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      validatedGcashQr = check.value;
    }

    let validatedGcashNumber: string | null | undefined = undefined;
    if (gcashNumber !== undefined) {
      const check = validateGcashNumber(gcashNumber);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      validatedGcashNumber = check.value;
    }

    const validatedGcashAccName =
      gcashAccountName === null
        ? null
        : typeof gcashAccountName === "string"
          ? gcashAccountName.trim().slice(0, 80) || null
          : undefined;

    let validatedPrivacy: Partial<PrivacySettings> | undefined = undefined;
    if (privacySettings !== undefined) {
      if (!privacySettings || typeof privacySettings !== "object" || Array.isArray(privacySettings)) {
        res.status(400).json({ error: "Invalid privacy settings payload." });
        return;
      }
      const p = privacySettings as Record<string, unknown>;
      if (
        p.profileVisibility !== undefined &&
        p.profileVisibility !== "members" &&
        p.profileVisibility !== "restricted"
      ) {
        res.status(400).json({ error: "Invalid profile visibility option." });
        return;
      }
      validatedPrivacy = {
        ...(p.profileVisibility !== undefined
          ? { profileVisibility: p.profileVisibility as "members" | "restricted" }
          : {}),
        ...(typeof p.hideEmail === "boolean" ? { hideEmail: p.hideEmail } : {}),
        ...(typeof p.showAvatar === "boolean" ? { showAvatar: p.showAvatar } : {}),
        ...(typeof p.showActivityStats === "boolean" ? { showActivityStats: p.showActivityStats } : {}),
        ...(p.themePreference === "light" || p.themePreference === "dark" || p.themePreference === "system"
          ? { themePreference: p.themePreference }
          : {}),
      };
    }

    if (themePreference !== undefined) {
      if (themePreference !== "light" && themePreference !== "dark" && themePreference !== "system") {
        res.status(400).json({ error: "Invalid theme preference. Choose light, dark, or system." });
        return;
      }
      validatedPrivacy = {
        ...(validatedPrivacy ?? {}),
        themePreference,
      };
    }

    const updated = await userRepository.updateProfile(payload.sub, {
      ...(cleanName !== undefined ? { name: cleanName } : {}),
      ...(cleanColor !== undefined ? { avatarColor: cleanColor } : {}),
      ...(validatedAvatar !== undefined ? { avatarUrl: validatedAvatar } : {}),
      ...(validatedPrivacy !== undefined ? { privacySettings: validatedPrivacy } : {}),
      ...(validatedGcashQr !== undefined ? { gcashQrUrl: validatedGcashQr } : {}),
      ...(validatedGcashAccName !== undefined ? { gcashAccountName: validatedGcashAccName } : {}),
      ...(validatedGcashNumber !== undefined ? { gcashNumber: validatedGcashNumber } : {}),
    });

    if (!updated) {
      res.status(404).json({ error: "Account not found." });
      return;
    }

    const token = signSessionToken({
      sub: updated.id,
      email: updated.email,
      name: updated.name,
      avatarColor: updated.avatarColor,
      provider: updated.provider,
    });

    res.json({ success: true, user: toSafeUser(updated), token });
  }));

  // POST /api/auth/change-password — Authenticated password change for accounts with password auth
  router.post("/change-password", changePasswordRateLimiter, handle(async (req, res) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) {
      res.status(401).json({ error: "Missing authorization token." });
      return;
    }
    const payload = verifySessionToken(header.slice(7));
    if (!payload) {
      res.status(401).json({ error: "Invalid or expired session token." });
      return;
    }

    const { currentPassword, newPassword, confirmPassword } = req.body ?? {};
    const user = await userRepository.findById(payload.sub);
    if (!user) {
      res.status(404).json({ error: "Account not found." });
      return;
    }
    if (!user.passwordHash) {
      res.status(400).json({
        error: "Your account signs in with a social provider. Use password recovery to set a backup password.",
        code: "OAUTH_ACCOUNT_NO_PASSWORD",
      });
      return;
    }
    if (typeof currentPassword !== "string" || !verifyPassword(currentPassword, user.passwordHash)) {
      res.status(401).json({ error: "Current password is incorrect.", code: "INVALID_CURRENT_PASSWORD" });
      return;
    }

    const check = validateStrongPassword(newPassword, confirmPassword);
    if (!check.valid) {
      res.status(400).json({ error: check.error, code: check.code });
      return;
    }
    if (verifyPassword(String(newPassword), user.passwordHash)) {
      res.status(400).json({ error: "New password must be different from your current password." });
      return;
    }

    const updated = await userRepository.updatePassword(user.email, hashPassword(String(newPassword)));
    if (!updated) {
      res.status(500).json({ error: "Could not update password. Please try again." });
      return;
    }

    res.json({ success: true, message: "Password updated successfully." });
  }));

  return router;
}

export default createAuthRouter();
