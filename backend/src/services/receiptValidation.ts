import { supabaseAdmin } from "../lib/supabase";

export type ConfidenceLevel = "high" | "medium" | "low";

export interface ReceiptItem {
  name: string;
  quantity: number | null;
  unitPrice: number | null;
  subtotal: number | null;
  uncertain: boolean;
}

export interface ReceiptCalculatedChecks {
  itemsSubtotalSum: number | null;
  expectedTotal: number | null;
  subtotalMatchesItems: boolean | null;
  totalMatchesComponents: boolean | null;
}

export interface ScannedReceiptData {
  merchant: string | null;
  date: string | null;
  time: string | null;
  receiptNumber: string | null;
  currency: string | null;
  items: ReceiptItem[];
  subtotal: number | null;
  tax: number | null;
  serviceCharge: number | null;
  discount: number | null;
  additionalFees: number | null;
  total: number | null;
  confidence: ConfidenceLevel;
  uncertainFields: string[];
  warnings: string[];
  calculated: ReceiptCalculatedChecks;
  possibleDuplicate: boolean;
}

export class InvalidGeminiResponseError extends Error {
  constructor(message = "The AI service returned an invalid response format.") {
    super(message);
    this.name = "InvalidGeminiResponseError";
  }
}

export class UnreadableReceiptError extends Error {
  constructor(
    message = "Receipt information could not be extracted from this image. Please try a clearer photo or enter the expense manually."
  ) {
    super(message);
    this.name = "UnreadableReceiptError";
  }
}

const MONEY_TOLERANCE = 0.02;

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function asCleanString(value: unknown, maxLen = 200): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, maxLen) : null;
}

function asMoney(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    return roundMoney(value);
  }
  if (typeof value === "string") {
    const cleaned = value.replace(/[₱$,\s]/g, "");
    if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) && parsed >= 0 ? roundMoney(parsed) : null;
  }
  return null;
}

function asQuantity(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round((num + Number.EPSILON) * 1000) / 1000;
}

function normalizeCurrency(value: unknown): string | null {
  const raw = asCleanString(value, 20);
  if (!raw) return null;
  const upper = raw.toUpperCase();
  if (upper === "₱" || upper === "PHP" || upper === "PESO" || upper === "PESOS" || upper === "PH") {
    return "PHP";
  }
  if (/^[A-Z]{3}$/.test(upper)) {
    return upper;
  }
  return null;
}

function normalizeConfidence(value: unknown): ConfidenceLevel {
  if (value === "high" || value === "medium" || value === "low") {
    return value;
  }
  return "medium";
}

function lowerConfidence(current: ConfidenceLevel, cap: ConfidenceLevel): ConfidenceLevel {
  const rank: Record<ConfidenceLevel, number> = { low: 0, medium: 1, high: 2 };
  return rank[current] > rank[cap] ? cap : current;
}

function addUnique(list: string[], value: string) {
  if (!list.includes(value)) list.push(value);
}

/**
 * Validates and normalizes the raw JSON returned by Gemini without silently
 * inventing or altering financial totals.
 */
export function validateAndNormalizeReceipt(raw: unknown): ScannedReceiptData {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new InvalidGeminiResponseError("Gemini returned a non-object JSON payload.");
  }

  const obj = raw as Record<string, unknown>;

  if (obj.isReceipt === false) {
    throw new UnreadableReceiptError(
      "The uploaded image does not appear to be a readable receipt. Please upload a receipt photo or enter the expense manually."
    );
  }

  const merchant = asCleanString(obj.merchant, 150);
  const date = asCleanString(obj.date, 30);
  const time = asCleanString(obj.time, 20);
  const receiptNumber = asCleanString(obj.receiptNumber, 100);
  const currency = normalizeCurrency(obj.currency);

  const subtotal = asMoney(obj.subtotal);
  const tax = asMoney(obj.tax);
  const serviceCharge = asMoney(obj.serviceCharge);
  const discount = asMoney(obj.discount);
  const additionalFees = asMoney(obj.additionalFees);
  const total = asMoney(obj.total);

  if (obj.items !== undefined && obj.items !== null && !Array.isArray(obj.items)) {
    throw new InvalidGeminiResponseError("Gemini returned an invalid 'items' field.");
  }

  const warnings: string[] = [];
  const uncertainFields: string[] = [];

  if (Array.isArray(obj.warnings)) {
    for (const w of obj.warnings) {
      const cleaned = asCleanString(w, 300);
      if (cleaned) addUnique(warnings, cleaned);
    }
  }

  if (Array.isArray(obj.uncertainFields)) {
    for (const field of obj.uncertainFields) {
      const cleaned = asCleanString(field, 100);
      if (cleaned) addUnique(uncertainFields, cleaned);
    }
  }

  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const items: ReceiptItem[] = [];

  for (let i = 0; i < rawItems.length; i++) {
    const entry = rawItems[i];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const itemObj = entry as Record<string, unknown>;
    const name = asCleanString(itemObj.name, 160);
    if (!name) continue;

    const quantity = asQuantity(itemObj.quantity);
    const unitPrice = asMoney(itemObj.unitPrice);
    const itemSubtotal = asMoney(itemObj.subtotal);
    let uncertain = Boolean(itemObj.uncertain);

    if (quantity === null) {
      uncertain = true;
      addUnique(uncertainFields, `items[${items.length}].quantity`);
      addUnique(warnings, `Item "${name}" is missing a quantity.`);
    }
    if (unitPrice === null && itemSubtotal === null) {
      uncertain = true;
      addUnique(uncertainFields, `items[${items.length}].unitPrice`);
      addUnique(uncertainFields, `items[${items.length}].subtotal`);
      addUnique(warnings, `Item "${name}" is missing both unit price and subtotal.`);
    } else if (unitPrice === null) {
      uncertain = true;
      addUnique(uncertainFields, `items[${items.length}].unitPrice`);
      addUnique(warnings, `Item "${name}" is missing a unit price.`);
    } else if (itemSubtotal === null) {
      uncertain = true;
      addUnique(uncertainFields, `items[${items.length}].subtotal`);
      addUnique(warnings, `Item "${name}" is missing a line subtotal.`);
    } else if (quantity !== null) {
      const expectedLine = roundMoney(quantity * unitPrice);
      if (Math.abs(expectedLine - itemSubtotal) > MONEY_TOLERANCE) {
        uncertain = true;
        addUnique(uncertainFields, `items[${items.length}].subtotal`);
        addUnique(
          warnings,
          `Item "${name}" quantity x unit price (${expectedLine.toFixed(2)}) does not match extracted line subtotal (${itemSubtotal.toFixed(2)}).`
        );
      }
    }

    items.push({
      name,
      quantity,
      unitPrice,
      subtotal: itemSubtotal,
      uncertain,
    });
  }

  // If virtually nothing could be extracted, treat as unreadable receipt
  if (!merchant && items.length === 0 && total === null && subtotal === null) {
    throw new UnreadableReceiptError();
  }

  let confidence = normalizeConfidence(obj.confidence);

  // 1. Compare sum of item subtotals with extracted receipt subtotal
  const itemSubtotals = items
    .map((item) => item.subtotal)
    .filter((v): v is number => v !== null);
  const itemsSubtotalSum =
    items.length > 0 && itemSubtotals.length === items.length
      ? roundMoney(itemSubtotals.reduce((sum, v) => sum + v, 0))
      : null;

  let subtotalMatchesItems: boolean | null = null;
  if (itemsSubtotalSum !== null && subtotal !== null) {
    subtotalMatchesItems = Math.abs(itemsSubtotalSum - subtotal) <= MONEY_TOLERANCE;
    if (!subtotalMatchesItems) {
      addUnique(uncertainFields, "subtotal");
      addUnique(
        warnings,
        `Calculated sum of item subtotals (${itemsSubtotalSum.toFixed(2)}) does not match extracted receipt subtotal (${subtotal.toFixed(2)}).`
      );
      confidence = lowerConfidence(confidence, "medium");
    }
  }

  // 2. Compare calculated total from financial components against extracted total
  const baseForTotal = subtotal ?? itemsSubtotalSum;
  const expectedTotal =
    baseForTotal !== null
      ? roundMoney(
          baseForTotal +
            (tax ?? 0) +
            (serviceCharge ?? 0) +
            (additionalFees ?? 0) -
            (discount ?? 0)
        )
      : null;

  let totalMatchesComponents: boolean | null = null;
  if (expectedTotal !== null && total !== null) {
    totalMatchesComponents = Math.abs(expectedTotal - total) <= MONEY_TOLERANCE;
    if (!totalMatchesComponents) {
      addUnique(uncertainFields, "total");
      addUnique(
        warnings,
        `Calculated total from extracted components (${expectedTotal.toFixed(2)}) does not match extracted receipt total (${total.toFixed(2)}). Please review before saving.`
      );
      confidence = lowerConfidence(confidence, "low");
    }
  }

  if (total === null) {
    addUnique(uncertainFields, "total");
    addUnique(warnings, "Receipt total could not be reliably extracted.");
    confidence = lowerConfidence(confidence, "low");
  }

  if (!currency) {
    addUnique(uncertainFields, "currency");
    addUnique(warnings, "Currency could not be identified from the receipt.");
  }

  if (uncertainFields.length > 0 && confidence === "high") {
    confidence = "medium";
  }

  return {
    merchant,
    date,
    time,
    receiptNumber,
    currency,
    items,
    subtotal,
    tax,
    serviceCharge,
    discount,
    additionalFees,
    total,
    confidence,
    uncertainFields,
    warnings,
    calculated: {
      itemsSubtotalSum,
      expectedTotal,
      subtotalMatchesItems,
      totalMatchesComponents,
    },
    possibleDuplicate: false,
  };
}

// Per-room in-memory scan fingerprint cache (24h TTL) for duplicate detection
interface ScanFingerprint {
  imageHash: string;
  receiptKey: string | null;
  scannedAt: number;
}

const recentScansByRoom = new Map<string, ScanFingerprint[]>();
const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;

function buildReceiptKey(data: ScannedReceiptData): string | null {
  if (data.receiptNumber && data.merchant) {
    return `ref:${data.merchant.toLowerCase()}|${data.receiptNumber.toLowerCase()}`;
  }
  if (data.merchant && data.date && data.total !== null) {
    return `mdt:${data.merchant.toLowerCase()}|${data.date}|${data.total.toFixed(2)}`;
  }
  return null;
}

export function clearDuplicateScanCache() {
  recentScansByRoom.clear();
}

/**
 * Flags possible duplicate receipt submissions in the same room based on image hash,
 * receipt identifiers, or existing saved expenses in Supabase.
 */
export async function checkAndRecordDuplicateScan(
  roomId: string,
  imageHash: string,
  data: ScannedReceiptData
): Promise<{ isDuplicate: boolean; reason?: string }> {
  const now = Date.now();
  const cutoff = now - DUPLICATE_WINDOW_MS;
  const existing = (recentScansByRoom.get(roomId) ?? []).filter(
    (entry) => entry.scannedAt > cutoff
  );

  const receiptKey = buildReceiptKey(data);

  const matchedImage = existing.some((entry) => entry.imageHash === imageHash);
  const matchedIdentifiers =
    receiptKey !== null && existing.some((entry) => entry.receiptKey === receiptKey);

  // Record this scan for future comparisons (stores only hashes/keys, never image data)
  existing.push({ imageHash, receiptKey, scannedAt: now });
  recentScansByRoom.set(roomId, existing.slice(-100));

  if (matchedImage) {
    return {
      isDuplicate: true,
      reason: "This exact receipt image was recently scanned in this group room.",
    };
  }

  if (matchedIdentifiers) {
    return {
      isDuplicate: true,
      reason: "A receipt with matching merchant, date/reference, and total was recently scanned in this group room.",
    };
  }

  // Also check saved expenses in Supabase if reliable identifiers exist
  if (supabaseAdmin && data.merchant && data.total !== null) {
    const { data: rows, error } = await supabaseAdmin
      .from("expenses")
      .select("id, title, total_amount")
      .eq("room_id", roomId)
      .eq("total_amount", data.total)
      .limit(10);

    if (!error && rows) {
      const normalizedMerchant = data.merchant.toLowerCase();
      const matchedExpense = rows.some((row) =>
        String(row.title || "").toLowerCase().includes(normalizedMerchant)
      );
      if (matchedExpense) {
        return {
          isDuplicate: true,
          reason: "An expense with the same merchant and total amount already exists in this group room.",
        };
      }
    }
  }

  return { isDuplicate: false };
}
