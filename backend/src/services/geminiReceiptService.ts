import { GoogleGenAI, Type } from "@google/genai";
import { SupportedReceiptMimeType } from "../middleware/receiptUpload";
import {
  InvalidGeminiResponseError,
  ScannedReceiptData,
  UnreadableReceiptError,
  validateAndNormalizeReceipt,
} from "./receiptValidation";

const DEFAULT_GEMINI_MODEL = "gemini-3-flash-preview";
const DEFAULT_FALLBACK_MODEL = "gemini-3.6-flash";
const GEMINI_TIMEOUT_MS = 25_000;

export class GeminiServiceError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "GeminiServiceError";
  }
}

export type ReceiptModelInvoker = (params: {
  imageBuffer: Buffer;
  mimeType: SupportedReceiptMimeType;
  model: string;
}) => Promise<string>;

const RECEIPT_PROMPT = `You are a financial receipt data extraction engine for AmbagUp, a group expense tracker.
Analyze the provided receipt image and extract ONLY what is visibly present on the receipt.

Strict rules:
1. Never invent, guess, or fabricate missing values. Use null for any field not clearly visible.
2. Set "isReceipt" to false if the image is not a receipt or is completely unreadable.
3. For currency: use "PHP" if the receipt shows Philippine pesos (e.g., ₱, PHP, Php, P with Philippine store/VAT/TIN context). Use the 3-letter ISO code if another currency is clearly shown. Use null if currency cannot be identified.
4. For dates use YYYY-MM-DD if clearly visible, otherwise null. For time use HH:MM (24-hour) if clearly visible, otherwise null.
5. Extract each purchased line item with name, quantity, unitPrice, and subtotal. Do NOT invent missing quantities or prices; use null if missing and set uncertain=true on that item.
6. Extract subtotal, tax, serviceCharge, discount (as a positive number), additionalFees, and total EXACTLY as printed on the receipt. Do NOT silently recalculate or alter printed totals.
7. List any blurry, cut-off, or uncertain field names in "uncertainFields" (e.g. "merchant", "date", "total", "items[0].unitPrice").
8. Add concise human-readable notes in "warnings" for any blurry/unreadable sections.
9. Set "confidence" to "high", "medium", or "low" based on image clarity and completeness.`;

const RECEIPT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    isReceipt: { type: Type.BOOLEAN },
    merchant: { type: Type.STRING, nullable: true },
    date: { type: Type.STRING, nullable: true },
    time: { type: Type.STRING, nullable: true },
    receiptNumber: { type: Type.STRING, nullable: true },
    currency: { type: Type.STRING, nullable: true },
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          quantity: { type: Type.NUMBER, nullable: true },
          unitPrice: { type: Type.NUMBER, nullable: true },
          subtotal: { type: Type.NUMBER, nullable: true },
          uncertain: { type: Type.BOOLEAN },
        },
        required: ["name"],
      },
    },
    subtotal: { type: Type.NUMBER, nullable: true },
    tax: { type: Type.NUMBER, nullable: true },
    serviceCharge: { type: Type.NUMBER, nullable: true },
    discount: { type: Type.NUMBER, nullable: true },
    additionalFees: { type: Type.NUMBER, nullable: true },
    total: { type: Type.NUMBER, nullable: true },
    confidence: { type: Type.STRING, enum: ["high", "medium", "low"] },
    uncertainFields: { type: Type.ARRAY, items: { type: Type.STRING } },
    warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["isReceipt", "items", "confidence", "uncertainFields", "warnings"],
};

async function defaultGeminiInvoker({
  imageBuffer,
  mimeType,
  model,
}: {
  imageBuffer: Buffer;
  mimeType: SupportedReceiptMimeType;
  model: string;
}): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "your_api_key_here") {
    throw new GeminiServiceError(
      503,
      "AI_SERVICE_UNAVAILABLE",
      "Receipt scanning AI is not configured right now. You can continue with manual expense entry."
    );
  }

  const ai = new GoogleGenAI({ apiKey, apiVersion: "v1beta" });
  const fallbackModel = process.env.GEMINI_FALLBACK_MODEL?.trim() || DEFAULT_FALLBACK_MODEL;
  const modelsToTry = Array.from(new Set([model, fallbackModel].filter(Boolean)));

  let lastErr: unknown;
  for (let i = 0; i < modelsToTry.length; i++) {
    const activeModel = modelsToTry[i];
    let timeoutId: NodeJS.Timeout | undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeoutId = setTimeout(() => {
        reject(
          new GeminiServiceError(
            504,
            "AI_TIMEOUT",
            "Receipt scanning timed out. Please try again or enter the expense manually."
          )
        );
      }, GEMINI_TIMEOUT_MS);
    });

    try {
      const response = await Promise.race([
        ai.models.generateContent({
          model: activeModel,
          contents: [
            {
              role: "user",
              parts: [
                { text: RECEIPT_PROMPT },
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
            responseSchema: RECEIPT_RESPONSE_SCHEMA,
          },
        }),
        timeoutPromise,
      ]);

      const text = response.text;
      if (!text || typeof text !== "string") {
        throw new InvalidGeminiResponseError("Gemini returned an empty response.");
      }
      return text;
    } catch (err: unknown) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : "";
      const status =
        typeof err === "object" && err !== null && "status" in err
          ? Number((err as { status?: unknown }).status)
          : 0;
      const retryableWithFallback =
        i < modelsToTry.length - 1 &&
        (status === 404 || status === 429 || status === 503 || /high demand|quota|not found|unavailable/i.test(msg));
      if (retryableWithFallback) continue;
      break;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  const err = lastErr;
  if (
    err instanceof GeminiServiceError ||
    err instanceof InvalidGeminiResponseError ||
    err instanceof UnreadableReceiptError
  ) {
    throw err;
  }

  const message = err instanceof Error ? err.message : "";
  const status =
    typeof err === "object" && err !== null && "status" in err
      ? Number((err as { status?: unknown }).status)
      : 0;

  if (
    status === 429 ||
    /quota|resource_exhausted|rate.?limit|429/i.test(message)
  ) {
    throw new GeminiServiceError(
      429,
      "AI_QUOTA_EXCEEDED",
      "AI receipt scanning quota has been reached. Please try again later or enter the expense manually."
    );
  }

  if (status === 400 && /image|invalid|corrupt|decode/i.test(message)) {
    throw new GeminiServiceError(
      400,
      "CORRUPTED_IMAGE",
      "The uploaded receipt image could not be read by the AI service. Please upload a clearer image."
    );
  }

  throw new GeminiServiceError(
    503,
    "AI_SERVICE_UNAVAILABLE",
    "Receipt scanning AI is temporarily unavailable. Please try again or enter the expense manually."
  );
}

export async function scanReceiptImageWithGemini(
  imageBuffer: Buffer,
  mimeType: SupportedReceiptMimeType,
  invoker: ReceiptModelInvoker = defaultGeminiInvoker
): Promise<{ data: ScannedReceiptData; model: string }> {
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const rawText = await invoker({ imageBuffer, mimeType, model });

  let parsed: unknown;
  try {
    // Strip optional markdown code fences defensively if a model ever wraps JSON
    const cleaned = rawText
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "");
    parsed = JSON.parse(cleaned);
  } catch {
    throw new InvalidGeminiResponseError(
      "The AI service returned malformed JSON that could not be parsed."
    );
  }

  const data = validateAndNormalizeReceipt(parsed);
  return { data, model };
}
