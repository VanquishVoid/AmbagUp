import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import express from "express";
import { AuthenticatedRequest } from "../middleware/auth";
import { MAX_RECEIPT_FILE_SIZE_BYTES } from "../middleware/receiptUpload";
import { createAiRouter, AiRouterDeps } from "../routes/ai";
import { GeminiServiceError } from "../services/geminiReceiptService";
import { clearDuplicateScanCache } from "../services/receiptValidation";

// Minimal structurally-valid PNG buffer (>= 100 bytes with PNG signature, IHDR, and IEND)
function createValidPngBuffer(): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrLen = Buffer.from([0x00, 0x00, 0x00, 0x0d]);
  const ihdrType = Buffer.from("IHDR", "ascii");
  const ihdrData = Buffer.alloc(13, 0);
  const ihdrCrc = Buffer.alloc(4, 0);
  const idatPadding = Buffer.alloc(80, 0x42);
  const iend = Buffer.from([
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
  return Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, ihdrCrc, idatPadding, iend]);
}

function createCorruptedPngBuffer(): Buffer {
  // Starts with PNG signature + IHDR, but truncated with no IEND chunk
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrLen = Buffer.from([0x00, 0x00, 0x00, 0x0d]);
  const ihdrType = Buffer.from("IHDR", "ascii");
  return Buffer.concat([sig, ihdrLen, ihdrType, Buffer.alloc(120, 0x00)]);
}

async function startTestApp(deps: AiRouterDeps) {
  const app = express();
  app.use(express.json());
  app.use("/api/ai", createAiRouter(deps));
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", manualFlowAvailable: true });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to bind test server");
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

function makeFormData(options: {
  roomId?: string;
  file?: { buffer: Buffer; filename: string; contentType: string };
}): FormData {
  const form = new FormData();
  if (options.roomId !== undefined) {
    form.append("roomId", options.roomId);
  }
  if (options.file) {
    const blob = new Blob([new Uint8Array(options.file.buffer)], {
      type: options.file.contentType,
    });
    form.append("receipt", blob, options.file.filename);
  }
  return form;
}

const passThroughAuth: AiRouterDeps["authMiddleware"] = (req, _res, next) => {
  (req as AuthenticatedRequest).authUser = {
    id: "usr_test_1",
    email: "tester@ambagup.dev",
    name: "Test Member",
    avatarColor: "#38bdf8",
    provider: "local",
    passwordHash: null,
    createdAt: new Date().toISOString(),
  };
  next();
};

const passThroughRateLimiter: AiRouterDeps["rateLimiter"] = (_req, _res, next) => next();

const allowMemberRoom: AiRouterDeps["roomAccessChecker"] = async (_userId, roomId) => {
  if (roomId === "room_allowed") return { allowed: true };
  return { allowed: false, reason: "forbidden" };
};

describe("POST /api/ai/scan-receipt", () => {
  let mockModelResponse: () => Promise<string>;
  let serverHandle: { baseUrl: string; close: () => Promise<void> };
  let realAuthServer: { baseUrl: string; close: () => Promise<void> };

  before(async () => {
    mockModelResponse = async () => JSON.stringify({ isReceipt: true, items: [], confidence: "high", uncertainFields: [], warnings: [] });

    serverHandle = await startTestApp({
      authMiddleware: passThroughAuth,
      rateLimiter: passThroughRateLimiter,
      roomAccessChecker: allowMemberRoom,
      modelInvoker: () => mockModelResponse(),
    });

    // Server with REAL requireAuth middleware to verify unauthenticated denial
    realAuthServer = await startTestApp({
      rateLimiter: passThroughRateLimiter,
      roomAccessChecker: allowMemberRoom,
      modelInvoker: () => mockModelResponse(),
    });
  });

  beforeEach(() => {
    clearDuplicateScanCache();
  });

  after(async () => {
    await serverHandle.close();
    await realAuthServer.close();
  });

  it("1. Valid receipt image extracts structured JSON and requires review", async () => {
    mockModelResponse = async () =>
      JSON.stringify({
        isReceipt: true,
        merchant: "Jollibee Tagaytay",
        date: "2026-12-20",
        time: "14:30",
        receiptNumber: "OR-99812",
        currency: "PHP",
        items: [
          { name: "Chickenjoy Bucket 8pc", quantity: 1, unitPrice: 549.0, subtotal: 549.0, uncertain: false },
          { name: "Peach Mango Pie", quantity: 4, unitPrice: 48.0, subtotal: 192.0, uncertain: false },
        ],
        subtotal: 741.0,
        tax: 0.0,
        serviceCharge: 0.0,
        discount: 0.0,
        additionalFees: 0.0,
        total: 741.0,
        confidence: "high",
        uncertainFields: [],
        warnings: [],
      });

    const form = makeFormData({
      roomId: "room_allowed",
      file: { buffer: createValidPngBuffer(), filename: "receipt.png", contentType: "image/png" },
    });

    const res = await fetch(`${serverHandle.baseUrl}/api/ai/scan-receipt`, { method: "POST", body: form });
    const body = (await res.json()) as any;

    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.meta.requiresReview, true);
    assert.equal(body.data.merchant, "Jollibee Tagaytay");
    assert.equal(body.data.currency, "PHP");
    assert.equal(body.data.items.length, 2);
    assert.equal(body.data.total, 741);
    assert.equal(body.data.confidence, "high");
    assert.equal(body.data.calculated.subtotalMatchesItems, true);
    assert.equal(body.data.calculated.totalMatchesComponents, true);
    assert.equal(body.data.possibleDuplicate, false);
  });

  it("2. Blurry receipt identifies uncertain fields and lowers confidence", async () => {
    mockModelResponse = async () =>
      JSON.stringify({
        isReceipt: true,
        merchant: "Seoul Grill",
        date: null,
        time: null,
        receiptNumber: null,
        currency: null,
        items: [
          { name: "Samgyup Set", quantity: null, unitPrice: null, subtotal: 1200.0, uncertain: true },
        ],
        subtotal: 1200.0,
        tax: null,
        serviceCharge: null,
        discount: null,
        additionalFees: null,
        total: 1200.0,
        confidence: "low",
        uncertainFields: ["date", "items[0].quantity"],
        warnings: ["Receipt date area is blurry and unreadable."],
      });

    const form = makeFormData({
      roomId: "room_allowed",
      file: { buffer: createValidPngBuffer(), filename: "blurry.png", contentType: "image/png" },
    });

    const res = await fetch(`${serverHandle.baseUrl}/api/ai/scan-receipt`, { method: "POST", body: form });
    const body = (await res.json()) as any;

    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.confidence, "low");
    assert.equal(body.data.currency, null);
    assert.ok(body.data.uncertainFields.includes("date"));
    assert.ok(body.data.uncertainFields.includes("currency"));
    assert.ok(body.data.uncertainFields.includes("items[0].quantity"));
    assert.ok(body.data.warnings.length >= 2);
  });

  it("3. Unsupported file format is rejected with 415", async () => {
    const form = makeFormData({
      roomId: "room_allowed",
      file: {
        buffer: Buffer.from("%PDF-1.7 fake pdf content ".repeat(10)),
        filename: "receipt.pdf",
        contentType: "application/pdf",
      },
    });

    const res = await fetch(`${serverHandle.baseUrl}/api/ai/scan-receipt`, { method: "POST", body: form });
    const body = (await res.json()) as any;

    assert.equal(res.status, 415);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "UNSUPPORTED_FILE_TYPE");
  });

  it("4. Oversized image is rejected with 413", async () => {
    const oversized = Buffer.alloc(MAX_RECEIPT_FILE_SIZE_BYTES + 1024, 0x11);
    const form = makeFormData({
      roomId: "room_allowed",
      file: { buffer: oversized, filename: "huge.png", contentType: "image/png" },
    });

    const res = await fetch(`${serverHandle.baseUrl}/api/ai/scan-receipt`, { method: "POST", body: form });
    const body = (await res.json()) as any;

    assert.equal(res.status, 413);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "IMAGE_TOO_LARGE");
  });

  it("5. Corrupted image is rejected with 400", async () => {
    const form = makeFormData({
      roomId: "room_allowed",
      file: { buffer: createCorruptedPngBuffer(), filename: "broken.png", contentType: "image/png" },
    });

    const res = await fetch(`${serverHandle.baseUrl}/api/ai/scan-receipt`, { method: "POST", body: form });
    const body = (await res.json()) as any;

    assert.equal(res.status, 400);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "CORRUPTED_IMAGE");
  });

  it("6. Missing image returns 400 validation error", async () => {
    const form = makeFormData({ roomId: "room_allowed" });

    const res = await fetch(`${serverHandle.baseUrl}/api/ai/scan-receipt`, { method: "POST", body: form });
    const body = (await res.json()) as any;

    assert.equal(res.status, 400);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "MISSING_IMAGE");
  });

  it("7. Gemini unavailable returns safe 503 error with manual fallback flag", async () => {
    mockModelResponse = async () => {
      throw new GeminiServiceError(
        503,
        "AI_SERVICE_UNAVAILABLE",
        "Receipt scanning AI is temporarily unavailable. Please try again or enter the expense manually."
      );
    };

    const form = makeFormData({
      roomId: "room_allowed",
      file: { buffer: createValidPngBuffer(), filename: "receipt.png", contentType: "image/png" },
    });

    const res = await fetch(`${serverHandle.baseUrl}/api/ai/scan-receipt`, { method: "POST", body: form });
    const body = (await res.json()) as any;

    assert.equal(res.status, 503);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "AI_SERVICE_UNAVAILABLE");
    assert.equal(body.error.canUseManualEntry, true);
  });

  it("8. Gemini quota exceeded returns 429 error", async () => {
    mockModelResponse = async () => {
      throw new GeminiServiceError(
        429,
        "AI_QUOTA_EXCEEDED",
        "AI receipt scanning quota has been reached."
      );
    };

    const form = makeFormData({
      roomId: "room_allowed",
      file: { buffer: createValidPngBuffer(), filename: "receipt.png", contentType: "image/png" },
    });

    const res = await fetch(`${serverHandle.baseUrl}/api/ai/scan-receipt`, { method: "POST", body: form });
    const body = (await res.json()) as any;

    assert.equal(res.status, 429);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "AI_QUOTA_EXCEEDED");
    assert.equal(body.error.canUseManualEntry, true);
  });

  it("9. Invalid Gemini response (malformed JSON) returns 502", async () => {
    mockModelResponse = async () => "not-valid-json {{{";

    const form = makeFormData({
      roomId: "room_allowed",
      file: { buffer: createValidPngBuffer(), filename: "receipt.png", contentType: "image/png" },
    });

    const res = await fetch(`${serverHandle.baseUrl}/api/ai/scan-receipt`, { method: "POST", body: form });
    const body = (await res.json()) as any;

    assert.equal(res.status, 502);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "INVALID_AI_RESPONSE");
    assert.equal(body.error.canUseManualEntry, true);
  });

  it("10. Unauthenticated request is denied with 401", async () => {
    const form = makeFormData({
      roomId: "room_allowed",
      file: { buffer: createValidPngBuffer(), filename: "receipt.png", contentType: "image/png" },
    });

    const res = await fetch(`${realAuthServer.baseUrl}/api/ai/scan-receipt`, { method: "POST", body: form });
    const body = (await res.json()) as any;

    assert.equal(res.status, 401);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "UNAUTHORIZED");
  });

  it("11. Unauthorized room access is denied with 403", async () => {
    const form = makeFormData({
      roomId: "room_other_group",
      file: { buffer: createValidPngBuffer(), filename: "receipt.png", contentType: "image/png" },
    });

    const res = await fetch(`${serverHandle.baseUrl}/api/ai/scan-receipt`, { method: "POST", body: form });
    const body = (await res.json()) as any;

    assert.equal(res.status, 403);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "FORBIDDEN_ROOM_ACCESS");
  });

  it("12. Inconsistent receipt total returns warning and never silently alters total", async () => {
    mockModelResponse = async () =>
      JSON.stringify({
        isReceipt: true,
        merchant: "La Union Grill",
        date: "2026-12-20",
        time: "19:15",
        receiptNumber: "INV-441",
        currency: "PHP",
        items: [
          { name: "Sisig", quantity: 2, unitPrice: 250.0, subtotal: 500.0, uncertain: false },
          { name: "Iced Tea Pitcher", quantity: 1, unitPrice: 180.0, subtotal: 180.0, uncertain: false },
        ],
        subtotal: 680.0,
        tax: 0.0,
        serviceCharge: 68.0,
        discount: 0.0,
        additionalFees: 0.0,
        total: 900.0, // Printed total mismatches 680 + 68 = 748
        confidence: "high",
        uncertainFields: [],
        warnings: [],
      });

    const form = makeFormData({
      roomId: "room_allowed",
      file: { buffer: createValidPngBuffer(), filename: "mismatch.png", contentType: "image/png" },
    });

    const res = await fetch(`${serverHandle.baseUrl}/api/ai/scan-receipt`, { method: "POST", body: form });
    const body = (await res.json()) as any;

    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    // Must preserve extracted total without silently correcting it
    assert.equal(body.data.total, 900);
    assert.equal(body.data.calculated.expectedTotal, 748);
    assert.equal(body.data.calculated.totalMatchesComponents, false);
    assert.equal(body.data.confidence, "low");
    assert.ok(body.data.uncertainFields.includes("total"));
    assert.ok(body.data.warnings.some((w: string) => w.includes("748.00") && w.includes("900.00")));
  });

  it("13. Duplicate receipt submission in the same room is flagged with a warning", async () => {
    mockModelResponse = async () =>
      JSON.stringify({
        isReceipt: true,
        merchant: "Mercury Drug",
        date: "2026-12-20",
        time: "10:00",
        receiptNumber: "MD-001",
        currency: "PHP",
        items: [{ name: "Biogesic", quantity: 1, unitPrice: 50.0, subtotal: 50.0, uncertain: false }],
        subtotal: 50.0,
        tax: 0.0,
        serviceCharge: 0.0,
        discount: 0.0,
        additionalFees: 0.0,
        total: 50.0,
        confidence: "high",
        uncertainFields: [],
        warnings: [],
      });

    const png = createValidPngBuffer();
    const res1 = await fetch(`${serverHandle.baseUrl}/api/ai/scan-receipt`, {
      method: "POST",
      body: makeFormData({
        roomId: "room_allowed",
        file: { buffer: png, filename: "dup.png", contentType: "image/png" },
      }),
    });
    const body1 = (await res1.json()) as any;
    assert.equal(body1.data.possibleDuplicate, false);

    const res2 = await fetch(`${serverHandle.baseUrl}/api/ai/scan-receipt`, {
      method: "POST",
      body: makeFormData({
        roomId: "room_allowed",
        file: { buffer: png, filename: "dup.png", contentType: "image/png" },
      }),
    });
    const body2 = (await res2.json()) as any;
    assert.equal(res2.status, 200);
    assert.equal(body2.data.possibleDuplicate, true);
    assert.ok(body2.data.warnings.some((w: string) => /recently scanned/i.test(w)));
  });

  it("14. Manual workflow remains available after AI failure", async () => {
    mockModelResponse = async () => {
      throw new GeminiServiceError(503, "AI_SERVICE_UNAVAILABLE", "AI down");
    };

    const failRes = await fetch(`${serverHandle.baseUrl}/api/ai/scan-receipt`, {
      method: "POST",
      body: makeFormData({
        roomId: "room_allowed",
        file: { buffer: createValidPngBuffer(), filename: "receipt.png", contentType: "image/png" },
      }),
    });
    const failBody = (await failRes.json()) as any;
    assert.equal(failRes.status, 503);
    assert.equal(failBody.error.canUseManualEntry, true);

    const healthRes = await fetch(`${serverHandle.baseUrl}/api/health`);
    const healthBody = (await healthRes.json()) as any;
    assert.equal(healthRes.status, 200);
    assert.equal(healthBody.manualFlowAvailable, true);
  });
});
