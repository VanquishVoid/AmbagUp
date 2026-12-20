import { Buffer } from "node:buffer";
import crypto from "node:crypto";
import {
  InvalidGeminiResponseError,
  UnreadableReceiptError,
  validateAndNormalizeReceipt,
} from "./services/receiptValidation";

interface WorkerEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
  FRONTEND_URL?: string;
  AUTH_SECRET?: string;
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
}

interface SessionPayload {
  sub: string;
  email: string;
  name: string;
  avatarColor: string;
  provider: string;
  exp: number;
}

interface DbUserRow {
  id: string;
  email: string;
  name: string;
  avatar_color: string;
  provider: "local" | "google" | "discord" | "facebook";
  password_hash: string | null;
  created_at: string;
}

const MAX_RECEIPT_BYTES = 8 * 1024 * 1024;
const MIN_RECEIPT_BYTES = 100;
const DEFAULT_GEMINI_MODEL = "gemini-3-flash-preview";

const RECEIPT_PROMPT = `You are a financial receipt data extraction engine for AmbagUp, a group expense tracker.
Analyze the provided receipt image and extract ONLY what is visibly present on the receipt.
1. Never invent missing values. Use null if not clearly visible.
2. Set isReceipt=false if not a readable receipt.
3. Use currency="PHP" when Philippine pesos are indicated; 3-letter ISO code if another currency is shown; otherwise null.
4. Use YYYY-MM-DD for date and HH:MM (24h) for time when visible, else null.
5. Extract each line item (name, quantity, unitPrice, subtotal, uncertain).
6. Extract subtotal, tax, serviceCharge, discount (positive), additionalFees, total as printed without altering totals.
7. Put blurry/uncertain field names in uncertainFields and notes in warnings. Set confidence to high/medium/low.`;

const RECEIPT_RESPONSE_SCHEMA = {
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

function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
      ...extraHeaders,
    },
  });
}

function apiError(
  status: number,
  code: string,
  message: string,
  options?: { canRetry?: boolean; canUseManualEntry?: boolean }
): Response {
  return json(
    {
      success: false,
      error: {
        code,
        message,
        ...(options?.canRetry !== undefined ? { canRetry: options.canRetry } : {}),
        ...(options?.canUseManualEntry !== undefined ? { canUseManualEntry: options.canUseManualEntry } : {}),
      },
    },
    status
  );
}

// Lightweight Supabase PostgREST helper (zero SDK overhead)
function getSbConfig(env: WorkerEnv) {
  const url = env.SUPABASE_URL?.trim()?.replace(/\/$/, "");
  const secret = env.SUPABASE_SECRET_KEY?.trim();
  const pub = env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !secret || url === "https://your-project-ref.supabase.co" || secret === "sb_secret_your_key_here") {
    return null;
  }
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
  return { data: text ? (JSON.parse(text) as T) : null, ok: true, status: res.status };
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
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function signToken(env: WorkerEnv, payload: Omit<SessionPayload, "exp">, ttlSeconds = 604800): string {
  const secret = env.AUTH_SECRET?.trim() || "ambagup-dev-secret-change-in-production";
  const fullPayload: SessionPayload = { ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(fullPayload)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${sig}`;
}

function verifyToken(env: WorkerEnv, token: string): SessionPayload | null {
  const secret = env.AUTH_SECRET?.trim() || "ambagup-dev-secret-change-in-production";
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = crypto.createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
    return decoded.exp >= Math.floor(Date.now() / 1000) ? decoded : null;
  } catch {
    return null;
  }
}

function toSafeUser(row: DbUserRow) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarColor: row.avatar_color,
    provider: row.provider,
    createdAt: row.created_at,
  };
}

async function findUserByEmail(cfg: { url: string; secret: string }, email: string): Promise<DbUserRow | null> {
  const res = await sbRest<DbUserRow[]>(
    cfg,
    `users?select=id,email,name,avatar_color,provider,password_hash,created_at&email=eq.${encodeURIComponent(email.toLowerCase())}&limit=1`
  );
  return res.ok && res.data?.[0] ? res.data[0] : null;
}

async function authenticate(request: Request, env: WorkerEnv, cfg: { url: string; secret: string }): Promise<DbUserRow | null> {
  const header = request.headers.get("Authorization");
  if (!header?.startsWith("Bearer ")) return null;
  const session = verifyToken(env, header.slice(7));
  if (!session) return null;
  const user = await findUserByEmail(cfg, session.email);
  return user && user.id === session.sub ? user : null;
}

function cents(value: unknown) {
  if (typeof value !== "number" || value < 0) return NaN;
  const r = Math.round(value * 100);
  return Number.isSafeInteger(r) && Math.abs(r / 100 - value) < 1e-7 ? r : NaN;
}

function computeBalance(
  user: string,
  expenses: Array<{ id: string; total_amount: number; paid_by: string | null; splits: unknown }>,
  payments: Array<{ expense_id: string | null; user_id: string; amount: number; status: string }>
) {
  let net = 0;
  const outstanding = new Map<string, Map<string, number>>();
  const byId = new Map(expenses.map((e) => [e.id, e]));
  for (const e of expenses) {
    if (!e.paid_by || !e.splits || typeof e.splits !== "object" || Array.isArray(e.splits)) return null;
    const shares = Object.entries(e.splits).map(([id, amt]) => [id, cents(amt)] as const);
    const total = cents(Number(e.total_amount));
    if (!shares.length || shares.reduce((s, [, a]) => s + a, 0) !== total) return null;
    outstanding.set(e.id, new Map(shares));
    if (e.paid_by === user) net += total;
    net -= shares.find(([id]) => id === user)?.[1] ?? 0;
  }
  for (const p of payments) {
    if (["pending", "rejected"].includes(p.status)) continue;
    const e = p.expense_id && byId.get(p.expense_id);
    if (!e || p.status !== "verified" || p.user_id === e.paid_by) return null;
    const amt = cents(Number(p.amount));
    const rem = outstanding.get(e.id);
    const due = rem?.get(p.user_id);
    if (!rem || due === undefined || !(amt > 0 && amt <= due)) return null;
    rem.set(p.user_id, due - amt);
    if (p.user_id === user) net += amt;
    if (e.paid_by === user) net -= amt;
  }
  return Number.isSafeInteger(net) ? net / 100 : null;
}

function buildEqualSplits(memberIds: string[], totalAmount: number): Record<string, number> {
  const uniqueIds = Array.from(new Set(memberIds));
  const totalCents = Math.round(totalAmount * 100);
  const baseCents = Math.floor(totalCents / uniqueIds.length);
  let remainder = totalCents - baseCents * uniqueIds.length;
  const splits: Record<string, number> = {};
  for (const id of uniqueIds) {
    const shareCents = baseCents + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder--;
    splits[id] = shareCents / 100;
  }
  return splits;
}

async function hasRoomAccess(cfg: { url: string; secret: string }, userId: string, roomId: string): Promise<boolean> {
  const [m, r] = await Promise.all([
    sbRest<Array<{ room_id: string }>>(cfg, `room_members?select=room_id&room_id=eq.${encodeURIComponent(roomId)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`),
    sbRest<Array<{ id: string; created_by: string | null }>>(cfg, `rooms?select=id,created_by&id=eq.${encodeURIComponent(roomId)}&limit=1`),
  ]);
  const room = r.ok ? r.data?.[0] : null;
  if (!room) return false;
  return Boolean((m.ok && m.data?.length) || room.created_by === userId);
}

async function googleEnabled(url: string, pubKey: string): Promise<boolean> {
  const res = await fetch(`${url}/auth/v1/settings`, {
    headers: { apikey: pubKey },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) return false;
  const data = (await res.json()) as { external?: { google?: boolean } };
  return data.external?.google === true;
}

function detectMimeAndValidate(
  buffer: Buffer,
  declaredMime: string
): "image/jpeg" | "image/png" | "image/webp" | { status: number; code: string; message: string } {
  if (buffer.length === 0) return { status: 400, code: "MISSING_IMAGE", message: "No receipt image was uploaded." };
  if (buffer.length > MAX_RECEIPT_BYTES) return { status: 413, code: "IMAGE_TOO_LARGE", message: "Receipt image exceeds 8 MB." };

  let mime: "image/jpeg" | "image/png" | "image/webp" | null = null;
  if (buffer.length >= 12) {
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) mime = "image/jpeg";
    else if (
      buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
      buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
    ) mime = "image/png";
    else if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") mime = "image/webp";
  }

  const allowedDeclared = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
  if (!mime) {
    return !allowedDeclared.has(declaredMime.toLowerCase())
      ? { status: 415, code: "UNSUPPORTED_FILE_TYPE", message: "Unsupported file format. Please upload JPG, JPEG, PNG, or WebP." }
      : { status: 400, code: "CORRUPTED_IMAGE", message: "The uploaded image appears corrupted or unreadable." };
  }
  if (buffer.length < MIN_RECEIPT_BYTES) return { status: 400, code: "CORRUPTED_IMAGE", message: "The uploaded image appears corrupted." };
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

const scanRateBuckets = new Map<string, number[]>();
function checkScanRateLimit(userId: string): number | null {
  const windowMs = 900_000;
  const now = Date.now();
  const list = (scanRateBuckets.get(userId) ?? []).filter((t) => t > now - windowMs);
  if (list.length >= 20) return Math.max(1, Math.ceil((list[0] + windowMs - now) / 1000));
  list.push(now);
  scanRateBuckets.set(userId, list);
  return null;
}

async function callGeminiRest(env: WorkerEnv, imageBuffer: Buffer, mimeType: "image/jpeg" | "image/png" | "image/webp") {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "your_api_key_here") {
    throw { status: 503, code: "AI_SERVICE_UNAVAILABLE", message: "Receipt scanning AI is not configured right now. You can continue with manual expense entry." };
  }
  const model = env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(25_000),
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: RECEIPT_PROMPT }, { inlineData: { mimeType, data: imageBuffer.toString("base64") } }] }],
        generationConfig: { temperature: 0.1, responseMimeType: "application/json", responseSchema: RECEIPT_RESPONSE_SCHEMA },
      }),
    });
  } catch {
    throw { status: 504, code: "AI_TIMEOUT", message: "Receipt scanning timed out. Please try again or enter the expense manually." };
  }

  if (res.status === 429) throw { status: 429, code: "AI_QUOTA_EXCEEDED", message: "AI receipt scanning quota has been reached. Please enter the expense manually." };
  if (!res.ok) throw { status: 503, code: "AI_SERVICE_UNAVAILABLE", message: "Receipt scanning AI is temporarily unavailable. Please try again or enter the expense manually." };

  const payload = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) throw new InvalidGeminiResponseError();

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, ""));
  } catch {
    throw new InvalidGeminiResponseError();
  }
  return { data: validateAndNormalizeReceipt(parsed), model };
}

async function handleApi(request: Request, env: WorkerEnv, url: URL): Promise<Response> {
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const cfg = getSbConfig(env);
  const frontendOrigin = (env.FRONTEND_URL || url.origin).replace(/\/$/, "");

  if (method === "GET" && path === "/api/health") {
    const geminiKey = env.GEMINI_API_KEY?.trim();
    return json({
      status: "ok",
      service: "ambagup-worker",
      supabaseConfigured: Boolean(cfg),
      geminiConfigured: Boolean(geminiKey && geminiKey !== "your_api_key_here"),
      timestamp: new Date().toISOString(),
    });
  }

  if (method === "GET" && path === "/api/trips") {
    // Public landing data must never come from the private rooms table.
    return json({ trips: [] });
  }

  if (!env.AUTH_SECRET?.trim() || env.AUTH_SECRET === "ambagup-dev-secret-change-in-production") {
    return json({ error: "Account service unavailable." }, 503);
  }

  if (method === "GET" && path === "/api/auth/providers") {
    const isGoogle = Boolean(cfg && cfg.pub && (await googleEnabled(cfg.url, cfg.pub).catch(() => false)));
    return json({ google: isGoogle }, 200, { "Cache-Control": "private, max-age=60" });
  }

  if (method === "POST" && path === "/api/auth/google") {
    const unavailable = "Google sign-in isn’t enabled yet. Please use email.";
    if (!cfg || !cfg.pub) return json({ error: unavailable }, 503);

    try {
      const body = (await request.json().catch(() => ({}))) as { code?: unknown; verifier?: unknown };
      if (body.code === undefined) {
        if (!(await googleEnabled(cfg.url, cfg.pub))) return json({ error: unavailable }, 503);
        const verifier = crypto.randomBytes(48).toString("base64url");
        const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
        const authUrl = new URL(`${cfg.url}/auth/v1/authorize`);
        authUrl.searchParams.set("provider", "google");
        authUrl.searchParams.set("redirect_to", new URL("/?login=1", frontendOrigin).href);
        authUrl.searchParams.set("code_challenge", challenge);
        authUrl.searchParams.set("code_challenge_method", "s256");
        return json({ url: authUrl.href, verifier, origin: new URL(frontendOrigin).origin });
      }

      if (typeof body.code !== "string" || !body.code || typeof body.verifier !== "string" || !/^[a-zA-Z0-9._~-]{43,128}$/.test(body.verifier)) {
        return json({ error: "Restart Google sign-in in this tab." }, 400);
      }

      const tokenRes = await fetch(`${cfg.url}/auth/v1/token?grant_type=pkce`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: cfg.pub },
        body: JSON.stringify({ auth_code: body.code, code_verifier: body.verifier }),
      });
      if (!tokenRes.ok) return json({ error: "Google sign-in expired or could not be verified." }, 401);
      const tokenData = (await tokenRes.json()) as {
        user?: {
          id: string;
          email?: string;
          email_confirmed_at?: string;
          app_metadata?: { provider?: string };
          user_metadata?: { full_name?: string };
        };
      };
      const identity = tokenData.user;
      if (!identity?.email || !identity.email_confirmed_at || identity.app_metadata?.provider !== "google") {
        return json({ error: "Google sign-in expired or could not be verified." }, 401);
      }

      const email = identity.email.toLowerCase();
      const id = "google_" + identity.id;
      const existing = await findUserByEmail(cfg, email);
      if (existing && (existing.id !== id || existing.provider !== "google")) {
        return json({ error: "This email already has an account. Use the original sign-in method." }, 409);
      }

      let account = existing;
      if (!account) {
        const ins = await sbRest<DbUserRow[]>(cfg, "users?select=id,email,name,avatar_color,provider,password_hash,created_at", {
          method: "POST",
          prefer: "return=representation",
          body: {
            id,
            email,
            name: String(identity.user_metadata?.full_name || email.split("@")[0]).slice(0, 40),
            avatar_color: "#ceff00",
            provider: "google",
            password_hash: null,
          },
        });
        if (!ins.ok || !ins.data?.[0]) throw new Error("Insert user failed");
        account = ins.data[0];
      }

      const user = { id: account.id, email: account.email, name: account.name, avatarColor: account.avatar_color, provider: account.provider };
      return json({ user, token: signToken(env, { ...user, sub: account.id }) });
    } catch {
      return json({ error: "Google sign-in is unavailable. Please try email." }, 503);
    }
  }

  if (method === "POST" && path === "/api/auth/register") {
    if (!cfg) return json({ error: "Account service unavailable." }, 503);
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
    const token = signToken(env, { sub: created.id, email: created.email, name: created.name, avatarColor: created.avatar_color, provider: created.provider });
    return json({ token, user: toSafeUser(created) }, 201);
  }

  if (method === "POST" && path === "/api/auth/login") {
    if (!cfg) return json({ error: "Account service unavailable." }, 503);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!email || !password) return json({ error: "Email and password are required." }, 400);

    const user = await findUserByEmail(cfg, email);
    if (!user || !user.password_hash || !verifyPassword(password, user.password_hash)) {
      return json({ error: "Invalid email or password." }, 401);
    }
    const token = signToken(env, { sub: user.id, email: user.email, name: user.name, avatarColor: user.avatar_color, provider: user.provider });
    return json({ token, user: toSafeUser(user) });
  }

  if (method === "POST" && path === "/api/auth/forgot-password") {
    return json({ error: "Password recovery needs email delivery. Please contact your administrator." }, 503);
  }

  if (method === "GET" && path === "/api/auth/me") {
    if (!cfg) return json({ error: "Account service unavailable." }, 503);
    const user = await authenticate(request, env, cfg);
    if (!user) return json({ error: "Invalid or expired session token." }, 401);
    return json({ user: toSafeUser(user) });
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
    const room = { id: "rm_" + crypto.randomUUID().replace(/-/g, ""), name: name.trim(), biome, target_amount: goal };
    const failed = () => json({ error: "Couldn’t confirm the save. Check your groups before retrying." }, 503);
    const saved = await sbRest(cfg, "rooms", { method: "POST", body: { ...room, created_by: user.id } });
    if (!saved.ok) return failed();
    const membership = { room_id: room.id, user_id: user.id };
    const added = await sbRest(cfg, "room_members", { method: "POST", body: { ...membership, role: "owner" } });
    if (!added.ok) {
      const uid = encodeURIComponent(user.id);
      const existing = await sbRest<unknown[]>(cfg, `room_members?select=id&room_id=eq.${room.id}&user_id=eq.${uid}`);
      if (!existing.ok) return failed();
      if (!existing.data?.length) {
        const fallback = added.status === 400 && await sbRest(cfg, "room_members", { method: "POST", body: membership });
        if (!fallback || !fallback.ok) {
          await sbRest(cfg, `rooms?id=eq.${room.id}&created_by=eq.${uid}`, { method: "DELETE" });
          return failed();
        }
      }
    }
    return json({ group: { ...room, members: 1, balance: 0, expenses: [] } }, 201);
  }

  if (method === "GET" && path === "/api/dashboard") {
    if (!cfg) return json({ error: "Could not load your groups." }, 503);
    const user = await authenticate(request, env, cfg);
    if (!user) return json({ error: "Sign in to view your groups." }, 401);

    try {
      const mem = await sbRest<Array<{ room_id: string }>>(cfg, `room_members?select=room_id&user_id=eq.${encodeURIComponent(user.id)}`);
      if (!mem.ok || !mem.data) throw new Error("membership fetch failed");
      const ids = mem.data.map((m) => m.room_id);
      if (!ids.length) return json({ name: user.name, groups: [], roomTools: false });

      const inFilter = `in.(${ids.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})`;
      const [roomsRes, membersRes, expensesRes, paymentsRes] = await Promise.all([
        sbRest<Array<{ id: string; name: string; biome: string; target_amount: number }>>(cfg, `rooms?select=id,name,biome,target_amount&id=${encodeURIComponent(inFilter)}&order=updated_at.desc`),
        sbRest<Array<{ room_id: string }>>(cfg, `room_members?select=room_id&room_id=${encodeURIComponent(inFilter)}`),
        sbRest<Array<{ id: string; room_id: string; title: string; total_amount: number; splits: unknown; paid_by: string | null; created_at: string }>>(cfg, `expenses?select=id,room_id,title,total_amount,splits,paid_by,created_at&room_id=${encodeURIComponent(inFilter)}&order=created_at.desc`),
        sbRest<Array<{ room_id: string; expense_id: string | null; user_id: string; amount: number; status: string }>>(cfg, `payments?select=room_id,expense_id,user_id,amount,status&room_id=${encodeURIComponent(inFilter)}`),
      ]);
      if (!roomsRes.ok || !membersRes.ok || !expensesRes.ok || !paymentsRes.ok) throw new Error("dashboard query failed");

      const byRoom = <T extends { room_id: string }>(rows: T[]) => {
        const m = new Map<string, T[]>();
        for (const r of rows) {
          const l = m.get(r.room_id);
          if (l) l.push(r);
          else m.set(r.room_id, [r]);
        }
        return m;
      };
      const roomExp = byRoom(expensesRes.data ?? []);
      const roomMem = byRoom(membersRes.data ?? []);
      const roomPay = byRoom(paymentsRes.data ?? []);

      return json({
        name: user.name,
        roomTools: false,
        groups: (roomsRes.data ?? []).map((room) => {
          const entries = roomExp.get(room.id) ?? [];
          return {
            ...room,
            members: roomMem.get(room.id)?.length ?? 0,
            balance: computeBalance(user.id, entries, roomPay.get(room.id) ?? []),
            expenses: entries.map((item) => ({
              id: item.id,
              title: item.title,
              amount: Number(item.total_amount),
              date: item.created_at,
              mine: item.paid_by === user.id,
            })),
          };
        }),
      });
    } catch {
      return json({ error: "Could not load your groups. Please retry." }, 503);
    }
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
    if (!title) return apiError(400, "MISSING_TITLE", "Please enter an expense title or merchant name.");
    if (!Number.isFinite(parsedTotal) || parsedTotal <= 0) return apiError(400, "INVALID_AMOUNT", "Please enter a valid expense total greater than 0.");
    if (!(await hasRoomAccess(cfg, user.id, roomId))) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "You do not have permission to add expenses to this group.");

    const memRes = await sbRest<Array<{ user_id: string }>>(cfg, `room_members?select=user_id&room_id=eq.${encodeURIComponent(roomId)}`);
    if (!memRes.ok) return apiError(503, "DB_UNAVAILABLE", "Could not load group members.");
    const memberIds = (memRes.data ?? []).map((r) => r.user_id);
    if (!memberIds.includes(user.id)) memberIds.push(user.id);

    const roundedTotal = Math.round((parsedTotal + Number.EPSILON) * 100) / 100;
    const splits = buildEqualSplits(memberIds, roundedTotal);

    const ins = await sbRest<Array<{ id: string; room_id: string; title: string; total_amount: number; paid_by: string; created_at: string }>>(
      cfg,
      "expenses?select=id,room_id,title,total_amount,paid_by,created_at",
      {
        method: "POST",
        prefer: "return=representation",
        body: { room_id: roomId, created_by: user.id, paid_by: user.id, title, total_amount: roundedTotal, split_mode: "equal", splits },
      }
    );
    const created = ins.ok ? ins.data?.[0] : null;
    if (!created) return apiError(500, "EXPENSE_CREATE_FAILED", "Could not save the expense.");

    await sbRest(cfg, `rooms?id=eq.${encodeURIComponent(roomId)}`, { method: "PATCH", body: { updated_at: new Date().toISOString() } });
    return json({ success: true, expense: { id: created.id, roomId: created.room_id, title: created.title, amount: Number(created.total_amount), date: created.created_at, mine: created.paid_by === user.id } }, 201);
  }

  if (method === "POST" && path === "/api/ai/scan-receipt") {
    if (!cfg) return apiError(503, "ROOM_CHECK_UNAVAILABLE", "Could not verify room permissions right now.", { canRetry: true, canUseManualEntry: true });
    const user = await authenticate(request, env, cfg);
    if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required. Please sign in.");

    const retryAfter = checkScanRateLimit(user.id);
    if (retryAfter !== null) {
      return json({ success: false, error: { code: "RATE_LIMIT_EXCEEDED", message: "Too many receipt scans. Please wait a moment.", canRetry: true, canUseManualEntry: true } }, 429, { "Retry-After": String(retryAfter) });
    }

    let form: FormData;
    try { form = await request.formData(); } catch { return apiError(400, "UPLOAD_FAILED", "Invalid multipart upload.", { canRetry: true, canUseManualEntry: true }); }

    const roomId = String(form.get("roomId") || url.searchParams.get("roomId") || "").trim();
    if (!roomId) return apiError(400, "MISSING_ROOM_ID", "A valid roomId is required.", { canRetry: true, canUseManualEntry: true });
    if (!(await hasRoomAccess(cfg, user.id, roomId))) return apiError(403, "FORBIDDEN_ROOM_ACCESS", "You do not have permission to scan receipts for this group room.", { canRetry: false, canUseManualEntry: false });

    const receiptEntry = form.get("receipt");
    if (!receiptEntry || typeof receiptEntry === "string") return apiError(400, "MISSING_IMAGE", "No receipt image was uploaded.", { canRetry: true, canUseManualEntry: true });

    const buffer = Buffer.from(await receiptEntry.arrayBuffer());
    const validated = detectMimeAndValidate(buffer, receiptEntry.type || "");
    if (typeof validated !== "string") return apiError(validated.status, validated.code, validated.message, { canRetry: true, canUseManualEntry: true });

    try {
      const { data, model } = await callGeminiRest(env, buffer, validated);
      if (data.merchant && data.total !== null) {
        const dupRes = await sbRest<Array<{ id: string; title: string }>>(cfg, `expenses?select=id,title&room_id=eq.${encodeURIComponent(roomId)}&total_amount=eq.${data.total}&limit=10`);
        if (dupRes.ok && dupRes.data?.some((r) => String(r.title || "").toLowerCase().includes(data.merchant!.toLowerCase()))) {
          data.possibleDuplicate = true;
          const dupMsg = "An expense with the same merchant and total amount already exists in this group room.";
          if (!data.warnings.includes(dupMsg)) data.warnings.push(dupMsg);
        }
      }
      return json({ success: true, data, meta: { model, requiresReview: true } });
    } catch (err: unknown) {
      if (typeof err === "object" && err !== null && "status" in err && "code" in err && "message" in err) {
        const e = err as { status: number; code: string; message: string };
        return apiError(e.status, e.code, e.message, { canRetry: true, canUseManualEntry: true });
      }
      if (err instanceof InvalidGeminiResponseError) return apiError(502, "INVALID_AI_RESPONSE", "The AI service returned an unreadable response.", { canRetry: true, canUseManualEntry: true });
      if (err instanceof UnreadableReceiptError) return apiError(422, "UNREADABLE_RECEIPT", err.message, { canRetry: true, canUseManualEntry: true });
      return apiError(500, "RECEIPT_SCAN_FAILED", "An unexpected error occurred while scanning the receipt.", { canRetry: true, canUseManualEntry: true });
    }
  }

  return json({ error: "API route not found." }, 404);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return handleApi(request, env, url).catch(() => json({ error: "Service unavailable." }, 503));
    }
    return env.ASSETS.fetch(request);
  },
};
