import crypto from "node:crypto";
import { GoogleGenAI, Type } from "@google/genai";
import { supabaseAdmin } from "../lib/supabase";
import { SupportedReceiptMimeType } from "../middleware/receiptUpload";
import { GeminiServiceError } from "./geminiReceiptService";
import {
  ConfidenceLevel,
  InvalidGeminiResponseError,
  UnreadableReceiptError,
} from "./receiptValidation";

const DEFAULT_GEMINI_MODEL = "gemini-3-flash-preview";
const DEFAULT_FALLBACK_MODEL = "gemini-3.6-flash";
const GEMINI_TIMEOUT_MS = 25_000;

export type ChatIntent = "expense" | "payment" | "debt" | "unknown";

export interface ParsedChatExpenseData {
  intent: ChatIntent;
  payerName: string | null;
  amount: number | null;
  description: string | null;
  date: string | null;
  currency: string | null;
  category: string | null;
  confidence: ConfidenceLevel;
  uncertainFields: string[];
  warnings: string[];
  possibleDuplicate: boolean;
}

export interface ExtractedPaymentProofData {
  payerName: string | null;
  recipientName: string | null;
  amount: number | null;
  currency: string | null;
  date: string | null;
  time: string | null;
  referenceNumber: string | null;
  paymentMethod: string | null;
  transactionStatus: string | null;
  confidence: ConfidenceLevel;
  uncertainFields: string[];
  warnings: string[];
  possibleDuplicate: boolean;
  proofHash: string;
}

export interface GroupSummaryMember {
  userId: string;
  name: string;
  role: string;
  totalPaid: number;
  totalOwed: number;
  totalApprovedPayments: number;
  pendingRepayments: number;
  outstandingBalance: number | null; // Positive = owed money; negative = owes money
  paymentStatus: "settled" | "owes" | "owed" | "needs_review";
}

export interface GroupSummaryExpense {
  id: string;
  title: string;
  payerId: string | null;
  payerName: string;
  amount: number;
  date: string;
  category: string | null;
  confirmedBy: string | null;
  confirmedAt: string | null;
}

export interface GroupFinancialSummary {
  roomId: string;
  roomName: string;
  currency: string;
  overview: {
    totalExpenses: number;
    totalApprovedPayments: number;
    totalPendingRepayments: number;
    totalRejectedRepayments: number;
    expenseCount: number;
    approvedPaymentCount: number;
    pendingRepaymentCount: number;
    totalTransactions: number;
    totalOutstandingBalance: number;
  };
  members: GroupSummaryMember[];
  recentExpenses: GroupSummaryExpense[];
  aiSummary: string | null;
  aiAvailable: boolean;
  aiNotice?: string;
}

export type TextModelInvoker = (params: {
  prompt: string;
  model: string;
  schema?: Record<string, unknown>;
  jsonMode: boolean;
}) => Promise<string>;

export type ProofImageInvoker = (params: {
  imageBuffer: Buffer;
  mimeType: SupportedReceiptMimeType;
  model: string;
}) => Promise<string>;

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function cleanStr(value: unknown, maxLen = 200): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, maxLen) : null;
}

function parseMoney(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? roundMoney(value) : null;
  }
  if (typeof value === "string") {
    const cleaned = value.replace(/[₱$,\s]/g, "");
    if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) && n >= 0 ? roundMoney(n) : null;
  }
  return null;
}

function normalizeCurrency(value: unknown): string | null {
  const s = cleanStr(value, 20);
  if (!s) return null;
  const upper = s.toUpperCase();
  if (upper === "₱" || upper === "PHP" || upper === "PESO" || upper === "PESOS") return "PHP";
  if (/^[A-Z]{3}$/.test(upper)) return upper;
  return null;
}

function validateIsoDate(value: unknown): { date: string | null; invalid: boolean } {
  const raw = cleanStr(value, 30);
  if (!raw) return { date: null, invalid: false };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { date: null, invalid: true };
  const parsed = Date.parse(raw + "T00:00:00Z");
  if (Number.isNaN(parsed)) return { date: null, invalid: true };
  const check = new Date(parsed).toISOString().slice(0, 10);
  if (check !== raw) return { date: null, invalid: true };
  return { date: raw, invalid: false };
}

function normalizeConfidence(value: unknown): ConfidenceLevel {
  return value === "high" || value === "medium" || value === "low" ? value : "medium";
}

function lowerConfidence(current: ConfidenceLevel, cap: ConfidenceLevel): ConfidenceLevel {
  const rank: Record<ConfidenceLevel, number> = { low: 0, medium: 1, high: 2 };
  return rank[current] > rank[cap] ? cap : current;
}

function pushUnique(list: string[], value: string) {
  if (!list.includes(value)) list.push(value);
}

function classifyGeminiError(err: unknown, context: string): never {
  if (
    err instanceof GeminiServiceError ||
    err instanceof InvalidGeminiResponseError ||
    err instanceof UnreadableReceiptError
  ) {
    throw err;
  }

  const msg = err instanceof Error ? err.message : "";
  const status =
    typeof err === "object" && err !== null && "status" in err
      ? Number((err as { status?: unknown }).status)
      : 0;

  if (status === 429 || /quota|resource_exhausted|rate.?limit|429/i.test(msg)) {
    throw new GeminiServiceError(
      429,
      "AI_QUOTA_EXCEEDED",
      `AI quota exceeded while ${context}. You can continue manually.`
    );
  }

  throw new GeminiServiceError(
    503,
    "AI_SERVICE_UNAVAILABLE",
    `AI service is temporarily unavailable while ${context}. You can continue manually.`
  );
}

function getConfiguredApiKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === "your_api_key_here") {
    throw new GeminiServiceError(
      503,
      "AI_SERVICE_UNAVAILABLE",
      "Gemini AI is not configured right now. You can continue with manual entry."
    );
  }
  return key;
}

async function runWithTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new GeminiServiceError(
          504,
          "AI_TIMEOUT",
          `AI request timed out while ${label}. Please try again or continue manually.`
        )
      );
    }, GEMINI_TIMEOUT_MS);
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const defaultTextInvoker: TextModelInvoker = async ({ prompt, model, schema, jsonMode }) => {
  const apiKey = getConfiguredApiKey();
  const ai = new GoogleGenAI({ apiKey, apiVersion: "v1beta" });
  const fallbackModel = process.env.GEMINI_FALLBACK_MODEL?.trim() || DEFAULT_FALLBACK_MODEL;
  const modelsToTry = Array.from(new Set([model, fallbackModel].filter(Boolean)));

  let lastErr: unknown;
  for (let i = 0; i < modelsToTry.length; i++) {
    try {
      const response = await runWithTimeout(
        ai.models.generateContent({
          model: modelsToTry[i],
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          config: {
            temperature: jsonMode ? 0.1 : 0.3,
            ...(jsonMode ? { responseMimeType: "application/json" } : {}),
            ...(schema ? { responseSchema: schema } : {}),
          },
        }),
        "processing your request"
      );
      const text = response.text;
      if (!text || typeof text !== "string") {
        throw new InvalidGeminiResponseError("AI returned an empty response.");
      }
      return text;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : "";
      const status =
        typeof err === "object" && err !== null && "status" in err
          ? Number((err as { status?: unknown }).status)
          : 0;
      if (
        i < modelsToTry.length - 1 &&
        (status === 404 || status === 429 || status === 503 || /high demand|quota|not found|unavailable/i.test(msg))
      ) {
        continue;
      }
      break;
    }
  }
  classifyGeminiError(lastErr, "analyzing content");
};

// ---------------------------------------------------------------------------
// 1. AI CHAT PARSER
// ---------------------------------------------------------------------------

const CHAT_PARSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    intent: { type: Type.STRING, enum: ["expense", "payment", "debt", "unknown"] },
    payerName: { type: Type.STRING, nullable: true },
    amount: { type: Type.NUMBER, nullable: true },
    description: { type: Type.STRING, nullable: true },
    date: { type: Type.STRING, nullable: true },
    currency: { type: Type.STRING, nullable: true },
    category: { type: Type.STRING, nullable: true },
    confidence: { type: Type.STRING, enum: ["high", "medium", "low"] },
    uncertainFields: { type: Type.ARRAY, items: { type: Type.STRING } },
    warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["intent", "confidence", "uncertainFields", "warnings"],
};

const recentChatFingerprintsByRoom = new Map<string, Array<{ key: string; at: number }>>();
const CHAT_DUP_WINDOW_MS = 24 * 60 * 60 * 1000;

export function clearGroupAiCaches() {
  recentChatFingerprintsByRoom.clear();
  recentProofFingerprintsByRoom.clear();
}

export function validateParsedChatResponse(
  raw: unknown,
  senderName: string
): ParsedChatExpenseData {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new InvalidGeminiResponseError("Invalid chat parser response.");
  }
  const obj = raw as Record<string, unknown>;
  const rawIntent = cleanStr(obj.intent, 20);
  const intent: ChatIntent =
    rawIntent === "expense" || rawIntent === "payment" || rawIntent === "debt"
      ? rawIntent
      : "unknown";

  let payerName = cleanStr(obj.payerName, 100);
  if (payerName && /^(i|me|myself|sender)$/i.test(payerName)) {
    payerName = senderName;
  }

  const amount = parseMoney(obj.amount);
  const description = cleanStr(obj.description, 160);
  const currency = normalizeCurrency(obj.currency);
  const category = cleanStr(obj.category, 60);
  const { date, invalid: invalidDate } = validateIsoDate(obj.date);

  const warnings: string[] = [];
  const uncertainFields: string[] = [];
  if (Array.isArray(obj.warnings)) {
    for (const w of obj.warnings) {
      const s = cleanStr(w, 250);
      if (s) pushUnique(warnings, s);
    }
  }
  if (Array.isArray(obj.uncertainFields)) {
    for (const f of obj.uncertainFields) {
      const s = cleanStr(f, 80);
      if (s) pushUnique(uncertainFields, s);
    }
  }

  let confidence = normalizeConfidence(obj.confidence);

  if (invalidDate) {
    pushUnique(uncertainFields, "date");
    pushUnique(warnings, "Date mentioned in message could not be parsed as a valid YYYY-MM-DD date.");
    confidence = lowerConfidence(confidence, "medium");
  }
  if (amount === null || amount <= 0) {
    pushUnique(uncertainFields, "amount");
    pushUnique(warnings, "Transaction amount is missing or unclear. Please enter it before confirming.");
    confidence = lowerConfidence(confidence, "low");
  }
  if (!payerName) {
    pushUnique(uncertainFields, "payerName");
    pushUnique(warnings, "Payer could not be clearly identified from the message.");
    confidence = lowerConfidence(confidence, "medium");
  }
  if (!description) {
    pushUnique(uncertainFields, "description");
    pushUnique(warnings, "Expense description is missing or unclear.");
    confidence = lowerConfidence(confidence, "medium");
  }
  if (!currency) {
    pushUnique(uncertainFields, "currency");
    pushUnique(warnings, "Currency was not explicitly stated in the message.");
  }
  if (intent === "unknown") {
    pushUnique(warnings, "Message does not clearly describe an expense, payment, or debt.");
    confidence = "low";
  }

  if (uncertainFields.length > 0 && confidence === "high") {
    confidence = "medium";
  }

  return {
    intent,
    payerName,
    amount,
    description,
    date,
    currency,
    category,
    confidence,
    uncertainFields,
    warnings,
    possibleDuplicate: false,
  };
}

export async function parseChatMessageWithGemini(params: {
  roomId: string;
  message: string;
  senderName: string;
  memberNames?: string[];
  invoker?: TextModelInvoker;
}): Promise<{ data: ParsedChatExpenseData; model: string }> {
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const invoker = params.invoker ?? defaultTextInvoker;
  const today = new Date().toISOString().slice(0, 10);

  const prompt = `You are an AI expense chat parser for AmbagUp (Filipino / English / Taglish group expense app).
Analyze this chat message sent by "${params.senderName}" on ${today}.
Known group members: ${(params.memberNames ?? [params.senderName]).join(", ")}.

Message:
"""
${params.message}
"""

Extraction rules:
1. Classify intent: "expense" (someone paid for a shared purchase), "payment" (someone paid/repaid another member), "debt" (someone owes money), or "unknown".
2. Identify payerName: if message uses "I" / "me" / "ako" / "ko" ("nagbayad ako", "binayaran ko"), set payerName to "${params.senderName}". If ambiguous (e.g. "We spent..."), set payerName to null and add "payerName" to uncertainFields.
3. Extract numeric amount ONLY if stated (understand Filipino shorthand: "1.5k" = 1500, "2k" = 2000, "5h" = 500, "P500" / "₱500" = 500); otherwise null.
4. Extract a concise description (e.g. "Lunch", "Transportation", "Groceries").
5. Extract date in YYYY-MM-DD ONLY if explicitly referenced (e.g. "yesterday" / "kahapon", "Dec 18"); otherwise null.
6. Set currency to "PHP" if pesos / ₱ / php / "p" / Tagalog context ("pesos", "piso", "nagbayad", "ambag") is indicated; 3-letter ISO code if another currency is stated; otherwise null.
7. Never invent missing fields. Flag ambiguous or missing fields in uncertainFields and add helpful warnings.`;

  const rawText = await invoker({
    prompt,
    model,
    schema: CHAT_PARSE_SCHEMA,
    jsonMode: true,
  });

  let parsed: unknown;
  try {
    parsed = JSON.parse(
      rawText.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "")
    );
  } catch {
    throw new InvalidGeminiResponseError("AI returned invalid JSON while parsing chat message.");
  }

  const data = validateParsedChatResponse(parsed, params.senderName);

  // Flag repeated chat expense messages in this room
  const now = Date.now();
  const cutoff = now - CHAT_DUP_WINDOW_MS;
  const normalizedKey = crypto
    .createHash("sha256")
    .update(
      `${params.message.trim().toLowerCase()}|${data.amount ?? ""}|${(data.description ?? "").toLowerCase()}`
    )
    .digest("hex")
    .slice(0, 24);

  const list = (recentChatFingerprintsByRoom.get(params.roomId) ?? []).filter(
    (entry) => entry.at > cutoff
  );
  if (list.some((entry) => entry.key === normalizedKey)) {
    data.possibleDuplicate = true;
    pushUnique(
      data.warnings,
      "This looks like a repeated expense message recently parsed in this group. Please confirm it is not a duplicate."
    );
  }
  list.push({ key: normalizedKey, at: now });
  recentChatFingerprintsByRoom.set(params.roomId, list.slice(-100));

  return { data, model };
}

// ---------------------------------------------------------------------------
// 2. PAYMENT PROOF EXTRACTION
// ---------------------------------------------------------------------------

export const PAYMENT_PROOF_PROMPT = `You are a payment proof / transaction screenshot extraction engine for AmbagUp.
Analyze the uploaded payment screenshot (e.g. GCash, Maya, BPI, BDO, UnionBank, GoTyme, SeaBank, bank transfer, or receipt) and extract ONLY what is clearly visible.

Strict rules:
1. Never invent, guess, or fabricate missing fields. Use null for any field not clearly visible.
2. Set isPaymentProof=false if the image is not a payment proof/transaction screenshot or is completely unreadable.
3. Extract: payerName (sender), recipientName (receiver), amount (number), currency ("PHP" when Philippine peso indicated, else 3-letter ISO or null), date (YYYY-MM-DD if clearly visible, else null), time (HH:MM 24h if visible, else null), referenceNumber, paymentMethod (e.g. "GCash", "Maya", "BPI", "Bank Transfer"), transactionStatus (e.g. "Successful", "Completed", "Pending", "Failed" if visibly printed).
4. List blurry/unreadable/uncertain field names in uncertainFields and explain issues in warnings.
5. Set confidence to "high", "medium", or "low".`;

const PAYMENT_PROOF_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    isPaymentProof: { type: Type.BOOLEAN },
    payerName: { type: Type.STRING, nullable: true },
    recipientName: { type: Type.STRING, nullable: true },
    amount: { type: Type.NUMBER, nullable: true },
    currency: { type: Type.STRING, nullable: true },
    date: { type: Type.STRING, nullable: true },
    time: { type: Type.STRING, nullable: true },
    referenceNumber: { type: Type.STRING, nullable: true },
    paymentMethod: { type: Type.STRING, nullable: true },
    transactionStatus: { type: Type.STRING, nullable: true },
    confidence: { type: Type.STRING, enum: ["high", "medium", "low"] },
    uncertainFields: { type: Type.ARRAY, items: { type: Type.STRING } },
    warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["isPaymentProof", "confidence", "uncertainFields", "warnings"],
};

const defaultProofInvoker: ProofImageInvoker = async ({ imageBuffer, mimeType, model }) => {
  const apiKey = getConfiguredApiKey();
  const ai = new GoogleGenAI({ apiKey, apiVersion: "v1beta" });
  const fallbackModel = process.env.GEMINI_FALLBACK_MODEL?.trim() || DEFAULT_FALLBACK_MODEL;
  const modelsToTry = Array.from(new Set([model, fallbackModel].filter(Boolean)));

  let lastErr: unknown;
  for (let i = 0; i < modelsToTry.length; i++) {
    try {
      const response = await runWithTimeout(
        ai.models.generateContent({
          model: modelsToTry[i],
          contents: [
            {
              role: "user",
              parts: [
                { text: PAYMENT_PROOF_PROMPT },
                {
                  inlineData: {
                    mimeType,
                    data: imageBuffer.toString("base64"),
                  },
                },
              ],
            },
          ],
          config: {
            temperature: 0.1,
            responseMimeType: "application/json",
            responseSchema: PAYMENT_PROOF_SCHEMA,
          },
        }),
        "analyzing payment proof"
      );
      const text = response.text;
      if (!text || typeof text !== "string") {
        throw new InvalidGeminiResponseError("AI returned an empty payment proof response.");
      }
      return text;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : "";
      const status =
        typeof err === "object" && err !== null && "status" in err
          ? Number((err as { status?: unknown }).status)
          : 0;
      if (
        i < modelsToTry.length - 1 &&
        (status === 404 || status === 429 || status === 503 || /high demand|quota|not found|unavailable/i.test(msg))
      ) {
        continue;
      }
      break;
    }
  }
  classifyGeminiError(lastErr, "analyzing the payment screenshot");
};

const recentProofFingerprintsByRoom = new Map<
  string,
  Array<{ hash: string; ref: string | null; at: number }>
>();

export function validatePaymentProofResponse(
  raw: unknown,
  proofHash: string
): ExtractedPaymentProofData {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new InvalidGeminiResponseError("Invalid payment proof AI response.");
  }
  const obj = raw as Record<string, unknown>;
  if (obj.isPaymentProof === false) {
    throw new UnreadableReceiptError(
      "The uploaded image does not appear to be a readable payment proof screenshot. Please upload a clearer screenshot or submit details manually."
    );
  }

  const payerName = cleanStr(obj.payerName, 120);
  const recipientName = cleanStr(obj.recipientName, 120);
  const amount = parseMoney(obj.amount);
  const currency = normalizeCurrency(obj.currency);
  const { date, invalid: invalidDate } = validateIsoDate(obj.date);
  const time = cleanStr(obj.time, 20);
  const referenceNumber = cleanStr(obj.referenceNumber, 120);
  const paymentMethod = cleanStr(obj.paymentMethod, 60);
  const transactionStatus = cleanStr(obj.transactionStatus, 60);

  if (amount === null && !referenceNumber && !payerName && !recipientName && !paymentMethod) {
    throw new UnreadableReceiptError(
      "No transaction details could be extracted from this image. Please retake the screenshot or enter payment details manually."
    );
  }

  const warnings: string[] = [];
  const uncertainFields: string[] = [];
  if (Array.isArray(obj.warnings)) {
    for (const w of obj.warnings) {
      const s = cleanStr(w, 250);
      if (s) pushUnique(warnings, s);
    }
  }
  if (Array.isArray(obj.uncertainFields)) {
    for (const f of obj.uncertainFields) {
      const s = cleanStr(f, 80);
      if (s) pushUnique(uncertainFields, s);
    }
  }

  let confidence = normalizeConfidence(obj.confidence);

  if (amount === null || amount <= 0) {
    pushUnique(uncertainFields, "amount");
    pushUnique(warnings, "Transaction amount could not be reliably extracted.");
    confidence = lowerConfidence(confidence, "low");
  }
  if (invalidDate) {
    pushUnique(uncertainFields, "date");
    pushUnique(warnings, "Transaction date appears invalid or unreadable.");
    confidence = lowerConfidence(confidence, "medium");
  }
  if (!referenceNumber) {
    pushUnique(uncertainFields, "referenceNumber");
    pushUnique(warnings, "Reference number was not found on this screenshot.");
  }
  if (!payerName) {
    pushUnique(uncertainFields, "payerName");
    pushUnique(warnings, "Sender/payer name is not clearly visible on the screenshot.");
  }
  if (!recipientName) {
    pushUnique(uncertainFields, "recipientName");
    pushUnique(warnings, "Recipient name is not clearly visible on the screenshot.");
  }
  if (transactionStatus && /fail|declin|cancel|error|pending|processing/i.test(transactionStatus)) {
    pushUnique(uncertainFields, "transactionStatus");
    pushUnique(
      warnings,
      `Screenshot indicates transaction status "${transactionStatus}". Treasurer must verify funds were actually received.`
    );
    confidence = lowerConfidence(confidence, "low");
  }

  if (uncertainFields.length > 0 && confidence === "high") {
    confidence = "medium";
  }

  return {
    payerName,
    recipientName,
    amount,
    currency,
    date,
    time,
    referenceNumber,
    paymentMethod,
    transactionStatus,
    confidence,
    uncertainFields,
    warnings,
    possibleDuplicate: false,
    proofHash,
  };
}

export async function extractPaymentProofWithGemini(params: {
  userId:string;
  roomId: string;
  imageBuffer: Buffer;
  mimeType: SupportedReceiptMimeType;
  proofHash: string;
  invoker?: ProofImageInvoker;
}): Promise<{ data: ExtractedPaymentProofData; model: string }> {
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const invoker = params.invoker ?? defaultProofInvoker;
  const rawText = await invoker({
    imageBuffer: params.imageBuffer,
    mimeType: params.mimeType,
    model,
  });

  let parsed: unknown;
  try {
    parsed = JSON.parse(
      rawText.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "")
    );
  } catch {
    throw new InvalidGeminiResponseError("AI returned invalid JSON for payment proof.");
  }

  const data = validatePaymentProofResponse(parsed, params.proofHash);

  // Duplicate payment proof detection (in-memory cache + Supabase `public.payments`)
  const now = Date.now();
  const cutoff = now - CHAT_DUP_WINDOW_MS;
  const refNorm = data.referenceNumber ? data.referenceNumber.toLowerCase() : null;
  const key=JSON.stringify([params.roomId,params.userId]);
  const cached = (recentProofFingerprintsByRoom.get(key) ?? []).filter(
    (e) => e.at > cutoff
  );

  if (cached.some((e) => e.hash === params.proofHash)) {
    data.possibleDuplicate = true;
    pushUnique(
      data.warnings,
      "This exact payment screenshot was recently uploaded in this group room."
    );
  } else if (refNorm && cached.some((e) => e.ref === refNorm)) {
    data.possibleDuplicate = true;
    pushUnique(
      data.warnings,
      `Reference number "${data.referenceNumber}" was already scanned recently in this group room.`
    );
  }

  cached.push({ hash: params.proofHash, ref: refNorm, at: now });
  recentProofFingerprintsByRoom.set(key, cached.slice(-100));

  if (!data.possibleDuplicate && supabaseAdmin) {
    const checks = [];
    checks.push(
      supabaseAdmin
        .from("payments")
        .select("id, reference_number, status")
        .eq("room_id", params.roomId).eq("user_id",params.userId)
        .eq("proof_hash", params.proofHash)
        .limit(1)
    );
    if (data.referenceNumber) {
      checks.push(
        supabaseAdmin
          .from("payments")
          .select("id, reference_number, status")
          .eq("room_id", params.roomId).eq("user_id",params.userId)
          .eq("reference_number", data.referenceNumber)
          .limit(1)
      );
    }
    const results = await Promise.all(checks);
    if (results.some((r) => !r.error && r.data && r.data.length > 0)) {
      data.possibleDuplicate = true;
      pushUnique(
        data.warnings,
        "A payment with this same screenshot or reference number is already recorded in this group."
      );
    }
  }

  return { data, model };
}

// ---------------------------------------------------------------------------
// 3. AUTHORITATIVE GROUP SUMMARY + GEMINI NARRATIVE
// ---------------------------------------------------------------------------

export interface SummaryDbInput {
  roomId: string;
  roomName: string;
  members: Array<{ userId: string; name: string; role: string }>;
  expenses: Array<{
    id: string;
    title: string;
    total_amount: number;
    paid_by: string | null;
    splits: unknown;
    created_at: string;
    expense_date?: string | null;
    category?: string | null;
    confirmed_by?: string | null;
    confirmed_at?: string | null;
  }>;
  payments: Array<{
    id: string;
    expense_id: string | null;
    user_id: string | null;
    amount: number;
    status: string;
    created_at: string;
  }>;
}

function toCents(n: unknown): number {
  const num = Number(n);
  if (!Number.isFinite(num) || num < 0) return NaN;
  const c = Math.round(num * 100);
  return Number.isSafeInteger(c) ? c : NaN;
}

/**
 * Pure backend financial calculation in integer centavos.
 * Gemini NEVER computes or alters these balances.
 */
export function computeGroupFinancialSummary(input: SummaryDbInput): GroupFinancialSummary {
  const nameById = new Map(input.members.map((m) => [m.userId, m.name]));
  const paidCents = new Map<string, number>();
  const owedCents = new Map<string, number>();
  const approvedPayCents = new Map<string, number>();
  const pendingPayCents = new Map<string, number>();
  const netCents = new Map<string, number>();
  const invalidBalance = new Set<string>();

  for (const m of input.members) {
    paidCents.set(m.userId, 0);
    owedCents.set(m.userId, 0);
    approvedPayCents.set(m.userId, 0);
    pendingPayCents.set(m.userId, 0);
    netCents.set(m.userId, 0);
  }

  let totalExpensesCents = 0;
  const expenseById = new Map(input.expenses.map((e) => [e.id, e]));

  for (const exp of input.expenses) {
    const amt = toCents(exp.total_amount);
    if (!Number.isFinite(amt)) continue;
    totalExpensesCents += amt;

    if (exp.paid_by) {
      paidCents.set(exp.paid_by, (paidCents.get(exp.paid_by) ?? 0) + amt);
      netCents.set(exp.paid_by, (netCents.get(exp.paid_by) ?? 0) + amt);
    }

    if (exp.splits && typeof exp.splits === "object" && !Array.isArray(exp.splits)) {
      const entries = Object.entries(exp.splits as Record<string, unknown>);
      const parsed = entries.map(([uid, val]) => [uid, toCents(val)] as const);
      const sum = parsed.reduce((s, [, v]) => s + v, 0);
      if (parsed.length > 0 && sum === amt) {
        for (const [uid, share] of parsed) {
          owedCents.set(uid, (owedCents.get(uid) ?? 0) + share);
          netCents.set(uid, (netCents.get(uid) ?? 0) - share);
        }
      } else {
        for (const m of input.members) invalidBalance.add(m.userId);
      }
    }
  }

  let totalApprovedCents = 0;
  let totalPendingCents = 0;
  let totalRejectedCents = 0;
  let approvedCount = 0;
  let pendingCount = 0;

  for (const pay of input.payments) {
    const amt = toCents(pay.amount);
    if (!Number.isFinite(amt)) continue;

    if (pay.status === "verified" || pay.status === "paid") {
      totalApprovedCents += amt;
      approvedCount++;
      if (pay.user_id) {
        approvedPayCents.set(pay.user_id, (approvedPayCents.get(pay.user_id) ?? 0) + amt);
        netCents.set(pay.user_id, (netCents.get(pay.user_id) ?? 0) + amt);
      }
      const linked = pay.expense_id ? expenseById.get(pay.expense_id) : null;
      if (linked?.paid_by && linked.paid_by !== pay.user_id) {
        netCents.set(linked.paid_by, (netCents.get(linked.paid_by) ?? 0) - amt);
      }
    } else if (
      pay.status === "pending" ||
      pay.status === "pending_verification" ||
      pay.status === "processing"
    ) {
      totalPendingCents += amt;
      pendingCount++;
      if (pay.user_id) {
        pendingPayCents.set(pay.user_id, (pendingPayCents.get(pay.user_id) ?? 0) + amt);
      }
    } else if (
      pay.status === "rejected" ||
      pay.status === "failed" ||
      pay.status === "expired" ||
      pay.status === "cancelled" ||
      pay.status === "refunded"
    ) {
      totalRejectedCents += amt;
    }
  }

  let totalOutstandingCents = 0;
  const members: GroupSummaryMember[] = input.members.map((m) => {
    const isInvalid = invalidBalance.has(m.userId);
    const net = isInvalid ? null : (netCents.get(m.userId) ?? 0);
    if (net !== null && net < 0) {
      totalOutstandingCents += Math.abs(net);
    }
    const paymentStatus: GroupSummaryMember["paymentStatus"] =
      net === null ? "needs_review" : net === 0 ? "settled" : net < 0 ? "owes" : "owed";

    return {
      userId: m.userId,
      name: m.name,
      role: m.role,
      totalPaid: (paidCents.get(m.userId) ?? 0) / 100,
      totalOwed: (owedCents.get(m.userId) ?? 0) / 100,
      totalApprovedPayments: (approvedPayCents.get(m.userId) ?? 0) / 100,
      pendingRepayments: (pendingPayCents.get(m.userId) ?? 0) / 100,
      outstandingBalance: net === null ? null : net / 100,
      paymentStatus,
    };
  });

  const recentExpenses: GroupSummaryExpense[] = [...input.expenses]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, 15)
    .map((e) => ({
      id: e.id,
      title: e.title,
      payerId: e.paid_by,
      payerName: (e.paid_by && nameById.get(e.paid_by)) || "Group member",
      amount: Number(e.total_amount),
      date: e.expense_date || e.created_at.slice(0, 10),
      category: e.category ?? null,
      confirmedBy: e.confirmed_by ?? null,
      confirmedAt: e.confirmed_at ?? null,
    }));

  return {
    roomId: input.roomId,
    roomName: input.roomName,
    currency: "PHP",
    overview: {
      totalExpenses: totalExpensesCents / 100,
      totalApprovedPayments: totalApprovedCents / 100,
      totalPendingRepayments: totalPendingCents / 100,
      totalRejectedRepayments: totalRejectedCents / 100,
      expenseCount: input.expenses.length,
      approvedPaymentCount: approvedCount,
      pendingRepaymentCount: pendingCount,
      totalTransactions: input.expenses.length + approvedCount,
      totalOutstandingBalance: totalOutstandingCents / 100,
    },
    members,
    recentExpenses,
    aiSummary: null,
    aiAvailable: false,
  };
}

export async function enrichGroupSummaryWithGemini(
  summary: GroupFinancialSummary,
  invoker: TextModelInvoker = defaultTextInvoker
): Promise<GroupFinancialSummary> {
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

  const verifiedFacts = {
    groupName: summary.roomName,
    currency: summary.currency,
    overview: summary.overview,
    topExpenses: summary.recentExpenses.slice(0, 5).map((e) => ({
      title: e.title,
      payer: e.payerName,
      amount: e.amount,
      date: e.date,
    })),
    members: summary.members.map((m) => ({
      name: m.name,
      paid: m.totalPaid,
      owed: m.totalOwed,
      approvedPayments: m.totalApprovedPayments,
      pendingRepayments: m.pendingRepayments,
      balance: m.outstandingBalance,
      status: m.paymentStatus,
    })),
  };

  const prompt = `You are a concise financial assistant for AmbagUp.
Write a clear, friendly 3 to 5 sentence summary explaining this group's verified financial status.
CRITICAL RULES:
- Use ONLY the exact numbers provided in the JSON below.
- NEVER invent, modify, estimate, or recalculate any balances or amounts.
- Mention total spending, biggest expense(s), outstanding balances, and any pending repayments awaiting Treasurer approval.
- Format Philippine Peso amounts with ₱. Plain text only (no markdown headings or code blocks).

Verified Database Summary:
${JSON.stringify(verifiedFacts, null, 2)}`;

  try {
    const narrative = await invoker({ prompt, model, jsonMode: false });
    return {
      ...summary,
      aiSummary: narrative.trim().slice(0, 1200),
      aiAvailable: true,
    };
  } catch (err) {
    const notice =
      err instanceof GeminiServiceError
        ? err.message
        : "AI explanation is temporarily unavailable. All financial figures above are verified directly from the database.";
    return {
      ...summary,
      aiSummary: null,
      aiAvailable: false,
      aiNotice: notice,
    };
  }
}

export interface GroupAssistantResult {
  reply: string;
  containsExpense: boolean;
  expenseDraft: ParsedChatExpenseData | null;
  model: string;
}

const ASSISTANT_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: Type.OBJECT,
  properties: {
    reply: { type: Type.STRING },
    containsExpense: { type: Type.BOOLEAN },
    expense: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        intent: { type: Type.STRING, enum: ["expense", "payment", "debt", "unknown"] },
        payerName: { type: Type.STRING, nullable: true },
        amount: { type: Type.NUMBER, nullable: true },
        description: { type: Type.STRING, nullable: true },
        date: { type: Type.STRING, nullable: true },
        currency: { type: Type.STRING, nullable: true },
        category: { type: Type.STRING, nullable: true },
        confidence: { type: Type.STRING, enum: ["high", "medium", "low"] },
        uncertainFields: { type: Type.ARRAY, items: { type: Type.STRING } },
        warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
    },
  },
  required: ["reply", "containsExpense"],
};

export async function askGroupAssistantWithGemini(params: {
  roomId: string;
  message: string;
  senderName: string;
  summary: GroupFinancialSummary;
  recentMessages?: Array<{ senderName: string; text: string; type?: string }>;
  invoker?: TextModelInvoker;
}): Promise<GroupAssistantResult> {
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const invoker = params.invoker ?? defaultTextInvoker;
  const today = new Date().toISOString().slice(0, 10);

  const ledgerFacts = {
    groupName: params.summary.roomName,
    currency: params.summary.currency,
    overview: params.summary.overview,
    members: params.summary.members.map((m) => ({
      name: m.name,
      role: m.role,
      paid: m.totalPaid,
      owed: m.totalOwed,
      approvedPayments: m.totalApprovedPayments,
      pendingRepayments: m.pendingRepayments,
      outstandingBalance: m.outstandingBalance,
      status: m.paymentStatus,
    })),
    recentExpenses: params.summary.recentExpenses.slice(0, 10).map((e) => ({
      title: e.title,
      payer: e.payerName,
      amount: e.amount,
      date: e.date,
    })),
  };

  const recentChat = (params.recentMessages ?? [])
    .slice(-12)
    .map((m) => `${m.senderName}: ${m.text}`)
    .join("\n");

  const prompt = `You are AmbagAI, the smart, friendly AI assistant inside an AmbagUp group expense chat (supporting English, Tagalog, and Taglish).
Today is ${today}. The user messaging you is "${params.senderName}".

VERIFIED SUPABASE GROUP LEDGER (authoritative financial truth):
${JSON.stringify(ledgerFacts, null, 2)}

RECENT GROUP CHAT HISTORY:
${recentChat || "(No prior messages yet)"}

USER MESSAGE:
"""
${params.message}
"""

INSTRUCTIONS:
1. Answer naturally, concisely (2-4 short sentences or short bullets), and accurately in the same language/tone (English or Taglish) as the user.
2. STRICT ACCURACY: Whenever quoting group totals, member balances, expenses, or repayments, use ONLY the exact verified numbers from the JSON ledger above. Never invent or hallucinate expenses or balances. Format pesos with ₱.
3. Understand Filipino/Taglish shorthand ("1.5k"=1500, "5h"=500, "nagbayad ako"/"binayaran ko"=sender paid, "hati-hati"/"ambag"=equal split, "utang"=owes).
4. If the user asks a math/split question (e.g. "split 1,250 for 5 people"), calculate it accurately and clearly state it's a calculation, not saved yet.
5. Set containsExpense=true ONLY if the user is reporting a real expense, payment, or debt to log (e.g. "I paid 500 for lunch", "nagbayad ako 1.5k sa van"). When containsExpense=true:
   - Populate the "expense" object accurately (never invent missing fields; use null if missing).
   - In "reply", summarize what you drafted and remind the user to review and click Confirm Expense below (never say it is already saved).
6. When the user is just asking a question, greeting, or chatting (e.g. "who owes what?", "magkano total?", "hi"), set containsExpense=false and expense=null.
7. Plain text only in "reply" (no markdown code fences).`;

  const rawText = await invoker({
    prompt,
    model,
    schema: ASSISTANT_RESPONSE_SCHEMA,
    jsonMode: true,
  });

  let parsed: unknown;
  try {
    parsed = JSON.parse(
      rawText.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "")
    );
  } catch {
    throw new InvalidGeminiResponseError("AI assistant returned invalid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new InvalidGeminiResponseError("AI assistant returned an invalid JSON payload.");
  }

  const obj = parsed as Record<string, unknown>;
  const reply = cleanStr(obj.reply, 1500);
  if (!reply) {
    throw new InvalidGeminiResponseError("AI assistant returned an empty reply.");
  }

  const containsExpense = obj.containsExpense === true && Boolean(obj.expense && typeof obj.expense === "object");
  let expenseDraft: ParsedChatExpenseData | null = null;
  if (containsExpense && obj.expense) {
    expenseDraft = validateParsedChatResponse(obj.expense, params.senderName);
  }

  return {
    reply,
    containsExpense: Boolean(expenseDraft),
    expenseDraft,
    model,
  };
}
