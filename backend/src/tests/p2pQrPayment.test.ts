import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import express from "express";
import { AuthenticatedRequest } from "../middleware/auth";
import { balance } from "../routes/dashboard";
import {
  createPaymentsRouter,
  PaymentRecordView,
  PaymentsRepository,
  RecipientGcashProfile,
  RoomExpenseRow,
} from "../routes/payments";
import { toStatusLabel } from "../services/paymongoService";
import { validateGcashNumber, validateGcashQrUrl } from "../repositories/userRepository";

const SAMPLE_PROOF_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const SAMPLE_QR_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function createInMemoryP2pRepo() {
  const payments = new Map<string, PaymentRecordView>();
  const notifications: Array<{ roomId: string; senderId: string; text: string }> = [];

  const users = new Map<string, RecipientGcashProfile>([
    [
      "usr_alice",
      {
        userId: "usr_alice",
        name: "Alice",
        gcashQrUrl: SAMPLE_QR_PNG,
        gcashAccountName: "Alice Reyes",
        gcashNumber: "09171112222",
      },
    ],
    [
      "usr_bob",
      {
        userId: "usr_bob",
        name: "Bob",
        gcashQrUrl: null,
        gcashAccountName: null,
        gcashNumber: null,
      },
    ],
    [
      "usr_charlie",
      {
        userId: "usr_charlie",
        name: "Charlie",
        gcashQrUrl: null,
        gcashAccountName: null,
        gcashNumber: null,
      },
    ],
    [
      "usr_owner",
      {
        userId: "usr_owner",
        name: "Owner Dan",
        gcashQrUrl: SAMPLE_QR_PNG,
        gcashAccountName: "Dan Cruz",
        gcashNumber: "09179998888",
      },
    ],
  ]);

  const expenses: RoomExpenseRow[] = [
    {
      id: "exp_samgyup",
      roomId: "room_barkada",
      title: "Samgyupsal Dinner",
      paidBy: "usr_alice",
      totalAmount: 1000,
      splits: { usr_alice: 500, usr_charlie: 500 },
      date: "2026-12-28",
    },
    {
      id: "exp_van",
      roomId: "room_barkada",
      title: "Van Rental",
      paidBy: "usr_bob",
      totalAmount: 900,
      splits: { usr_bob: 450, usr_charlie: 450 },
      date: "2026-12-29",
    },
    {
      id: "exp_drinks",
      roomId: "room_barkada",
      title: "Coffee Run",
      paidBy: "usr_charlie",
      totalAmount: 400,
      splits: { usr_charlie: 200, usr_alice: 200 },
      date: "2026-12-29",
    },
  ];

  const repo: PaymentsRepository = {
    async listByRoom(roomId) {
      return Array.from(payments.values()).filter((p) => p.roomId === roomId);
    },
    async findById(id) {
      return payments.get(id) ?? null;
    },
    async listRoomExpenses(roomId) {
      return expenses.filter((e) => e.roomId === roomId);
    },
    async getExpenseInfo(expenseId) {
      const found = expenses.find((e) => e.id === expenseId);
      if (!found) return null;
      return {
        id: found.id,
        roomId: found.roomId,
        title: found.title,
        paidBy: found.paidBy,
        totalAmount: found.totalAmount,
        splits: found.splits,
      };
    },
    async getUsersGcashProfiles(userIds) {
      const map = new Map<string, RecipientGcashProfile>();
      for (const id of userIds) {
        const u = users.get(id);
        if (u) map.set(id, u);
      }
      return map;
    },
    async getRoomContext(roomId) {
      if (roomId !== "room_barkada") return null;
      return { roomId, roomName: "Barkada Trip", instructions: {} };
    },
    async hasActiveReference(roomId, ref) {
      const target = ref.trim().toLowerCase();
      return Array.from(payments.values()).some(
        (p) =>
          p.roomId === roomId &&
          p.referenceNumber?.trim().toLowerCase() === target &&
          ["pending", "pending_verification", "processing", "verified", "paid"].includes(p.status)
      );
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
        id: `p2p_${payments.size + 1}`,
        roomId: input.roomId,
        expenseId: input.expenseId,
        userId: input.userId,
        recipientUserId: input.recipientUserId ?? null,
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
        statusHistory: [
          {
            id: `hist_${Date.now()}`,
            fromStatus: null,
            toStatus: "pending_verification",
            actorId: input.userId,
            source: "p2p_qr",
            note: "Submitted",
            createdAt: new Date().toISOString(),
          },
        ],
      };
      payments.set(item.id, item);
      return item;
    },
    async review(input) {
      const existing = payments.get(input.paymentId);
      if (!existing) throw new Error("Payment not found");
      existing.status = input.decision === "approve" ? "verified" : "rejected";
      existing.statusLabel = toStatusLabel(existing.status);
      existing.verifiedBy = input.reviewerId;
      existing.verifiedByName = input.reviewerName;
      existing.verifiedAt = new Date().toISOString();
      existing.rejectionReason = input.rejectionReason;
      return existing;
    },
    async notifyGroup(roomId, senderId, _senderName, text) {
      notifications.push({ roomId, senderId, text });
    },
  };

  return { repo, payments, expenses, users, notifications };
}

describe("AmbagUp P2P GCash QR Payment System", () => {
  let server: http.Server;
  let baseUrl = "";
  let store: ReturnType<typeof createInMemoryP2pRepo>;

  const authUsers: Record<string, { id: string; name: string; email: string }> = {
    "tok-alice": { id: "usr_alice", name: "Alice", email: "alice@test.local" },
    "tok-bob": { id: "usr_bob", name: "Bob", email: "bob@test.local" },
    "tok-charlie": { id: "usr_charlie", name: "Charlie", email: "charlie@test.local" },
    "tok-owner": { id: "usr_owner", name: "Owner Dan", email: "dan@test.local" },
    "tok-outsider": { id: "usr_outsider", name: "Outsider", email: "out@test.local" },
  };

  before(async () => {
    store = createInMemoryP2pRepo();
    const app = express();
    app.use(express.json({ limit: "2mb" }));

    const fakeAuth = (req: express.Request, res: express.Response, next: express.NextFunction) => {
      const raw = req.header("authorization")?.replace(/^Bearer\s+/i, "") || "";
      const found = authUsers[raw];
      if (!found) {
        res.status(401).json({ success: false, error: { code: "UNAUTHORIZED", message: "Unauthorized" } });
        return;
      }
      (req as AuthenticatedRequest).authUser = {
        ...found,
        provider: "local",
        avatarColor: "#ceff00",
        passwordHash: null,
        createdAt: "2026-12-01T00:00:00Z",
      };
      next();
    };

    const fakeRoomAccess = async (userId: string, roomId: string) => {
      if (roomId !== "room_barkada" || userId === "usr_outsider") {
        return { allowed: false as const, reason: "forbidden" as const };
      }
      return {
        allowed: true as const,
        role: userId === "usr_owner" ? ("owner" as const) : ("member" as const),
      };
    };

    app.use(
      "/api/payments",
      createPaymentsRouter({
        repo: store.repo,
        authMiddleware: fakeAuth,
        roomAccessChecker: fakeRoomAccess,
      })
    );

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    store.payments.clear();
    store.notifications.length = 0;
  });

  it("1. Validates personal GCash QR URLs and Philippine mobile numbers strictly", () => {
    assert.deepEqual(validateGcashQrUrl(SAMPLE_QR_PNG), { valid: true, value: SAMPLE_QR_PNG });
    assert.deepEqual(validateGcashQrUrl("https://cdn.example.com/qr.png"), {
      valid: true,
      value: "https://cdn.example.com/qr.png",
    });
    assert.deepEqual(validateGcashQrUrl(null), { valid: true, value: null });
    assert.equal(validateGcashQrUrl("http://insecure.example.com/qr.png").valid, false);
    assert.equal(validateGcashQrUrl("data:image/svg+xml;base64,PHN2Zz4=").valid, false);

    assert.deepEqual(validateGcashNumber("0917 123 4567"), { valid: true, value: "09171234567" });
    assert.deepEqual(validateGcashNumber("+63 917-123-4567"), { valid: true, value: "09171234567" });
    assert.deepEqual(validateGcashNumber(""), { valid: true, value: null });
    assert.equal(validateGcashNumber("12345").valid, false);
  });

  it("2. Auto-identifies actual repayment recipients and exposes their registered GCash QR", async () => {
    const res = await fetch(`${baseUrl}/api/payments/obligations?roomId=room_barkada`, {
      headers: { Authorization: "Bearer tok-charlie" },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      success: boolean;
      myGcashRegistered: boolean;
      obligations: Array<{
        expenseId: string;
        shareAmount: number;
        remainingAmount: number;
        status: string;
        recipient: { userId: string; name: string; hasGcashQr: boolean; gcashQrUrl: string | null; gcashNumber: string | null };
      }>;
    };

    assert.equal(body.success, true);
    assert.equal(body.myGcashRegistered, false);
    // Charlie owes Alice (exp_samgyup) and Bob (exp_van), NOT his own exp_drinks
    assert.equal(body.obligations.length, 2);

    const samgyup = body.obligations.find((o) => o.expenseId === "exp_samgyup")!;
    assert.equal(samgyup.shareAmount, 500);
    assert.equal(samgyup.remainingAmount, 500);
    assert.equal(samgyup.status, "unpaid");
    assert.equal(samgyup.recipient.userId, "usr_alice");
    assert.equal(samgyup.recipient.hasGcashQr, true);
    assert.equal(samgyup.recipient.gcashQrUrl, SAMPLE_QR_PNG);
    assert.equal(samgyup.recipient.gcashNumber, "09171112222");

    const van = body.obligations.find((o) => o.expenseId === "exp_van")!;
    assert.equal(van.recipient.userId, "usr_bob");
    assert.equal(van.recipient.hasGcashQr, false);
    assert.equal(van.recipient.gcashQrUrl, null);

    // Outsider cannot inspect group obligations
    const outRes = await fetch(`${baseUrl}/api/payments/obligations?roomId=room_barkada`, {
      headers: { Authorization: "Bearer tok-outsider" },
    });
    assert.equal(outRes.status, 403);
  });

  it("3. Enforces mandatory proof, mandatory reference, no self-payment, and no duplicate references", async () => {
    // Missing proof
    const noProof = await fetch(`${baseUrl}/api/payments/p2p`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-charlie" },
      body: JSON.stringify({
        roomId: "room_barkada",
        expenseId: "exp_samgyup",
        amount: 200,
        referenceNumber: "GC-100001",
      }),
    });
    assert.equal(noProof.status, 400);
    assert.equal(((await noProof.json()) as { error: { code: string } }).error.code, "PROOF_REQUIRED");

    // Missing reference
    const noRef = await fetch(`${baseUrl}/api/payments/p2p`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-charlie" },
      body: JSON.stringify({
        roomId: "room_barkada",
        expenseId: "exp_samgyup",
        amount: 200,
        proofUrl: SAMPLE_PROOF_PNG,
      }),
    });
    assert.equal(noRef.status, 400);
    assert.equal(((await noRef.json()) as { error: { code: string } }).error.code, "REFERENCE_REQUIRED");

    // Self-payment on own expense (exp_drinks paid by Charlie)
    const selfPay = await fetch(`${baseUrl}/api/payments/p2p`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-charlie" },
      body: JSON.stringify({
        roomId: "room_barkada",
        expenseId: "exp_drinks",
        amount: 100,
        referenceNumber: "GC-100002",
        proofUrl: SAMPLE_PROOF_PNG,
      }),
    });
    assert.equal(selfPay.status, 400);
    assert.equal(((await selfPay.json()) as { error: { code: string } }).error.code, "CANNOT_PAY_OWN_EXPENSE");

    // Valid first partial submission
    const okRes = await fetch(`${baseUrl}/api/payments/p2p`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-charlie" },
      body: JSON.stringify({
        roomId: "room_barkada",
        expenseId: "exp_samgyup",
        amount: 200,
        referenceNumber: "GC-DUP-999",
        proofUrl: SAMPLE_PROOF_PNG,
      }),
    });
    assert.equal(okRes.status, 201);

    // Duplicate reference blocked with 409
    const dupRes = await fetch(`${baseUrl}/api/payments/p2p`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-charlie" },
      body: JSON.stringify({
        roomId: "room_barkada",
        expenseId: "exp_samgyup",
        amount: 100,
        referenceNumber: "gc-dup-999",
        proofUrl: SAMPLE_PROOF_PNG,
      }),
    });
    assert.equal(dupRes.status, 409);
    assert.equal(
      ((await dupRes.json()) as { error: { code: string } }).error.code,
      "DUPLICATE_REFERENCE_NUMBER"
    );
  });

  it("4. Supports partial payments end-to-end and keeps exact balances in sync with dashboard ledger", async () => {
    // Helper to evaluate dashboard.ts balance() for exp_samgyup alone
    const samgyupExpense = [
      {
        id: "exp_samgyup",
        total_amount: 1000,
        paid_by: "usr_alice",
        splits: { usr_alice: 500, usr_charlie: 500 },
      },
    ];
    const toLedgerPayments = () =>
      Array.from(store.payments.values()).map((p) => ({
        expense_id: p.expenseId,
        user_id: p.userId || "",
        amount: p.amount,
        status: p.status,
      }));

    // Step A: Submit partial ₱200.50 of ₱500.00
    const p1Res = await fetch(`${baseUrl}/api/payments/p2p`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-charlie" },
      body: JSON.stringify({
        roomId: "room_barkada",
        expenseId: "exp_samgyup",
        amount: 200.5,
        referenceNumber: "GC-PART-1",
        proofUrl: SAMPLE_PROOF_PNG,
      }),
    });
    assert.equal(p1Res.status, 201);
    const p1Body = (await p1Res.json()) as { payment: PaymentRecordView };
    assert.equal(p1Body.payment.recipientUserId, "usr_alice");
    assert.equal(p1Body.payment.status, "pending_verification");

    // Unconfirmed payment MUST NOT affect ledger balance yet
    assert.equal(balance("usr_charlie", samgyupExpense, toLedgerPayments()), -500);
    assert.equal(balance("usr_alice", samgyupExpense, toLedgerPayments()), 500);

    // Step B: Overpayment check while ₱200.50 is pending (max available is ₱299.50)
    const overRes = await fetch(`${baseUrl}/api/payments/p2p`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-charlie" },
      body: JSON.stringify({
        roomId: "room_barkada",
        expenseId: "exp_samgyup",
        amount: 300,
        referenceNumber: "GC-OVER-1",
        proofUrl: SAMPLE_PROOF_PNG,
      }),
    });
    assert.equal(overRes.status, 400);
    assert.equal(
      ((await overRes.json()) as { error: { code: string } }).error.code,
      "AMOUNT_EXCEEDS_REMAINING_BALANCE"
    );

    // Step C: Alice (actual recipient) approves partial ₱200.50
    const approve1 = await fetch(`${baseUrl}/api/payments/${p1Body.payment.id}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-alice" },
      body: JSON.stringify({ decision: "approve" }),
    });
    assert.equal(approve1.status, 200);
    const approve1Body = (await approve1.json()) as { remainingAmount: number };
    assert.equal(approve1Body.remainingAmount, 299.5);

    // Ledger balance updates with exact centavo accuracy
    assert.equal(balance("usr_charlie", samgyupExpense, toLedgerPayments()), -299.5);
    assert.equal(balance("usr_alice", samgyupExpense, toLedgerPayments()), 299.5);

    // Step D: Charlie submits final ₱299.50 and Alice approves -> Fully Settled!
    const p2Res = await fetch(`${baseUrl}/api/payments/p2p`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-charlie" },
      body: JSON.stringify({
        roomId: "room_barkada",
        expenseId: "exp_samgyup",
        amount: 299.5,
        referenceNumber: "GC-PART-2",
        proofUrl: SAMPLE_PROOF_PNG,
      }),
    });
    assert.equal(p2Res.status, 201);
    const p2Body = (await p2Res.json()) as { payment: PaymentRecordView };

    const approve2 = await fetch(`${baseUrl}/api/payments/${p2Body.payment.id}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-alice" },
      body: JSON.stringify({ decision: "approve" }),
    });
    assert.equal(approve2.status, 200);
    const approve2Body = (await approve2.json()) as { remainingAmount: number };
    assert.equal(approve2Body.remainingAmount, 0);

    // Exact settled balance in both dashboard ledger and obligations API
    assert.equal(balance("usr_charlie", samgyupExpense, toLedgerPayments()), 0);
    assert.equal(balance("usr_alice", samgyupExpense, toLedgerPayments()), 0);

    const obRes = await fetch(`${baseUrl}/api/payments/obligations?roomId=room_barkada`, {
      headers: { Authorization: "Bearer tok-charlie" },
    });
    const obBody = (await obRes.json()) as {
      obligations: Array<{ expenseId: string; status: string; paidAmount: number; remainingAmount: number }>;
    };
    const settled = obBody.obligations.find((o) => o.expenseId === "exp_samgyup")!;
    assert.equal(settled.status, "settled");
    assert.equal(settled.paidAmount, 500);
    assert.equal(settled.remainingAmount, 0);
    assert.ok(store.notifications.some((n) => n.text.includes("Fully settled")));
  });

  it("5. Enforces strict recipient-only verification (blocks Owner/Treasurer & self-approval) and frees balance on rejection", async () => {
    const createRes = await fetch(`${baseUrl}/api/payments/p2p`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-charlie" },
      body: JSON.stringify({
        roomId: "room_barkada",
        expenseId: "exp_samgyup",
        amount: 250,
        referenceNumber: "GC-RECIPIENT-CHECK",
        proofUrl: SAMPLE_PROOF_PNG,
      }),
    });
    assert.equal(createRes.status, 201);
    const { payment } = (await createRes.json()) as { payment: PaymentRecordView };

    // Verify canVerify flag per viewer on GET /api/payments
    const [aliceList, ownerList, charlieList] = await Promise.all([
      fetch(`${baseUrl}/api/payments?roomId=room_barkada`, { headers: { Authorization: "Bearer tok-alice" } }).then((r) => r.json()),
      fetch(`${baseUrl}/api/payments?roomId=room_barkada`, { headers: { Authorization: "Bearer tok-owner" } }).then((r) => r.json()),
      fetch(`${baseUrl}/api/payments?roomId=room_barkada`, { headers: { Authorization: "Bearer tok-charlie" } }).then((r) => r.json()),
    ]) as Array<{ payments: PaymentRecordView[] }>;
    assert.equal(aliceList.payments[0].canVerify, true);
    assert.equal(ownerList.payments[0].canVerify, false);
    assert.equal(charlieList.payments[0].canVerify, false);

    // Non-recipient Group Owner/Treasurer MUST be blocked with 403 FORBIDDEN_RECIPIENT_ONLY
    const ownerTry = await fetch(`${baseUrl}/api/payments/${payment.id}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-owner" },
      body: JSON.stringify({ decision: "approve" }),
    });
    assert.equal(ownerTry.status, 403);
    assert.equal(
      ((await ownerTry.json()) as { error: { code: string } }).error.code,
      "FORBIDDEN_RECIPIENT_ONLY"
    );

    // Payer self-approval MUST be blocked with 403 FORBIDDEN_SELF_APPROVAL
    const selfTry = await fetch(`${baseUrl}/api/payments/${payment.id}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-charlie" },
      body: JSON.stringify({ decision: "approve" }),
    });
    assert.equal(selfTry.status, 403);
    assert.equal(
      ((await selfTry.json()) as { error: { code: string } }).error.code,
      "FORBIDDEN_SELF_APPROVAL"
    );

    // Recipient rejecting without reason -> 400
    const noReason = await fetch(`${baseUrl}/api/payments/${payment.id}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-alice" },
      body: JSON.stringify({ decision: "reject" }),
    });
    assert.equal(noReason.status, 400);

    // Recipient rejecting with reason -> 200 & frees pending balance so Charlie can resubmit full ₱500
    const rejectOk = await fetch(`${baseUrl}/api/payments/${payment.id}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-alice" },
      body: JSON.stringify({ decision: "reject", rejectionReason: "Reference number not found in GCash inbox" }),
    });
    assert.equal(rejectOk.status, 200);

    const obRes = await fetch(`${baseUrl}/api/payments/obligations?roomId=room_barkada`, {
      headers: { Authorization: "Bearer tok-charlie" },
    });
    const obBody = (await obRes.json()) as {
      obligations: Array<{ expenseId: string; pendingAmount: number; availableToSubmitAmount: number }>;
    };
    const samgyup = obBody.obligations.find((o) => o.expenseId === "exp_samgyup")!;
    assert.equal(samgyup.pendingAmount, 0);
    assert.equal(samgyup.availableToSubmitAmount, 500);
  });

  it("6. Prevents concurrent/cumulative approval from exceeding the member's expense share", async () => {
    // Seed two pending P2P payments of ₱350 each against a ₱500 share (simulating race condition)
    const p1 = await store.repo.createPending({
      roomId: "room_barkada",
      userId: "usr_charlie",
      recipientUserId: "usr_alice",
      submittedByName: "Charlie",
      expenseId: "exp_samgyup",
      amount: 350,
      referenceNumber: "GC-RACE-1",
      paymentMethod: "p2p_gcash_qr",
      proofUrl: SAMPLE_PROOF_PNG,
      payerName: "Charlie",
      recipientName: "Alice",
      transactionDate: "2026-12-29",
      transactionTime: null,
      proofHash: null,
      extractedMetadata: {},
    });
    const p2 = await store.repo.createPending({
      roomId: "room_barkada",
      userId: "usr_charlie",
      recipientUserId: "usr_alice",
      submittedByName: "Charlie",
      expenseId: "exp_samgyup",
      amount: 350,
      referenceNumber: "GC-RACE-2",
      paymentMethod: "p2p_gcash_qr",
      proofUrl: SAMPLE_PROOF_PNG,
      payerName: "Charlie",
      recipientName: "Alice",
      transactionDate: "2026-12-29",
      transactionTime: null,
      proofHash: null,
      extractedMetadata: {},
    });

    // Approving first ₱350 succeeds (remaining ₱150)
    const r1 = await fetch(`${baseUrl}/api/payments/${p1.id}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-alice" },
      body: JSON.stringify({ decision: "approve" }),
    });
    assert.equal(r1.status, 200);

    // Approving second ₱350 would total ₱700 > ₱500 -> blocked with 409!
    const r2 = await fetch(`${baseUrl}/api/payments/${p2.id}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-alice" },
      body: JSON.stringify({ decision: "approve" }),
    });
    assert.equal(r2.status, 409);
    assert.equal(
      ((await r2.json()) as { error: { code: string } }).error.code,
      "AMOUNT_EXCEEDS_REMAINING_BALANCE"
    );
  });
});
