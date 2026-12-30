import crypto from "crypto";

const DEV_FALLBACK_AUTH_SECRET = "ambagup-dev-secret-change-in-production";

/**
 * Resolves the HMAC signing secret dynamically.
 * Fails closed in production if AUTH_SECRET is missing, too short, or still the dev default.
 */
export function resolveAuthSecret(): string {
  const configured = process.env.AUTH_SECRET?.trim();
  if (configured && configured.length >= 16 && configured !== DEV_FALLBACK_AUTH_SECRET) {
    return configured;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("AUTH_SECRET must be set to a strong secret (>= 16 chars) in production.");
  }
  return configured || DEV_FALLBACK_AUTH_SECRET;
}

/**
 * Hash a plaintext password with a random 16-byte salt using Node's scrypt.
 * Format stored in DB: "<saltHex>:<derivedKeyHex>"
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

/**
 * Timing-safe verification of a plaintext password against a stored "<salt>:<hash>".
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, key] = storedHash.split(":");
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, "hex");
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export interface SessionPayload {
  sub: string;
  email: string;
  name: string;
  avatarColor: string;
  provider: string;
  exp: number;
}

/**
 * Sign a lightweight HMAC-SHA256 JWT-style token (zero external deps).
 */
export function signSessionToken(
  payload: Omit<SessionPayload, "exp">,
  ttlSeconds = 60 * 60 * 24 * 7
): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const header = Buffer.from(
    JSON.stringify({ alg: "HS256", typ: "JWT" })
  ).toString("base64url");
  const body = Buffer.from(JSON.stringify(fullPayload)).toString("base64url");
  const secret = resolveAuthSecret();
  const signature = crypto
    .createHmac("sha256", secret)
    .update(`${header}.${body}`)
    .digest("base64url");
  return `${header}.${body}.${signature}`;
}

/**
 * Verify and decode an HMAC-SHA256 token. Returns null if invalid or expired.
 */
export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let secret: string;
  try {
    secret = resolveAuthSecret();
  } catch {
    return null;
  }
  const [header, body, sig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(`${header}.${body}`)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8")
    ) as SessionPayload;
    if (decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded;
  } catch {
    return null;
  }
}

/**
 * Generate a 6-digit password reset code (100000 through 999999 inclusive).
 */
export function generateResetCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}
