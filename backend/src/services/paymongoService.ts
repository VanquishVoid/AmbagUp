import { Buffer } from "node:buffer";
import crypto from "node:crypto";

export type PaymentLifecycleStatus =
  | "pending"
  | "pending_verification"
  | "processing"
  | "paid"
  | "verified"
  | "failed"
  | "expired"
  | "cancelled"
  | "rejected"
  | "refunded";

export type DigitalPaymentMethodCode = "gcash" | "paymaya" | "qrph" | "grab_pay";
export type ManualPaymentMethodCode = "manual_gcash" | "bank_transfer" | "cash" | "other";
export type PaymentMethodCode = DigitalPaymentMethodCode | ManualPaymentMethodCode;
export type PaymentChannel = "paymongo" | "manual";
export type GatewayMode = "sandbox" | "live";

export interface PaymentMethodOption {
  code: PaymentMethodCode;
  name: string;
  channel: PaymentChannel;
  description: string;
  provider: "paymongo" | "manual";
  badge?: string;
}

export interface RoomPaymentInstructions {
  gcashName?: string;
  gcashNumber?: string;
  bankName?: string;
  bankAccountName?: string;
  bankAccountNumber?: string;
  cashNotes?: string;
  otherNotes?: string;
}

export interface PayMongoConfig {
  configured: boolean;
  secretKey: string;
  publicKey: string;
  webhookSecret: string;
  baseUrl: string;
  mode: GatewayMode | null;
  enabledDigitalMethods: DigitalPaymentMethodCode[];
}

export class PayMongoError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "PayMongoError";
    this.status = status;
    this.code = code;
  }
}

const ALL_DIGITAL_METHODS: Record<DigitalPaymentMethodCode, Omit<PaymentMethodOption, "badge">> = {
  gcash: {
    code: "gcash",
    name: "GCash",
    channel: "paymongo",
    provider: "paymongo",
    description: "Pay directly with your GCash wallet via secure PayMongo checkout.",
  },
  paymaya: {
    code: "paymaya",
    name: "Maya",
    channel: "paymongo",
    provider: "paymongo",
    description: "Pay seamlessly using your Maya wallet via PayMongo checkout.",
  },
  qrph: {
    code: "qrph",
    name: "QR Ph",
    channel: "paymongo",
    provider: "paymongo",
    description: "Scan a universal QR Ph code from any participating PH bank or e-wallet.",
  },
  grab_pay: {
    code: "grab_pay",
    name: "GrabPay",
    channel: "paymongo",
    provider: "paymongo",
    description: "Pay with your GrabPay wallet through PayMongo checkout.",
  },
};

export const MANUAL_PAYMENT_METHODS: readonly PaymentMethodOption[] = [
  {
    code: "manual_gcash",
    name: "Manual GCash Transfer",
    channel: "manual",
    provider: "manual",
    description: "Send via GCash directly to the group recipient and upload your receipt for Treasurer verification.",
  },
  {
    code: "bank_transfer",
    name: "Bank Transfer",
    channel: "manual",
    provider: "manual",
    description: "Send via InstaPay / PESONet bank transfer and submit your reference number & proof.",
  },
  {
    code: "cash",
    name: "Cash",
    channel: "manual",
    provider: "manual",
    description: "Pay in person and log the hand-off for your group Treasurer to confirm.",
  },
  {
    code: "other",
    name: "Other",
    channel: "manual",
    provider: "manual",
    description: "Use another agreed settlement method and attach proof for Treasurer review.",
  },
];

const DEFAULT_PAYMONGO_METHODS: DigitalPaymentMethodCode[] = ["gcash", "paymaya", "qrph"];
const VALID_DIGITAL_SET = new Set<string>(Object.keys(ALL_DIGITAL_METHODS));
const VALID_MANUAL_SET = new Set<string>(MANUAL_PAYMENT_METHODS.map((m) => m.code));

export function isDigitalMethod(code: string): code is DigitalPaymentMethodCode {
  return VALID_DIGITAL_SET.has(code);
}

export function isManualMethod(code: string): code is ManualPaymentMethodCode {
  return VALID_MANUAL_SET.has(code);
}

export function isSettledPaymentStatus(status: string): boolean {
  return status === "verified" || status === "paid";
}

export function isPendingVerificationStatus(status: string): boolean {
  return status === "pending" || status === "pending_verification";
}

export function toStatusLabel(status: string): string {
  switch (status) {
    case "paid":
      return "Paid";
    case "verified":
      return "Approved";
    case "pending_verification":
      return "Awaiting Verification";
    case "processing":
      return "Processing";
    case "failed":
      return "Failed";
    case "expired":
      return "Expired";
    case "cancelled":
      return "Cancelled";
    case "rejected":
      return "Rejected";
    case "refunded":
      return "Refunded";
    case "pending":
    default:
      return "Pending";
  }
}

export function normalizePaymentInstructions(input: unknown): RoomPaymentInstructions {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const src = input as Record<string, unknown>;
  const clean = (k: string, max = 140) => {
    const v = src[k];
    return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;
  };
  const out: RoomPaymentInstructions = {};
  const gcashName = clean("gcashName", 80);
  const gcashNumber = clean("gcashNumber", 30);
  const bankName = clean("bankName", 80);
  const bankAccountName = clean("bankAccountName", 80);
  const bankAccountNumber = clean("bankAccountNumber", 40);
  const cashNotes = clean("cashNotes", 240);
  const otherNotes = clean("otherNotes", 240);
  if (gcashName) out.gcashName = gcashName;
  if (gcashNumber) out.gcashNumber = gcashNumber;
  if (bankName) out.bankName = bankName;
  if (bankAccountName) out.bankAccountName = bankAccountName;
  if (bankAccountNumber) out.bankAccountNumber = bankAccountNumber;
  if (cashNotes) out.cashNotes = cashNotes;
  if (otherNotes) out.otherNotes = otherNotes;
  return out;
}

export function validateProofAttachment(
  value: unknown
): { valid: true; value: string | null } | { valid: false; error: string } {
  if (value === null || value === undefined || value === "") {
    return { valid: true, value: null };
  }
  if (typeof value !== "string") {
    return { valid: false, error: "Invalid payment proof format." };
  }
  const trimmed = value.trim();
  if (!trimmed) return { valid: true, value: null };
  if (trimmed.startsWith("data:")) {
    if (!/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
      return { valid: false, error: "Payment proof must be a valid JPG, PNG, or WebP image." };
    }
    if (trimmed.length > 900_000) {
      return { valid: false, error: "Compressed payment proof image is too large." };
    }
    return { valid: true, value: trimmed };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || trimmed.length > 2048) {
      return { valid: false, error: "Payment proof URL must use HTTPS." };
    }
    return { valid: true, value: trimmed };
  } catch {
    return { valid: false, error: "Invalid payment proof URL." };
  }
}

export function getPayMongoConfig(
  env: Record<string, string | undefined> = process.env
): PayMongoConfig {
  const secretKey = (env.PAYMONGO_SECRET_KEY || "").trim();
  const publicKey = (env.PAYMONGO_PUBLIC_KEY || "").trim();
  const webhookSecret = (env.PAYMONGO_WEBHOOK_SECRET || "").trim();
  const rawBaseUrl = (env.PAYMONGO_BASE_URL || "https://api.paymongo.com/v1").trim();
  const baseUrl = rawBaseUrl.replace(/\/+$/, "");

  const isPlaceholder =
    !secretKey ||
    secretKey.includes("your_") ||
    secretKey === "sk_test_replace_me" ||
    (!secretKey.startsWith("sk_test_") && !secretKey.startsWith("sk_live_"));

  const configured = !isPlaceholder;
  const mode: GatewayMode | null = !configured
    ? null
    : secretKey.startsWith("sk_live_")
      ? "live"
      : "sandbox";

  let enabledDigitalMethods: DigitalPaymentMethodCode[] = [];
  if (configured) {
    const rawList = (env.PAYMONGO_ENABLED_METHODS || "").trim();
    if (rawList) {
      enabledDigitalMethods = rawList
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter((s): s is DigitalPaymentMethodCode => isDigitalMethod(s));
    } else {
      enabledDigitalMethods = [...DEFAULT_PAYMONGO_METHODS];
    }
  }

  return {
    configured,
    secretKey: configured ? secretKey : "",
    publicKey,
    webhookSecret,
    baseUrl,
    mode,
    enabledDigitalMethods,
  };
}

export function getAvailablePaymentMethods(config: PayMongoConfig): {
  digital: PaymentMethodOption[];
  manual: PaymentMethodOption[];
  gatewayConfigured: boolean;
  gatewayMode: GatewayMode | null;
} {
  const digital: PaymentMethodOption[] = config.configured
    ? config.enabledDigitalMethods.map((code) => ({
        ...ALL_DIGITAL_METHODS[code],
        badge: config.mode === "sandbox" ? "Sandbox" : "Instant",
      }))
    : [];

  return {
    digital,
    manual: [...MANUAL_PAYMENT_METHODS],
    gatewayConfigured: config.configured,
    gatewayMode: config.mode,
  };
}

export interface CreateCheckoutInput {
  paymentId: string;
  roomId: string;
  roomName: string;
  userId: string;
  userName: string;
  userEmail?: string;
  expenseId?: string | null;
  expenseTitle?: string | null;
  amountCents: number;
  method: DigitalPaymentMethodCode;
  referenceNumber: string;
  successUrl: string;
  cancelUrl: string;
  idempotencyKey?: string;
}

export interface PayMongoCheckoutResult {
  sessionId: string;
  checkoutUrl: string;
  paymentIntentId: string | null;
  expiresAt: string | null;
  mode: GatewayMode;
  status: PaymentLifecycleStatus;
}

export type FetchLike = typeof fetch;

export async function createPayMongoCheckoutSession(
  input: CreateCheckoutInput,
  config: PayMongoConfig,
  fetchImpl: FetchLike = fetch
): Promise<PayMongoCheckoutResult> {
  if (!config.configured || !config.mode) {
    throw new PayMongoError(
      503,
      "PAYMONGO_NOT_CONFIGURED",
      "PayMongo digital checkout is not configured yet. Please use a manual payment method."
    );
  }
  if (!config.enabledDigitalMethods.includes(input.method)) {
    throw new PayMongoError(
      400,
      "PAYMENT_METHOD_UNSUPPORTED",
      `${input.method} is not enabled on the current PayMongo configuration.`
    );
  }
  // PayMongo minimum transaction amount for PH e-wallets / QR Ph is PHP 20.00 (2000 centavos) for some channels, PHP 1.00 (100 centavos) minimum
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents < 100) {
    throw new PayMongoError(
      400,
      "INVALID_AMOUNT",
      "Digital payment amount must be at least ₱1.00."
    );
  }

  const authHeader = "Basic " + Buffer.from(`${config.secretKey}:`).toString("base64");
  const itemTitle = input.expenseTitle
    ? `${input.roomName} — ${input.expenseTitle}`
    : `${input.roomName} Group Repayment`;

  const payload = {
    data: {
      attributes: {
        send_email_receipt: false,
        show_description: true,
        show_line_items: true,
        description: `AmbagUp repayment for ${input.roomName} (${input.referenceNumber})`,
        reference_number: input.referenceNumber,
        line_items: [
          {
            currency: "PHP",
            amount: input.amountCents,
            name: itemTitle.slice(0, 120),
            quantity: 1,
          },
        ],
        payment_method_types: [input.method],
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        billing: {
          name: input.userName.slice(0, 100),
          ...(input.userEmail && !input.userEmail.endsWith("@oauth.ambagup.invalid")
            ? { email: input.userEmail }
            : {}),
        },
        metadata: {
          payment_id: input.paymentId,
          room_id: input.roomId,
          user_id: input.userId,
          ...(input.expenseId ? { expense_id: input.expenseId } : {}),
          reference_number: input.referenceNumber,
          gateway_mode: config.mode,
        },
      },
    },
  };

  const headers: Record<string, string> = {
    Authorization: authHeader,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (input.idempotencyKey) {
    headers["Idempotency-Key"] = input.idempotencyKey.slice(0, 120);
  }

  let res: Response;
  try {
    res = await fetchImpl(`${config.baseUrl}/checkout_sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new PayMongoError(
      503,
      "PAYMONGO_UNAVAILABLE",
      "Could not reach PayMongo right now. Please retry or use a manual payment method."
    );
  }

  const body = (await res.json().catch(() => null)) as {
    data?: {
      id?: string;
      attributes?: {
        checkout_url?: string;
        status?: string;
        livemode?: boolean;
        payment_intent?: { id?: string } | null;
        expires_at?: number | string | null;
      };
    };
    errors?: Array<{ code?: string; detail?: string }>;
  } | null;

  if (!res.ok || !body?.data?.id || !body.data.attributes?.checkout_url) {
    const detail = body?.errors?.[0]?.detail;
    if (res.status === 401 || res.status === 403) {
      throw new PayMongoError(
        503,
        "PAYMONGO_AUTH_ERROR",
        "PayMongo API credentials were rejected. Check your sandbox/live secret key."
      );
    }
    throw new PayMongoError(
      res.status >= 400 && res.status < 500 ? 400 : 502,
      "PAYMONGO_CHECKOUT_FAILED",
      detail || "PayMongo could not create the checkout session. Please try again or pay manually."
    );
  }

  const attrs = body.data.attributes;
  const checkoutUrl = String(attrs.checkout_url);
  let expiresAt: string | null = null;
  if (typeof attrs.expires_at === "number" && attrs.expires_at > 0) {
    expiresAt = new Date(attrs.expires_at * 1000).toISOString();
  } else if (typeof attrs.expires_at === "string" && attrs.expires_at) {
    expiresAt = attrs.expires_at;
  } else {
    // Default checkout expiry window (1 hour) when PayMongo omits expires_at
    expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  }

  return {
    sessionId: body.data.id,
    checkoutUrl,
    paymentIntentId: attrs.payment_intent?.id ?? null,
    expiresAt,
    mode: attrs.livemode === true ? "live" : config.mode,
    status: "pending",
  };
}

export interface PayMongoSessionSnapshot {
  sessionId: string;
  status: PaymentLifecycleStatus;
  paidAmountCents: number | null;
  gatewayPaymentId: string | null;
  livemode: boolean;
}

export async function fetchPayMongoCheckoutSession(
  sessionId: string,
  config: PayMongoConfig,
  fetchImpl: FetchLike = fetch
): Promise<PayMongoSessionSnapshot | null> {
  if (!config.configured || !sessionId) return null;
  const authHeader = "Basic " + Buffer.from(`${config.secretKey}:`).toString("base64");
  const res = await fetchImpl(
    `${config.baseUrl}/checkout_sessions/${encodeURIComponent(sessionId)}`,
    {
      method: "GET",
      headers: { Authorization: authHeader, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    }
  ).catch(() => null);
  if (!res || !res.ok) return null;

  const body = (await res.json().catch(() => null)) as {
    data?: {
      id?: string;
      attributes?: {
        status?: string;
        livemode?: boolean;
        payment_intent?: { attributes?: { status?: string } } | null;
        payments?: Array<{
          id?: string;
          attributes?: { status?: string; amount?: number };
        }>;
      };
    };
  } | null;

  const attrs = body?.data?.attributes;
  if (!attrs) return null;

  const payments = Array.isArray(attrs.payments) ? attrs.payments : [];
  const paidPayment = payments.find((p) => p.attributes?.status === "paid");
  const failedPayment = payments.find((p) => p.attributes?.status === "failed");
  const intentStatus = attrs.payment_intent?.attributes?.status;

  let mapped: PaymentLifecycleStatus = "pending";
  if (paidPayment) {
    mapped = "paid";
  } else if (attrs.status === "expired") {
    mapped = "expired";
  } else if (failedPayment || intentStatus === "failed") {
    mapped = "failed";
  } else if (intentStatus === "processing") {
    mapped = "processing";
  } else if (attrs.status === "active") {
    mapped = "pending";
  }

  return {
    sessionId,
    status: mapped,
    paidAmountCents:
      typeof paidPayment?.attributes?.amount === "number"
        ? paidPayment.attributes.amount
        : null,
    gatewayPaymentId: paidPayment?.id ?? null,
    livemode: attrs.livemode === true,
  };
}

/**
 * Verifies PayMongo's `Paymongo-Signature` header (`t=<ts>,te=<hex>,li=<hex>`)
 * using HMAC-SHA256 over `${t}.${rawBody}`, constant-time comparison, and replay window check.
 */
export function verifyPayMongoWebhookSignature(params: {
  rawBody: string;
  signatureHeader: string | null | undefined;
  webhookSecret: string;
  livemode: boolean;
  nowSeconds?: number;
  toleranceSeconds?: number;
}): { valid: true; timestamp: number } | { valid: false; reason: string } {
  const { rawBody, signatureHeader, webhookSecret, livemode } = params;
  const nowSeconds = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const toleranceSeconds = params.toleranceSeconds ?? 300;

  if (!webhookSecret || webhookSecret.trim().length < 8) {
    return { valid: false, reason: "WEBHOOK_SECRET_NOT_CONFIGURED" };
  }
  if (!signatureHeader || typeof signatureHeader !== "string") {
    return { valid: false, reason: "MISSING_SIGNATURE_HEADER" };
  }

  const parts: Record<string, string> = {};
  for (const segment of signatureHeader.split(",")) {
    const idx = segment.indexOf("=");
    if (idx <= 0) continue;
    const k = segment.slice(0, idx).trim();
    const v = segment.slice(idx + 1).trim();
    if (k && v) parts[k] = v;
  }

  const tsStr = parts.t;
  const expectedSig = livemode ? parts.li : parts.te;
  if (!tsStr || !/^\d{9,13}$/.test(tsStr)) {
    return { valid: false, reason: "INVALID_TIMESTAMP" };
  }
  const timestamp = Number(tsStr);
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) {
    return { valid: false, reason: "SIGNATURE_EXPIRED" };
  }
  if (!expectedSig || !/^[a-fA-F0-9]{64}$/.test(expectedSig)) {
    return { valid: false, reason: "MISSING_MODE_SIGNATURE" };
  }

  const computed = crypto
    .createHmac("sha256", webhookSecret.trim())
    .update(`${tsStr}.${rawBody}`, "utf8")
    .digest("hex");

  const a = Buffer.from(computed, "hex");
  const b = Buffer.from(expectedSig.toLowerCase(), "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: "SIGNATURE_MISMATCH" };
  }

  return { valid: true, timestamp };
}

export interface ParsedPayMongoWebhook {
  eventId: string;
  eventType: string;
  livemode: boolean;
  mappedStatus: PaymentLifecycleStatus | null;
  sessionId: string | null;
  gatewayPaymentId: string | null;
  paymentIdFromMetadata: string | null;
  referenceNumber: string | null;
  paidAmountCents: number | null;
}

export function parsePayMongoWebhookEvent(payload: unknown): ParsedPayMongoWebhook | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as {
    data?: {
      id?: string;
      attributes?: {
        type?: string;
        livemode?: boolean;
        data?: {
          id?: string;
          type?: string;
          attributes?: {
            amount?: number;
            reference_number?: string;
            metadata?: Record<string, unknown>;
            payments?: Array<{
              id?: string;
              attributes?: { amount?: number; status?: string };
            }>;
          };
        };
      };
    };
  };

  const eventId = typeof root.data?.id === "string" ? root.data.id.trim() : "";
  const eventType =
    typeof root.data?.attributes?.type === "string" ? root.data.attributes.type.trim() : "";
  if (!eventId || !eventType) return null;

  const livemode = root.data?.attributes?.livemode === true;
  const resource = root.data?.attributes?.data;
  const resourceId = typeof resource?.id === "string" ? resource.id : null;
  const resourceType = typeof resource?.type === "string" ? resource.type : "";
  const attrs = resource?.attributes ?? {};
  const metadata =
    attrs.metadata && typeof attrs.metadata === "object" ? attrs.metadata : {};

  let sessionId: string | null = null;
  let gatewayPaymentId: string | null = null;
  let paidAmountCents: number | null = null;

  if (resourceType === "checkout_session" || (resourceId && resourceId.startsWith("cs_"))) {
    sessionId = resourceId;
    const firstPaid = (attrs.payments ?? []).find((p) => p.attributes?.status === "paid") ?? attrs.payments?.[0];
    gatewayPaymentId = firstPaid?.id ?? null;
    if (typeof firstPaid?.attributes?.amount === "number") {
      paidAmountCents = firstPaid.attributes.amount;
    }
  } else {
    gatewayPaymentId = resourceId;
    if (typeof attrs.amount === "number") {
      paidAmountCents = attrs.amount;
    }
  }

  const paymentIdFromMetadata =
    typeof metadata.payment_id === "string" && metadata.payment_id.trim()
      ? metadata.payment_id.trim()
      : null;
  const referenceNumber =
    typeof attrs.reference_number === "string" && attrs.reference_number.trim()
      ? attrs.reference_number.trim()
      : typeof metadata.reference_number === "string" && metadata.reference_number.trim()
        ? metadata.reference_number.trim()
        : null;

  let mappedStatus: PaymentLifecycleStatus | null = null;
  switch (eventType) {
    case "checkout_session.payment.paid":
    case "payment.paid":
      mappedStatus = "paid";
      break;
    case "payment.failed":
    case "checkout_session.payment.failed":
      mappedStatus = "failed";
      break;
    case "qrph.expired":
    case "checkout_session.expired":
      mappedStatus = "expired";
      break;
    case "checkout_session.cancelled":
    case "payment.cancelled":
      mappedStatus = "cancelled";
      break;
    case "payment.refunded":
    case "payment.refund.updated":
      mappedStatus = "refunded";
      break;
    case "payment.processing":
      mappedStatus = "processing";
      break;
    default:
      mappedStatus = null;
  }

  return {
    eventId,
    eventType,
    livemode,
    mappedStatus,
    sessionId,
    gatewayPaymentId,
    paymentIdFromMetadata,
    referenceNumber,
    paidAmountCents,
  };
}
