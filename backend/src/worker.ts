import {correctionParams,correctionFailure,proofMetadata,proofFingerprint,paymentView} from "./services/expenseChanges";
import { liquidation,paymentParams,type Ledger } from "./services/liquidation";
import { roomSummary, type Snapshot } from "./services/settlement";
import { splitExpense } from "./services/splits";
import { activityParams, roleParams } from "./services/activity";
import { groupParams, newGroup, type CreatedGroup } from "./services/group";
import { balance, cents } from "./services/balance";
import { ReviewError, type ReviewResult, reviewedPayment, reviewParams } from "./services/repaymentReview";
import { Buffer } from "node:buffer";
import crypto from "node:crypto";
import {
  InvalidGeminiResponseError,
  UnreadableReceiptError,
  validateAndNormalizeReceipt,
} from "./services/receiptValidation";
import {
  PAYMENT_PROOF_PROMPT,
  computeGroupFinancialSummary,
  validateParsedChatResponse,
  validatePaymentProofResponse,
} from "./services/geminiGroupAiService";
import {
  createPayMongoCheckoutSession,
  fetchPayMongoCheckoutSession,
  getAvailablePaymentMethods,
  getPayMongoConfig,
  isDigitalMethod,
  isPendingVerificationStatus,
  normalizePaymentInstructions,
  parsePayMongoWebhookEvent,
  PayMongoError,
  toStatusLabel,
  validateProofAttachment,
  verifyPayMongoWebhookSignature,
} from "./services/paymongoService";

interface WorkerEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
  FRONTEND_URL?: string;
  ALLOWED_ORIGINS?: string;
  AUTH_SECRET?: string;
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GEMINI_FALLBACK_MODEL?: string;
  BREVO_API_KEY?: string;
  BREVO_SENDER_EMAIL?: string;
  BREVO_SENDER_NAME?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  PASSWORD_RESET_TTL_MINUTES?: string;
  PAYMONGO_SECRET_KEY?: string;
  PAYMONGO_PUBLIC_KEY?: string;
  PAYMONGO_WEBHOOK_SECRET?: string;
  PAYMONGO_BASE_URL?: string;
  PAYMONGO_ENABLED_METHODS?: string;
}

interface SessionPayload {
  sub: string;
  email: string;
  name: string;
  avatarColor: string;
  provider: string;
  exp: number;
}

interface PrivacySettings {
  profileVisibility: "members" | "restricted";
  hideEmail: boolean;
  showAvatar: boolean;
  showActivityStats: boolean;
  themePreference?: "light" | "dark" | "system";
}

const DEFAULT_PRIVACY_SETTINGS: PrivacySettings = {
  profileVisibility: "members",
  hideEmail: true,
  showAvatar: true,
  showActivityStats: true,
  themePreference: "system",
};

function normalizePrivacySettings(
  input?: Partial<PrivacySettings> | Record<string, unknown> | null,
  base: PrivacySettings = DEFAULT_PRIVACY_SETTINGS
): PrivacySettings {
  const src = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const vis = src.profileVisibility;
  const theme = src.themePreference;
  return {
    profileVisibility: vis === "restricted" || vis === "members" ? vis : base.profileVisibility,
    hideEmail: typeof src.hideEmail === "boolean" ? src.hideEmail : base.hideEmail,
    showAvatar: typeof src.showAvatar === "boolean" ? src.showAvatar : base.showAvatar,
    showActivityStats:
      typeof src.showActivityStats === "boolean" ? src.showActivityStats : base.showActivityStats,
    themePreference:
      theme === "light" || theme === "dark" || theme === "system"
        ? theme
        : base.themePreference ?? "system",
  };
}

function validateAvatarUrl(
  value: unknown
): { valid: true; value: string | null } | { valid: false; error: string } {
  if (value === null || value === "") return { valid: true, value: null };
  if (typeof value !== "string") return { valid: false, error: "Invalid profile picture format." };
  const trimmed = value.trim();
  if (!trimmed) return { valid: true, value: null };
  if (trimmed.startsWith("data:")) {
    if (!/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
      return { valid: false, error: "Profile picture must be a valid JPG, PNG, or WebP image." };
    }
    if (trimmed.length > 350_000) {
      return { valid: false, error: "Profile picture is too large. Please choose a smaller image." };
    }
    return { valid: true, value: trimmed };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || trimmed.length > 2048) {
      return { valid: false, error: "Profile picture URL must use HTTPS." };
    }
    return { valid: true, value: trimmed };
  } catch {
    return { valid: false, error: "Invalid profile picture URL." };
  }
}

function validateStrongPassword(
  password: unknown,
  confirmPassword?: unknown
): { valid: boolean; error?: string; code?: string } {
  if (typeof password !== "string" || password.length < 8) {
    return { valid: false, code: "WEAK_PASSWORD", error: "Password must be at least 8 characters long." };
  }
  if (password.length > 128) {
    return { valid: false, code: "WEAK_PASSWORD", error: "Password must be 128 characters or fewer." };
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
    return {
      valid: false,
      code: "WEAK_PASSWORD",
      error: "Password must include an uppercase letter, a lowercase letter, and a number.",
    };
  }
  if (confirmPassword !== undefined && password !== confirmPassword) {
    return { valid: false, code: "PASSWORD_MISMATCH", error: "Passwords do not match." };
  }
  return { valid: true };
}

interface DbUserRow {
  id: string;
  email: string;
  name: string;
  avatar_color: string;
  avatar_url?: string | null;
  privacy_settings?: Partial<PrivacySettings> | null;
  gcash_qr_url?: string | null;
  gcash_account_name?: string | null;
  gcash_number?: string | null;
  gcash_qr_updated_at?: string | null;
  provider: "local" | "google" | "discord";
  password_hash: string | null;
  created_at: string;
}

function validateGcashNumberWorker(
  value: unknown
): { valid: true; value: string | null } | { valid: false; error: string } {
  if (value === null || value === "") return { valid: true, value: null };
  if (typeof value !== "string") return { valid: false, error: "Invalid GCash mobile number." };
  const cleaned = value.replace(/[\s\-()]/g, "").trim();
  if (!cleaned) return { valid: true, value: null };
  if (/^09\d{9}$/.test(cleaned)) return { valid: true, value: cleaned };
  if (/^\+639\d{9}$/.test(cleaned)) return { valid: true, value: "0" + cleaned.slice(3) };
  if (/^639\d{9}$/.test(cleaned)) return { valid: true, value: "0" + cleaned.slice(2) };
  return { valid: false, error: "Enter a valid Philippine GCash mobile number (e.g. 09171234567)." };
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MIN_IMAGE_BYTES = 100;
const DEFAULT_GEMINI_MODEL = "gemini-3-flash-preview";
const DEFAULT_FALLBACK_MODEL = "gemini-3.6-flash";

const RECEIPT_PROMPT = `Analyze this receipt image and extract ONLY what is visibly present.
1. Never invent missing values; use null when unclear. 2. Set isReceipt=false if not a readable receipt.
3. Use currency="PHP" for Philippine pesos, 3-letter ISO if another currency is shown, else null.
4. Date YYYY-MM-DD, time HH:MM (24h). 5. Extract items (name, quantity, unitPrice, subtotal, uncertain).
6. Extract subtotal, tax, serviceCharge, discount (positive), additionalFees, total as printed without altering totals.
7. Put blurry/uncertain fields in uncertainFields and notes in warnings. Set confidence to high/medium/low.`;

const RECEIPT_SCHEMA = {
  type: "OBJECT",
  properties: {
    isReceipt: { type: "BOOLEAN" },
    merchant: { type: "STRING", nullable: true },
    date: { type: "STRING", nullable: true },
    time: { type: "STRING", nullable: true },
    receiptNumber: { type: "STRING", nullable: true },
    currency: { type: "STRING", nullable: true },
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING" },
          quantity: { type: "NUMBER", nullable: true },
          unitPrice: { type: "NUMBER", nullable: true },
          subtotal: { type: "NUMBER", nullable: true },
          uncertain: { type: "BOOLEAN" },
        },
        required: ["name"],
      },
    },
    subtotal: { type: "NUMBER", nullable: true },
    tax: { type: "NUMBER", nullable: true },
    serviceCharge: { type: "NUMBER", nullable: true },
    discount: { type: "NUMBER", nullable: true },
    additionalFees: { type: "NUMBER", nullable: true },
    total: { type: "NUMBER", nullable: true },
    confidence: { type: "STRING", enum: ["high", "medium", "low"] },
    uncertainFields: { type: "ARRAY", items: { type: "STRING" } },
    warnings: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["isReceipt", "items", "confidence", "uncertainFields", "warnings"],
};

const CHAT_SCHEMA = {
  type: "OBJECT",
  properties: {
    intent: { type: "STRING", enum: ["expense", "payment", "debt", "unknown"] },
    payerName: { type: "STRING", nullable: true },
    amount: { type: "NUMBER", nullable: true },
    description: { type: "STRING", nullable: true },
    date: { type: "STRING", nullable: true },
    currency: { type: "STRING", nullable: true },
    category: { type: "STRING", nullable: true },
    confidence: { type: "STRING", enum: ["high", "medium", "low"] },
    uncertainFields: { type: "ARRAY", items: { type: "STRING" } },
    warnings: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["intent", "confidence", "uncertainFields", "warnings"],
};

const PROOF_SCHEMA = {
  type: "OBJECT",
  properties: {
    isPaymentProof: { type: "BOOLEAN" },
    payerName: { type: "STRING", nullable: true },
    recipientName: { type: "STRING", nullable: true },
    amount: { type: "NUMBER", nullable: true },
    currency: { type: "STRING", nullable: true },
    date: { type: "STRING", nullable: true },
    time: { type: "STRING", nullable: true },
    referenceNumber: { type: "STRING", nullable: true },
    paymentMethod: { type: "STRING", nullable: true },
    transactionStatus: { type: "STRING", nullable: true },
    confidence: { type: "STRING", enum: ["high", "medium", "low"] },
    uncertainFields: { type: "ARRAY", items: { type: "STRING" } },
    warnings: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["isPaymentProof", "confidence", "uncertainFields", "warnings"],
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store", ...extra },
  });
}

function apiError(status: number, code: string, message: string, opts?: { canRetry?: boolean; canUseManualEntry?: boolean }): Response {
  return json(
    {
      success: false,
      error: {
        code,
        message,
        ...(opts?.canRetry !== undefined ? { canRetry: opts.canRetry } : {}),
        ...(opts?.canUseManualEntry !== undefined ? { canUseManualEntry: opts.canUseManualEntry } : {}),
      },
    },
    status
  );
}

function getSbConfig(env: WorkerEnv) {
  const url = env.SUPABASE_URL?.trim()?.replace(/\/$/, "");
  const secret = env.SUPABASE_SECRET_KEY?.trim();
  const pub = env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !secret || url === "https://your-project-ref.supabase.co" || secret === "sb_secret_your_key_here") return null;
  return { url, secret, pub: pub || "" };
}

async function sbRest<T>(
  cfg: { url: string; secret: string },
  pathAndQuery: string,
  options: { method?: string; body?: unknown; prefer?: string } = {}
): Promise<{ data: T | null; ok: boolean; status: number }> {
  const headers: Record<string, string> = {
    apikey: cfg.secret,
    Authorization: `Bearer ${cfg.secret}`,
    Accept: "application/json",
  };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.prefer) headers["Prefer"] = options.prefer;

  const res = await fetch(`${cfg.url}/rest/v1/${pathAndQuery}`, {
    method: options.method || "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  if (!res.ok) return { data: null, ok: false, status: res.status };
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (options.prefer === "count=exact") {
    const count = res.headers.get("content-range")?.split("/")[1];
    if (!Array.isArray(data) || !count || data.length !== Number(count)) return {data:null,ok:false,status:503};
  }
  return {data,ok:true,status:res.status};
}

async function canRepay(cfg: { url: string; secret: string }, room: string, expense: string | null, user: string | null, amount: number) {
  if (!expense || !user || !(cents(amount) > 0)) return false;
  const roomFilter = "room_id=eq." + encodeURIComponent(room);
  const id = encodeURIComponent(expense);
  const [bill, paid] = await Promise.all([
    sbRest<Array<{ paid_by: string; splits: Record<string, number> }>>(cfg,
      `expenses?select=paid_by,splits&${roomFilter}&id=eq.${id}&limit=1`),
    sbRest<Array<{ amount: number }>>(cfg,
      `payments?select=amount&${roomFilter}&expense_id=eq.${id}&user_id=eq.${encodeURIComponent(user)}&status=eq.verified`),
  ]);
  const entry = bill.data?.[0];
  if (!entry?.paid_by || entry.paid_by === user || !paid.data) return false;
  return paid.data.reduce((sum, p) => sum + cents(p.amount), cents(amount)) <= cents(entry.splits?.[user]);
}

function sha256Hex(v: string): string {
  return crypto.createHash("sha256").update(v).digest("hex");
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, key] = storedHash.split(":");
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, "hex");
  return derived.length === keyBuf.length && crypto.timingSafeEqual(derived, keyBuf);
}

const DEV_FALLBACK_AUTH_SECRET = "ambagup-dev-secret-change-in-production";

function resolveWorkerAuthSecret(env: WorkerEnv): string {
  const configured = env.AUTH_SECRET?.trim();
  if (!configured || configured.length < 16 || configured === DEV_FALLBACK_AUTH_SECRET) {
    throw new Error("AUTH_SECRET is not configured properly on Worker.");
  }
  return configured;
}

function signToken(env: WorkerEnv, payload: Omit<SessionPayload, "exp">, ttl = 604800): string {
  const secret = resolveWorkerAuthSecret(env);
  const full: SessionPayload = { ...payload, exp: Math.floor(Date.now() / 1000) + ttl };
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const b = Buffer.from(JSON.stringify(full)).toString("base64url");
  const s = crypto.createHmac("sha256", secret).update(`${h}.${b}`).digest("base64url");
  return `${h}.${b}.${s}`;
}

function verifyToken(env: WorkerEnv, token: string): SessionPayload | null {
  let secret: string;
  try {
    secret = resolveWorkerAuthSecret(env);
  } catch {
    return null;
  }
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [h, b, s] = parts;
  const exp = crypto.createHmac("sha256", secret).update(`${h}.${b}`).digest("base64url");
  const a = Buffer.from(s);
  const c = Buffer.from(exp);
  if (a.length !== c.length || !crypto.timingSafeEqual(a, c)) return null;
  try {
    const d = JSON.parse(Buffer.from(b, "base64url").toString("utf8")) as SessionPayload;
    return d.exp >= Math.floor(Date.now() / 1000) ? d : null;
  } catch {
    return null;
  }
}

function toSafeUser(row: DbUserRow) {
  const normalizedPrivacy = normalizePrivacySettings(row.privacy_settings);
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarColor: row.avatar_color,
    avatarUrl: row.avatar_url ?? null,
    privacySettings: normalizedPrivacy,
    themePreference: normalizedPrivacy.themePreference ?? "system",
    gcashQr: {
      qrUrl: row.gcash_qr_url ?? null,
      accountName: row.gcash_account_name ?? null,
      number: row.gcash_number ?? null,
      updatedAt: row.gcash_qr_updated_at ?? null,
    },
    hasPassword: Boolean(row.password_hash),
    provider: row.provider,
    createdAt: row.created_at,
  };
}

async function findUserById(cfg: { url: string; secret: string }, id: string): Promise<DbUserRow | null> {
  const r = await sbRest<DbUserRow[]>(cfg, `users?select=id,email,name,avatar_color,avatar_url,privacy_settings,gcash_qr_url,gcash_account_name,gcash_number,gcash_qr_updated_at,provider,password_hash,created_at&id=eq.${encodeURIComponent(id)}&limit=1`);
  return r.ok && r.data?.[0] ? r.data[0] : null;
}

async function findUserByEmail(cfg: { url: string; secret: string }, email: string): Promise<DbUserRow | null> {
  const r = await sbRest<DbUserRow[]>(cfg, `users?select=id,email,name,avatar_color,avatar_url,privacy_settings,gcash_qr_url,gcash_account_name,gcash_number,gcash_qr_updated_at,provider,password_hash,created_at&email=eq.${encodeURIComponent(email.toLowerCase())}&limit=1`);
  return r.ok && r.data?.[0] ? r.data[0] : null;
}

async function authenticate(request: Request, env: WorkerEnv, cfg: { url: string; secret: string }): Promise<DbUserRow | null> {
  const header = request.headers.get("Authorization");
  if (!header?.startsWith("Bearer ")) return null;
  const session = verifyToken(env, header.slice(7));
  if (!session) return null;
  const user = (await findUserById(cfg, session.sub)) ?? (await findUserByEmail(cfg, session.email));
  return user && user.id === session.sub ? user : null;
}

async function getRoomAccess(
  cfg: { url: string; secret: string },
  userId: string,
  roomId: string
): Promise<{ allowed: boolean; role?: "owner" | "treasurer" | "member" }> {
  const [m, r] = await Promise.all([
    sbRest<Array<{ room_id: string; role: "owner" | "treasurer" | "member" }>>(
      cfg,
      `room_members?select=room_id,role&room_id=eq.${encodeURIComponent(roomId)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`
    ),
    sbRest<Array<{ id: string; created_by: string | null }>>(
      cfg,
      `rooms?select=id,created_by&id=eq.${encodeURIComponent(roomId)}&limit=1`
    ),
  ]);
  const room = r.ok ? r.data?.[0] : null;
  if (!room) return { allowed: false };
  if (room.created_by === userId) return { allowed: true, role: "owner" };
  if (m.ok && m.data?.[0]) return { allowed: true, role: m.data[0].role || "member" };
  return { allowed: false };
}

function buildEqualSplits(memberIds: string[], totalAmount: number): Record<string, number> {
  const uniqueIds = Array.from(new Set(memberIds));
  const totalCents = Math.round(totalAmount * 100);
  const base = Math.floor(totalCents / uniqueIds.length);
  let rem = totalCents - base * uniqueIds.length;
  const splits: Record<string, number> = {};
  for (const id of uniqueIds) {
    const share = base + (rem > 0 ? 1 : 0);
    if (rem > 0) rem--;
    splits[id] = share / 100;
  }
  return splits;
}
function detectMimeAndValidate(buffer: Buffer, declaredMime: string): "image/jpeg" | "image/png" | "image/webp" | { status: number; code: string; message: string } {
  if (buffer.length === 0) return { status: 400, code: "MISSING_IMAGE", message: "No image was uploaded." };
  if (buffer.length > MAX_IMAGE_BYTES) return { status: 413, code: "IMAGE_TOO_LARGE", message: "Image exceeds 8 MB." };

  let mime: "image/jpeg" | "image/png" | "image/webp" | null = null;
  if (buffer.length >= 12) {
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) mime = "image/jpeg";
    else if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) mime = "image/png";
    else if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") mime = "image/webp";
  }

  const allowed = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
  if (!mime) {
    return !allowed.has(declaredMime.toLowerCase())
      ? { status: 415, code: "UNSUPPORTED_FILE_TYPE", message: "Unsupported file format. Please upload JPG, JPEG, PNG, or WebP." }
      : { status: 400, code: "CORRUPTED_IMAGE", message: "The uploaded image appears corrupted or unreadable." };
  }
  if (buffer.length < MIN_IMAGE_BYTES) return { status: 400, code: "CORRUPTED_IMAGE", message: "The uploaded image appears corrupted." };
  if (mime === "image/png" && !(buffer.subarray(12, 16).toString("ascii") === "IHDR" && buffer.includes(Buffer.from("IEND", "ascii")))) {
    return { status: 400, code: "CORRUPTED_IMAGE", message: "The uploaded PNG image appears corrupted." };
  }
  if (mime === "image/jpeg") {
    const tail = buffer.subarray(Math.max(0, buffer.length - 64));
    let hasEoi = false;
    for (let i = tail.length - 2; i >= 0; i--) {
      if (tail[i] === 0xff && tail[i + 1] === 0xd9) { hasEoi = true; break; }
    }
    if (!hasEoi) return { status: 400, code: "CORRUPTED_IMAGE", message: "The uploaded JPEG image appears corrupted." };
  }
  return mime;
}

const rateBuckets = new Map<string, number[]>();
function checkRate(key: string, maxRequests: number, windowMs = 900_000): number | null {
  const now = Date.now();
  const list = (rateBuckets.get(key) ?? []).filter((t) => t > now - windowMs);
  if (list.length >= maxRequests) return Math.max(1, Math.ceil((list[0] + windowMs - now) / 1000));
  list.push(now);
  rateBuckets.set(key, list);
  return null;
}

async function callGemini(
  env: WorkerEnv,
  parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>,
  opts: { schema?: Record<string, unknown>; jsonMode: boolean }
): Promise<{ text: string; model: string }> {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "your_api_key_here") {
    throw { status: 503, code: "AI_SERVICE_UNAVAILABLE", message: "Gemini AI is not configured right now. You can continue manually." };
  }

  const primary = env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const fallback = env.GEMINI_FALLBACK_MODEL?.trim() || DEFAULT_FALLBACK_MODEL;
  const models = Array.from(new Set([primary, fallback].filter(Boolean)));

  let lastStatus = 503;
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        redirect:"error",
        signal: AbortSignal.timeout(25_000),
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          generationConfig: {
            temperature: opts.jsonMode ? 0.1 : 0.3,
            ...(opts.jsonMode ? { responseMimeType: "application/json" } : {}),
            ...(opts.schema ? { responseSchema: opts.schema } : {}),
          },
        }),
      });
    } catch {
      if (i < models.length - 1) continue;
      throw { status: 504, code: "AI_TIMEOUT", message: "AI request timed out. Please try again or continue manually." };
    }

    lastStatus = res.status;
    if (!res.ok) {
      if (i < models.length - 1 && (res.status === 404 || res.status === 429 || res.status === 503)) continue;
      if (res.status === 429) throw { status: 429, code: "AI_QUOTA_EXCEEDED", message: "AI quota reached. You can continue manually." };
      throw { status: 503, code: "AI_SERVICE_UNAVAILABLE", message: "AI service is temporarily unavailable. You can continue manually." };
    }

    const payload = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const text = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new InvalidGeminiResponseError();
    return { text, model };
  }

  throw { status: lastStatus === 429 ? 429 : 503, code: "AI_SERVICE_UNAVAILABLE", message: "AI service is temporarily unavailable." };
}

function parseJsonSafe(rawText: string): unknown {
  try {
    return JSON.parse(rawText.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, ""));
  } catch {
    throw new InvalidGeminiResponseError();
  }
}

type OAuthProvider = "google" | "discord";
const SUPPORTED_OAUTH_PROVIDERS: readonly OAuthProvider[] = ["google", "discord"];
const OAUTH_META: Record<OAuthProvider, { label: string; color: string; scopes?: string }> = {
  google: { label: "Google", color: "#ceff00" },
  discord: { label: "Discord", color: "#5865f2", scopes: "identify email" },
};
const PROVIDER_LABELS: Record<string, string> = {
  local: "Email & Password",
  google: "Google",
  discord: "Discord",
};

function sanitizeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim();
  if (!t || t.length > 500) return null;
  try {
    const u = new URL(t);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

async function getEnabledOAuthProviders(url: string, pubKey: string): Promise<Record<OAuthProvider, boolean>> {
  const res = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: pubKey }, signal: AbortSignal.timeout(6000) });
  if (!res.ok) return { google: false, discord: false };
  const ext = ((await res.json()) as { external?: Record<string, boolean> }).external ?? {};
  return {
    google: ext.google === true,
    discord: ext.discord === true,
  };
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function parseSenderAddress(rawFrom: string, fallbackName = "AmbagUp Security") {
  const m = rawFrom.match(/^(?:"?([^"<]+?)"?\s*)?<([^>\s]+@[^>\s]+)>$/);
  if (m) return { name: m[1]?.trim() || fallbackName, email: m[2].trim() };
  const t = rawFrom.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? { name: fallbackName, email: t } : { name: fallbackName, email: "" };
}

async function sendRecoveryEmailViaProvider(env: WorkerEnv, to: string, name: string, code: string, url: string, mins: number) {
  const brevoKey = env.BREVO_API_KEY?.trim();
  const resendKey = env.RESEND_API_KEY?.trim();
  const hasBrevo = Boolean(brevoKey && brevoKey !== "xkeysib-your_api_key_here");
  const hasResend = Boolean(resendKey && resendKey !== "re_your_api_key_here");
  if (!hasBrevo && !hasResend) {
    throw { status: 503, code: "EMAIL_NOT_CONFIGURED", message: "Password recovery email delivery is not configured on the server yet." };
  }

  const from = env.EMAIL_FROM?.trim() || "AmbagUp Security <onboarding@resend.dev>";
  const safeName = escapeHtml(name || "there");
  const safeCode = escapeHtml(code);
  const safeUrl = escapeHtml(url);
  const subject = "AmbagUp — Your Password Recovery Code";
  const text = `Hi ${name || "there"},\n\nYour 6-digit recovery code: ${code}\nOr open this one-time link: ${url}\n\nThis code and link expire in ${mins} minutes and can only be used once.\n\n— AmbagUp Security`;
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:24px;background:#f8f8f2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#12130f;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #d7d8ce;border-radius:16px;overflow:hidden;"><tr><td style="background:#10110e;padding:20px 28px;color:#ffffff;"><span style="font-size:22px;font-weight:900;letter-spacing:-0.04em;">AMBAGUP</span><span style="display:inline-block;margin-left:8px;padding:3px 9px;background:#ceff00;color:#10110e;font-size:11px;font-weight:800;border-radius:12px;">SECURITY</span></td></tr><tr><td style="padding:28px;"><h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;">Reset your password</h1><p style="margin:0 0 18px;font-size:15px;line-height:1.55;color:#4a4c45;">Hi ${safeName}, we received a request to reset the password for your AmbagUp account. Enter the verification code below on the website:</p><div style="margin:0 0 22px;padding:18px;background:#f8f8f2;border:1px solid #d7d8ce;border-radius:12px;text-align:center;"><div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#62645c;margin-bottom:6px;">One-Time Verification Code</div><div style="font-size:34px;font-weight:900;letter-spacing:0.22em;font-family:monospace;color:#10110e;">${safeCode}</div></div><p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#4a4c45;">Or open this one-time recovery link directly:</p><p style="margin:0 0 24px;"><a href="${safeUrl}" style="display:inline-block;padding:13px 24px;background:#ceff00;color:#10110e;text-decoration:none;font-weight:800;font-size:14px;border-radius:30px;">Reset Password</a></p><p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#62645c;">This code and link expire in <strong>${mins} minutes</strong> and can only be used once.</p><p style="margin:0;font-size:13px;line-height:1.5;color:#62645c;">If you didn't request this reset, you can safely ignore this email.</p></td></tr></table></body></html>`;

  if (hasBrevo && brevoKey) {
    const parsed = parseSenderAddress(from);
    const senderEmail = env.BREVO_SENDER_EMAIL?.trim() || parsed.email;
    const senderName = env.BREVO_SENDER_NAME?.trim() || parsed.name || "AmbagUp Security";
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": brevoKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: to, ...(name ? { name } : {}) }],
        subject,
        htmlContent: html,
        textContent: text,
      }),
    });
    const payload = (await res.json().catch(() => null)) as { messageId?: string; message?: string } | null;
    if (!res.ok || !payload?.messageId) {
      throw { status: 503, code: "EMAIL_DELIVERY_FAILED", message: "Email delivery failed. Please try again later." };
    }
    return;
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, text, html }),
  });
  const payload = (await res.json().catch(() => null)) as { id?: string; message?: string } | null;
  if (!res.ok || !payload?.id) {
    throw { status: 503, code: "EMAIL_DELIVERY_FAILED", message: "Email delivery failed. Please try again later." };
  }
}

async function boundedBytes(request:Request,limit:number){
 const reader=request.body?.getReader();
 if(!reader)return null;
 const chunks:Uint8Array[]=[];
 let size=0;
 while(true){
   const {done,value}=await reader.read();
   if(done)break;
   size+=value.length;
   if(size>limit){void reader.cancel();return undefined}
   chunks.push(value);
 }
 return Buffer.concat(chunks);
}
async function boundedJson(request:Request){
 const bytes=await boundedBytes(request,102400);
 if(!bytes)return bytes;
 try{return JSON.parse(bytes.toString("utf8")) as Record<string,unknown>|null}catch{return null}
}
async function handleApi(request: Request, env: WorkerEnv, url: URL): Promise<Response> {
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const cfg = getSbConfig(env);
  const frontendOrigin = (env.FRONTEND_URL || url.origin).replace(/\/$/, "");

  // GET /api/health
  if (method === "GET" && path === "/api/health") {
    const gKey = env.GEMINI_API_KEY?.trim();
    const bKey = env.BREVO_API_KEY?.trim();
    const rKey = env.RESEND_API_KEY?.trim();
    const hasBrevo = Boolean(bKey && bKey !== "xkeysib-your_api_key_here");
    const hasResend = Boolean(rKey && rKey !== "re_your_api_key_here");
    return json({
      status: "ok",
      service: "ambagup-worker",
      supabaseConfigured: Boolean(cfg),
      emailConfigured: hasBrevo || hasResend,
      emailProvider: hasBrevo ? "brevo" : hasResend ? "resend" : null,
      geminiConfigured: Boolean(gKey && gKey !== "your_api_key_here"),
      geminiModel: env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
      timestamp: new Date().toISOString(),
    });
  }

  // GET /api/trips
  if (method === "GET" && path === "/api/trips") {
    // Public landing data must never come from the private rooms table.
    return json({ trips: [] });
  }

  if (!env.AUTH_SECRET?.trim() || env.AUTH_SECRET === "ambagup-dev-secret-change-in-production") {
    return json({ error: "Account service unavailable." }, 503);
  }

  // Auth routes
  if (method === "GET" && path === "/api/auth/providers") {
    const providers =
      cfg && cfg.pub
        ? await getEnabledOAuthProviders(cfg.url, cfg.pub).catch(() => ({ google: false, discord: false }))
        : { google: false, discord: false };
    return json(providers, 200, { "Cache-Control": "private, max-age=60" });
  }

  if (method === "POST" && path === "/api/auth/logout") {
    return json({ success: true, message: "Signed out." });
  }

  const oauthMatch = method === "POST" ? path.match(/^\/api\/auth\/(?:(google)|oauth\/(google|discord))$/) : null;
  if (oauthMatch) {
    const provider = (oauthMatch[1] || oauthMatch[2]) as OAuthProvider;
    const meta = OAUTH_META[provider];
    const unavailable = `${meta.label} sign-in isn’t enabled yet. Please use email or another provider.`;
    if (!cfg || !cfg.pub) return json({ error: unavailable, code: "PROVIDER_UNAVAILABLE" }, 503);
    try {
      const body = (await request.json().catch(() => ({}))) as { code?: unknown; verifier?: unknown; redirectOrigin?: unknown };
      if (body.code === undefined) {
        const enabledMap = await getEnabledOAuthProviders(cfg.url, cfg.pub);
        if (!enabledMap[provider]) return json({ error: unavailable, code: "PROVIDER_NOT_ENABLED" }, 503);
        const allowedOrigins = [frontendOrigin, ...(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean)];
        let targetOrigin = frontendOrigin;
        if (typeof body.redirectOrigin === "string" && body.redirectOrigin.trim()) {
          try {
            const parsedOrigin = new URL(body.redirectOrigin).origin;
            if (!allowedOrigins.includes(parsedOrigin)) {
              return json({ error: "Redirect destination is not allowed.", code: "INVALID_REDIRECT_ORIGIN" }, 400);
            }
            targetOrigin = parsedOrigin;
          } catch {
            return json({ error: "Redirect destination is not allowed.", code: "INVALID_REDIRECT_ORIGIN" }, 400);
          }
        }
        const verifier = crypto.randomBytes(48).toString("base64url");
        const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
        const authUrl = new URL(`${cfg.url}/auth/v1/authorize`);
        authUrl.searchParams.set("provider", provider);
        authUrl.searchParams.set("redirect_to", new URL("/?login=1", targetOrigin).href);
        authUrl.searchParams.set("code_challenge", challenge);
        authUrl.searchParams.set("code_challenge_method", "s256");
        if (meta.scopes) authUrl.searchParams.set("scopes", meta.scopes);
        return json({ url: authUrl.href, verifier, origin: targetOrigin, provider });
      }
      if (typeof body.code !== "string" || !body.code.trim() || typeof body.verifier !== "string" || !/^[a-zA-Z0-9._~-]{43,128}$/.test(body.verifier)) {
        return json({ error: `Restart ${meta.label} sign-in in this tab.`, code: "INVALID_OAUTH_STATE" }, 400);
      }
      const tokenRes = await fetch(`${cfg.url}/auth/v1/token?grant_type=pkce`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: cfg.pub },
        body: JSON.stringify({ auth_code: body.code.trim(), code_verifier: body.verifier }),
      });
      if (!tokenRes.ok) return json({ error: `${meta.label} sign-in expired or could not be verified.`, code: "OAUTH_VERIFICATION_FAILED" }, 401);
      const identity = ((await tokenRes.json()) as {
        user?: {
          id: string;
          email?: string | null;
          email_confirmed_at?: string | null;
          app_metadata?: { provider?: string; providers?: string[] };
          user_metadata?: { full_name?: string; name?: string; preferred_username?: string; user_name?: string; avatar_url?: string; picture?: string; custom_claims?: { global_name?: string } };
          identities?: Array<{ provider?: string }>;
        };
      }).user;
      const providerMatches =
        identity?.app_metadata?.provider === provider ||
        (Array.isArray(identity?.app_metadata?.providers) && identity.app_metadata.providers.includes(provider)) ||
        (Array.isArray(identity?.identities) && identity.identities.some((i) => i.provider === provider));
      if (!identity?.id || !providerMatches) {
        return json({ error: `${meta.label} sign-in expired or could not be verified.`, code: "OAUTH_VERIFICATION_FAILED" }, 401);
      }
      const rawEmail = typeof identity.email === "string" && identity.email.trim() ? identity.email.trim().toLowerCase() : null;
      if (provider === "google" && (!rawEmail || !identity.email_confirmed_at)) {
        return json({ error: "Google sign-in expired or could not be verified.", code: "OAUTH_VERIFICATION_FAILED" }, 401);
      }

      const providerUserId = `${provider}_${identity.id}`;
      const avatarUrl = sanitizeHttpsUrl(identity.user_metadata?.avatar_url || identity.user_metadata?.picture);

      // 1) Returning user by exact provider identity ID
      let account = await findUserById(cfg, providerUserId);

      // 2) Supabase-verified linked identity on the same auth user UUID
      if (!account) {
        const linkedSet = new Set<string>([
          ...(Array.isArray(identity.app_metadata?.providers) ? identity.app_metadata.providers : []),
          ...(Array.isArray(identity.identities) ? identity.identities.map((i) => i.provider || "") : []),
        ]);
        for (const other of SUPPORTED_OAUTH_PROVIDERS) {
          if (other !== provider && linkedSet.has(other)) {
            const linked = await findUserById(cfg, `${other}_${identity.id}`);
            if (linked) { account = linked; break; }
          }
        }
      }

      // 3) Never silently link accounts solely by matching email
      if (!account && rawEmail) {
        const existingByEmail = await findUserByEmail(cfg, rawEmail);
        if (existingByEmail) {
          const orig = PROVIDER_LABELS[existingByEmail.provider] || existingByEmail.provider;
          return json({ code: "ACCOUNT_EXISTS_DIFFERENT_PROVIDER", error: `An account with this email already exists using ${orig}. Please sign in with ${orig} instead.` }, 409);
        }
      }

      // 4) First-time OAuth user creation (handles missing email safely)
      if (!account) {
        const resolvedEmail = rawEmail ?? `${provider}.${identity.id}@oauth.ambagup.invalid`;
        const displayName = String(
          identity.user_metadata?.full_name ||
          identity.user_metadata?.custom_claims?.global_name ||
          identity.user_metadata?.name ||
          identity.user_metadata?.preferred_username ||
          identity.user_metadata?.user_name ||
          (rawEmail ? rawEmail.split("@")[0] : "") ||
          `${meta.label} User`
        ).trim().slice(0, 40);
        const ins = await sbRest<DbUserRow[]>(cfg, "users?select=id,email,name,avatar_color,avatar_url,provider,password_hash,created_at", {
          method: "POST",
          prefer: "return=representation",
          body: { id: providerUserId, email: resolvedEmail, name: displayName, avatar_color: meta.color, ...(avatarUrl ? { avatar_url: avatarUrl } : {}), provider, password_hash: null },
        });
        if (!ins.ok || !ins.data?.[0]) throw new Error("Insert failed");
        account = ins.data[0];
      } else if (avatarUrl && !account.avatar_url) {
        await sbRest(cfg, `users?id=eq.${encodeURIComponent(account.id)}&avatar_url=is.null`, { method: "PATCH", body: { avatar_url: avatarUrl } }).catch(() => {});
        account = { ...account, avatar_url: avatarUrl };
      }

      const user = { id: account.id, email: account.email, name: account.name, avatarColor: account.avatar_color, avatarUrl: account.avatar_url ?? null, provider: account.provider };
      return json({ user, token: signToken(env, { ...user, sub: account.id }) });
    } catch {
      return json({ error: `${meta.label} sign-in is unavailable. Please try email.`, code: "OAUTH_UNAVAILABLE" }, 503);
    }
  }

  if (method === "POST" && path === "/api/auth/register") {
    if (!cfg) return json({ error: "Account service unavailable." }, 503);
    const ip = request.headers.get("CF-Connecting-IP") || "anon";
    const ra = checkRate(`register:${ip}`, 10);
    if (ra !== null) return json({ error: "Too many registration attempts. Please wait a few minutes.", code: "RATE_LIMIT_EXCEEDED" }, 429, { "Retry-After": String(ra) });
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!email || !email.includes("@")) return json({ error: "Please enter a valid email address." }, 400);
    if (password.length < 6) return json({ error: "Password must be at least 6 characters long." }, 400);
    if (await findUserByEmail(cfg, email)) return json({ error: "An account with this email already exists." }, 409);
    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 40) : email.split("@")[0];
    const avatarColor = typeof body.avatarColor === "string" ? body.avatarColor : "#38bdf8";
    const ins = await sbRest<DbUserRow[]>(cfg, "users?select=id,email,name,avatar_color,provider,password_hash,created_at", {
      method: "POST",
      prefer: "return=representation",
      body: { email, name, avatar_color: avatarColor, provider: "local", password_hash: hashPassword(password) },
    });
    const created = ins.ok ? ins.data?.[0] : null;
    if (!created) return json({ error: "Could not create account." }, 503);
    return json({ token: signToken(env, { sub: created.id, email: created.email, name: created.name, avatarColor: created.avatar_color, provider: created.provider }), user: toSafeUser(created) }, 201);
  }

  if (method === "POST" && path === "/api/auth/login") {
    if (!cfg) return json({ error: "Account service unavailable." }, 503);
    const ip = request.headers.get("CF-Connecting-IP") || "anon";
    const ra = checkRate(`login:${ip}`, 20);
    if (ra !== null) return json({ error: "Too many login attempts. Please wait a few minutes.", code: "RATE_LIMIT_EXCEEDED" }, 429, { "Retry-After": String(ra) });
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!email || !password) return json({ error: "Email and password are required." }, 400);
    const user = await findUserByEmail(cfg, email);
    if (!user || !user.password_hash || !verifyPassword(password, user.password_hash)) return json({ error: "Invalid email or password." }, 401);
    return json({ token: signToken(env, { sub: user.id, email: user.email, name: user.name, avatarColor: user.avatar_color, provider: user.provider }), user: toSafeUser(user) });
  }

  if (method === "GET" && path === "/api/auth/me") {
    if (!cfg) return json({ error: "Account service unavailable." }, 503);
    const user = await authenticate(request, env, cfg);
    return user ? json({ user: toSafeUser(user) }) : json({ error: "Invalid or expired session token." }, 401);
  }

  if (method === "PATCH" && path === "/api/auth/me") {
    if (!cfg) return json({ error: "Account service unavailable." }, 503);
    const user = await authenticate(request, env, cfg);
    if (!user) return json({ error: "Invalid or expired session token." }, 401);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    if (body.name !== undefined) {
      const cleanName = typeof body.name === "string" ? body.name.trim().slice(0, 40) : "";
      if (!cleanName) return json({ error: "Display name cannot be empty." }, 400);
      patch.name = cleanName;
    }
    if (body.avatarColor !== undefined) {
      const cleanColor = typeof body.avatarColor === "string" ? body.avatarColor.trim() : "";
      if (!/^#[0-9a-fA-F]{6}$/.test(cleanColor)) return json({ error: "Please select a valid avatar color." }, 400);
      patch.avatar_color = cleanColor;
    }
    if (body.avatarUrl !== undefined) {
      const check = validateAvatarUrl(body.avatarUrl);
      if (!check.valid) return json({ error: check.error }, 400);
      patch.avatar_url = check.value;
    }
    if (body.gcashQrUrl !== undefined) {
      const check = validateProofAttachment(body.gcashQrUrl);
      if (!check.valid) return json({ error: check.error }, 400);
      patch.gcash_qr_url = check.value;
      patch.gcash_qr_updated_at = check.value ? new Date().toISOString() : null;
    }
    if (body.gcashAccountName !== undefined) {
      patch.gcash_account_name =
        typeof body.gcashAccountName === "string" && body.gcashAccountName.trim()
          ? body.gcashAccountName.trim().slice(0, 80)
          : null;
    }
    if (body.gcashNumber !== undefined) {
      const check = validateGcashNumberWorker(body.gcashNumber);
      if (!check.valid) return json({ error: check.error }, 400);
      patch.gcash_number = check.value;
    }
    let mergedPrivacyBase = normalizePrivacySettings(user.privacy_settings);
    let privacyTouched = false;
    if (body.privacySettings !== undefined) {
      if (!body.privacySettings || typeof body.privacySettings !== "object" || Array.isArray(body.privacySettings)) {
        return json({ error: "Invalid privacy settings payload." }, 400);
      }
      const p = body.privacySettings as Record<string, unknown>;
      if (p.profileVisibility !== undefined && p.profileVisibility !== "members" && p.profileVisibility !== "restricted") {
        return json({ error: "Invalid profile visibility option." }, 400);
      }
      mergedPrivacyBase = normalizePrivacySettings(p, mergedPrivacyBase);
      privacyTouched = true;
    }
    if (body.themePreference !== undefined) {
      if (body.themePreference !== "light" && body.themePreference !== "dark" && body.themePreference !== "system") {
        return json({ error: "Invalid theme preference. Choose light, dark, or system." }, 400);
      }
      mergedPrivacyBase = { ...mergedPrivacyBase, themePreference: body.themePreference };
      privacyTouched = true;
    }
    if (privacyTouched) {
      patch.privacy_settings = mergedPrivacyBase;
    }
    let updated = user;
    if (Object.keys(patch).length > 0) {
      const upd = await sbRest<DbUserRow[]>(
        cfg,
        `users?id=eq.${encodeURIComponent(user.id)}&select=id,email,name,avatar_color,avatar_url,privacy_settings,gcash_qr_url,gcash_account_name,gcash_number,gcash_qr_updated_at,provider,password_hash,created_at`,
        { method: "PATCH", prefer: "return=representation", body: patch }
      );
      if (!upd.ok || !upd.data?.[0]) return json({ error: "Could not update profile." }, 500);
      updated = upd.data[0];
    }
    const safe = toSafeUser(updated);
    return json({
      success: true,
      user: safe,
      token: signToken(env, { sub: updated.id, email: updated.email, name: updated.name, avatarColor: updated.avatar_color, provider: updated.provider }),
    });
  }

  if (method === "POST" && path === "/api/auth/change-password") {
    if (!cfg) return json({ error: "Account service unavailable." }, 503);
    const ip = request.headers.get("CF-Connecting-IP") || "anon";
    const ra = checkRate(`changepw:${ip}`, 10);
    if (ra !== null) return json({ error: "Too many password change attempts. Please wait a few minutes.", code: "RATE_LIMIT_EXCEEDED" }, 429, { "Retry-After": String(ra) });
    const user = await authenticate(request, env, cfg);
    if (!user) return json({ error: "Invalid or expired session token." }, 401);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    if (!user.password_hash) {
      return json({ error: "Your account signs in with a social provider. Use password recovery to set a backup password.", code: "OAUTH_ACCOUNT_NO_PASSWORD" }, 400);
    }
    if (typeof body.currentPassword !== "string" || !verifyPassword(body.currentPassword, user.password_hash)) {
      return json({ error: "Current password is incorrect.", code: "INVALID_CURRENT_PASSWORD" }, 401);
    }
    const check = validateStrongPassword(body.newPassword, body.confirmPassword);
    if (!check.valid) return json({ error: check.error, code: check.code }, 400);
    if (verifyPassword(String(body.newPassword), user.password_hash)) {
      return json({ error: "New password must be different from your current password." }, 400);
    }
    const upd = await sbRest<DbUserRow[]>(
      cfg,
      `users?id=eq.${encodeURIComponent(user.id)}&select=id`,
      { method: "PATCH", prefer: "return=representation", body: { password_hash: hashPassword(String(body.newPassword)) } }
    );
    if (!upd.ok || !upd.data?.[0]) return json({ error: "Could not update password." }, 500);
    return json({ success: true, message: "Password updated successfully." });
  }

  // Password Recovery routes
  if (method === "POST" && path === "/api/auth/forgot-password") {
    if (!cfg) return json({ error: "Account service unavailable." }, 503);
    const ip = request.headers.get("CF-Connecting-IP") || "anon";
    const ra = checkRate(`forgot:${ip}`, 5);
    if (ra !== null) return json({ error: "Too many recovery requests. Please wait.", code: "RATE_LIMIT_EXCEEDED" }, 429, { "Retry-After": String(ra) });
    const body = (await request.json().catch(() => ({}))) as { email?: unknown; redirectOrigin?: string };
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json({ error: "Please enter a valid email address.", code: "INVALID_EMAIL" }, 400);

    const allowed = [frontendOrigin, ...(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean)];
    let targetOrigin = frontendOrigin;
    if (body.redirectOrigin) {
      try {
        const parsed = new URL(body.redirectOrigin).origin;
        if (!allowed.includes(parsed)) return json({ error: "Redirect destination is not allowed.", code: "INVALID_REDIRECT_ORIGIN" }, 400);
        targetOrigin = parsed;
      } catch {
        return json({ error: "Redirect destination is not allowed.", code: "INVALID_REDIRECT_ORIGIN" }, 400);
      }
    }

    const ttlMins = Number(env.PASSWORD_RESET_TTL_MINUTES) || 15;
    const safeMsg = "If an account exists for that email, we've sent a 6-digit recovery code and link. Please check your inbox.";
    const user = await findUserByEmail(cfg, email);
    if (!user) return json({ success: true, message: safeMsg, expiresInMinutes: ttlMins, cooldownSeconds: 60 });

    const existing = await sbRest<Array<{ requested_at: string }>>(cfg, `password_resets?select=requested_at&email=eq.${encodeURIComponent(email)}&limit=1`);
    const prevAt = existing.ok && existing.data?.[0]?.requested_at ? Date.parse(existing.data[0].requested_at) : 0;
    if (prevAt && Date.now() - prevAt < 60_000) {
      const wait = Math.max(1, Math.ceil((60_000 - (Date.now() - prevAt)) / 1000));
      return json({ error: `Please wait ${wait} seconds before requesting another code.`, code: "RECOVERY_COOLDOWN" }, 429, { "Retry-After": String(wait) });
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const salt = crypto.randomBytes(16).toString("hex");
    const codeHash = `${salt}:${sha256Hex(`${salt}:${code}`)}`;
    const linkToken = crypto.randomBytes(32).toString("base64url");
    const nowIso = new Date().toISOString();
    const expIso = new Date(Date.now() + ttlMins * 60_000).toISOString();

    try {
      await sendRecoveryEmailViaProvider(env, email, user.name, code, `${targetOrigin}/?recovery_token=${encodeURIComponent(linkToken)}&email=${encodeURIComponent(email)}`, ttlMins);
    } catch (e: unknown) {
      const err = e as { status?: number; code?: string; message?: string };
      return json({ error: err.message || "Email delivery failed.", code: err.code || "EMAIL_DELIVERY_FAILED" }, err.status || 503);
    }

    await sbRest(cfg, "password_resets?on_conflict=email", {
      method: "POST",
      prefer: "resolution=merge-duplicates",
      body: { email, code: null, code_hash: codeHash, token_hash: sha256Hex(linkToken), expires_at: expIso, attempts: 0, max_attempts: 5, used_at: null, requested_at: nowIso, verified_session_hash: null, verified_session_expires_at: null },
    });

    return json({ success: true, message: safeMsg, expiresInMinutes: ttlMins, cooldownSeconds: 60 });
  }

  if (method === "POST" && path === "/api/auth/verify-reset-code") {
    if (!cfg) return json({ error: "Account service unavailable." }, 503);
    const body = (await request.json().catch(() => ({}))) as { email?: unknown; code?: unknown };
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const code = typeof body.code === "string" ? body.code.trim() : "";
    if (!email || !/^\d{6}$/.test(code)) return json({ error: "Valid email and 6-digit code are required.", code: "INVALID_CODE" }, 400);

    const recRes = await sbRest<Array<{ code_hash: string | null; expires_at: string; attempts: number; max_attempts: number; used_at: string | null }>>(
      cfg,
      `password_resets?select=code_hash,expires_at,attempts,max_attempts,used_at&email=eq.${encodeURIComponent(email)}&limit=1`
    );
    const rec = recRes.ok ? recRes.data?.[0] : null;
    if (!rec) return json({ error: "Invalid or expired recovery code.", code: "INVALID_CODE" }, 400);
    if (rec.used_at || !rec.code_hash) return json({ error: "This recovery code has already been used.", code: "RECOVERY_ALREADY_USED" }, 400);
    if (Date.now() > Date.parse(rec.expires_at)) return json({ error: "This recovery code has expired.", code: "RECOVERY_EXPIRED" }, 400);
    if (rec.attempts >= rec.max_attempts) return json({ error: "Maximum verification attempts reached.", code: "MAX_ATTEMPTS_EXCEEDED" }, 429);

    const [salt, expHex] = rec.code_hash.split(":");
    const ok = Boolean(salt && expHex && crypto.timingSafeEqual(Buffer.from(sha256Hex(`${salt}:${code}`), "hex"), Buffer.from(expHex, "hex")));
    if (!ok) {
      const next = rec.attempts + 1;
      await sbRest(cfg, `password_resets?email=eq.${encodeURIComponent(email)}`, { method: "PATCH", body: { attempts: next } });
      if (next >= rec.max_attempts) return json({ error: "Maximum verification attempts reached.", code: "MAX_ATTEMPTS_EXCEEDED" }, 429);
      return json({ error: `Incorrect verification code. ${rec.max_attempts - next} attempts remaining.`, code: "INVALID_CODE" }, 400);
    }

    const sessionToken = crypto.randomBytes(32).toString("base64url");
    const sessExp = new Date(Date.now() + 10 * 60_000).toISOString();
    await sbRest(cfg, `password_resets?email=eq.${encodeURIComponent(email)}`, {
      method: "PATCH",
      body: { verified_session_hash: sha256Hex(sessionToken), verified_session_expires_at: sessExp },
    });
    return json({ success: true, verified: true, email, recoverySessionToken: sessionToken, expiresAt: sessExp });
  }

  if (method === "POST" && path === "/api/auth/verify-recovery-link") {
    if (!cfg) return json({ error: "Account service unavailable." }, 503);
    const body = (await request.json().catch(() => ({}))) as { token?: unknown; email?: unknown };
    const token = typeof body.token === "string" ? body.token.trim() : "";
    if (!token || token.length < 20) return json({ error: "Invalid recovery link.", code: "INVALID_RECOVERY_LINK" }, 400);

    const recRes = await sbRest<Array<{ email: string; expires_at: string; used_at: string | null }>>(
      cfg,
      `password_resets?select=email,expires_at,used_at&token_hash=eq.${encodeURIComponent(sha256Hex(token))}&limit=1`
    );
    const rec = recRes.ok ? recRes.data?.[0] : null;
    if (!rec) return json({ error: "This recovery link is invalid or already used.", code: "INVALID_RECOVERY_LINK" }, 400);
    if (rec.used_at) return json({ error: "This recovery link has already been used.", code: "RECOVERY_ALREADY_USED" }, 400);
    if (Date.now() > Date.parse(rec.expires_at)) return json({ error: "This recovery link has expired.", code: "RECOVERY_EXPIRED" }, 400);

    const sessionToken = crypto.randomBytes(32).toString("base64url");
    const sessExp = new Date(Date.now() + 10 * 60_000).toISOString();
    await sbRest(cfg, `password_resets?email=eq.${encodeURIComponent(rec.email)}`, {
      method: "PATCH",
      body: { verified_session_hash: sha256Hex(sessionToken), verified_session_expires_at: sessExp },
    });
    return json({ success: true, verified: true, email: rec.email, recoverySessionToken: sessionToken, expiresAt: sessExp });
  }

  if (method === "POST" && path === "/api/auth/reset-password") {
    if (!cfg) return json({ error: "Account service unavailable." }, 503);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const sess = typeof body.recoverySessionToken === "string" ? body.recoverySessionToken.trim() : "";
    const pw = typeof body.newPassword === "string" ? body.newPassword : "";
    const confirm = typeof body.confirmPassword === "string" ? body.confirmPassword : undefined;

    if (!email) return json({ error: "Valid email is required.", code: "INVALID_EMAIL" }, 400);
    if (pw.length < 8 || !/[A-Z]/.test(pw) || !/[a-z]/.test(pw) || !/[0-9]/.test(pw)) {
      return json({ error: "Password must be 8+ characters with uppercase, lowercase, and a number.", code: "WEAK_PASSWORD" }, 400);
    }
    if (confirm !== undefined && pw !== confirm) return json({ error: "Passwords do not match.", code: "PASSWORD_MISMATCH" }, 400);

    const recRes = await sbRest<Array<{ verified_session_hash: string | null; verified_session_expires_at: string | null; used_at: string | null; expires_at: string }>>(
      cfg,
      `password_resets?select=verified_session_hash,verified_session_expires_at,used_at,expires_at&email=eq.${encodeURIComponent(email)}&limit=1`
    );
    const rec = recRes.ok ? recRes.data?.[0] : null;
    if (!rec || rec.used_at) return json({ error: "Recovery session already used or not found.", code: "RECOVERY_ALREADY_USED" }, 400);
    if (!sess || !rec.verified_session_hash || !rec.verified_session_expires_at || Date.now() > Date.parse(rec.verified_session_expires_at)) {
      return json({ error: "Recovery session expired. Please verify a new code.", code: "RECOVERY_EXPIRED" }, 400);
    }
    if (!crypto.timingSafeEqual(Buffer.from(sha256Hex(sess), "hex"), Buffer.from(rec.verified_session_hash, "hex"))) {
      return json({ error: "Invalid recovery session.", code: "INVALID_RECOVERY_SESSION" }, 401);
    }

    const claimed = await sbRest<unknown[]>(cfg, `password_resets?select=email&email=eq.${encodeURIComponent(email)}&verified_session_hash=eq.${sha256Hex(sess)}&used_at=is.null`, {
      method: "PATCH", prefer: "return=representation",
      body: { code: null, code_hash: null, token_hash: null, verified_session_hash: null, verified_session_expires_at: null, used_at: new Date().toISOString() },
    });
    if (claimed.data?.length !== 1) return json({ error: "Request a new recovery code." }, 409);
    const changed = await sbRest<unknown[]>(cfg, `users?select=id&email=eq.${encodeURIComponent(email)}`, {
      method: "PATCH", prefer: "return=representation", body: { password_hash: hashPassword(pw) },
    });
    if (changed.data?.length !== 1) return json({ error: "Could not update password. Request a new code." }, 503);
    return json({ success: true, message: "Password updated successfully. You can now sign in with your new password." });
  }

  // GET /api/dashboard
  if (method === "GET" && path === "/api/dashboard") {
    if (!cfg) return json({ error: "Could not load your groups." }, 503);
    const user = await authenticate(request, env, cfg);
    if (!user) return json({ error: "Sign in to view your groups." }, 401);
    try {
      const mem = await sbRest<Array<{ room_id: string; role: string }>>(cfg, `room_members?select=room_id,role&user_id=eq.${encodeURIComponent(user.id)}`, {prefer:"count=exact"});
      if (!mem.ok || !mem.data) throw new Error();
      const roleByRoom = new Map(mem.data.map((m) => [m.room_id, m.role]));
      const ids = mem.data.map((m) => m.room_id);
      if (!ids.length) return json({ name: user.name, userId:user.id, groups: [] });

      const inFilter = `in.(${ids.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})`;
      const [roomsRes, membersRes, expensesRes, paymentsRes] = await Promise.all([
        sbRest<Array<{ id: string; name: string; biome: string; invite_code: string | null; target_amount: number }>>(cfg, `rooms?select=id,name,biome,invite_code,target_amount&id=${encodeURIComponent(inFilter)}&order=updated_at.desc`, {prefer:"count=exact"}),
        sbRest<Array<{ room_id: string }>>(cfg, `room_members?select=room_id&room_id=${encodeURIComponent(inFilter)}`, {prefer:"count=exact"}),
        sbRest<Array<{ id: string; room_id: string; title: string; total_amount: number; splits: unknown; revision: number; paid_by: string | null; created_by: string | null; expense_date: string | null; created_at: string }>>(cfg, `expenses?select=id,room_id,title,total_amount,splits,revision,paid_by,created_by,expense_date,created_at&room_id=${encodeURIComponent(inFilter)}&order=created_at.desc`, {prefer:"count=exact"}),
        sbRest<Array<{ room_id: string; expense_id: string | null; user_id: string; amount: number; status: string }>>(cfg, `payments?select=room_id,expense_id,user_id,amount,status&room_id=${encodeURIComponent(inFilter)}`, {prefer:"count=exact"}),
      ]);
      if (!roomsRes.ok || !membersRes.ok || !expensesRes.ok || !paymentsRes.ok) throw new Error();

      const byRoom = <T extends { room_id: string }>(rows: T[]) => {
        const m = new Map<string, T[]>();
        for (const r of rows) { const l = m.get(r.room_id); if (l) l.push(r); else m.set(r.room_id, [r]); }
        return m;
      };
      const roomExp = byRoom(expensesRes.data ?? []);
      const roomMem = byRoom(membersRes.data ?? []);
      const roomPay = byRoom(paymentsRes.data ?? []);

      return json({
        name: user.name, userId:user.id,
        groups: (roomsRes.data ?? []).map((room) => {
          const entries = roomExp.get(room.id) ?? [];
          const role = roleByRoom.get(room.id) ?? "member";
          const isManager = role === "owner" || role === "treasurer";
          const locked = new Set((roomPay.get(room.id) ?? []).filter(p => p.status !== "rejected").map(p => p.expense_id));
          return {
            id: room.id,
            name: room.name,
            biome: room.biome,
            inviteCode: room.invite_code ?? null,
            targetAmount: Number(room.target_amount ?? 0),
            target_amount: Number(room.target_amount ?? 0),
            members: roomMem.get(room.id)?.length ?? 0,
            balance: balance(user.id, entries, roomPay.get(room.id) ?? []),
            expenses: entries.map((item) => ({
              id: item.id,
              title: item.title,
              amount: Number(item.total_amount),
              date: item.expense_date || item.created_at,
              mine: item.paid_by === user.id,
              canEdit: isManager || item.paid_by === user.id || item.created_by === user.id,
              edit: item.paid_by === user.id && !locked.has(item.id) ? { revision: item.revision, shares: item.splits } : undefined,
            })),
          };
        }),
      });
    } catch {
      return json({ error: "Could not load your groups. Please retry." }, 503);
    }
  }

  if (method === "POST" && path === "/api/groups") {
    if (!cfg) return json({ error: "Group service unavailable." }, 503);
    const user = await authenticate(request, env, cfg);
    if (!user) return json({ error: "Sign in again to create a group." }, 401);
    const { name, biome, target_amount: goal } = (await request.json().catch(() => null) ?? {}) as Record<string, unknown>;
    if (typeof name !== "string" || !name.trim() || name.trim().length > 60 ||
        typeof biome !== "string" || !["beach", "foodtrip", "class"].includes(biome) ||
        typeof goal !== "number" || !Number.isFinite(goal) || goal < 0 || goal > 999999999 ||
        Math.abs(Math.round(goal * 100) / 100 - goal) > 1e-7) {
      return json({ error: "Enter a name, cover and valid peso goal." }, 400);
    }
    const saved = await sbRest<CreatedGroup>(cfg, "rpc/create_group", {
      method: "POST", body: groupParams(user.id,name,biome,goal)
    });
    if (!saved.data) return json({ error: "Check your groups before retrying." }, 503);
    return json({ group: newGroup(saved.data) }, 201);
  }

  // POST /api/rooms
  if (method === "POST" && path === "/api/rooms") {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database is not configured.");
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required. Please sign in.");

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 60) : "";
    if (!name) return apiError(400, "MISSING_NAME", "Please enter a group name.");

    const rawGoal = body.targetAmount ?? body.goal ?? 0;
    const parsedGoal = typeof rawGoal === "number" ? rawGoal : Number(rawGoal);
    if (!Number.isFinite(parsedGoal) || parsedGoal < 0 || parsedGoal > 999_999_999) {
      return apiError(400, "INVALID_GOAL", "Goal amount must be between 0 and 999,999,999.");
    }
    const targetAmount = Math.round((parsedGoal + Number.EPSILON) * 100) / 100;
    const rawBiome = typeof body.biome === "string" ? body.biome.trim().toLowerCase() : "beach";
    const biome = ["beach", "camp", "foodtrip", "class"].includes(rawBiome) ? rawBiome : "beach";
    const rawMode = typeof body.mode === "string" ? body.mode.trim().toLowerCase() : "pool";
    const mode = rawMode === "splitter" ? "splitter" : "pool";

    const saved = await sbRest<CreatedGroup>(cfg, "rpc/create_group", {
      method:"POST", body:groupParams(user.id,name,biome,targetAmount,mode)
    });
    if (!saved.data) return apiError(503,"ROOM_CREATE_FAILED","Check your groups before retrying.");
    return json({ success:true, room:newGroup(saved.data) },201);
  }

  // POST /api/rooms/join
  if (method === "POST" && path === "/api/rooms/join") {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database is not configured.");
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required. Please sign in.");

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const rawCode = typeof body.inviteCode === "string" ? body.inviteCode.trim().toUpperCase() : "";
    if (!/^[A-Z0-9]{4,12}$/.test(rawCode)) {
      return apiError(400, "INVALID_INVITE_CODE", "Please enter a valid group invite code.");
    }

    if (checkRate("join:"+user.id,12) !== null) return apiError(429,"RATE_LIMIT_EXCEEDED","Try again shortly.");
    const joined = await sbRest(cfg,"rpc/join_group",{method:"POST",body:{p_user:user.id,p_code:rawCode}});
    if (!joined.ok) return apiError(503,"JOIN_FAILED","Could not join the group. Try again.");
    if (!joined.data) return apiError(404,"ROOM_NOT_FOUND","No group found with that invite code.");
    return json(joined.data);
  }

  const finance = path.match(/^\/api\/rooms\/([^/]+)\/(payment-details|liquidation)$/);
  if(finance && (method==="GET" || (finance[2]==="payment-details"&&method==="POST"))){
    if(!cfg)return apiError(503,"DB_UNAVAILABLE","Database unavailable.");
    const user=await authenticate(request,env,cfg);
    if(!user)return apiError(401,"UNAUTHORIZED","Sign in again.");
    const room=decodeURIComponent(finance[1]),details=finance[2]==="payment-details";
    if(checkRate(finance[2]+":"+user.id,details?40:10,60000)!==null)return apiError(429,"RATE_LIMIT_EXCEEDED","Please wait and try again.");
    const headers={"Cache-Control":"private, no-store"};
    if(details){
      if(method==="POST" && Number(request.headers.get("content-length"))>102400)return apiError(413,"TOO_LARGE","Upload a smaller image.");
      const body=method==="POST"?await boundedJson(request):undefined;
      if(method==="POST"&&body===undefined)return apiError(413,"TOO_LARGE","Upload a smaller image.");
      const params=paymentParams(room,user.id,url.searchParams.get("member"),body);
      if(!params)return apiError(400,"INVALID_DETAILS","Check the account and QR image.");
      const result=await sbRest(cfg,"rpc/room_payment_details",{method:"POST",body:params});
      if(!result.ok)return apiError(503,"DETAILS_UNAVAILABLE","Payment details unavailable.");
      if(!result.data)return apiError(403,"FORBIDDEN","Access denied.");
      return json(result.data,200,headers);
    }
    const result=await sbRest<Ledger>(cfg,"rpc/liquidation",{method:"POST",body:{p_room:room,p_user:user.id}});
    if(!result.ok)return apiError(503,"EXPORT_UNAVAILABLE","Could not load the ledger.");
    if(!result.data)return apiError(403,"FORBIDDEN","Owner or treasurer access required.");
    const report=liquidation(result.data);
    if(report==="limit")return apiError(413,"EXPORT_LIMIT","Ledger exceeds report limits.");
    if(!report)return apiError(409,"INVALID_LEDGER","Check the ledger before exporting.");
    return json(report,200,headers);
  }

  const ledger = path.match(/^\/api\/rooms\/([^/]+)\/export$/);
  if (ledger && method==="GET") {
    if (!cfg) return apiError(503,"DB_UNAVAILABLE","Database unavailable.");
    const user = await authenticate(request,env,cfg);
    if (!user) return apiError(401,"UNAUTHORIZED","Sign in again.");
    if (checkRate("export:"+user.id,10,60000)!==null) return apiError(429,"RATE_LIMIT_EXCEEDED","Wait before exporting again.");
    const result=await sbRest<unknown[]>(cfg,"rpc/ledger_export",{method:"POST",body:{p_room:decodeURIComponent(ledger[1]),p_user:user.id}});
    if(!result.ok) return apiError(503,"EXPORT_UNAVAILABLE","Could not load the ledger.");
    if(!result.data) return apiError(403,"FORBIDDEN","Owner or treasurer access required.");
    if(result.data.length>2000) return apiError(413,"EXPORT_LIMIT","Export supports 2,000 bills.");
    return json(result.data,200,{"Cache-Control":"private, no-store"});
  }

  const treasurer = path.match(/^\/api\/rooms\/([^/]+)\/treasurer$/);
  if (treasurer && method==="POST") {
    if (!cfg) return apiError(503,"DB_UNAVAILABLE","Database unavailable.");
    const user = await authenticate(request,env,cfg);
    if (!user) return apiError(401,"UNAUTHORIZED","Sign in again.");
    const args = roleParams(decodeURIComponent(treasurer[1]),user.id,await request.json().catch(()=>null));
    if (!args) return apiError(400,"INVALID_MEMBER","Check the member and role.");
    const result = await sbRest<boolean>(cfg,"rpc/set_treasurer",{method:"POST",body:args});
    if (!result.ok) return apiError(503,"UPDATE_FAILED","Reload to check this role.");
    if (!result.data) return apiError(403,"FORBIDDEN","Only the owner can change member roles.");
    return json({success:true});
  }

  const typing = path.match(/^\/api\/rooms\/([^/]+)\/typing$/);
  if (typing && (method==="GET"||method==="POST")) {
    if(!cfg)return apiError(503,"DB_UNAVAILABLE","Database unavailable.");
    const user=await authenticate(request,env,cfg);
    if(!user)return apiError(401,"UNAUTHORIZED","Sign in again.");
    if(checkRate("typing:"+user.id,100,60000)!==null)return apiError(429,"RATE_LIMIT_EXCEEDED","Too many status updates.");
    const body=method==="POST"?await request.json().catch(()=>null) as {active?:unknown}|null:null;
    if(method==="POST"&&typeof body?.active!=="boolean")return apiError(400,"INVALID_TYPING","Invalid typing status.");
    const result=await sbRest(cfg,"rpc/room_typing",{method:"POST",body:{p_room:decodeURIComponent(typing[1]),p_user:user.id,p_active:body?.active??null}});
    if(!result.ok)return apiError(503,"UNAVAILABLE","Typing status unavailable.");
    if(!result.data)return apiError(403,"FORBIDDEN_ROOM_ACCESS","Access denied.");
    return json(result.data,200,{"Cache-Control":"private, no-store"});
  }

  const activity = path.match(/^\/api\/rooms\/([^/]+)\/activity$/);
  if (activity && (method === "GET" || method === "POST")) {
    if (!cfg) return apiError(503,"DB_UNAVAILABLE","Database unavailable.");
    const user = await authenticate(request,env,cfg);
    if (!user) return apiError(401,"UNAUTHORIZED","Sign in again.");
    if (method === "GET" && checkRate("activity:"+user.id,90,60000) !== null)
      return apiError(429,"RATE_LIMIT_EXCEEDED","Please wait before refreshing.");
    if (method === "POST" && checkRate("chat:"+user.id,30,60000) !== null)
      return apiError(429,"RATE_LIMIT_EXCEEDED","Please wait before posting again.");
    const args = activityParams(decodeURIComponent(activity[1]),user.id,method === "POST" ? await request.json().catch(()=>null) : undefined);
    if (!args) return apiError(400,"INVALID_ACTIVITY","Check the amount, selection or message.");
    const result = await sbRest<Snapshot>(cfg,"rpc/room_stream",{method:"POST",body:args});
    if (!result.ok) return apiError(503,"ACTIVITY_UNAVAILABLE","Could not load group activity.");
    if (!result.data) return apiError(403,"FORBIDDEN_ROOM_ACCESS","Access denied.");
    if(result.data.conflict) return apiError(409,"ACTIVITY_CONFLICT",result.data.conflict);
    return json(roomSummary(result.data,user.id),200,{"Cache-Control":"private, no-store"});
  }

  // POST /api/expenses
  const correction=path.match(/^\/api\/expenses\/([^/]+)\/correction$/);
  if(correction&&method==="POST"){
    if(!cfg)return apiError(503,"DB_UNAVAILABLE","Database unavailable.");
    const user=await authenticate(request,env,cfg);
    if(!user)return apiError(401,"UNAUTHORIZED","Sign in again.");
    if(checkRate("correct:"+user.id,25,60000)!==null)return apiError(429,"RATE_LIMIT_EXCEEDED","Wait before editing again.");
    const params=correctionParams(decodeURIComponent(correction[1]),user.id,await boundedJson(request));
    if(!params)return apiError(400,"INVALID_CORRECTION","Check the date, total and split amounts.");
    const result=await sbRest<{error?:string;success?:boolean}>(cfg,"rpc/correct_expense",{method:"POST",body:params});
    if(!result.ok)return apiError(503,"CORRECTION_UNAVAILABLE","Could not save the correction.");
    const failure=correctionFailure(result.data);
    if(failure)return apiError(failure.status,failure.code,failure.message);
    return json(result.data);
  }

  const proof=path.match(/^\/api\/payments\/([^/]+)\/proof$/);
  if(proof&&method==="GET"){
    if(!cfg)return apiError(503,"DB_UNAVAILABLE","Database unavailable.");
    const user=await authenticate(request,env,cfg);
    if(!user)return apiError(401,"UNAUTHORIZED","Sign in again.");
    if(checkRate("proof:"+user.id,40,60000)!==null)return apiError(429,"RATE_LIMIT_EXCEEDED","Wait before requesting proof again.");
    const result=await sbRest<string>(cfg,"rpc/read_payment_proof",{method:"POST",body:{p_payment:decodeURIComponent(proof[1]),p_user:user.id}});
    if(!result.ok)return apiError(503,"PROOF_UNAVAILABLE","Could not load proof.");
    if(!result.data)return apiError(404,"NO_PROOF","No accessible pending proof.");
    return json({image:result.data});
  }
  if (method === "POST" && path === "/api/expenses") {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database is not configured.");
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required. Please sign in.");

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const roomId = typeof body.roomId === "string" ? body.roomId.trim() : "";
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 160) : "";
    const parsedTotal = typeof body.totalAmount === "number" ? body.totalAmount : Number(body.totalAmount);
    if (!roomId) return apiError(400, "MISSING_ROOM_ID", "A valid roomId is required.");
    if (!title) return apiError(400, "MISSING_TITLE", "Please enter an expense title.");
    if (!Number.isFinite(parsedTotal) || parsedTotal <= 0) return apiError(400, "INVALID_AMOUNT", "Please enter a valid total > 0.");
    if (!(await getRoomAccess(cfg, user.id, roomId)).allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Forbidden.");

    const memRes = await sbRest<Array<{ user_id: string }>>(cfg, `room_members?select=user_id&room_id=eq.${encodeURIComponent(roomId)}`, {prefer:"count=exact"});
    const memberIds = (memRes.data ?? []).map((r) => r.user_id);
    if (!memRes.ok) return apiError(503,"DB_UNAVAILABLE","Could not load all members.");
    if (!memberIds.includes(user.id) || (body.paidBy !== undefined && body.paidBy !== user.id))
      return apiError(403,"INVALID_PAYER","You can only record your own expenses.");
    const split = splitExpense(memberIds,parsedTotal,body.splitMode,body.shares);
    if (!split) return apiError(400,"INVALID_SPLIT","Check the members and split totals.");
    const roundedTotal = Math.round((parsedTotal + Number.EPSILON) * 100) / 100;
    const confirmedAt = new Date().toISOString();

    const ins = await sbRest<Array<{ id: string; room_id: string; title: string; total_amount: number; paid_by: string; created_at: string }>>(
      cfg,
      "expenses?select=id,room_id,title,total_amount,paid_by,created_at",
      {
        method: "POST",
        prefer: "return=representation",
        body: {
          room_id: roomId,
          created_by: user.id,
          paid_by: user.id,
          confirmed_by: user.id,
          confirmed_at: confirmedAt,
          expense_date: typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : null,
          title,
          total_amount: roundedTotal,
          split_mode: split.mode,
          splits: split.splits,
        },
      }
    );
    const created = ins.ok ? ins.data?.[0] : null;
    if (!created) return apiError(500, "EXPENSE_CREATE_FAILED", "Could not save the expense.");
    await sbRest(cfg, `rooms?id=eq.${encodeURIComponent(roomId)}`, { method: "PATCH", body: { updated_at: confirmedAt } });
    return json({ success: true, expense: { id: created.id, roomId: created.room_id, title: created.title, amount: Number(created.total_amount), date: created.created_at, mine: true } }, 201);
  }

  // PATCH /api/expenses/:id & DELETE /api/expenses/:id
  const expenseItemMatch = path.match(/^\/api\/expenses\/([^/]+)$/);
  if (expenseItemMatch && (method === "PATCH" || method === "DELETE")) {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database is not configured.");
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required. Please sign in.");

    const expenseId = decodeURIComponent(expenseItemMatch[1]);
    const expRes = await sbRest<Array<{ id: string; room_id: string; created_by: string | null; paid_by: string | null; title: string; total_amount: number; splits: unknown; expense_date: string | null }>>(
      cfg,
      `expenses?select=id,room_id,created_by,paid_by,title,total_amount,splits,expense_date&id=eq.${encodeURIComponent(expenseId)}&limit=1`
    );
    const existing = expRes.ok ? expRes.data?.[0] : null;
    if (!existing) return apiError(404, "EXPENSE_NOT_FOUND", "Expense not found.");

    const access = await getRoomAccess(cfg, user.id, existing.room_id);
    if (!access.allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");
    const canManage = existing.paid_by === user.id || existing.created_by === user.id || access.role === "owner" || access.role === "treasurer";
    if (!canManage) return apiError(403, "FORBIDDEN_EXPENSE_ACTION", "Only the payer, creator, or group treasurer/owner can modify this expense.");

    if (method === "DELETE") {
      const verRes = await sbRest<Array<{ id: string }>>(cfg, `payments?select=id&expense_id=eq.${encodeURIComponent(expenseId)}&status=eq.verified&limit=1`);
      if (verRes.ok && verRes.data?.length) {
        return apiError(409, "EXPENSE_HAS_VERIFIED_PAYMENTS", "This expense already has approved repayments and cannot be deleted.");
      }
      const del = await sbRest(cfg, `expenses?id=eq.${encodeURIComponent(expenseId)}`, { method: "DELETE" });
      if (!del.ok) return apiError(500, "EXPENSE_DELETE_FAILED", "Could not delete the expense.");
      await sbRest(cfg, `rooms?id=eq.${encodeURIComponent(existing.room_id)}`, { method: "PATCH", body: { updated_at: new Date().toISOString() } });
      return json({ success: true, deletedId: expenseId, roomId: existing.room_id });
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const nextTitle = typeof body.title === "string" ? body.title.trim().slice(0, 160) : existing.title;
    const parsedTotal = body.totalAmount !== undefined ? Number(body.totalAmount) : Number(existing.total_amount);
    if (!nextTitle) return apiError(400, "MISSING_TITLE", "Expense title cannot be empty.");
    if (!Number.isFinite(parsedTotal) || parsedTotal <= 0) return apiError(400, "INVALID_AMOUNT", "Expense amount must be greater than 0.");

    const roundedTotal = Math.round((parsedTotal + Number.EPSILON) * 100) / 100;
    const nextDate = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date.trim()) ? body.date.trim() : existing.expense_date;
    let memberIds = existing.splits && typeof existing.splits === "object" && !Array.isArray(existing.splits)
      ? Object.keys(existing.splits as Record<string, unknown>)
      : [];
    if (!memberIds.length) {
      const memRes = await sbRest<Array<{ user_id: string }>>(cfg, `room_members?select=user_id&room_id=eq.${encodeURIComponent(existing.room_id)}`);
      memberIds = (memRes.data ?? []).map((r) => r.user_id);
      if (!memberIds.includes(user.id)) memberIds.push(user.id);
    }

    const upd = await sbRest<Array<{ id: string; room_id: string; title: string; total_amount: number; paid_by: string | null; expense_date: string | null; created_at: string }>>(
      cfg,
      `expenses?id=eq.${encodeURIComponent(expenseId)}&select=id,room_id,title,total_amount,paid_by,expense_date,created_at`,
      {
        method: "PATCH",
        prefer: "return=representation",
        body: { title: nextTitle, total_amount: roundedTotal, expense_date: nextDate, splits: splitExpense(memberIds, roundedTotal, "equal")?.splits ?? {} },
      }
    );
    const updated = upd.ok ? upd.data?.[0] : null;
    if (!updated) return apiError(500, "EXPENSE_UPDATE_FAILED", "Could not update the expense.");
    await sbRest(cfg, `rooms?id=eq.${encodeURIComponent(existing.room_id)}`, { method: "PATCH", body: { updated_at: new Date().toISOString() } });
    return json({ success: true, expense: { id: updated.id, roomId: updated.room_id, title: updated.title, amount: Number(updated.total_amount), date: updated.expense_date || updated.created_at, mine: updated.paid_by === user.id } });
  }

  // Group Chat Messages routes
  if (method === "GET" && path === "/api/messages") {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database unavailable.");
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required.");
    const roomId = (url.searchParams.get("roomId") || "").trim();
    if (!roomId) return apiError(400, "MISSING_ROOM_ID", "roomId is required.");
    if (!(await getRoomAccess(cfg, user.id, roomId)).allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");

    const msgRes = await sbRest<Array<{ id: string; room_id: string; sender_id: string | null; sender_name: string; text: string; type: string; created_at: string }>>(
      cfg,
      `messages?select=id,room_id,sender_id,sender_name,text,type,created_at&room_id=eq.${encodeURIComponent(roomId)}&order=created_at.asc&limit=100`
    );
    if (!msgRes.ok) return apiError(503, "DB_UNAVAILABLE", "Could not load group messages.");
    return json({
      success: true,
      messages: (msgRes.data ?? []).map((m) => ({
        id: m.id,
        roomId: m.room_id,
        senderId: m.sender_id,
        senderName: m.sender_name || "Member",
        text: m.text,
        type: m.type || "chat",
        createdAt: m.created_at,
        mine: m.sender_id === user.id,
      })),
    });
  }

  if (method === "POST" && path === "/api/messages") {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database unavailable.");
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required.");
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const roomId = typeof body.roomId === "string" ? body.roomId.trim() : "";
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!roomId) return apiError(400, "MISSING_ROOM_ID", "roomId is required.");
    if (!text || text.length > 1000) return apiError(400, "INVALID_MESSAGE", "Enter a message between 1 and 1,000 characters.");
    if (!(await getRoomAccess(cfg, user.id, roomId)).allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");

    const ins = await sbRest<Array<{ id: string; room_id: string; sender_id: string | null; sender_name: string; text: string; type: string; created_at: string }>>(
      cfg,
      "messages?select=id,room_id,sender_id,sender_name,text,type,created_at",
      {
        method: "POST",
        prefer: "return=representation",
        body: { room_id: roomId, sender_id: user.id, sender_name: user.name, text, type: "chat", metadata: {} },
      }
    );
    const created = ins.ok ? ins.data?.[0] : null;
    if (!created) return apiError(500, "MESSAGE_CREATE_FAILED", "Could not send message.");
    return json({
      success: true,
      message: {
        id: created.id,
        roomId: created.room_id,
        senderId: created.sender_id,
        senderName: created.sender_name || user.name,
        text: created.text,
        type: created.type || "chat",
        createdAt: created.created_at,
        mine: true,
      },
    }, 201);
  }

  const msgDelMatch = method === "DELETE" ? path.match(/^\/api\/messages\/([^/]+)$/) : null;
  if (msgDelMatch) {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database unavailable.");
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required.");
    const msgId = decodeURIComponent(msgDelMatch[1]);
    const existingRes = await sbRest<Array<{ id: string; room_id: string; sender_id: string | null }>>(
      cfg,
      `messages?select=id,room_id,sender_id&id=eq.${encodeURIComponent(msgId)}&limit=1`
    );
    const existing = existingRes.ok ? existingRes.data?.[0] : null;
    if (!existing) return apiError(404, "MESSAGE_NOT_FOUND", "Message not found.");
    const access = await getRoomAccess(cfg, user.id, existing.room_id);
    if (!access.allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");
    if (existing.sender_id !== user.id && access.role !== "owner" && access.role !== "treasurer") {
      return apiError(403, "FORBIDDEN", "You can only delete your own messages.");
    }
    const del = await sbRest(cfg, `messages?id=eq.${encodeURIComponent(msgId)}`, { method: "DELETE" });
    if (!del.ok) return apiError(500, "MESSAGE_DELETE_FAILED", "Could not delete message.");
    return json({ success: true, deletedId: msgId });
  }

  // PATCH /api/rooms/:roomId/payment-instructions
  const instrMatch = path.match(/^\/api\/rooms\/([^/]+)\/payment-instructions$/);
  if (method === "PATCH" && instrMatch) {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database unavailable.");
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required.");
    const roomId = decodeURIComponent(instrMatch[1]);
    const access = await getRoomAccess(cfg, user.id, roomId);
    if (!access.allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");
    if (access.role !== "owner" && access.role !== "treasurer") {
      return apiError(403, "FORBIDDEN_TREASURER_ONLY", "Only a group Treasurer or Owner can edit payment instructions.");
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const instructions = normalizePaymentInstructions(body.instructions ?? body);
    const upd = await sbRest<Array<{ id: string; payment_instructions?: unknown }>>(
      cfg,
      `rooms?id=eq.${encodeURIComponent(roomId)}&select=id,payment_instructions`,
      { method: "PATCH", prefer: "return=representation", body: { payment_instructions: instructions, updated_at: new Date().toISOString() } }
    );
    if (!upd.ok || !upd.data?.[0]) return apiError(500, "INSTRUCTIONS_UPDATE_FAILED", "Could not save payment instructions.");
    return json({ success: true, roomId, instructions: normalizePaymentInstructions(upd.data[0].payment_instructions) });
  }

  // Payments & PayMongo Gateway routes
  const paymongoCfg = getPayMongoConfig({
    PAYMONGO_SECRET_KEY: env.PAYMONGO_SECRET_KEY,
    PAYMONGO_PUBLIC_KEY: env.PAYMONGO_PUBLIC_KEY,
    PAYMONGO_WEBHOOK_SECRET: env.PAYMONGO_WEBHOOK_SECRET,
    PAYMONGO_BASE_URL: env.PAYMONGO_BASE_URL,
    PAYMONGO_ENABLED_METHODS: env.PAYMONGO_ENABLED_METHODS,
  });

  if (method === "POST" && path === "/api/payments/webhooks/paymongo") {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database unavailable.");
    const rawBody = await request.text();
    let parsedJson: unknown;
    try { parsedJson = JSON.parse(rawBody); } catch { return apiError(400, "INVALID_JSON", "Invalid JSON."); }
    const event = parsePayMongoWebhookEvent(parsedJson);
    if (!event) return apiError(400, "INVALID_WEBHOOK_PAYLOAD", "Malformed PayMongo webhook event.");
    const sigCheck = verifyPayMongoWebhookSignature({
      rawBody,
      signatureHeader: request.headers.get("paymongo-signature") || request.headers.get("Paymongo-Signature"),
      webhookSecret: paymongoCfg.webhookSecret,
      livemode: event.livemode,
    });
    if (!sigCheck.valid) return apiError(400, "INVALID_WEBHOOK_SIGNATURE", `Webhook signature failed (${sigCheck.reason}).`);

    const dup = await sbRest<Array<{ event_id: string }>>(cfg, `payment_webhook_events?select=event_id&event_id=eq.${encodeURIComponent(event.eventId)}&limit=1`);
    if (dup.ok && dup.data?.length) return json({ received: true, duplicate: true, eventId: event.eventId });

    let existing: Record<string, unknown> | null = null;
    if (event.sessionId) {
      const r = await sbRest<Array<Record<string, unknown>>>(cfg, `payments?select=id,room_id,user_id,amount,status,payment_method,payer_name&gateway_session_id=eq.${encodeURIComponent(event.sessionId)}&limit=1`);
      if (r.ok && r.data?.[0]) existing = r.data[0];
    }
    if (!existing && event.paymentIdFromMetadata) {
      const r = await sbRest<Array<Record<string, unknown>>>(cfg, `payments?select=id,room_id,user_id,amount,status,payment_method,payer_name&id=eq.${encodeURIComponent(event.paymentIdFromMetadata)}&limit=1`);
      if (r.ok && r.data?.[0]) existing = r.data[0];
    }
    if (!existing) {
      await sbRest(cfg, "payment_webhook_events", { method: "POST", body: { event_id: event.eventId, provider: "paymongo", event_type: event.eventType, payment_id: null, livemode: event.livemode, payload_summary: { ignored: true } } }).catch(() => {});
      return json({ received: true, matched: false });
    }

    const payId = String(existing.id);
    const amt = Number(existing.amount);
    if (event.mappedStatus === "paid") {
      const expectedCents = Math.round(amt * 100);
      if (event.paidAmountCents === null || event.paidAmountCents !== expectedCents) {
        return apiError(400, "AMOUNT_MISMATCH", "Webhook payment amount does not match recorded repayment amount.");
      }
    }

    const rec = await sbRest(cfg, "payment_webhook_events", {
      method: "POST",
      body: { event_id: event.eventId, provider: "paymongo", event_type: event.eventType, payment_id: payId, livemode: event.livemode, payload_summary: { mappedStatus: event.mappedStatus, paidAmountCents: event.paidAmountCents } },
    });
    if (!rec.ok) return json({ received: true, duplicate: true, eventId: event.eventId });

    const curStatus = String(existing.status || "pending");
    const alreadySettled = curStatus === "paid" || curStatus === "verified";
    if (event.mappedStatus && event.mappedStatus !== curStatus && (!alreadySettled || event.mappedStatus === "refunded")) {
      const now = new Date().toISOString();
      await sbRest(cfg, `payments?id=eq.${encodeURIComponent(payId)}`, {
        method: "PATCH",
        body: {
          status: event.mappedStatus,
          ...(event.gatewayPaymentId ? { gateway_payment_id: event.gatewayPaymentId } : {}),
          ...(event.mappedStatus === "paid" ? { verified_at: now } : {}),
          updated_at: now,
        },
      });
      await sbRest(cfg, "payment_status_history", {
        method: "POST",
        body: { payment_id: payId, from_status: curStatus, to_status: event.mappedStatus, source: "paymongo_webhook", note: `PayMongo ${event.eventType}` },
      }).catch(() => {});
      if (event.mappedStatus === "paid" || event.mappedStatus === "failed" || event.mappedStatus === "expired") {
        const who = String(existing.payer_name || "Member");
        const modeTag = event.livemode ? "" : " [Sandbox]";
        const verb = event.mappedStatus === "paid" ? "was confirmed" : event.mappedStatus === "failed" ? "failed" : "expired";
        await sbRest(cfg, "messages", {
          method: "POST",
          body: { room_id: String(existing.room_id), sender_id: existing.user_id || null, sender_name: "AmbagUp Payments", text: `${who}'s ₱${amt.toFixed(2)} ${existing.payment_method || "PayMongo"} payment ${verb}${modeTag}.`, type: "payment", metadata: {} },
        }).catch(() => {});
      }
    }
    return json({ received: true, eventId: event.eventId, status: event.mappedStatus });
  }

  if (method === "GET" && path === "/api/payments/obligations") {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database unavailable.");
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required.");
    const roomId = (url.searchParams.get("roomId") || "").trim();
    if (!roomId) return apiError(400, "MISSING_ROOM_ID", "roomId is required.");
    if (!(await getRoomAccess(cfg, user.id, roomId)).allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");

    const [expRes, payRes] = await Promise.all([
      sbRest<Array<{ id: string; room_id: string; title: string; paid_by: string | null; total_amount: number; splits: Record<string, number> | null; expense_date: string | null; created_at: string }>>(
        cfg,
        `expenses?select=id,room_id,title,paid_by,total_amount,splits,expense_date,created_at&room_id=eq.${encodeURIComponent(roomId)}&order=created_at.desc`
      ),
      sbRest<Array<{ id: string; expense_id: string | null; user_id: string | null; recipient_user_id: string | null; amount: number; status: string }>>(
        cfg,
        `payments?select=id,expense_id,user_id,recipient_user_id,amount,status&room_id=eq.${encodeURIComponent(roomId)}`
      ),
    ]);
    const exps = expRes.ok && expRes.data ? expRes.data : [];
    const pays = payRes.ok && payRes.data ? payRes.data : [];
    const recIds = Array.from(new Set([user.id, ...exps.map((e) => e.paid_by).filter((v): v is string => Boolean(v))]));
    const profMap = new Map<string, { name: string; qr: string | null; acc: string | null; num: string | null }>();
    if (recIds.length > 0) {
      const inF = `in.(${recIds.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})`;
      const uRes = await sbRest<Array<{ id: string; name: string; gcash_qr_url: string | null; gcash_account_name: string | null; gcash_number: string | null }>>(
        cfg,
        `users?select=id,name,gcash_qr_url,gcash_account_name,gcash_number&id=${encodeURIComponent(inF)}`
      );
      if (uRes.ok && uRes.data) {
        for (const u of uRes.data) {
          profMap.set(u.id, { name: u.name, qr: u.gcash_qr_url ?? null, acc: u.gcash_account_name ?? null, num: u.gcash_number ?? null });
        }
      }
    }

    const obligations = [];
    for (const exp of exps) {
      if (!exp.paid_by || exp.paid_by === user.id || !exp.splits || typeof exp.splits !== "object") continue;
      const rawShare = exp.splits[user.id];
      if (typeof rawShare !== "number" || !Number.isFinite(rawShare) || rawShare <= 0) continue;
      const shareCents = Math.round((rawShare + Number.EPSILON) * 100);
      let paidCents = 0;
      let pendingCents = 0;
      for (const p of pays) {
        if (p.expense_id !== exp.id || p.user_id !== user.id) continue;
        const c = Math.round((Number(p.amount) + Number.EPSILON) * 100);
        if (p.status === "verified" || p.status === "paid") paidCents += c;
        else if (p.status === "pending" || p.status === "pending_verification" || p.status === "processing") pendingCents += c;
      }
      const remCents = Math.max(0, shareCents - paidCents);
      const availCents = Math.max(0, remCents - pendingCents);
      const st = remCents === 0 ? "settled" : paidCents > 0 ? "partial" : pendingCents > 0 ? "pending" : "unpaid";
      const rp = profMap.get(exp.paid_by);
      obligations.push({
        expenseId: exp.id,
        expenseTitle: exp.title,
        expenseDate: exp.expense_date || exp.created_at,
        totalExpenseAmount: Number(exp.total_amount),
        shareAmount: shareCents / 100,
        paidAmount: paidCents / 100,
        pendingAmount: pendingCents / 100,
        remainingAmount: remCents / 100,
        availableToSubmitAmount: availCents / 100,
        status: st,
        recipient: {
          userId: exp.paid_by,
          name: rp?.name || "Group Member",
          gcashQrUrl: rp?.qr ?? null,
          gcashAccountName: rp?.acc ?? null,
          gcashNumber: rp?.num ?? null,
          hasGcashQr: Boolean(rp?.qr),
        },
      });
    }
    const incomingPendingCount = pays.filter((p) => isPendingVerificationStatus(p.status) && p.recipient_user_id === user.id && p.user_id !== user.id).length;
    return json({ success: true, obligations, incomingPendingCount, myGcashRegistered: Boolean(profMap.get(user.id)?.qr) });
  }

  if (method === "POST" && path === "/api/payments/p2p") {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database unavailable.");
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required.");
    const ra = checkRate(`p2p:${user.id}`, 25);
    if (ra !== null) return json({ success: false, error: { code: "RATE_LIMIT_EXCEEDED", message: "Too many payment submissions." } }, 429, { "Retry-After": String(ra) });
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const roomId = typeof body.roomId === "string" ? body.roomId.trim() : "";
    const expenseId = typeof body.expenseId === "string" ? body.expenseId.trim() : "";
    const amt = typeof body.amount === "number" ? body.amount : Number(body.amount);
    const ref = typeof body.referenceNumber === "string" ? body.referenceNumber.trim().slice(0, 120) : "";
    if (!roomId) return apiError(400, "MISSING_ROOM_ID", "roomId is required.");
    if (!expenseId) return apiError(400, "MISSING_EXPENSE_ID", "Please select the expense you are paying.");
    if (!Number.isFinite(amt) || amt <= 0 || amt > 1_000_000) return apiError(400, "INVALID_AMOUNT", "Amount must be greater than ₱0.00.");
    if (!ref || !/^[A-Za-z0-9\-_.\s/#]{3,120}$/.test(ref)) return apiError(400, "REFERENCE_REQUIRED", "A valid GCash transaction reference number (3–120 characters) is required.");
    const proofCheck = validateProofAttachment(body.proofUrl);
    if (!proofCheck.valid || !proofCheck.value) return apiError(400, "PROOF_REQUIRED", proofCheck.valid ? "Transaction proof screenshot is required." : proofCheck.error);
    if (!(await getRoomAccess(cfg, user.id, roomId)).allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");

    const expRes = await sbRest<Array<{ id: string; room_id: string; title: string; paid_by: string | null; total_amount: number; splits: Record<string, number> | null }>>(
      cfg,
      `expenses?select=id,room_id,title,paid_by,total_amount,splits&id=eq.${encodeURIComponent(expenseId)}&limit=1`
    );
    const exp = expRes.ok ? expRes.data?.[0] : null;
    if (!exp || exp.room_id !== roomId) return apiError(404, "EXPENSE_NOT_FOUND", "Expense not found in this group.");
    if (!exp.paid_by) return apiError(400, "MISSING_RECIPIENT", "Expense has no recorded recipient.");
    if (exp.paid_by === user.id) return apiError(400, "CANNOT_PAY_OWN_EXPENSE", "You paid this expense yourself.");
    const rawShare = exp.splits?.[user.id];
    if (typeof rawShare !== "number" || rawShare <= 0) return apiError(400, "NO_SHARE_OWED", "You do not owe a share on this expense.");

    const payRes = await sbRest<Array<{ id: string; expense_id: string | null; user_id: string | null; amount: number; status: string; reference_number: string | null }>>(
      cfg,
      `payments?select=id,expense_id,user_id,amount,status,reference_number&room_id=eq.${encodeURIComponent(roomId)}`
    );
    const roomPays = payRes.ok && payRes.data ? payRes.data : [];
    const shareCents = Math.round((rawShare + Number.EPSILON) * 100);
    let paidCents = 0;
    let pendingCents = 0;
    for (const p of roomPays) {
      if (p.expense_id !== expenseId || p.user_id !== user.id) continue;
      const c = Math.round((Number(p.amount) + Number.EPSILON) * 100);
      if (p.status === "verified" || p.status === "paid") paidCents += c;
      else if (p.status === "pending" || p.status === "pending_verification" || p.status === "processing") pendingCents += c;
    }
    const remCents = Math.max(0, shareCents - paidCents);
    const availCents = Math.max(0, remCents - pendingCents);
    const submitCents = Math.round((amt + Number.EPSILON) * 100);
    if (remCents === 0) return apiError(409, "ALREADY_SETTLED", "Your share for this expense is already settled.");
    if (submitCents > availCents) return apiError(400, "AMOUNT_EXCEEDS_REMAINING_BALANCE", `Amount exceeds available remaining balance (₱${(availCents / 100).toFixed(2)}).`);

    const dupRef = roomPays.some((p) => p.reference_number?.toLowerCase() === ref.toLowerCase() && ["pending", "pending_verification", "processing", "verified", "paid"].includes(p.status));
    if (dupRef) return apiError(409, "DUPLICATE_REFERENCE_NUMBER", "This transaction reference number has already been submitted in this group.");

    const recUser = await findUserById(cfg, exp.paid_by);
    const recipientName = recUser?.name || "Recipient";
    const now = new Date().toISOString();
    const ins = await sbRest<Array<Record<string, unknown>>>(
      cfg,
      "payments?select=id,room_id,expense_id,user_id,recipient_user_id,amount,proof_url,reference_number,payment_method,status,created_at",
      {
        method: "POST",
        prefer: "return=representation",
        body: {
          room_id: roomId,
          expense_id: expenseId,
          user_id: user.id,
          recipient_user_id: exp.paid_by,
          amount: submitCents / 100,
          proof_url: proofCheck.value,
          reference_number: ref,
          payment_method: "p2p_gcash_qr",
          payment_channel: "manual",
          payer_name: user.name,
          recipient_name: recipientName,
          transaction_date: typeof body.transactionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.transactionDate.trim()) ? body.transactionDate.trim() : now.slice(0, 10),
          proof_hash: sha256Hex(proofCheck.value),
          extracted_metadata: { p2p: true, isPartial: submitCents < remCents, expenseTitle: exp.title },
          status: "pending_verification",
          updated_at: now,
        },
      }
    );
    const created = ins.ok ? ins.data?.[0] : null;
    if (!created) return apiError(500, "PAYMENT_CREATE_FAILED", "Could not submit P2P payment.");
    await sbRest(cfg, "payment_status_history", {
      method: "POST",
      body: { payment_id: String(created.id), from_status: null, to_status: "pending_verification", actor_id: user.id, source: "member", note: `P2P GCash QR payment sent to ${recipientName} (Ref: ${ref}).` },
    }).catch(() => {});
    await sbRest(cfg, "messages", {
      method: "POST",
      body: { room_id: roomId, sender_id: user.id, sender_name: user.name, text: `${user.name} sent a ₱${(submitCents / 100).toFixed(2)} ${submitCents < remCents ? "partial " : ""}GCash QR payment to ${recipientName} for "${exp.title}" (Ref: ${ref}). Awaiting ${recipientName}'s verification.`, type: "payment", metadata: {} },
    }).catch(() => {});
    return json({ success: true, payment: { id: created.id, roomId, expenseId, userId: user.id, recipientUserId: exp.paid_by, recipientName, amount: submitCents / 100, referenceNumber: ref, proofUrl: created.proof_url, paymentMethod: "p2p_gcash_qr", status: "pending_verification", statusLabel: toStatusLabel("pending_verification") } }, 201);
  }

  if (method === "GET" && path === "/api/payments/methods") {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database unavailable.");
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required.");
    const roomId = (url.searchParams.get("roomId") || "").trim();
    if (!roomId) return apiError(400, "MISSING_ROOM_ID", "roomId is required.");
    const access = await getRoomAccess(cfg, user.id, roomId);
    if (!access.allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");
    const rRes = await sbRest<Array<{ id: string; name: string; payment_instructions?: unknown }>>(
      cfg,
      `rooms?select=id,name,payment_instructions&id=eq.${encodeURIComponent(roomId)}&limit=1`
    );
    const room = rRes.ok ? rRes.data?.[0] : null;
    return json({
      success: true,
      ...getAvailablePaymentMethods(paymongoCfg),
      roomName: room?.name ?? null,
      instructions: normalizePaymentInstructions(room?.payment_instructions),
      canEditInstructions: access.role === "owner" || access.role === "treasurer",
    });
  }

  if (method === "POST" && path === "/api/payments/checkout") {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database unavailable.");
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required.");
    const ra = checkRate(`pay:${user.id}`, 25);
    if (ra !== null) return json({ success: false, error: { code: "RATE_LIMIT_EXCEEDED", message: "Too many payment attempts." } }, 429, { "Retry-After": String(ra) });
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const roomId = typeof body.roomId === "string" ? body.roomId.trim() : "";
    const methodRaw = typeof body.paymentMethod === "string" ? body.paymentMethod.trim().toLowerCase() : "";
    const amt = typeof body.amount === "number" ? body.amount : Number(body.amount);
    const expenseId = typeof body.expenseId === "string" && body.expenseId.trim() ? body.expenseId.trim() : null;
    const idempotencyKey = typeof body.idempotencyKey === "string" && body.idempotencyKey.trim() ? body.idempotencyKey.trim().slice(0, 120) : null;
    if (!roomId) return apiError(400, "MISSING_ROOM_ID", "roomId is required.");
    if (!isDigitalMethod(methodRaw)) return apiError(400, "INVALID_PAYMENT_METHOD", "Unsupported digital payment method.");
    if (!Number.isFinite(amt) || amt < 1 || amt > 500_000) return apiError(400, "INVALID_AMOUNT", "Amount must be between ₱1.00 and ₱500,000.00.");
    if (!(await getRoomAccess(cfg, user.id, roomId)).allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");
    if (!paymongoCfg.configured || !paymongoCfg.mode) return apiError(503, "PAYMONGO_NOT_CONFIGURED", "PayMongo digital checkout is not configured yet.");

    const rounded = Math.round((amt + Number.EPSILON) * 100) / 100;
    if (idempotencyKey) {
      const existingRes = await sbRest<Array<Record<string, unknown>>>(
        cfg,
        `payments?select=id,room_id,expense_id,user_id,amount,reference_number,payment_method,payment_channel,gateway_provider,gateway_session_id,gateway_checkout_url,gateway_mode,status,expires_at,created_at&room_id=eq.${encodeURIComponent(roomId)}&user_id=eq.${encodeURIComponent(user.id)}&idempotency_key=eq.${encodeURIComponent(idempotencyKey)}&limit=1`
      );
      if (existingRes.ok && existingRes.data?.[0]) {
        const ex = existingRes.data[0];
        return json({ success: true, duplicate: true, checkoutUrl: ex.gateway_checkout_url ?? null, gatewayMode: ex.gateway_mode ?? paymongoCfg.mode, payment: { id: ex.id, roomId, amount: Number(ex.amount), status: ex.status, statusLabel: toStatusLabel(String(ex.status)), referenceNumber: ex.reference_number, paymentMethod: ex.payment_method, paymentChannel: "paymongo", gatewayMode: ex.gateway_mode, gatewayCheckoutUrl: ex.gateway_checkout_url } });
      }
    }

    let expenseTitle: string | null = null;
    if (expenseId) {
      const expRes = await sbRest<Array<{ id: string; room_id: string; title: string; paid_by: string | null; total_amount: number; splits: Record<string, number> | null }>>(
        cfg,
        `expenses?select=id,room_id,title,paid_by,total_amount,splits&id=eq.${encodeURIComponent(expenseId)}&limit=1`
      );
      const exp = expRes.ok ? expRes.data?.[0] : null;
      if (!exp || exp.room_id !== roomId) return apiError(404, "EXPENSE_NOT_FOUND", "Expense not found in this group.");
      if (exp.paid_by === user.id) return apiError(400, "CANNOT_PAY_OWN_EXPENSE", "You already paid this expense.");
      const share = exp.splits?.[user.id];
      const maxAllowed = typeof share === "number" && share > 0 ? share : Number(exp.total_amount);
      if (rounded > Math.round((maxAllowed + Number.EPSILON) * 100) / 100) {
        return apiError(400, "AMOUNT_EXCEEDS_DUE", `Amount exceeds your share (₱${maxAllowed.toFixed(2)}).`);
      }
      expenseTitle = exp.title;
    }

    const allowedOrigins = [frontendOrigin, ...(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean)];
    let targetOrigin = frontendOrigin;
    if (typeof body.returnOrigin === "string" && body.returnOrigin.trim()) {
      try {
        const parsedOrigin = new URL(body.returnOrigin.trim()).origin;
        if (!allowedOrigins.includes(parsedOrigin)) return apiError(400, "INVALID_REDIRECT_ORIGIN", "Return origin not allowed.");
        targetOrigin = parsedOrigin;
      } catch {
        return apiError(400, "INVALID_REDIRECT_ORIGIN", "Return origin not allowed.");
      }
    }

    const roomRes = await sbRest<Array<{ name: string }>>(cfg, `rooms?select=name&id=eq.${encodeURIComponent(roomId)}&limit=1`);
    const roomName = roomRes.ok && roomRes.data?.[0]?.name ? roomRes.data[0].name : "AmbagUp Group";
    const paymentId = crypto.randomUUID();
    const referenceNumber = `AMB-${Date.now().toString(36).toUpperCase()}-${paymentId.slice(0, 6).toUpperCase()}`;

    try {
      const session = await createPayMongoCheckoutSession(
        {
          paymentId,
          roomId,
          roomName,
          userId: user.id,
          userName: user.name,
          userEmail: user.email,
          expenseId,
          expenseTitle,
          amountCents: Math.round(rounded * 100),
          method: methodRaw,
          referenceNumber,
          successUrl: `${targetOrigin}/dashboard?payment_id=${encodeURIComponent(paymentId)}&room_id=${encodeURIComponent(roomId)}&gateway_return=success`,
          cancelUrl: `${targetOrigin}/dashboard?payment_id=${encodeURIComponent(paymentId)}&room_id=${encodeURIComponent(roomId)}&gateway_return=cancelled`,
          idempotencyKey: idempotencyKey ?? undefined,
        },
        paymongoCfg
      );
      const now = new Date().toISOString();
      const ins = await sbRest<Array<Record<string, unknown>>>(cfg, "payments?select=id,room_id,amount,reference_number,payment_method,status,gateway_mode,gateway_checkout_url,expires_at,created_at", {
        method: "POST",
        prefer: "return=representation",
        body: {
          id: paymentId,
          room_id: roomId,
          expense_id: expenseId,
          user_id: user.id,
          amount: rounded,
          reference_number: referenceNumber,
          payment_method: methodRaw,
          payment_channel: "paymongo",
          gateway_provider: "paymongo",
          gateway_session_id: session.sessionId,
          gateway_checkout_url: session.checkoutUrl,
          gateway_mode: session.mode,
          idempotency_key: idempotencyKey,
          expires_at: session.expiresAt,
          payer_name: user.name,
          status: "pending",
          extracted_metadata: {},
          updated_at: now,
        },
      });
      if (!ins.ok || !ins.data?.[0]) return apiError(500, "PAYMENT_CREATE_FAILED", "Could not save payment session.");
      await sbRest(cfg, "payment_status_history", {
        method: "POST",
        body: { payment_id: paymentId, from_status: null, to_status: "pending", actor_id: user.id, source: "member", note: `Created PayMongo (${session.mode}) ${methodRaw} checkout.` },
      }).catch(() => {});
      return json({ success: true, checkoutUrl: session.checkoutUrl, gatewayMode: session.mode, payment: { id: paymentId, roomId, expenseId, amount: rounded, referenceNumber, paymentMethod: methodRaw, paymentChannel: "paymongo", gatewayMode: session.mode, gatewayCheckoutUrl: session.checkoutUrl, status: "pending", statusLabel: "Pending", expiresAt: session.expiresAt } }, 201);
    } catch (e: unknown) {
      if (e instanceof PayMongoError) return apiError(e.status, e.code, e.message);
      return apiError(500, "CHECKOUT_CREATE_FAILED", "Could not start digital checkout.");
    }
  }

  const payStatusMatch = path.match(/^\/api\/payments\/([^/]+)\/status$/);
  if (method === "GET" && payStatusMatch) {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database unavailable.");
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required.");
    const paymentId = decodeURIComponent(payStatusMatch[1]);
    const pRes = await sbRest<Array<Record<string, unknown>>>(cfg, `payments?select=id,room_id,expense_id,user_id,amount,reference_number,payment_method,payment_channel,gateway_session_id,gateway_payment_id,gateway_checkout_url,gateway_mode,status,expires_at,created_at&id=eq.${encodeURIComponent(paymentId)}&limit=1`);
    let row = pRes.ok ? pRes.data?.[0] : null;
    if (!row) return apiError(404, "PAYMENT_NOT_FOUND", "Payment not found.");
    if (!(await getRoomAccess(cfg, user.id, String(row.room_id))).allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");

    let status = String(row.status || "pending");
    if (row.payment_channel === "paymongo" && (status === "pending" || status === "processing") && row.gateway_session_id && paymongoCfg.configured) {
      const snap = await fetchPayMongoCheckoutSession(String(row.gateway_session_id), paymongoCfg);
      if (snap && snap.status !== status) {
        const expectedCents = Math.round(Number(row.amount) * 100);
        if (snap.status !== "paid" || snap.paidAmountCents === expectedCents) {
          const now = new Date().toISOString();
          await sbRest(cfg, `payments?id=eq.${encodeURIComponent(paymentId)}`, {
            method: "PATCH",
            body: { status: snap.status, ...(snap.gatewayPaymentId ? { gateway_payment_id: snap.gatewayPaymentId } : {}), ...(snap.status === "paid" ? { verified_at: now } : {}), updated_at: now },
          });
          status = snap.status;
        }
      }
    }
    return json({ success: true, payment: { id: row.id, roomId: row.room_id, expenseId: row.expense_id ?? null, amount: Number(row.amount), referenceNumber: row.reference_number ?? null, paymentMethod: row.payment_method ?? null, paymentChannel: row.payment_channel ?? "manual", gatewayMode: row.gateway_mode ?? null, gatewayCheckoutUrl: row.gateway_checkout_url ?? null, status, statusLabel: toStatusLabel(status), expiresAt: row.expires_at ?? null, createdAt: row.created_at } });
  }

  if (method === "GET" && path === "/api/payments") {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database unavailable.");
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required.");
    const roomId = (url.searchParams.get("roomId") || "").trim();
    if (!roomId) return apiError(400, "MISSING_ROOM_ID", "roomId is required.");
    const access = await getRoomAccess(cfg, user.id, roomId);
    if (!access.allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");

    const pRes = await sbRest<Array<Record<string, unknown>>>(
      cfg,
      `payments?select=id,has_proof,room_id,expense_id,user_id,recipient_user_id,amount,proof_url,reference_number,payment_method,payment_channel,gateway_provider,gateway_session_id,gateway_payment_id,gateway_checkout_url,gateway_mode,payer_name,recipient_name,transaction_date,transaction_time,status,verified_by,verified_at,rejection_reason,expires_at,created_at&room_id=eq.${encodeURIComponent(roomId)}&order=created_at.desc`
    );
    const rows = pRes.ok && pRes.data ? pRes.data : [];
    const uids = Array.from(new Set(rows.flatMap((r) => [r.user_id, r.recipient_user_id, r.verified_by]).filter((v): v is string => typeof v === "string")));
    let names = new Map<string, string>();
    if (uids.length > 0) {
      const inF = `in.(${uids.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})`;
      const uRes = await sbRest<Array<{ id: string; name: string }>>(cfg, `users?select=id,name&id=${encodeURIComponent(inF)}`);
      if (uRes.ok && uRes.data) names = new Map(uRes.data.map((u) => [u.id, u.name]));
    }
    const isTreas = access.role === "treasurer" || access.role === "owner";
    const mappedPayments = rows.map((r) => {
      const recipientUserId = r.recipient_user_id ? String(r.recipient_user_id) : null;
      const st = String(r.status);
      const canVerify =
        isPendingVerificationStatus(st) &&
        r.payment_channel !== "paymongo" &&
        String(r.user_id || "") !== user.id &&
        (recipientUserId ? recipientUserId === user.id : isTreas);
      return paymentView(
        {
          hasProof: Boolean(r.has_proof || r.proof_url),
          id: String(r.id),
          roomId: String(r.room_id),
          expenseId: r.expense_id ? String(r.expense_id) : null,
          userId: r.user_id ? String(r.user_id) : null,
          recipientUserId,
          submittedByName:
            (typeof r.user_id === "string" && names.get(r.user_id)) ||
            String(r.payer_name || "Member"),
          amount: Number(r.amount),
          proofUrl: (r.proof_url as string) ?? null,
          referenceNumber: (r.reference_number as string) ?? null,
          paymentMethod: (r.payment_method as string) ?? null,
          paymentChannel: r.payment_channel === "paymongo" ? "paymongo" : "manual",
          gatewayProvider: (r.gateway_provider as string) ?? null,
          gatewaySessionId: (r.gateway_session_id as string) ?? null,
          gatewayPaymentId: (r.gateway_payment_id as string) ?? null,
          gatewayCheckoutUrl: (r.gateway_checkout_url as string) ?? null,
          gatewayMode: (r.gateway_mode as string) ?? null,
          payerName: (r.payer_name as string) ?? null,
          recipientName:
            (recipientUserId && names.get(recipientUserId)) ||
            ((r.recipient_name as string) ?? null),
          transactionDate: (r.transaction_date as string) ?? null,
          transactionTime: (r.transaction_time as string) ?? null,
          status: st,
          statusLabel: toStatusLabel(st),
          verifiedBy: (r.verified_by as string) ?? null,
          verifiedByName:
            typeof r.verified_by === "string" ? names.get(r.verified_by) || "Recipient" : null,
          verifiedAt: (r.verified_at as string) ?? null,
          rejectionReason: (r.rejection_reason as string) ?? null,
          expiresAt: (r.expires_at as string) ?? null,
          createdAt: String(r.created_at),
          canVerify,
        },
        user.id,
        access.role
      );
    });
    return json({
      success: true,
      payments: mappedPayments,
      permissions: {
        currentUserId: user.id,
        role: access.role ?? "member",
        canReviewRepayments: isTreas,
        incomingPendingCount: mappedPayments.filter((p) => p.canVerify).length,
      },
    });
  }

  if (method === "POST" && path === "/api/payments") {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database unavailable.");
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required.");
    if(checkRate("proof:"+user.id,40,60000)!==null)return apiError(429,"RATE_LIMIT_EXCEEDED","Wait before submitting again.");
    const body=await boundedJson(request);
    if(body===undefined)return apiError(413,"TOO_LARGE","Upload a smaller image.");
    if(!body)return apiError(400,"INVALID_PAYMENT","Check payment details.");
    const metadata=proofMetadata(body.proofImage);
    if(!metadata)return apiError(400,"INVALID_PROOF","Use a smaller payment screenshot.");
    const roomId = typeof body.roomId === "string" ? body.roomId.trim() : "";
    const amt = typeof body.amount === "number" ? body.amount : Number(body.amount);
    if (!roomId) return apiError(400, "MISSING_ROOM_ID", "roomId is required.");
    if (!Number.isFinite(amt) || amt <= 0) return apiError(400, "INVALID_AMOUNT", "Amount must be > 0.");
    if (!(await getRoomAccess(cfg, user.id, roomId)).allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");

    const proofCheck = validateProofAttachment(body.proofUrl);
    if (!proofCheck.valid) return apiError(400, "INVALID_PROOF_ATTACHMENT", proofCheck.error);

    const rounded = Math.round((amt + Number.EPSILON) * 100) / 100;
    const expenseId = typeof body.expenseId === "string" ? body.expenseId.trim() : null;
    if (!await canRepay(cfg, roomId, expenseId, user.id, rounded)) {
      return apiError(400, "INVALID_SHARE", "Select an expense and enter an amount within your outstanding share.");
    }
    const ref = typeof body.referenceNumber === "string" && body.referenceNumber.trim() ? body.referenceNumber.trim().slice(0, 120) : null;
    if (ref && !/^[A-Za-z0-9\-_.\s/#]{3,120}$/.test(ref)) {
      return apiError(400, "INVALID_REFERENCE_NUMBER", "Transaction reference number must be 3–120 valid characters.");
    }
    const proofHash =
      proofFingerprint(metadata.privateImage) ||
      (typeof body.proofHash === "string" && body.proofHash.trim()
        ? body.proofHash.trim().slice(0, 64)
        : proofCheck.value
          ? sha256Hex(proofCheck.value)
          : null);
    let possibleDuplicate = false;
    if (ref) {
      const d = await sbRest<Array<{ id: string }>>(cfg, `payments?select=id&room_id=eq.${encodeURIComponent(roomId)}&user_id=eq.${encodeURIComponent(user.id)}&reference_number=eq.${encodeURIComponent(ref)}&limit=1`);
      if (d.ok && d.data?.length) possibleDuplicate = true;
    }

    const baseMeta = body.extractedMetadata && typeof body.extractedMetadata === "object" && !Array.isArray(body.extractedMetadata) ? (body.extractedMetadata as Record<string, unknown>) : {};
    const ins = await sbRest<Array<Record<string, unknown>>>(cfg, "payments?select=id,room_id,expense_id,amount,proof_url,reference_number,payment_method,payment_channel,status,created_at", {
      method: "POST",
      prefer: "return=representation",
      body: {
        room_id: roomId,
        expense_id: expenseId,
        user_id: user.id,
        amount: rounded,
        proof_url: proofCheck.value,
        reference_number: ref,
        payment_method: typeof body.paymentMethod === "string" ? body.paymentMethod.trim().slice(0, 60) : null,
        payment_channel: "manual",
        payer_name: typeof body.payerName === "string" && body.payerName.trim() ? body.payerName.trim().slice(0, 120) : user.name,
        recipient_name: typeof body.recipientName === "string" ? body.recipientName.trim().slice(0, 120) : null,
        transaction_date: typeof body.transactionDate === "string" ? body.transactionDate.trim() : null,
        transaction_time: typeof body.transactionTime === "string" ? body.transactionTime.trim() : null,
        proof_hash: proofHash,
        has_proof: Boolean(metadata.privateImage || proofCheck.value),
        extracted_metadata: { ...baseMeta, ...metadata },
        status: "pending_verification",
        updated_at: new Date().toISOString(),
      },
    });
    const created = ins.ok ? ins.data?.[0] : null;
    if(ins.status===409)return apiError(409,"DUPLICATE_PROOF","This proof is already pending for this bill.");
    if (!created) return apiError(500, "PAYMENT_CREATE_FAILED", "Could not submit repayment.");
    await sbRest(cfg, "payment_status_history", {
      method: "POST",
      body: { payment_id: String(created.id), from_status: null, to_status: "pending_verification", actor_id: user.id, source: "member", note: "Manual repayment submitted for Treasurer verification." },
    }).catch(() => {});
    return json({ success: true, possibleDuplicate, payment: { id: created.id, roomId, expenseId, amount: rounded, proofUrl: created.proof_url ?? null, referenceNumber: ref, paymentChannel: "manual", status: "pending_verification", statusLabel: toStatusLabel("pending_verification") } }, 201);
  }

  const reviewMatch = path.match(/^\/api\/payments\/([^/]+)\/review$/);
  if (method === "PATCH" && reviewMatch) {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database unavailable.");
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required.");
    const paymentId = decodeURIComponent(reviewMatch[1]);
    const body = (await request.json().catch(() => ({}))) as { decision?: string; rejectionReason?: string };
    if (body.decision !== "approve" && body.decision !== "reject") return apiError(400, "INVALID_DECISION", "Decision must be approve or reject.");
    const reason = typeof body.rejectionReason === "string" ? body.rejectionReason.trim().slice(0, 300) : "";
    if (body.decision === "reject" && !reason) return apiError(400, "REJECTION_REASON_REQUIRED", "Rejection reason is required.");

    const existingRes = await sbRest<Array<{ id: string; room_id: string; expense_id: string | null; user_id: string | null; recipient_user_id: string | null; status: string; amount: number }>>(
      cfg,
      `payments?select=id,room_id,expense_id,user_id,recipient_user_id,status,amount&id=eq.${encodeURIComponent(paymentId)}&limit=1`
    );
    const existing = existingRes.ok ? existingRes.data?.[0] : null;
    if (!existing) return apiError(404, "PAYMENT_NOT_FOUND", "Repayment not found.");

    const access = await getRoomAccess(cfg, user.id, existing.room_id);
    if (!access.allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");
    if (existing.user_id === user.id) return apiError(403, "FORBIDDEN_SELF_APPROVAL", "You cannot approve or reject your own repayment.");
    if (existing.recipient_user_id) {
      if (existing.recipient_user_id !== user.id) {
        return apiError(403, "FORBIDDEN_RECIPIENT_ONLY", "Only the actual payment recipient who paid the expense can verify this incoming payment.");
      }
    } else if (access.role !== "treasurer" && access.role !== "owner") {
      return apiError(403, "FORBIDDEN_TREASURER_ONLY", "Only a group Treasurer or Owner can review repayments.");
    }
    if (!isPendingVerificationStatus(existing.status)) return apiError(409, "ALREADY_REVIEWED", "This repayment has already been reviewed.");

    if (body.decision === "approve" && existing.expense_id && existing.user_id) {
      const expRes = await sbRest<Array<{ splits: Record<string, number> | null }>>(cfg, `expenses?select=splits&id=eq.${encodeURIComponent(existing.expense_id)}&limit=1`);
      const share = expRes.ok ? expRes.data?.[0]?.splits?.[existing.user_id] : undefined;
      if (typeof share === "number" && share > 0) {
        const verifiedRes = await sbRest<Array<{ id: string; amount: number }>>(cfg, `payments?select=id,amount&expense_id=eq.${encodeURIComponent(existing.expense_id)}&user_id=eq.${encodeURIComponent(existing.user_id)}&status=in.(verified,paid)`);
        const alreadyCents = (verifiedRes.ok && verifiedRes.data ? verifiedRes.data : []).filter((p) => p.id !== existing.id).reduce((s, p) => s + Math.round((Number(p.amount) + Number.EPSILON) * 100), 0);
        const shareCents = Math.round((share + Number.EPSILON) * 100);
        const appCents = Math.round((Number(existing.amount) + Number.EPSILON) * 100);
        if (alreadyCents + appCents > shareCents) {
          return apiError(409, "AMOUNT_EXCEEDS_REMAINING_BALANCE", "Approving this payment would exceed the member's remaining share.");
        }
      }
    }

    // Preserve transactional review_repayment RPC contract for legacy Treasurer-reviewed pending payments
    if (!existing.recipient_user_id && existing.status === "pending") {
      const params = reviewParams(paymentId, user.id, body.decision, reason);
      try {
        const reviewed = await sbRest<ReviewResult>(
          cfg,
          "rpc/review_repayment",
          { method: "POST", body: params }
        );
        const { id, status } = reviewedPayment(reviewed.data, params);
        return json({
          success: true,
          payment: { id, status, statusLabel: toStatusLabel(status) },
        });
      } catch (err) {
        const failure = err instanceof ReviewError ? err : new ReviewError();
        return apiError(failure.status, failure.code, failure.message);
      }
    }

    const nextStatus = body.decision === "approve" ? "verified" : "rejected";
    const now = new Date().toISOString();
    await sbRest(cfg, `payments?id=eq.${encodeURIComponent(paymentId)}&status=in.(pending,pending_verification)`, {
      method: "PATCH",
      body: { status: nextStatus, verified_by: user.id, verified_at: now, rejection_reason: body.decision === "reject" ? reason : null, updated_at: now },
    });
    await sbRest(cfg, "payment_status_history", {
      method: "POST",
      body: { payment_id: paymentId, from_status: existing.status, to_status: nextStatus, actor_id: user.id, source: "verifier", note: body.decision === "approve" ? `Approved by ${user.name}.` : `Rejected: ${reason}` },
    }).catch(() => {});
    return json({ success: true, payment: { id: paymentId, status: nextStatus, statusLabel: toStatusLabel(nextStatus) } });
  }

  // AI endpoints
  if (method === "POST" && path === "/api/ai/scan-receipt") {
    if (!cfg) return apiError(503, "ROOM_CHECK_UNAVAILABLE", "Could not verify room permissions.", { canRetry: true, canUseManualEntry: true });
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required.");
    const ra = checkRate(`ai:${user.id}`, 30);
    if (ra !== null) return json({ success: false, error: { code: "RATE_LIMIT_EXCEEDED", message: "Too many AI requests.", canRetry: true, canUseManualEntry: true } }, 429, { "Retry-After": String(ra) });

    let form: FormData;
    const receiptBytes=await boundedBytes(request,MAX_IMAGE_BYTES+65536);
    if(receiptBytes===undefined)return apiError(413,"TOO_LARGE","Upload a smaller receipt.",{canRetry:true,canUseManualEntry:true});
    try { form = await new Response(receiptBytes?new Uint8Array(receiptBytes):null,{headers:{"Content-Type":request.headers.get("content-type")??""}}).formData(); } catch { return apiError(400, "UPLOAD_FAILED", "Invalid multipart upload.", { canRetry: true, canUseManualEntry: true }); }
    const roomId = String(form.get("roomId") || url.searchParams.get("roomId") || "").trim();
    if (!roomId) return apiError(400, "MISSING_ROOM_ID", "roomId is required.", { canRetry: true, canUseManualEntry: true });
    if (!(await getRoomAccess(cfg, user.id, roomId)).allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.", { canRetry: false, canUseManualEntry: false });

    const fileEntry = form.get("receipt");
    if (!fileEntry || typeof fileEntry === "string") return apiError(400, "MISSING_IMAGE", "No receipt image uploaded.", { canRetry: true, canUseManualEntry: true });
    const buffer = Buffer.from(await fileEntry.arrayBuffer());
    const mime = detectMimeAndValidate(buffer, fileEntry.type || "");
    if (typeof mime !== "string") return apiError(mime.status, mime.code, mime.message, { canRetry: true, canUseManualEntry: true });

    try {
      const { text, model } = await callGemini(env, [{ text: RECEIPT_PROMPT }, { inlineData: { mimeType: mime, data: buffer.toString("base64") } }], { schema: RECEIPT_SCHEMA, jsonMode: true });
      const data = validateAndNormalizeReceipt(parseJsonSafe(text));
      return json({ success: true, data, meta: { model, requiresReview: true } });
    } catch (e: unknown) {
      if (typeof e === "object" && e !== null && "status" in e && "code" in e && "message" in e) {
        const err = e as { status: number; code: string; message: string };
        return apiError(err.status, err.code, err.message, { canRetry: true, canUseManualEntry: true });
      }
      if (e instanceof InvalidGeminiResponseError) return apiError(502, "INVALID_AI_RESPONSE", "AI returned an invalid response.", { canRetry: true, canUseManualEntry: true });
      if (e instanceof UnreadableReceiptError) return apiError(422, "UNREADABLE_RECEIPT", e.message, { canRetry: true, canUseManualEntry: true });
      return apiError(500, "RECEIPT_SCAN_FAILED", "Unexpected receipt scan error.", { canRetry: true, canUseManualEntry: true });
    }
  }

  if (method === "POST" && path === "/api/ai/parse-chat") {
    if (!cfg) return apiError(503, "ROOM_CHECK_UNAVAILABLE", "Database unavailable.", { canRetry: true, canUseManualEntry: true });
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required.");
    const body = (await request.json().catch(() => ({}))) as { roomId?: string; message?: string };
    const roomId = typeof body.roomId === "string" ? body.roomId.trim() : "";
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!roomId) return apiError(400, "MISSING_ROOM_ID", "roomId is required.");
    if (message.length < 3 || message.length > 1000) return apiError(400, "INVALID_MESSAGE", "Enter a message between 3 and 1000 characters.");
    if (!(await getRoomAccess(cfg, user.id, roomId)).allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");

    try {
      const prompt = `Parse this AmbagUp group chat message from "${user.name}" on ${new Date().toISOString().slice(0, 10)}.
Message: """${message}"""
Return JSON with intent (expense/payment/debt/unknown), payerName (use "${user.name}" for "I"/"me"), amount (number or null), description, date (YYYY-MM-DD or null), currency (PHP if pesos shown else null), category, confidence, uncertainFields, warnings. Never invent missing fields.`;
      const { text, model } = await callGemini(env, [{ text: prompt }], { schema: CHAT_SCHEMA, jsonMode: true });
      const data = validateParsedChatResponse(parseJsonSafe(text), user.name);
      return json({ success: true, data, meta: { model, requiresReview: true } });
    } catch (e: unknown) {
      if (typeof e === "object" && e !== null && "status" in e && "code" in e && "message" in e) {
        const err = e as { status: number; code: string; message: string };
        return apiError(err.status, err.code, err.message, { canRetry: true, canUseManualEntry: true });
      }
      return apiError(502, "INVALID_AI_RESPONSE", "Could not parse chat message.", { canRetry: true, canUseManualEntry: true });
    }
  }

  if (method === "POST" && path === "/api/ai/scan-payment-proof") {
    if (!cfg) return apiError(503, "ROOM_CHECK_UNAVAILABLE", "Database unavailable.", { canRetry: true, canUseManualEntry: true });
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required.");
    if(checkRate("scan-proof:"+user.id,10,60000)!==null)return apiError(429,"RATE_LIMIT_EXCEEDED","Wait before scanning again.");
    let form: FormData;
    const bytes=await boundedBytes(request,MAX_IMAGE_BYTES+65536);
    if(bytes===undefined)return apiError(413,"TOO_LARGE","Upload a smaller screenshot.");
    try { form = await new Response(bytes?new Uint8Array(bytes):null,{headers:{"Content-Type":request.headers.get("content-type")??""}}).formData(); } catch { return apiError(400, "UPLOAD_FAILED", "Invalid upload."); }
    const roomId = String(form.get("roomId") || url.searchParams.get("roomId") || "").trim();
    if (!roomId) return apiError(400, "MISSING_ROOM_ID", "roomId is required.");
    if (!(await getRoomAccess(cfg, user.id, roomId)).allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");

    const fileEntry = form.get("proof");
    if (!fileEntry || typeof fileEntry === "string") return apiError(400, "MISSING_IMAGE", "No payment proof uploaded.");
    const buffer = Buffer.from(await fileEntry.arrayBuffer());
    const mime = detectMimeAndValidate(buffer, fileEntry.type || "");
    if (typeof mime !== "string") return apiError(mime.status, mime.code, mime.message, { canRetry: true, canUseManualEntry: true });
    const proofHash = sha256Hex(buffer.toString("base64"));

    try {
      const { text, model } = await callGemini(env, [{ text: PAYMENT_PROOF_PROMPT }, { inlineData: { mimeType: mime, data: buffer.toString("base64") } }], { schema: PROOF_SCHEMA, jsonMode: true });
      const data = validatePaymentProofResponse(parseJsonSafe(text), proofHash);
      if (data.referenceNumber) {
        const dup = await sbRest<Array<{ id: string }>>(cfg, `payments?select=id&room_id=eq.${encodeURIComponent(roomId)}&user_id=eq.${encodeURIComponent(user.id)}&reference_number=eq.${encodeURIComponent(data.referenceNumber)}&limit=1`);
        if (dup.ok && dup.data?.length) {
          data.possibleDuplicate = true;
          data.warnings.push("A payment with this reference number already exists in this group.");
        }
      }
      return json({ success: true, data, meta: { model, requiresReview: true, requiresTreasurerApproval: true } });
    } catch (e: unknown) {
      if (typeof e === "object" && e !== null && "status" in e && "code" in e && "message" in e) {
        const err = e as { status: number; code: string; message: string };
        return apiError(err.status, err.code, err.message, { canRetry: true, canUseManualEntry: true });
      }
      if (e instanceof UnreadableReceiptError) return apiError(422, "UNREADABLE_PROOF", e.message, { canRetry: true, canUseManualEntry: true });
      return apiError(502, "INVALID_AI_RESPONSE", "Could not analyze payment proof.", { canRetry: true, canUseManualEntry: true });
    }
  }

  if (method === "GET" && path === "/api/ai/group-summary") {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database unavailable.");
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required.");
    const roomId = (url.searchParams.get("roomId") || "").trim();
    if (!roomId) return apiError(400, "MISSING_ROOM_ID", "roomId is required.");
    const access = await getRoomAccess(cfg, user.id, roomId);
    if (!access.allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");

    const [roomRes, memRes, expRes, payRes] = await Promise.all([
      sbRest<Array<{ id: string; name: string }>>(cfg, `rooms?select=id,name&id=eq.${encodeURIComponent(roomId)}&limit=1`),
      sbRest<Array<{ user_id: string; role: string }>>(cfg, `room_members?select=user_id,role&room_id=eq.${encodeURIComponent(roomId)}`),
      sbRest<Array<{ id: string; title: string; total_amount: number; paid_by: string | null; splits: unknown; created_at: string; expense_date: string | null; category: string | null; confirmed_by: string | null; confirmed_at: string | null }>>(cfg, `expenses?select=id,title,total_amount,paid_by,splits,created_at,expense_date,category,confirmed_by,confirmed_at&room_id=eq.${encodeURIComponent(roomId)}&order=created_at.desc`),
      sbRest<Array<{ id: string; expense_id: string | null; user_id: string | null; amount: number; status: string; created_at: string }>>(cfg, `payments?select=id,expense_id,user_id,amount,status,created_at&room_id=eq.${encodeURIComponent(roomId)}&order=created_at.desc`),
    ]);
    const room = roomRes.ok ? roomRes.data?.[0] : null;
    if (!room) return apiError(404, "ROOM_NOT_FOUND", "Group not found.");

    const uids = Array.from(new Set([...(memRes.data ?? []).map((m) => m.user_id), ...(expRes.data ?? []).map((e) => e.paid_by).filter((v): v is string => Boolean(v))]));
    let names = new Map<string, string>();
    if (uids.length > 0) {
      const inF = `in.(${uids.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})`;
      const uRes = await sbRest<Array<{ id: string; name: string }>>(cfg, `users?select=id,name&id=${encodeURIComponent(inF)}`);
      if (uRes.ok && uRes.data) names = new Map(uRes.data.map((u) => [u.id, u.name]));
    }
    const roleMap = new Map((memRes.data ?? []).map((m) => [m.user_id, m.role || "member"]));
    const computed = computeGroupFinancialSummary({
      roomId: room.id,
      roomName: room.name,
      members: uids.map((uid) => ({ userId: uid, name: names.get(uid) || "Member", role: roleMap.get(uid) || "member" })),
      expenses: (expRes.data ?? []).map((e) => ({ ...e, total_amount: Number(e.total_amount) })),
      payments: (payRes.data ?? []).map((p) => ({ ...p, amount: Number(p.amount) })),
    });

    if (url.searchParams.get("includeAi") !== "false") {
      try {
        const prompt = `Write a friendly 3-4 sentence plain-text summary of this verified AmbagUp group ledger. Use ONLY these exact numbers (format PHP with ₱): ${JSON.stringify({ room: computed.roomName, overview: computed.overview, topExpenses: computed.recentExpenses.slice(0, 5), members: computed.members })}`;
        const { text } = await callGemini(env, [{ text: prompt }], { jsonMode: false });
        computed.aiSummary = text.trim().slice(0, 1200);
        computed.aiAvailable = true;
      } catch {
        computed.aiSummary = null;
        computed.aiAvailable = false;
        computed.aiNotice = "AI explanation is temporarily unavailable. All figures above are verified from Supabase.";
      }
    }

    return json({ success: true, data: computed, meta: { source: "supabase_verified", role: access.role ?? "member" } });
  }

  if (method === "POST" && path === "/api/ai/chat-assistant") {
    if (!cfg) return apiError(503, "DB_UNAVAILABLE", "Database unavailable.", { canRetry: true, canUseManualEntry: true });
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required.");
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const roomId = typeof body.roomId === "string" ? body.roomId.trim() : "";
    const rawMessage = typeof body.message === "string" ? body.message.trim() : "";
    const skipSaveUserMessage = body.skipSaveUserMessage === true;
    if (!roomId) return apiError(400, "MISSING_ROOM_ID", "roomId is required.");
    if (!rawMessage || rawMessage.length > 1000) return apiError(400, "INVALID_MESSAGE", "Enter a message between 1 and 1,000 characters.");
    if (!(await getRoomAccess(cfg, user.id, roomId)).allowed) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");

    const [roomRes, memRes, expRes, payRes, recentRes] = await Promise.all([
      sbRest<Array<{ id: string; name: string }>>(cfg, `rooms?select=id,name&id=eq.${encodeURIComponent(roomId)}&limit=1`),
      sbRest<Array<{ user_id: string; role: string }>>(cfg, `room_members?select=user_id,role&room_id=eq.${encodeURIComponent(roomId)}`),
      sbRest<Array<{ id: string; title: string; total_amount: number; paid_by: string | null; splits: unknown; created_at: string; expense_date: string | null; category: string | null; confirmed_by: string | null; confirmed_at: string | null }>>(cfg, `expenses?select=id,title,total_amount,paid_by,splits,created_at,expense_date,category,confirmed_by,confirmed_at&room_id=eq.${encodeURIComponent(roomId)}&order=created_at.desc`),
      sbRest<Array<{ id: string; expense_id: string | null; user_id: string | null; amount: number; status: string; created_at: string }>>(cfg, `payments?select=id,expense_id,user_id,amount,status,created_at&room_id=eq.${encodeURIComponent(roomId)}&order=created_at.desc`),
      sbRest<Array<{ sender_name: string; text: string }>>(cfg, `messages?select=sender_name,text&room_id=eq.${encodeURIComponent(roomId)}&order=created_at.desc&limit=12`),
    ]);
    const room = roomRes.ok ? roomRes.data?.[0] : null;
    if (!room) return apiError(404, "ROOM_NOT_FOUND", "Group not found.");

    const uids = Array.from(new Set([...(memRes.data ?? []).map((m) => m.user_id), ...(expRes.data ?? []).map((e) => e.paid_by).filter((v): v is string => Boolean(v))]));
    let names = new Map<string, string>();
    if (uids.length > 0) {
      const inF = `in.(${uids.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})`;
      const uRes = await sbRest<Array<{ id: string; name: string }>>(cfg, `users?select=id,name&id=${encodeURIComponent(inF)}`);
      if (uRes.ok && uRes.data) names = new Map(uRes.data.map((u) => [u.id, u.name]));
    }
    const roleMap = new Map((memRes.data ?? []).map((m) => [m.user_id, m.role || "member"]));
    const computed = computeGroupFinancialSummary({
      roomId: room.id,
      roomName: room.name,
      members: uids.map((uid) => ({ userId: uid, name: names.get(uid) || "Member", role: roleMap.get(uid) || "member" })),
      expenses: (expRes.data ?? []).map((e) => ({ ...e, total_amount: Number(e.total_amount) })),
      payments: (payRes.data ?? []).map((p) => ({ ...p, amount: Number(p.amount) })),
    });

    let userMessage: Record<string, unknown> | null = null;
    if (!skipSaveUserMessage) {
      const insU = await sbRest<Array<{ id: string; room_id: string; sender_id: string | null; sender_name: string; text: string; type: string; created_at: string }>>(
        cfg,
        "messages?select=id,room_id,sender_id,sender_name,text,type,created_at",
        { method: "POST", prefer: "return=representation", body: { room_id: roomId, sender_id: user.id, sender_name: user.name, text: rawMessage, type: "chat", metadata: {} } }
      );
      const uRow = insU.ok ? insU.data?.[0] : null;
      if (uRow) userMessage = { id: uRow.id, roomId: uRow.room_id, senderId: uRow.sender_id, senderName: uRow.sender_name, text: uRow.text, type: uRow.type, createdAt: uRow.created_at, mine: true };
    }

    const recentText = [...(recentRes.data ?? [])].reverse().map((m) => `${m.sender_name}: ${m.text}`).join("\n");
    const assistantSchema = {
      type: "OBJECT",
      properties: {
        reply: { type: "STRING" },
        containsExpense: { type: "BOOLEAN" },
        expense: { ...CHAT_SCHEMA, nullable: true },
      },
      required: ["reply", "containsExpense"],
    };
    const prompt = `You are AmbagAI, the smart, friendly AI assistant inside AmbagUp group chat (English/Tagalog/Taglish). Today is ${new Date().toISOString().slice(0, 10)}. Sender: "${user.name}".
VERIFIED SUPABASE LEDGER: ${JSON.stringify({ group: computed.roomName, overview: computed.overview, members: computed.members, recentExpenses: computed.recentExpenses.slice(0, 10) })}
RECENT CHAT:
${recentText || "(none)"}
MESSAGE: """${rawMessage}"""
Rules: Answer concisely (2-4 sentences) using ONLY exact ledger numbers (format PHP with ₱). Understand Taglish shorthand (1.5k=1500, 5h=500, nagbayad ako=sender paid). Set containsExpense=true ONLY when reporting a new expense/payment/debt to record, and remind user to review & confirm below. Plain text in reply.`;

    try {
      const { text, model } = await callGemini(env, [{ text: prompt }], { schema: assistantSchema, jsonMode: true });
      const parsed = parseJsonSafe(text) as { reply?: unknown; containsExpense?: boolean; expense?: unknown };
      const reply = typeof parsed?.reply === "string" && parsed.reply.trim() ? parsed.reply.trim().slice(0, 1500) : "";
      if (!reply) return apiError(502, "INVALID_AI_RESPONSE", "AmbagAI returned an empty reply.", { canRetry: true, canUseManualEntry: true });
      const expenseDraft = parsed.containsExpense && parsed.expense && typeof parsed.expense === "object"
        ? validateParsedChatResponse(parsed.expense, user.name)
        : null;

      let aiMessage: Record<string, unknown> | null = null;
      const insA = await sbRest<Array<{ id: string; room_id: string; sender_id: string | null; sender_name: string; text: string; type: string; created_at: string }>>(
        cfg,
        "messages?select=id,room_id,sender_id,sender_name,text,type,created_at",
        { method: "POST", prefer: "return=representation", body: { room_id: roomId, sender_id: null, sender_name: "AmbagAI", text: reply, type: "ai", metadata: { model, containsExpense: Boolean(expenseDraft) } } }
      );
      const aRow = insA.ok ? insA.data?.[0] : null;
      if (aRow) aiMessage = { id: aRow.id, roomId: aRow.room_id, senderId: null, senderName: "AmbagAI", text: aRow.text, type: "ai", createdAt: aRow.created_at, mine: false };

      return json({ success: true, userMessage, aiMessage, reply, containsExpense: Boolean(expenseDraft), expenseDraft, meta: { model, source: "supabase_verified", requiresReview: Boolean(expenseDraft) } });
    } catch (e: unknown) {
      if (typeof e === "object" && e !== null && "status" in e && "code" in e && "message" in e) {
        const err = e as { status: number; code: string; message: string };
        return apiError(err.status, err.code, err.message, { canRetry: true, canUseManualEntry: true });
      }
      return apiError(502, "INVALID_AI_RESPONSE", "AmbagAI could not respond right now.", { canRetry: true, canUseManualEntry: true });
    }
  }

  return json({ error: "API route not found." }, 404);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try {
        return await handleApi(request, env, url);
      } catch {
        return json({ error: "Service temporarily unavailable. Please try again." }, 503);
      }
    }
    return env.ASSETS.fetch(request);
  },
};
