import { Router, Request, Response } from "express";
import { isSupabaseConfigured } from "../lib/supabase";
import {
  AuthProvider,
  UserRecord,
  userRepository,
} from "../repositories/userRepository";
import {
  generateResetCode,
  hashPassword,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from "../utils/authCrypto";

const router = Router();
function handle(action: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    action(req, res).catch(() => {
      if (!res.headersSent) res.status(503).json({ error: "Account service unavailable. Please try again shortly." });
    });
  };
}

function toSafeUser(user: UserRecord) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatarColor: user.avatarColor,
    provider: user.provider,
    createdAt: user.createdAt,
  };
}

// POST /api/auth/register
router.post("/register", handle(async (req, res) => {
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

  const existing = await userRepository.findByEmail(email.trim());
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
router.post("/login", handle(async (req, res) => {
  const { email, password } = req.body ?? {};

  if (!email || !password) {
    res.status(400).json({ error: "Email and password are required." });
    return;
  }

  const user = await userRepository.findByEmail(String(email).trim());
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

// Development previews never accept an account identity from the browser.
router.post("/oauth", handle(async (req, res) => {
  if (isSupabaseConfigured || process.env.NODE_ENV === "production") {
    res.status(503).json({ error: "Social sign-in is not configured yet." });
    return;
  }
  const { provider } = req.body ?? {};
  const allowed: AuthProvider[] = ["google", "discord", "facebook"];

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

// POST /api/auth/forgot-password
router.post("/forgot-password", handle(async (req, res) => {
  if (isSupabaseConfigured) {
    res.status(503).json({ error: "Password recovery needs email delivery. Please contact your administrator." });
    return;
  }
  const { email } = req.body ?? {};

  if (!email || typeof email !== "string" || !email.includes("@")) {
    res.status(400).json({ error: "Please enter a valid email address." });
    return;
  }

  const normalized = email.trim().toLowerCase();
  const user = await userRepository.findByEmail(normalized);
  const code = generateResetCode();

  // Always store code if user exists; in production never expose devCode in response
  if (user) {
    await userRepository.saveResetCode(normalized, code);
  }

  res.json({
    message:
      "If an account exists for that email, a 6-digit reset code has been issued.",
    // Dev convenience so the team can test Forgot Password before connecting SMTP
    devResetCode:
      process.env.NODE_ENV !== "production" && user ? code : undefined,
  });
}));

// POST /api/auth/reset-password
router.post("/reset-password", handle(async (req, res) => {
  const { email, code, newPassword } = req.body ?? {};

  if (!email || !code || !newPassword) {
    res
      .status(400)
      .json({ error: "Email, 6-digit reset code, and new password are required." });
    return;
  }
  if (typeof newPassword !== "string" || newPassword.length < 6) {
    res
      .status(400)
      .json({ error: "New password must be at least 6 characters long." });
    return;
  }

  const normalized = String(email).trim().toLowerCase();
  const valid = await userRepository.verifyResetCode(normalized, String(code));
  if (!valid) {
    res.status(400).json({ error: "Invalid or expired reset code." });
    return;
  }

  const updated = await userRepository.updatePassword(
    normalized,
    hashPassword(newPassword)
  );
  if (!updated) {
    res.status(404).json({ error: "Account not found." });
    return;
  }

  await userRepository.consumeResetCode(normalized);
  res.json({ message: "Password updated! You can now sign in." });
}));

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

  const user = await userRepository.findByEmail(payload.email);
  res.json({
    user: user
      ? toSafeUser(user)
      : {
          id: payload.sub,
          email: payload.email,
          name: payload.name,
          avatarColor: payload.avatarColor,
          provider: payload.provider,
        },
  });
}));

export default router;
