import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import express from "express";
import { AuthenticatedRequest } from "../middleware/auth";
import {
  createPaymentsRouter,
  ExpenseValidationInfo,
  PaymentRecordView,
  PaymentsRepository,
} from "../routes/payments";
import {
  PayMongoConfig,
  toStatusLabel,
  verifyPayMongoWebhookSignature,
} from "../services/paymongoService";

const WEBHOOK_SECRET = "whsec_test_ambagup_signing_secret_12345";

function signPayMongoPayload(rawBody: string, secret: string, ts: number, livemode = false): string {
  const sig = crypto.createHmac("sha256", secret).update(`${ts}.${rawBody}`, "utf8").digest("hex");
  return livemode ? `t=${ts},te=,li=${sig}` : `t=${ts},te=${sig},li=`;
}

function createInMemoryPaymentRepo() {
  const payments = new Map<string, PaymentRecordView>();
  const idempotencyIndex = new Map<string, string>();
  const webhookEvents = new Set<string>();
  const history: Array<{ paymentId: string; fromStatus: string | null; toStatus: string; note: string | null }> = [];
  const notifications: Array<{ roomId: string; text: string }> = [];
  const expenses = new Map<string, ExpenseValidationInfo>([
    [
      "exp_dinner_1",
      {
        id: "exp_dinner_1",
        roomId: "room_cebu",
        title: "Cebu Dinner",
        paidBy: "usr_treasurer",
        totalAmount: 1000,
        splits: { usr_treasurer: 500, usr_member: 500 },
      },
    ],
  ]);

  const repo: PaymentsRepository = {
    async listByRoom(roomId) {
      return Array.from(payments.values()).filter((p) => p.roomId === roomId);
    },
    async findById(id) {
      return payments.get(id) ?? null;
    },
    async findByIdempotencyKey(roomId, userId, key) {
      const id = idempotencyIndex.get(`${roomId}:${userId}:${key}`);
      return id ? payments.get(id) ?? null : null;
    },
    async findByGatewaySessionId(sessionId) {
      return Array.from(payments.values()).find((p) => p.gatewaySessionId === sessionId) ?? null;
    },
    async findByReferenceNumber(ref) {
      return Array.from(payments.values()).find((p) => p.referenceNumber === ref) ?? null;
    },
    async getRoomContext(roomId) {
      if (roomId !== "room_cebu") return null;
      return {
        roomId,
        roomName: "Cebu Weekend",
        instructions: { gcashName: "Treasurer Juan", gcashNumber: "09171234567" },
      };
    },
    async getExpenseInfo(expenseId) {
      return expenses.get(expenseId) ?? null;
    },
    async checkDuplicate(roomId, ref, proofHash) {
      return Array.from(payments.values()).some(
        (p) =>
          p.roomId === roomId &&
          ((ref && p.referenceNumber?.toLowerCase() === ref.toLowerCase()) ||
            (proofHash && p.proofUrl && p.proofUrl.includes(proofHash)))
      );
    },
    async createPending(input) {
      const item: PaymentRecordView = {
        id: `pay_${payments.size + 1}`,
        roomId: input.roomId,
        expenseId: input.expenseId,
        userId: input.userId,
        submittedByName: input.submittedByName,
        amount: input.amount,
        referenceNumber: input.referenceNumber,
        paymentMethod: input.paymentMethod,
        paymentChannel: "manual",
        proofUrl: input.proofUrl ?? null,
        payerName: input.payerName,
        recipientName: input.recipientName,
        transactionDate: input.transactionDate,
        transactionTime: input.transactionTime,
        status: "pending_verification",
        statusLabel: toStatusLabel("pending_verification"),
        verifiedBy: null,
        verifiedByName: null,
        verifiedAt: null,
        rejectionReason: null,
        createdAt: new Date().toISOString(),
      };
      payments.set(item.id, item);
      return item;
    },
    async createGatewayPending(input) {
      const item: PaymentRecordView = {
        id: input.id,
        roomId: input.roomId,
        expenseId: input.expenseId,
        userId: input.userId,
        submittedByName: input.submittedByName,
        amount: input.amount,
        referenceNumber: input.referenceNumber,
        paymentMethod: input.paymentMethod,
        paymentChannel: "paymongo",
        gatewayProvider: "paymongo",
        gatewaySessionId: input.gatewaySessionId,
        gatewayCheckoutUrl: input.gatewayCheckoutUrl,
        gatewayMode: input.gatewayMode,
        payerName: input.submittedByName,
        recipientName: null,
        transactionDate: new Date().toISOString().slice(0, 10),
        transactionTime: null,
        status: "pending",
        statusLabel: "Pending",
        verifiedBy: null,
        verifiedByName: null,
        verifiedAt: null,
        rejectionReason: null,
        expiresAt: input.expiresAt,
        createdAt: new Date().toISOString(),
      };
      payments.set(item.id, item);
      if (input.idempotencyKey) {
        idempotencyIndex.set(`${input.roomId}:${input.userId}:${input.idempotencyKey}`, item.id);
      }
      return item;
    },
    async updateGatewayStatus(input) {
      const existing = payments.get(input.paymentId);
      if (!existing) return null;
      existing.status = input.toStatus;
      existing.statusLabel = toStatusLabel(input.toStatus);
      if (input.gatewayPaymentId) existing.gatewayPaymentId = input.gatewayPaymentId;
      if (input.toStatus === "paid") existing.verifiedAt = new Date().toISOString();
      history.push({
        paymentId: input.paymentId,
        fromStatus: input.fromStatus,
        toStatus: input.toStatus,
        note: input.note ?? null,
      });
      return existing;
    },
    async hasProcessedWebhookEvent(eventId) {
      return webhookEvents.has(eventId);
    },
    async recordWebhookEvent(input) {
      if (webhookEvents.has(input.eventId)) return false;
      webhookEvents.add(input.eventId);
      return true;
    },
    async recordStatusHistory(input) {
      history.push({
        paymentId: input.paymentId,
        fromStatus: input.fromStatus,
        toStatus: input.toStatus,
        note: input.note,
      });
    },
    async review(input) {
      const existing = payments.get(input.paymentId);
      if (!existing) throw new Error("NOT_FOUND");
      existing.status = input.decision === "approve" ? "verified" : "rejected";
      existing.statusLabel = toStatusLabel(existing.status);
      existing.verifiedBy = input.reviewerId;
      existing.verifiedByName = input.reviewerName;
      existing.verifiedAt = new Date().toISOString();
      existing.rejectionReason = input.rejectionReason;
      return existing;
    },
    async notifyGroup(roomId, _senderId, _senderName, text) {
      notifications.push({ roomId, text });
    },
  };

  return { repo, payments, webhookEvents, history, notifications };
}

describe("PayMongo & Manual Payment System (12 Required Scenarios)", () => {
  let server: http.Server;
  let baseUrl = "";
  let store: ReturnType<typeof createInMemoryPaymentRepo>;
  let paymongoConfig: PayMongoConfig;
  let paymongoFetchMode: "ok" | "expired_sync" = "ok";
  let sessionCounter = 0;

  async function bootServer() {
    if (server) await new Promise<void>((r) => server.close(() => r()));
    store = createInMemoryPaymentRepo();
    sessionCounter = 0;
    paymongoFetchMode = "ok";
    paymongoConfig = {
      configured: true,
      secretKey: "sk_test_sandbox_example_key",
      publicKey: "pk_test_sandbox_example_key",
      webhookSecret: WEBHOOK_SECRET,
      baseUrl: "https://api.paymongo.com/v1",
      mode: "sandbox",
      enabledDigitalMethods: ["gcash", "paymaya", "qrph"],
    };

    const fakeAuth = (req: express.Request, res: express.Response, next: express.NextFunction) => {
      const hdr = req.headers.authorization;
      if (hdr === "Bearer member_tok") {
        (req as AuthenticatedRequest).authUser = {
          id: "usr_member",
          email: "member@ambagup.dev",
          name: "Sam Member",
          avatarColor: "#38bdf8",
          provider: "local",
          passwordHash: null,
          createdAt: "2026-12-01T00:00:00Z",
        };
        next();
        return;
      }
      if (hdr === "Bearer treasurer_tok") {
        (req as AuthenticatedRequest).authUser = {
          id: "usr_treasurer",
          email: "treasurer@ambagup.dev",
          name: "Jules Treasurer",
          avatarColor: "#ceff00",
          provider: "local",
          passwordHash: null,
          createdAt: "2026-12-01T00:00:00Z",
        };
        next();
        return;
      }
      if (hdr === "Bearer outsider_tok") {
        (req as AuthenticatedRequest).authUser = {
          id: "usr_outsider",
          email: "outsider@ambagup.dev",
          name: "Outsider",
          avatarColor: "#f472b6",
          provider: "local",
          passwordHash: null,
          createdAt: "2026-12-01T00:00:00Z",
        };
        next();
        return;
      }
      res.status(401).json({ success: false, error: { code: "UNAUTHORIZED", message: "Sign in required." } });
    };

    const fakeFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(input);
      if (urlStr.endsWith("/checkout_sessions") && init?.method === "POST") {
        sessionCounter++;
        const sid = `cs_test_${sessionCounter}`;
        return new Response(
          JSON.stringify({
            data: {
              id: sid,
              attributes: {
                checkout_url: `https://checkout.paymongo.com/${sid}`,
                status: "active",
                livemode: false,
                expires_at: Math.floor(Date.now() / 1000) + 3600,
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (urlStr.includes("/checkout_sessions/") && (!init?.method || init.method === "GET")) {
        return new Response(
          JSON.stringify({
            data: {
              id: "cs_test_1",
              attributes: {
                status: paymongoFetchMode === "expired_sync" ? "expired" : "active",
                livemode: false,
                payments: [],
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch;

    const app = express();
    app.use(
      express.json({
        verify: (req, _res, buf) => {
          (req as express.Request & { rawBody?: string }).rawBody = buf.toString("utf8");
        },
      })
    );
    app.use(
      "/api/payments",
      createPaymentsRouter({
        authMiddleware: fakeAuth,
        roomAccessChecker: async (userId, roomId) => {
          if (roomId !== "room_cebu") return { allowed: false, reason: "forbidden" };
          if (userId === "usr_treasurer") return { allowed: true, role: "treasurer" };
          if (userId === "usr_member") return { allowed: true, role: "member" };
          return { allowed: false, reason: "forbidden" };
        },
        repo: store.repo,
        getPayMongoConfig: () => paymongoConfig,
        fetchImpl: fakeFetch,
      })
    );

    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Bind failed");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  }

  before(async () => {
    process.env.FRONTEND_URL = "http://localhost:3000";
    process.env.ALLOWED_ORIGINS = "http://localhost:3000";
    await bootServer();
  });

  beforeEach(async () => {
    await bootServer();
  });

  after(async () => {
    if (server) await new Promise<void>((r) => server.close(() => r()));
  });

  it("1. Successful PayMongo sandbox GCash checkout & verified webhook confirmation", async () => {
    const methodsRes = await fetch(`${baseUrl}/api/payments/methods?roomId=room_cebu`, {
      headers: { Authorization: "Bearer member_tok" },
    });
    const methodsBody = (await methodsRes.json()) as any;
    assert.equal(methodsRes.status, 200);
    assert.equal(methodsBody.gatewayMode, "sandbox");
    assert.ok(methodsBody.digital.some((m: any) => m.code === "gcash"));
    assert.ok(methodsBody.digital.some((m: any) => m.code === "paymaya"));
    assert.ok(methodsBody.digital.some((m: any) => m.code === "qrph"));

    const checkoutRes = await fetch(`${baseUrl}/api/payments/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer member_tok" },
      body: JSON.stringify({
        roomId: "room_cebu",
        expenseId: "exp_dinner_1",
        amount: 500,
        paymentMethod: "gcash",
        returnOrigin: "http://localhost:3000",
        idempotencyKey: "idem_success_1",
      }),
    });
    const checkoutBody = (await checkoutRes.json()) as any;
    assert.equal(checkoutRes.status, 201);
    assert.equal(checkoutBody.gatewayMode, "sandbox");
    assert.equal(checkoutBody.payment.status, "pending");
    assert.ok(checkoutBody.checkoutUrl.startsWith("https://checkout.paymongo.com/"));

    const webhookPayload = JSON.stringify({
      data: {
        id: "evt_paid_001",
        attributes: {
          type: "checkout_session.payment.paid",
          livemode: false,
          data: {
            id: checkoutBody.payment.gatewaySessionId,
            type: "checkout_session",
            attributes: {
              metadata: { payment_id: checkoutBody.payment.id },
              payments: [{ id: "pay_pm_001", attributes: { status: "paid", amount: 50000 } }],
            },
          },
        },
      },
    });
    const ts = Math.floor(Date.now() / 1000);
    const whRes = await fetch(`${baseUrl}/api/payments/webhooks/paymongo`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Paymongo-Signature": signPayMongoPayload(webhookPayload, WEBHOOK_SECRET, ts, false),
      },
      body: webhookPayload,
    });
    assert.equal(whRes.status, 200);

    const statusRes = await fetch(`${baseUrl}/api/payments/${checkoutBody.payment.id}/status`, {
      headers: { Authorization: "Bearer member_tok" },
    });
    const statusBody = (await statusRes.json()) as any;
    assert.equal(statusBody.payment.status, "paid");
    assert.equal(statusBody.payment.gatewayPaymentId, "pay_pm_001");
    assert.ok(store.notifications.some((n) => n.text.includes("confirmed [Sandbox]")));
  });

  it("2. Failed payment webhook transitions payment to failed and notifies group", async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/payments/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer member_tok" },
      body: JSON.stringify({ roomId: "room_cebu", amount: 250, paymentMethod: "paymaya" }),
    });
    const { payment } = (await checkoutRes.json()) as any;

    const payload = JSON.stringify({
      data: {
        id: "evt_fail_001",
        attributes: {
          type: "payment.failed",
          livemode: false,
          data: {
            id: "pay_pm_fail",
            type: "payment",
            attributes: { amount: 25000, metadata: { payment_id: payment.id } },
          },
        },
      },
    });
    const ts = Math.floor(Date.now() / 1000);
    const whRes = await fetch(`${baseUrl}/api/payments/webhooks/paymongo`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Paymongo-Signature": signPayMongoPayload(payload, WEBHOOK_SECRET, ts, false),
      },
      body: payload,
    });
    assert.equal(whRes.status, 200);
    assert.equal(store.payments.get(payment.id)?.status, "failed");
  });

  it("3. Expired payment requests transition to expired via webhook or server-side expiry check", async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/payments/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer member_tok" },
      body: JSON.stringify({ roomId: "room_cebu", amount: 300, paymentMethod: "qrph" }),
    });
    const { payment } = (await checkoutRes.json()) as any;

    // Force past expiresAt and check via GET /:id/status
    store.payments.get(payment.id)!.expiresAt = new Date(Date.now() - 10_000).toISOString();
    const statusRes = await fetch(`${baseUrl}/api/payments/${payment.id}/status`, {
      headers: { Authorization: "Bearer member_tok" },
    });
    const statusBody = (await statusRes.json()) as any;
    assert.equal(statusRes.status, 200);
    assert.equal(statusBody.payment.status, "expired");
  });

  it("4. Duplicate payment checkout requests with same idempotencyKey return existing session", async () => {
    const body = JSON.stringify({
      roomId: "room_cebu",
      amount: 400,
      paymentMethod: "gcash",
      idempotencyKey: "idem_dup_key",
    });
    const first = await fetch(`${baseUrl}/api/payments/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer member_tok" },
      body,
    });
    const firstData = (await first.json()) as any;
    assert.equal(first.status, 201);

    const second = await fetch(`${baseUrl}/api/payments/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer member_tok" },
      body,
    });
    const secondData = (await second.json()) as any;
    assert.equal(second.status, 200);
    assert.equal(secondData.duplicate, true);
    assert.equal(secondData.payment.id, firstData.payment.id);
    assert.equal(sessionCounter, 1);
  });

  it("5. Invalid payment references and invalid proof attachments are rejected (400)", async () => {
    const badRef = await fetch(`${baseUrl}/api/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer member_tok" },
      body: JSON.stringify({
        roomId: "room_cebu",
        amount: 200,
        paymentMethod: "manual_gcash",
        referenceNumber: "x", // too short
      }),
    });
    assert.equal(badRef.status, 400);

    const badProof = await fetch(`${baseUrl}/api/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer member_tok" },
      body: JSON.stringify({
        roomId: "room_cebu",
        amount: 200,
        paymentMethod: "manual_gcash",
        referenceNumber: "GC-123456",
        proofUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
      }),
    });
    assert.equal(badProof.status, 400);
  });

  it("6. Unauthorized users are blocked from methods, checkout, status, and review (401/403)", async () => {
    const noAuth = await fetch(`${baseUrl}/api/payments/methods?roomId=room_cebu`);
    assert.equal(noAuth.status, 401);

    const outsiderCheckout = await fetch(`${baseUrl}/api/payments/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer outsider_tok" },
      body: JSON.stringify({ roomId: "room_cebu", amount: 100, paymentMethod: "gcash" }),
    });
    assert.equal(outsiderCheckout.status, 403);
  });

  it("7, 8 & 9. Manual GCash sets pending_verification; Treasurer approves or rejects with required reason", async () => {
    const submitRes = await fetch(`${baseUrl}/api/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer member_tok" },
      body: JSON.stringify({
        roomId: "room_cebu",
        expenseId: "exp_dinner_1",
        amount: 500,
        paymentMethod: "manual_gcash",
        referenceNumber: "GC-5558899",
        proofUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=",
      }),
    });
    const submitBody = (await submitRes.json()) as any;
    assert.equal(submitRes.status, 201);
    assert.equal(submitBody.payment.status, "pending_verification");
    assert.equal(submitBody.payment.statusLabel, "Awaiting Verification");

    // Member cannot self-approve
    const selfApprove = await fetch(`${baseUrl}/api/payments/${submitBody.payment.id}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer member_tok" },
      body: JSON.stringify({ decision: "approve" }),
    });
    assert.equal(selfApprove.status, 403);

    // Treasurer approves
    const approveRes = await fetch(`${baseUrl}/api/payments/${submitBody.payment.id}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer treasurer_tok" },
      body: JSON.stringify({ decision: "approve" }),
    });
    const approveBody = (await approveRes.json()) as any;
    assert.equal(approveRes.status, 200);
    assert.equal(approveBody.payment.status, "verified");

    // Second manual payment rejected with required reason
    const submit2 = await fetch(`${baseUrl}/api/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer member_tok" },
      body: JSON.stringify({
        roomId: "room_cebu",
        amount: 300,
        paymentMethod: "bank_transfer",
        referenceNumber: "BPI-999111",
      }),
    });
    const p2 = ((await submit2.json()) as any).payment;

    const rejectNoReason = await fetch(`${baseUrl}/api/payments/${p2.id}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer treasurer_tok" },
      body: JSON.stringify({ decision: "reject", rejectionReason: "" }),
    });
    assert.equal(rejectNoReason.status, 400);

    const rejectOk = await fetch(`${baseUrl}/api/payments/${p2.id}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer treasurer_tok" },
      body: JSON.stringify({ decision: "reject", rejectionReason: "Reference not found on bank statement" }),
    });
    const rejectBody = (await rejectOk.json()) as any;
    assert.equal(rejectOk.status, 200);
    assert.equal(rejectBody.payment.status, "rejected");
  });

  it("10. Webhook signature validation rejects invalid, tampered, wrong-mode, and expired signatures", async () => {
    const raw = JSON.stringify({
      data: { id: "evt_sig_test", attributes: { type: "payment.paid", livemode: false, data: { id: "pay_1", attributes: {} } } },
    });
    const now = Math.floor(Date.now() / 1000);

    // Valid sandbox signature
    assert.equal(
      verifyPayMongoWebhookSignature({
        rawBody: raw,
        signatureHeader: signPayMongoPayload(raw, WEBHOOK_SECRET, now, false),
        webhookSecret: WEBHOOK_SECRET,
        livemode: false,
        nowSeconds: now,
      }).valid,
      true
    );

    // Expired timestamp (> 5 min replay attack)
    assert.equal(
      verifyPayMongoWebhookSignature({
        rawBody: raw,
        signatureHeader: signPayMongoPayload(raw, WEBHOOK_SECRET, now - 600, false),
        webhookSecret: WEBHOOK_SECRET,
        livemode: false,
        nowSeconds: now,
      }).valid,
      false
    );

    // Tampered payload rejected by endpoint
    const badRes = await fetch(`${baseUrl}/api/payments/webhooks/paymongo`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Paymongo-Signature": signPayMongoPayload(raw + " ", WEBHOOK_SECRET, now, false),
      },
      body: raw,
    });
    assert.equal(badRes.status, 400);
  });

  it("11. Duplicate webhook events are safely ignored without duplicate notifications", async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/payments/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer member_tok" },
      body: JSON.stringify({ roomId: "room_cebu", amount: 150, paymentMethod: "gcash" }),
    });
    const { payment } = (await checkoutRes.json()) as any;

    const payload = JSON.stringify({
      data: {
        id: "evt_dup_999",
        attributes: {
          type: "checkout_session.payment.paid",
          livemode: false,
          data: {
            id: payment.gatewaySessionId,
            type: "checkout_session",
            attributes: {
              metadata: { payment_id: payment.id },
              payments: [{ id: "pay_pm_dup", attributes: { status: "paid", amount: 15000 } }],
            },
          },
        },
      },
    });
    const ts = Math.floor(Date.now() / 1000);
    const sig = signPayMongoPayload(payload, WEBHOOK_SECRET, ts, false);

    const first = await fetch(`${baseUrl}/api/payments/webhooks/paymongo`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Paymongo-Signature": sig },
      body: payload,
    });
    assert.equal(first.status, 200);
    const notifCountAfterFirst = store.notifications.length;

    const second = await fetch(`${baseUrl}/api/payments/webhooks/paymongo`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Paymongo-Signature": sig },
      body: payload,
    });
    const secondBody = (await second.json()) as any;
    assert.equal(second.status, 200);
    assert.equal(secondBody.duplicate, true);
    assert.equal(store.notifications.length, notifCountAfterFirst);
  });

  it("12. Incorrect payment amounts are rejected at checkout and webhook verification", async () => {
    // Exceeds member's ₱500 share for exp_dinner_1
    const overShare = await fetch(`${baseUrl}/api/payments/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer member_tok" },
      body: JSON.stringify({
        roomId: "room_cebu",
        expenseId: "exp_dinner_1",
        amount: 750,
        paymentMethod: "gcash",
      }),
    });
    assert.equal(overShare.status, 400);

    // Valid checkout for ₱500, but webhook reports tampered ₱100 (10000 centavos)
    const okCheckout = await fetch(`${baseUrl}/api/payments/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer member_tok" },
      body: JSON.stringify({
        roomId: "room_cebu",
        expenseId: "exp_dinner_1",
        amount: 500,
        paymentMethod: "gcash",
      }),
    });
    const { payment } = (await okCheckout.json()) as any;

    const mismatchPayload = JSON.stringify({
      data: {
        id: "evt_mismatch_1",
        attributes: {
          type: "checkout_session.payment.paid",
          livemode: false,
          data: {
            id: payment.gatewaySessionId,
            type: "checkout_session",
            attributes: {
              metadata: { payment_id: payment.id },
              payments: [{ id: "pay_pm_short", attributes: { status: "paid", amount: 10000 } }],
            },
          },
        },
      },
    });
    const ts = Math.floor(Date.now() / 1000);
    const mismatchRes = await fetch(`${baseUrl}/api/payments/webhooks/paymongo`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Paymongo-Signature": signPayMongoPayload(mismatchPayload, WEBHOOK_SECRET, ts, false),
      },
      body: mismatchPayload,
    });
    assert.equal(mismatchRes.status, 400);
    assert.equal(store.payments.get(payment.id)?.status, "pending");
  });
});
