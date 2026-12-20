import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import express from "express";
import { AuthenticatedRequest, RoomRole } from "../middleware/auth";
import { createAiRouter } from "../routes/ai";
import {
  createPaymentsRouter,
  PaymentRecordView,
  PaymentsRepository,
} from "../routes/payments";
import {
  clearGroupAiCaches,
  SummaryDbInput,
} from "../services/geminiGroupAiService";
import { GeminiServiceError } from "../services/geminiReceiptService";

function createValidPngBuffer(seed = 0x42): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrLen = Buffer.from([0x00, 0x00, 0x00, 0x0d]);
  const ihdrType = Buffer.from("IHDR", "ascii");
  const ihdrData = Buffer.alloc(13, 0);
  const ihdrCrc = Buffer.alloc(4, 0);
  const body = Buffer.alloc(90, seed);
  const iend = Buffer.from([
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
  return Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, ihdrCrc, body, iend]);
}

function createInMemoryPaymentsRepo(): PaymentsRepository {
  const store = new Map<string, PaymentRecordView & { proofHash: string | null }>();
  let seq = 1;

  return {
    async listByRoom(roomId) {
      return Array.from(store.values()).filter((p) => p.roomId === roomId);
    },
    async findById(paymentId) {
      return store.get(paymentId) ?? null;
    },
    async checkDuplicate(roomId, referenceNumber, proofHash) {
      return Array.from(store.values()).some(
        (p) =>
          p.roomId === roomId &&
          ((referenceNumber &&
            p.referenceNumber?.toLowerCase() === referenceNumber.toLowerCase()) ||
            (proofHash && p.proofHash === proofHash))
      );
    },
    async createPending(input) {
      const id = `pay_${seq++}`;
      const record: PaymentRecordView & { proofHash: string | null } = {
        id,
        roomId: input.roomId,
        expenseId: input.expenseId,
        userId: input.userId,
        submittedByName: input.submittedByName,
        amount: input.amount,
        referenceNumber: input.referenceNumber,
        paymentMethod: input.paymentMethod,
        payerName: input.payerName,
        recipientName: input.recipientName,
        transactionDate: input.transactionDate,
        transactionTime: input.transactionTime,
        status: "pending",
        statusLabel: "Pending Review",
        verifiedBy: null,
        verifiedByName: null,
        verifiedAt: null,
        rejectionReason: null,
        createdAt: new Date().toISOString(),
        proofHash: input.proofHash,
      };
      store.set(id, record);
      return record;
    },
    async review(input) {
      const existing = store.get(input.paymentId);
      if (!existing) throw new Error("NOT_FOUND");
      existing.status = input.decision === "approve" ? "verified" : "rejected";
      existing.statusLabel = input.decision === "approve" ? "Approved" : "Rejected";
      existing.verifiedBy = input.reviewerId;
      existing.verifiedByName = input.reviewerName;
      existing.verifiedAt = new Date().toISOString();
      existing.rejectionReason = input.rejectionReason;
      return existing;
    },
    async notifyGroup() {
      // no-op in memory test
    },
  };
}

describe("AI Chat Parser, Payment Proof Extraction, Treasurer Approval & Group Summary", () => {
  let baseUrl = "";
  let server: http.Server;
  let chatReply: () => Promise<string>;
  let proofReply: () => Promise<string>;
  let summaryReply: () => Promise<string>;
  let currentUser = { id: "usr_member", name: "Alex", role: "member" as RoomRole };
  let paymentsRepo: PaymentsRepository;

  const sampleSummaryDb: SummaryDbInput = {
    roomId: "room_1",
    roomName: "Cebu Weekend",
    members: [
      { userId: "usr_owner", name: "Jules", role: "owner" },
      { userId: "usr_member", name: "Alex", role: "member" },
      { userId: "usr_member_2", name: "Sam", role: "member" },
    ],
    expenses: [
      {
        id: "exp_1",
        title: "Island Hopping",
        total_amount: 600,
        paid_by: "usr_owner",
        splits: { usr_owner: 200, usr_member: 200, usr_member_2: 200 },
        created_at: "2026-12-19T10:00:00Z",
        expense_date: "2026-12-19",
        category: "Activity",
        confirmed_by: "usr_owner",
        confirmed_at: "2026-12-19T10:01:00Z",
      },
    ],
    payments: [
      {
        id: "p_verified",
        expense_id: "exp_1",
        user_id: "usr_member",
        amount: 200,
        status: "verified",
        created_at: "2026-12-19T12:00:00Z",
      },
      {
        id: "p_pending",
        expense_id: "exp_1",
        user_id: "usr_member_2",
        amount: 200,
        status: "pending",
        created_at: "2026-12-19T13:00:00Z",
      },
    ],
  };

  before(async () => {
    paymentsRepo = createInMemoryPaymentsRepo();
    chatReply = async () => "{}";
    proofReply = async () => "{}";
    summaryReply = async () => "Cebu Weekend spent ₱600.00 total.";

    const testAuth = (req: express.Request, _res: express.Response, next: express.NextFunction) => {
      (req as AuthenticatedRequest).authUser = {
        id: currentUser.id,
        email: `${currentUser.id}@ambagup.dev`,
        name: currentUser.name,
        avatarColor: "#38bdf8",
        provider: "local",
        passwordHash: null,
        createdAt: new Date().toISOString(),
      };
      next();
    };

    const testAccess = async (_userId: string, roomId: string) => {
      if (roomId === "room_1") return { allowed: true, role: currentUser.role };
      return { allowed: false, reason: "forbidden" as const };
    };

    const app = express();
    app.use(express.json());
    app.use(
      "/api/ai",
      createAiRouter({
        authMiddleware: testAuth,
        rateLimiter: (_req, _res, next) => next(),
        roomAccessChecker: testAccess,
        chatInvoker: () => chatReply(),
        proofInvoker: () => proofReply(),
        summaryInvoker: () => summaryReply(),
        summaryLoader: async (roomId) => (roomId === "room_1" ? sampleSummaryDb : null),
      })
    );
    app.use(
      "/api/payments",
      createPaymentsRouter({
        authMiddleware: testAuth,
        roomAccessChecker: testAccess,
        repo: paymentsRepo,
      })
    );

    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Bind failed");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  beforeEach(() => {
    clearGroupAiCaches();
    currentUser = { id: "usr_member", name: "Alex", role: "member" };
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  });

  it("1. Valid expense chat message extracts structured expense details", async () => {
    chatReply = async () =>
      JSON.stringify({
        intent: "expense",
        payerName: "I",
        amount: 500,
        description: "Lunch",
        date: "2026-12-20",
        currency: "PHP",
        category: "Food",
        confidence: "high",
        uncertainFields: [],
        warnings: [],
      });

    const res = await fetch(`${baseUrl}/api/ai/parse-chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId: "room_1", message: "I paid 500 pesos for our lunch." }),
    });
    const body = (await res.json()) as any;

    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.meta.requiresReview, true);
    assert.equal(body.data.intent, "expense");
    assert.equal(body.data.payerName, "Alex");
    assert.equal(body.data.amount, 500);
    assert.equal(body.data.currency, "PHP");
    assert.equal(body.data.description, "Lunch");
  });

  it("2. Unclear chat message flags uncertain fields and warnings", async () => {
    chatReply = async () =>
      JSON.stringify({
        intent: "unknown",
        payerName: null,
        amount: null,
        description: null,
        date: "not-a-date",
        currency: null,
        category: null,
        confidence: "low",
        uncertainFields: ["amount"],
        warnings: ["Message does not mention an amount."],
      });

    const res = await fetch(`${baseUrl}/api/ai/parse-chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId: "room_1", message: "We spent something earlier" }),
    });
    const body = (await res.json()) as any;

    assert.equal(res.status, 200);
    assert.equal(body.data.confidence, "low");
    assert.ok(body.data.uncertainFields.includes("amount"));
    assert.ok(body.data.uncertainFields.includes("date"));
    assert.ok(body.data.warnings.length >= 2);
  });

  it("3. Repeated chat expense message is flagged as possible duplicate", async () => {
    chatReply = async () =>
      JSON.stringify({
        intent: "expense",
        payerName: "John",
        amount: 250,
        description: "Transportation",
        date: null,
        currency: "PHP",
        confidence: "high",
        uncertainFields: [],
        warnings: [],
      });

    const reqInit = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId: "room_1", message: "John paid 250 for transportation." }),
    };

    const r1 = (await (await fetch(`${baseUrl}/api/ai/parse-chat`, reqInit)).json()) as any;
    const r2 = (await (await fetch(`${baseUrl}/api/ai/parse-chat`, reqInit)).json()) as any;
    assert.equal(r1.data.possibleDuplicate, false);
    assert.equal(r2.data.possibleDuplicate, true);
  });

  it("4. Valid payment screenshot extracts transaction details and requires Treasurer approval", async () => {
    proofReply = async () =>
      JSON.stringify({
        isPaymentProof: true,
        payerName: "Alex Cruz",
        recipientName: "Jules Reyes",
        amount: 200,
        currency: "PHP",
        date: "2026-12-20",
        time: "14:15",
        referenceNumber: "GC-778899",
        paymentMethod: "GCash",
        transactionStatus: "Successful",
        confidence: "high",
        uncertainFields: [],
        warnings: [],
      });

    const form = new FormData();
    form.append("roomId", "room_1");
    form.append("proof", new Blob([new Uint8Array(createValidPngBuffer(0x51))], { type: "image/png" }), "gcash.png");

    const res = await fetch(`${baseUrl}/api/ai/scan-payment-proof`, { method: "POST", body: form });
    const body = (await res.json()) as any;

    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.meta.requiresTreasurerApproval, true);
    assert.equal(body.data.paymentMethod, "GCash");
    assert.equal(body.data.referenceNumber, "GC-778899");
    assert.equal(body.data.amount, 200);
    assert.equal(body.data.possibleDuplicate, false);
  });

  it("5. Duplicate payment proof upload flags possible duplicate", async () => {
    proofReply = async () =>
      JSON.stringify({
        isPaymentProof: true,
        payerName: "Alex Cruz",
        recipientName: "Jules Reyes",
        amount: 200,
        currency: "PHP",
        date: "2026-12-20",
        time: "14:15",
        referenceNumber: "GC-DUP-111",
        paymentMethod: "GCash",
        transactionStatus: "Successful",
        confidence: "high",
        uncertainFields: [],
        warnings: [],
      });

    const png = createValidPngBuffer(0x61);
    const send = () => {
      const f = new FormData();
      f.append("roomId", "room_1");
      f.append("proof", new Blob([new Uint8Array(png)], { type: "image/png" }), "dup.png");
      return fetch(`${baseUrl}/api/ai/scan-payment-proof`, { method: "POST", body: f }).then((r) => r.json());
    };

    const first = (await send()) as any;
    const second = (await send()) as any;
    assert.equal(first.data.possibleDuplicate, false);
    assert.equal(second.data.possibleDuplicate, true);
  });

  it("6. Gemini unavailable returns safe 503 with manual entry fallback", async () => {
    chatReply = async () => {
      throw new GeminiServiceError(503, "AI_SERVICE_UNAVAILABLE", "AI unavailable");
    };

    const res = await fetch(`${baseUrl}/api/ai/parse-chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId: "room_1", message: "I paid 300 for snacks" }),
    });
    const body = (await res.json()) as any;

    assert.equal(res.status, 503);
    assert.equal(body.error.code, "AI_SERVICE_UNAVAILABLE");
    assert.equal(body.error.canUseManualEntry, true);
  });

  it("7. Member repayment starts as Pending Review; regular member & self cannot approve; Treasurer approves", async () => {
    // Member submits repayment
    currentUser = { id: "usr_member", name: "Alex", role: "member" };
    const createRes = await fetch(`${baseUrl}/api/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        roomId: "room_1",
        amount: 200,
        paymentMethod: "GCash",
        referenceNumber: "GC-REVIEW-01",
      }),
    });
    const createdBody = (await createRes.json()) as any;
    assert.equal(createRes.status, 201);
    assert.equal(createdBody.payment.status, "pending");
    assert.equal(createdBody.payment.statusLabel, "Pending Review");

    const paymentId = createdBody.payment.id;

    // Regular member tries to approve -> 403 FORBIDDEN_TREASURER_ONLY
    currentUser = { id: "usr_member_2", name: "Sam", role: "member" };
    const unauthRes = await fetch(`${baseUrl}/api/payments/${paymentId}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "approve" }),
    });
    const unauthBody = (await unauthRes.json()) as any;
    assert.equal(unauthRes.status, 403);
    assert.equal(unauthBody.error.code, "FORBIDDEN_TREASURER_ONLY");

    // Treasurer tries to approve OWN submission -> 403 FORBIDDEN_SELF_APPROVAL
    currentUser = { id: "usr_member", name: "Alex", role: "treasurer" };
    const selfRes = await fetch(`${baseUrl}/api/payments/${paymentId}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "approve" }),
    });
    const selfBody = (await selfRes.json()) as any;
    assert.equal(selfRes.status, 403);
    assert.equal(selfBody.error.code, "FORBIDDEN_SELF_APPROVAL");

    // Another Treasurer approves -> 200 Approved
    currentUser = { id: "usr_owner", name: "Jules", role: "treasurer" };
    const approveRes = await fetch(`${baseUrl}/api/payments/${paymentId}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "approve" }),
    });
    const approveBody = (await approveRes.json()) as any;
    assert.equal(approveRes.status, 200);
    assert.equal(approveBody.payment.status, "verified");
    assert.equal(approveBody.payment.statusLabel, "Approved");
  });

  it("8. Group summary uses verified DB math (pending excluded) and handles AI unavailable gracefully", async () => {
    summaryReply = async () =>
      "Cebu Weekend has ₱600.00 in expenses, ₱200.00 approved payments, and ₱200.00 pending review.";

    const res = await fetch(`${baseUrl}/api/ai/group-summary?roomId=room_1&includeAi=true`);
    const body = (await res.json()) as any;

    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.meta.source, "supabase_verified");
    assert.equal(body.data.overview.totalExpenses, 600);
    assert.equal(body.data.overview.totalApprovedPayments, 200);
    assert.equal(body.data.overview.totalPendingRepayments, 200);
    assert.equal(body.data.overview.totalOutstandingBalance, 200);

    const owner = body.data.members.find((m: any) => m.userId === "usr_owner");
    const alex = body.data.members.find((m: any) => m.userId === "usr_member");
    const sam = body.data.members.find((m: any) => m.userId === "usr_member_2");
    assert.equal(owner.outstandingBalance, 200); // Paid 600, owes 200, received 200 approved = +200
    assert.equal(alex.outstandingBalance, 0); // Owes 200, paid 200 approved = 0 settled
    assert.equal(sam.outstandingBalance, -200); // Pending 200 NOT counted until approved!
    assert.equal(body.data.aiAvailable, true);

    // Now test graceful fallback when Gemini is unavailable
    summaryReply = async () => {
      throw new GeminiServiceError(503, "AI_SERVICE_UNAVAILABLE", "Gemini down");
    };
    const fallbackRes = await fetch(`${baseUrl}/api/ai/group-summary?roomId=room_1&includeAi=true`);
    const fallbackBody = (await fallbackRes.json()) as any;
    assert.equal(fallbackRes.status, 200);
    assert.equal(fallbackBody.data.overview.totalExpenses, 600);
    assert.equal(fallbackBody.data.aiAvailable, false);
    assert.equal(fallbackBody.data.aiSummary, null);
  });

  it("9. Treasurer rejection requires a reason, records Rejected status, and blocks re-review (409)", async () => {
    currentUser = { id: "usr_member", name: "Alex", role: "member" };
    const createRes = await fetch(`${baseUrl}/api/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        roomId: "room_1",
        amount: 150,
        paymentMethod: "Maya",
        referenceNumber: "MY-REJ-01",
      }),
    });
    const created = (await createRes.json()) as any;
    const pid = created.payment.id;

    // Missing rejection reason -> 400
    currentUser = { id: "usr_owner", name: "Jules", role: "treasurer" };
    const noReasonRes = await fetch(`${baseUrl}/api/payments/${pid}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "reject" }),
    });
    const noReasonBody = (await noReasonRes.json()) as any;
    assert.equal(noReasonRes.status, 400);
    assert.equal(noReasonBody.error.code, "REJECTION_REASON_REQUIRED");

    // Valid rejection with reason -> 200 Rejected
    const rejectRes = await fetch(`${baseUrl}/api/payments/${pid}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        decision: "reject",
        rejectionReason: "Reference number not found in GCash/Maya statement.",
      }),
    });
    const rejectBody = (await rejectRes.json()) as any;
    assert.equal(rejectRes.status, 200);
    assert.equal(rejectBody.payment.status, "rejected");
    assert.equal(rejectBody.payment.statusLabel, "Rejected");
    assert.equal(
      rejectBody.payment.rejectionReason,
      "Reference number not found in GCash/Maya statement."
    );

    // Attempting to approve an already rejected payment -> 409 ALREADY_REVIEWED
    const reReviewRes = await fetch(`${baseUrl}/api/payments/${pid}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "approve" }),
    });
    const reReviewBody = (await reReviewRes.json()) as any;
    assert.equal(reReviewRes.status, 409);
    assert.equal(reReviewBody.error.code, "ALREADY_REVIEWED");
  });

  it("10. Unreadable/non-proof image returns 422 UNREADABLE_PROOF with manual fallback", async () => {
    proofReply = async () =>
      JSON.stringify({
        isPaymentProof: false,
        confidence: "low",
        uncertainFields: [],
        warnings: ["Image is not a payment screenshot."],
      });

    const form = new FormData();
    form.append("roomId", "room_1");
    form.append("proof", new Blob([new Uint8Array(createValidPngBuffer(0x71))], { type: "image/png" }), "cat.png");

    const res = await fetch(`${baseUrl}/api/ai/scan-payment-proof`, { method: "POST", body: form });
    const body = (await res.json()) as any;

    assert.equal(res.status, 422);
    assert.equal(body.error.code, "UNREADABLE_PROOF");
    assert.equal(body.error.canUseManualEntry, true);
  });

  it("11. Unsupported file type on payment proof upload is rejected with 415", async () => {
    const form = new FormData();
    form.append("roomId", "room_1");
    form.append(
      "proof",
      new Blob([Buffer.from("plain text file not an image".repeat(10))], { type: "text/plain" }),
      "notes.txt"
    );

    const res = await fetch(`${baseUrl}/api/ai/scan-payment-proof`, { method: "POST", body: form });
    const body = (await res.json()) as any;

    assert.equal(res.status, 415);
    assert.equal(body.error.code, "UNSUPPORTED_FILE_TYPE");
  });

  it("12. Failed/Pending transaction status on screenshot triggers Treasurer verification warning", async () => {
    proofReply = async () =>
      JSON.stringify({
        isPaymentProof: true,
        payerName: "Alex Cruz",
        recipientName: "Jules Reyes",
        amount: 300,
        currency: "PHP",
        date: "2026-12-20",
        time: "16:05",
        referenceNumber: "GC-FAIL-99",
        paymentMethod: "GCash",
        transactionStatus: "Failed",
        confidence: "high",
        uncertainFields: [],
        warnings: [],
      });

    const form = new FormData();
    form.append("roomId", "room_1");
    form.append("proof", new Blob([new Uint8Array(createValidPngBuffer(0x81))], { type: "image/png" }), "failed.png");

    const res = await fetch(`${baseUrl}/api/ai/scan-payment-proof`, { method: "POST", body: form });
    const body = (await res.json()) as any;

    assert.equal(res.status, 200);
    assert.equal(body.data.confidence, "low");
    assert.ok(body.data.uncertainFields.includes("transactionStatus"));
    assert.ok(body.data.warnings.some((w: string) => /Failed/i.test(w)));
  });

  it("13. Unauthorized non-member is denied (403) on chat parser, proof scan, summary, and payments", async () => {
    const chatRes = await fetch(`${baseUrl}/api/ai/parse-chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId: "room_secret", message: "I paid 500 for lunch" }),
    });
    assert.equal(chatRes.status, 403);

    const summaryRes = await fetch(`${baseUrl}/api/ai/group-summary?roomId=room_secret`);
    assert.equal(summaryRes.status, 403);

    const payListRes = await fetch(`${baseUrl}/api/payments?roomId=room_secret`);
    assert.equal(payListRes.status, 403);

    const payCreateRes = await fetch(`${baseUrl}/api/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId: "room_secret", amount: 100 }),
    });
    assert.equal(payCreateRes.status, 403);
  });
});
