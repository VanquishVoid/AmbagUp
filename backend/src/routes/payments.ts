import {paymentView,proofMetadata,proofFingerprint} from "../services/expenseChanges";
import { createRateLimiter } from "../middleware/auth";
import { ReviewError, reviewedPayment, reviewParams } from "../services/repaymentReview";
import { RequestHandler, Response, Router } from "express";
import { supabaseAdmin } from "../lib/supabase";
import {
  AuthenticatedRequest,
  requireAuth,
  RoomAccessChecker,
  sendApiError,
  verifyRoomAccess,
} from "../middleware/auth";

export type PaymentStatusLabel = "Pending Review" | "Approved" | "Rejected";

export interface PaymentRecordView {
  hasProof?:boolean;
  id: string;
  roomId: string;
  expenseId: string | null;
  userId: string | null;
  submittedByName: string;
  amount: number;
  referenceNumber: string | null;
  paymentMethod: string | null;
  payerName: string | null;
  recipientName: string | null;
  transactionDate: string | null;
  transactionTime: string | null;
  status: "pending" | "verified" | "rejected";
  statusLabel: PaymentStatusLabel;
  verifiedBy: string | null;
  verifiedByName: string | null;
  verifiedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
}

export interface PaymentsRepository {
  canRepay?(roomId: string, expenseId: string | null, userId: string | null, amount: number): Promise<boolean>;
  listByRoom(roomId: string): Promise<PaymentRecordView[]>;
  findById(paymentId: string): Promise<PaymentRecordView | null>;
  checkDuplicate(roomId: string, referenceNumber: string | null, proofHash: string | null,userId:string): Promise<boolean>;
  createPending(input: {
    roomId: string;
    userId: string;
    submittedByName: string;
    expenseId: string | null;
    amount: number;
    referenceNumber: string | null;
    paymentMethod: string | null;
    payerName: string | null;
    recipientName: string | null;
    transactionDate: string | null;
    transactionTime: string | null;
    proofHash: string | null;
    extractedMetadata: Record<string, unknown>;
  }): Promise<PaymentRecordView>;
  review(input: {
    paymentId: string;
    reviewerId: string;
    reviewerName: string;
    decision: "approve" | "reject";
    rejectionReason: string | null;
  }): Promise<PaymentRecordView>;
  notifyGroup(roomId: string, senderId: string, senderName: string, text: string, type: "payment" | "system"): Promise<void>;
}

function toStatusLabel(status: string): PaymentStatusLabel {
  if (status === "verified") return "Approved";
  if (status === "rejected") return "Rejected";
  return "Pending Review";
}

function isTreasurerRole(role?: string): boolean {
  return role === "treasurer" || role === "owner";
}

const supabasePaymentsRepo: PaymentsRepository = {
  async canRepay(roomId, expenseId, userId, amount) {
    const db = supabaseAdmin;
    if (!db || !expenseId || !userId || !Number.isFinite(amount) || amount <= 0) return false;
    const [expense, repayments] = await Promise.all([
      db.from("expenses").select("paid_by,splits").match({ id: expenseId, room_id: roomId }).maybeSingle(),
      db.from("payments").select("amount", { count: "exact" }).match({
        room_id: roomId, expense_id: expenseId, user_id: userId, status: "verified",
      }),
    ]);
    if (expense.error || repayments.error || !repayments.data || repayments.count !== repayments.data.length) return false;
    if (!expense.data?.paid_by || expense.data.paid_by === userId) return false;
    const share = expense.data.splits?.[userId];
    const paid = repayments.data.reduce((total, row) => total + Math.round(row.amount * 100), 0);
    return typeof share === "number" && Math.round(amount * 100) + paid <= Math.round(share * 100);
  },
  async listByRoom(roomId) {
    const db = supabaseAdmin;
    if (!db) throw new Error("DB_UNAVAILABLE");

    const { data, error } = await db
      .from("payments")
      .select(
        "id, has_proof, room_id, expense_id, user_id, amount, reference_number, payment_method, payer_name, recipient_name, transaction_date, transaction_time, status, verified_by, verified_at, rejection_reason, created_at"
      )
      .eq("room_id", roomId)
      .order("created_at", { ascending: false });

    if (error || !data) throw new Error("DB_QUERY_FAILED");

    const userIds = Array.from(
      new Set(
        data
          .flatMap((r) => [r.user_id, r.verified_by])
          .filter((v): v is string => Boolean(v))
      )
    );
    let names = new Map<string, string>();
    if (userIds.length > 0) {
      const uRes = await db.from("users").select("id, name").in("id", userIds);
      if (!uRes.error && uRes.data) {
        names = new Map(uRes.data.map((u) => [String(u.id), String(u.name)]));
      }
    }

    return data.map((row) => ({
      hasProof:!!row.has_proof,id: String(row.id),
      roomId: String(row.room_id),
      expenseId: row.expense_id ? String(row.expense_id) : null,
      userId: row.user_id ? String(row.user_id) : null,
      submittedByName: (row.user_id && names.get(String(row.user_id))) || "Member",
      amount: Number(row.amount),
      referenceNumber: row.reference_number ?? null,
      paymentMethod: row.payment_method ?? null,
      payerName: row.payer_name ?? null,
      recipientName: row.recipient_name ?? null,
      transactionDate: row.transaction_date ?? null,
      transactionTime: row.transaction_time ?? null,
      status: row.status as "pending" | "verified" | "rejected",
      statusLabel: toStatusLabel(row.status),
      verifiedBy: row.verified_by ?? null,
      verifiedByName: row.verified_by ? names.get(String(row.verified_by)) || "Treasurer" : null,
      verifiedAt: row.verified_at ?? null,
      rejectionReason: row.rejection_reason ?? null,
      createdAt: String(row.created_at),
    }));
  },

  async findById(paymentId) {
    const db = supabaseAdmin;
    if (!db) throw new Error("DB_UNAVAILABLE");

    const { data, error } = await db
      .from("payments")
      .select(
        "id, room_id, expense_id, user_id, amount, reference_number, payment_method, payer_name, recipient_name, transaction_date, transaction_time, status, verified_by, verified_at, rejection_reason, created_at"
      )
      .eq("id", paymentId)
      .maybeSingle();

    if (error) throw new Error("DB_QUERY_FAILED");
    if (!data) return null;

    return {
      id: String(data.id),
      roomId: String(data.room_id),
      expenseId: data.expense_id ? String(data.expense_id) : null,
      userId: data.user_id ? String(data.user_id) : null,
      submittedByName: data.payer_name || "Member",
      amount: Number(data.amount),
      referenceNumber: data.reference_number ?? null,
      paymentMethod: data.payment_method ?? null,
      payerName: data.payer_name ?? null,
      recipientName: data.recipient_name ?? null,
      transactionDate: data.transaction_date ?? null,
      transactionTime: data.transaction_time ?? null,
      status: data.status as "pending" | "verified" | "rejected",
      statusLabel: toStatusLabel(data.status),
      verifiedBy: data.verified_by ?? null,
      verifiedByName: null,
      verifiedAt: data.verified_at ?? null,
      rejectionReason: data.rejection_reason ?? null,
      createdAt: String(data.created_at),
    };
  },

  async checkDuplicate(roomId, referenceNumber, proofHash,userId) {
    const db = supabaseAdmin;
    if (!db) return false;
    const checks = [];
    if (referenceNumber) {
      checks.push(
        db
          .from("payments")
          .select("id")
          .eq("room_id", roomId).eq("user_id",userId)
          .eq("reference_number", referenceNumber)
          .limit(1)
      );
    }
    if (proofHash) {
      checks.push(
        db
          .from("payments")
          .select("id")
          .eq("room_id", roomId).eq("user_id",userId)
          .eq("proof_hash", proofHash)
          .limit(1)
      );
    }
    if (checks.length === 0) return false;
    const results = await Promise.all(checks);
    return results.some((r) => !r.error && r.data && r.data.length > 0);
  },

  async createPending(input) {
    const db = supabaseAdmin;
    if (!db) throw new Error("DB_UNAVAILABLE");

    const { data, error } = await db
      .from("payments")
      .insert({
        room_id: input.roomId,
        expense_id: input.expenseId,
        user_id: input.userId,
        amount: input.amount,
        reference_number: input.referenceNumber,
        payment_method: input.paymentMethod,
        payer_name: input.payerName,
        recipient_name: input.recipientName,
        transaction_date: input.transactionDate,
        transaction_time: input.transactionTime,
        proof_hash: input.proofHash,
        has_proof:!!input.extractedMetadata.privateImage,extracted_metadata: input.extractedMetadata,
        status: "pending", // ALWAYS Pending Review until Treasurer approves
      })
      .select(
        "id, room_id, expense_id, user_id, amount, reference_number, payment_method, payer_name, recipient_name, transaction_date, transaction_time, status, verified_by, verified_at, rejection_reason, created_at"
      )
      .single();

    if(error?.code==="23505")throw new Error("DUPLICATE_PROOF");
    if (error || !data) throw new Error("PAYMENT_CREATE_FAILED");

    return {
      id: String(data.id),
      roomId: String(data.room_id),
      expenseId: data.expense_id ? String(data.expense_id) : null,
      userId: data.user_id ? String(data.user_id) : null,
      submittedByName: input.submittedByName,
      amount: Number(data.amount),
      referenceNumber: data.reference_number ?? null,
      paymentMethod: data.payment_method ?? null,
      payerName: data.payer_name ?? null,
      recipientName: data.recipient_name ?? null,
      transactionDate: data.transaction_date ?? null,
      transactionTime: data.transaction_time ?? null,
      status: "pending",
      statusLabel: "Pending Review",
      verifiedBy: null,
      verifiedByName: null,
      verifiedAt: null,
      rejectionReason: null,
      createdAt: String(data.created_at),
    };
  },

  async review(input) {
    const db = supabaseAdmin;
    if (!db) throw new Error("DB_UNAVAILABLE");

    const params = reviewParams(input.paymentId, input.reviewerId, input.decision, input.rejectionReason);
    const result = await db.rpc("review_repayment", params);
    if (result.error) throw new ReviewError();
    const data = reviewedPayment(result.data, params);

    return {
      id: String(data.id),
      roomId: String(data.room_id),
      expenseId: data.expense_id ? String(data.expense_id) : null,
      userId: data.user_id ? String(data.user_id) : null,
      submittedByName: data.payer_name || "Member",
      amount: Number(data.amount),
      referenceNumber: data.reference_number ?? null,
      paymentMethod: data.payment_method ?? null,
      payerName: data.payer_name ?? null,
      recipientName: data.recipient_name ?? null,
      transactionDate: data.transaction_date ?? null,
      transactionTime: data.transaction_time ?? null,
      status: data.status,
      statusLabel: toStatusLabel(data.status),
      verifiedBy: input.reviewerId,
      verifiedByName: input.reviewerName,
      verifiedAt: data.verified_at,
      rejectionReason: data.rejection_reason ?? null,
      createdAt: String(data.created_at),
    };
  },

  async notifyGroup(roomId, senderId, senderName, text, type) {
    const db = supabaseAdmin;
    if (!db) return;
    await db.from("messages").insert({
      room_id: roomId,
      sender_id: senderId,
      sender_name: senderName,
      text,
      type,
      metadata: {},
    });
  },
};

export interface PaymentsRouterDeps {
  authMiddleware?: RequestHandler;
  roomAccessChecker?: RoomAccessChecker;
  repo?: PaymentsRepository;
}

export function createPaymentsRouter(deps: PaymentsRouterDeps = {}): Router {
  const router = Router();
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const roomAccessChecker = deps.roomAccessChecker ?? verifyRoomAccess;
  const repo = deps.repo ?? supabasePaymentsRepo;

  const proofLimit=createRateLimiter({windowMs:60000,maxRequests:40,message:"Wait before requesting proof again."});
  router.get("/:id/proof",authMiddleware,proofLimit,async(req:AuthenticatedRequest,res:Response)=>{
    res.set("Cache-Control","private, no-store");
    const result=await supabaseAdmin?.rpc("read_payment_proof",{p_payment:req.params.id,p_user:req.authUser!.id});
    if(!result||result.error)return void sendApiError(res,503,"PROOF_UNAVAILABLE","Could not load proof.");
    if(!result.data)return void sendApiError(res,404,"NO_PROOF","No accessible pending proof.");
    res.json({image:result.data});
  });
  // GET /api/payments?roomId=...
  router.get("/", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    res.set("Cache-Control", "private, no-store");
    const user = req.authUser;
    if (!user) {
      sendApiError(res, 401, "UNAUTHORIZED", "Authentication required. Please sign in.");
      return;
    }

    const roomId = typeof req.query?.roomId === "string" ? req.query.roomId.trim() : "";
    if (!roomId) {
      sendApiError(res, 400, "MISSING_ROOM_ID", "A valid roomId is required.");
      return;
    }

    const access = await roomAccessChecker(user.id, roomId);
    if (!access.allowed) {
      sendApiError(
        res,
        access.reason === "db_unavailable" ? 503 : 403,
        access.reason === "db_unavailable" ? "DB_UNAVAILABLE" : "FORBIDDEN_ROOM_ACCESS",
        "You do not have permission to view repayments for this group."
      );
      return;
    }

    try {
      const payments = await repo.listByRoom(roomId);
      res.status(200).json({
        success: true,
        payments:payments.map(p=>paymentView(p,user.id,access.role)),
        permissions: {
          currentUserId: user.id,
          role: access.role ?? "member",
          canReviewRepayments: isTreasurerRole(access.role),
        },
      });
    } catch {
      sendApiError(res, 503, "PAYMENTS_LOAD_FAILED", "Could not load group repayments right now.");
    }
  });

  // POST /api/payments — Member submits repayment (ALWAYS starts as Pending Review)
  router.post("/", authMiddleware, proofLimit, async (req: AuthenticatedRequest, res: Response) => {
    res.set("Cache-Control", "private, no-store");
    const user = req.authUser;
    if (!user) {
      sendApiError(res, 401, "UNAUTHORIZED", "Authentication required. Please sign in.");
      return;
    }

    const body = req.body ?? {};
    const roomId = typeof body.roomId === "string" ? body.roomId.trim() : "";
    const parsedAmount = typeof body.amount === "number" ? body.amount : Number(body.amount);

    if (!roomId) {
      sendApiError(res, 400, "MISSING_ROOM_ID", "A valid roomId is required.");
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      sendApiError(res, 400, "INVALID_AMOUNT", "Please enter a valid repayment amount greater than 0.");
      return;
    }

    const access = await roomAccessChecker(user.id, roomId);
    if (!access.allowed) {
      sendApiError(
        res,
        access.reason === "db_unavailable" ? 503 : 403,
        access.reason === "db_unavailable" ? "DB_UNAVAILABLE" : "FORBIDDEN_ROOM_ACCESS",
        "You do not have permission to submit repayments to this group."
      );
      return;
    }

    const roundedAmount = Math.round((parsedAmount + Number.EPSILON) * 100) / 100;
    const referenceNumber =
      typeof body.referenceNumber === "string" && body.referenceNumber.trim()
        ? body.referenceNumber.trim().slice(0, 120)
        : null;
    const paymentMethod =
      typeof body.paymentMethod === "string" && body.paymentMethod.trim()
        ? body.paymentMethod.trim().slice(0, 60)
        : null;
    const payerName =
      typeof body.payerName === "string" && body.payerName.trim()
        ? body.payerName.trim().slice(0, 120)
        : user.name;
    const recipientName =
      typeof body.recipientName === "string" && body.recipientName.trim()
        ? body.recipientName.trim().slice(0, 120)
        : null;
    const transactionDate =
      typeof body.transactionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.transactionDate.trim())
        ? body.transactionDate.trim()
        : null;
    const transactionTime =
      typeof body.transactionTime === "string" && body.transactionTime.trim()
        ? body.transactionTime.trim().slice(0, 20)
        : null;
    const expenseId =
      typeof body.expenseId === "string" && body.expenseId.trim()
        ? body.expenseId.trim()
        : null;
    const extractedMetadata=proofMetadata(body.proofImage);
    const proofHash=proofFingerprint(extractedMetadata?.privateImage);
    if(!extractedMetadata)return void sendApiError(res,400,"INVALID_PROOF","Use a smaller payment screenshot.");

    try {
      if (repo.canRepay && !await repo.canRepay(roomId, expenseId, user.id, roundedAmount)) {
        sendApiError(res, 400, "INVALID_SHARE", "Select an expense and enter an amount within your outstanding share.");
        return;
      }
      const possibleDuplicate = await repo.checkDuplicate(roomId, referenceNumber, proofHash,user.id);
      const created = await repo.createPending({
        roomId,
        userId: user.id,
        submittedByName: user.name,
        expenseId,
        amount: roundedAmount,
        referenceNumber,
        paymentMethod,
        payerName,
        recipientName,
        transactionDate,
        transactionTime,
        proofHash,
        extractedMetadata,
      });

      await repo
        .notifyGroup(
          roomId,
          user.id,
          user.name,
          `${user.name} submitted a ₱${roundedAmount.toFixed(2)} repayment for Treasurer review.`,
          "payment"
        )
        .catch(() => {});

      res.status(201).json({
        success: true,
        payment: created,
        possibleDuplicate,
        warnings: possibleDuplicate
          ? ["A payment with the same reference number or screenshot already exists in this group. Treasurer should double-check before approving."]
          : [],
      });
    } catch (err) {
      if(err instanceof Error&&err.message==="DUPLICATE_PROOF")return void sendApiError(res,409,"DUPLICATE_PROOF","This proof is already pending for this bill.");
      sendApiError(res, 500, "PAYMENT_CREATE_FAILED", "Could not submit your repayment. Please try again.");
    }
  });

  // PATCH /api/payments/:paymentId/review — Treasurer-only approval / rejection
  router.patch(
    "/:paymentId/review",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response) => {
      res.set("Cache-Control", "private, no-store");
      const user = req.authUser;
      if (!user) {
        sendApiError(res, 401, "UNAUTHORIZED", "Authentication required. Please sign in.");
        return;
      }

      const paymentId = String(req.params.paymentId || "").trim();
      const { decision, rejectionReason } = req.body ?? {};

      if (!paymentId) {
        sendApiError(res, 400, "MISSING_PAYMENT_ID", "Payment ID is required.");
        return;
      }
      if (decision !== "approve" && decision !== "reject") {
        sendApiError(res, 400, "INVALID_DECISION", "Decision must be either 'approve' or 'reject'.");
        return;
      }

      const cleanReason =
        typeof rejectionReason === "string" ? rejectionReason.trim().slice(0, 300) : "";
      if (decision === "reject" && !cleanReason) {
        sendApiError(
          res,
          400,
          "REJECTION_REASON_REQUIRED",
          "Please provide a reason when rejecting a repayment."
        );
        return;
      }

      try {
        const existing = await repo.findById(paymentId);
        if (!existing) {
          sendApiError(res, 404, "PAYMENT_NOT_FOUND", "Repayment submission not found.");
          return;
        }

        const access = await roomAccessChecker(user.id, existing.roomId);
        if (!access.allowed) {
          sendApiError(
            res,
            403,
            "FORBIDDEN_ROOM_ACCESS",
            "You do not have permission to access this group."
          );
          return;
        }

        // Strict Treasurer / Owner authorization check
        if (!isTreasurerRole(access.role)) {
          sendApiError(
            res,
            403,
            "FORBIDDEN_TREASURER_ONLY",
            "Only a group Treasurer or Owner can approve or reject repayments."
          );
          return;
        }

        // Prevent members from approving their own repayments
        if (existing.userId === user.id) {
          sendApiError(
            res,
            403,
            "FORBIDDEN_SELF_APPROVAL",
            "You cannot approve or reject your own repayment submission."
          );
          return;
        }

        if (existing.status !== "pending") {
          sendApiError(
            res,
            409,
            "ALREADY_REVIEWED",
            `This repayment has already been marked as ${existing.statusLabel}.`
          );
          return;
        }

        const updated = await repo.review({
          paymentId,
          reviewerId: user.id,
          reviewerName: user.name,
          decision,
          rejectionReason: decision === "reject" ? cleanReason : null,
        });

        await repo
          .notifyGroup(
            existing.roomId,
            user.id,
            user.name,
            decision === "approve"
              ? `Treasurer ${user.name} approved ₱${updated.amount.toFixed(2)} repayment.`
              : `Treasurer ${user.name} rejected ₱${updated.amount.toFixed(2)} repayment.`,
            "system"
          )
          .catch(() => {});

        res.status(200).json({
          success: true,
          payment: updated,
        });
      } catch (err) {
        const failure = err instanceof ReviewError ? err : new ReviewError();
        sendApiError(res, failure.status, failure.code, failure.message);
      }
    }
  );

  return router;
}

export default createPaymentsRouter();
