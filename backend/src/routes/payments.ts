import crypto from "node:crypto";
import { Request, RequestHandler, Response, Router } from "express";
import { paymentView, proofMetadata, proofFingerprint } from "../services/expenseChanges";
import { ReviewError, reviewedPayment, reviewParams } from "../services/repaymentReview";
import { supabaseAdmin } from "../lib/supabase";
import {
  AuthenticatedRequest,
  createRateLimiter,
  requireAuth,
  RoomAccessChecker,
  sendApiError,
  verifyRoomAccess,
} from "../middleware/auth";
import { resolveAllowedRedirectOrigin, RecoveryError } from "../services/passwordRecoveryService";
import {
  createPayMongoCheckoutSession,
  fetchPayMongoCheckoutSession,
  FetchLike,
  GatewayMode,
  getAvailablePaymentMethods,
  getPayMongoConfig,
  isDigitalMethod,
  isPendingVerificationStatus,
  normalizePaymentInstructions,
  parsePayMongoWebhookEvent,
  PaymentChannel,
  PaymentLifecycleStatus,
  PayMongoConfig,
  PayMongoError,
  RoomPaymentInstructions,
  toStatusLabel,
  validateProofAttachment,
  verifyPayMongoWebhookSignature,
} from "../services/paymongoService";

export type PaymentStatusLabel = string;

export interface PaymentStatusHistoryEntry {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  actorId: string | null;
  source: string;
  note: string | null;
  createdAt: string;
}

export interface PaymentRecordView {
  hasProof?:boolean;
  id: string;
  roomId: string;
  expenseId: string | null;
  userId: string | null;
  recipientUserId?: string | null;
  submittedByName: string;
  amount: number;
  referenceNumber: string | null;
  paymentMethod: string | null;
  paymentChannel?: PaymentChannel;
  gatewayProvider?: string | null;
  gatewaySessionId?: string | null;
  gatewayPaymentId?: string | null;
  gatewayCheckoutUrl?: string | null;
  gatewayMode?: GatewayMode | null;
  proofUrl?: string | null;
  payerName: string | null;
  recipientName: string | null;
  transactionDate: string | null;
  transactionTime: string | null;
  status: PaymentLifecycleStatus;
  statusLabel: PaymentStatusLabel;
  verifiedBy: string | null;
  verifiedByName: string | null;
  verifiedAt: string | null;
  rejectionReason: string | null;
  expiresAt?: string | null;
  createdAt: string;
  statusHistory?: PaymentStatusHistoryEntry[];
  canVerify?: boolean;
}

export interface ExpenseObligationView {
  expenseId: string;
  expenseTitle: string;
  expenseDate: string;
  totalExpenseAmount: number;
  shareAmount: number;
  paidAmount: number;
  pendingAmount: number;
  remainingAmount: number;
  availableToSubmitAmount: number;
  status: "unpaid" | "partial" | "pending" | "settled";
  recipient: {
    userId: string;
    name: string;
    gcashQrUrl: string | null;
    gcashAccountName: string | null;
    gcashNumber: string | null;
    hasGcashQr: boolean;
  };
}

export interface RecipientGcashProfile {
  userId: string;
  name: string;
  gcashQrUrl: string | null;
  gcashAccountName: string | null;
  gcashNumber: string | null;
}

export interface RoomExpenseRow {
  id: string;
  roomId: string;
  title: string;
  paidBy: string | null;
  totalAmount: number;
  splits: Record<string, number> | null;
  date: string;
}

export interface RoomPaymentContext {
  roomId: string;
  roomName: string;
  instructions: RoomPaymentInstructions;
}

export interface ExpenseValidationInfo {
  id: string;
  roomId: string;
  title: string;
  paidBy: string | null;
  totalAmount: number;
  splits: Record<string, number> | null;
}

export interface PaymentsRepository {
  canRepay?(roomId: string, expenseId: string | null, userId: string | null, amount: number): Promise<boolean>;
  listByRoom(roomId: string): Promise<PaymentRecordView[]>;
  findById(paymentId: string): Promise<PaymentRecordView | null>;
  checkDuplicate(
    roomId: string,
    referenceNumber: string | null,
    proofHash: string | null,
    userId?: string
  ): Promise<boolean>;
  createPending(input: {
    roomId: string;
    userId: string;
    recipientUserId?: string | null;
    submittedByName: string;
    expenseId: string | null;
    amount: number;
    referenceNumber: string | null;
    paymentMethod: string | null;
    paymentChannel?: PaymentChannel;
    proofUrl?: string | null;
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
    isP2pOrExtended?: boolean;
  }): Promise<PaymentRecordView>;
  notifyGroup(
    roomId: string,
    senderId: string,
    senderName: string,
    text: string,
    type: "payment" | "system"
  ): Promise<void>;

  // Extended PayMongo & P2P QR hooks (optional so legacy mocks remain compatible)
  getRoomContext?(roomId: string): Promise<RoomPaymentContext | null>;
  getExpenseInfo?(expenseId: string): Promise<ExpenseValidationInfo | null>;
  listRoomExpenses?(roomId: string): Promise<RoomExpenseRow[]>;
  getUsersGcashProfiles?(userIds: string[]): Promise<Map<string, RecipientGcashProfile>>;
  hasActiveReference?(roomId: string, referenceNumber: string): Promise<boolean>;
  findByIdempotencyKey?(
    roomId: string,
    userId: string,
    idempotencyKey: string
  ): Promise<PaymentRecordView | null>;
  findByGatewaySessionId?(sessionId: string): Promise<PaymentRecordView | null>;
  findByReferenceNumber?(referenceNumber: string): Promise<PaymentRecordView | null>;
  createGatewayPending?(input: {
    id: string;
    roomId: string;
    userId: string;
    submittedByName: string;
    expenseId: string | null;
    amount: number;
    referenceNumber: string;
    paymentMethod: string;
    gatewayProvider: "paymongo";
    gatewaySessionId: string;
    gatewayCheckoutUrl: string;
    gatewayMode: GatewayMode;
    idempotencyKey: string | null;
    expiresAt: string | null;
  }): Promise<PaymentRecordView>;
  updateGatewayStatus?(input: {
    paymentId: string;
    fromStatus: PaymentLifecycleStatus;
    toStatus: PaymentLifecycleStatus;
    gatewayPaymentId?: string | null;
    source: string;
    note?: string | null;
    actorId?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<PaymentRecordView | null>;
  hasProcessedWebhookEvent?(eventId: string): Promise<boolean>;
  recordWebhookEvent?(input: {
    eventId: string;
    provider: string;
    eventType: string;
    paymentId: string | null;
    livemode: boolean;
    payloadSummary: Record<string, unknown>;
  }): Promise<boolean>;
  recordStatusHistory?(input: {
    paymentId: string;
    fromStatus: string | null;
    toStatus: string;
    actorId: string | null;
    source: string;
    note: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void>;
}

function isTreasurerRole(role?: string): boolean {
  return role === "treasurer" || role === "owner";
}

const PAYMENT_SELECT =
  "id, has_proof, room_id, expense_id, user_id, recipient_user_id, amount, proof_url, reference_number, payment_method, payment_channel, gateway_provider, gateway_session_id, gateway_payment_id, gateway_checkout_url, gateway_mode, payer_name, recipient_name, transaction_date, transaction_time, status, verified_by, verified_at, rejection_reason, expires_at, created_at";

function toExactCents(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100);
}

/**
 * Computes exact centavo partial-payment obligations for `userId` in a room,
 * automatically identifying each expense's actual recipient (`expense.paidBy`).
 */
export function computeUserExpenseObligations(params: {
  userId: string;
  expenses: RoomExpenseRow[];
  payments: PaymentRecordView[];
  recipientProfiles: Map<string, RecipientGcashProfile>;
}): ExpenseObligationView[] {
  const { userId, expenses, payments, recipientProfiles } = params;
  const obligations: ExpenseObligationView[] = [];

  for (const exp of expenses) {
    if (!exp.paidBy || exp.paidBy === userId) continue;
    if (!exp.splits || typeof exp.splits !== "object") continue;
    const rawShare = exp.splits[userId];
    if (typeof rawShare !== "number" || !Number.isFinite(rawShare) || rawShare <= 0) continue;

    const shareCents = toExactCents(rawShare);
    let paidCents = 0;
    let pendingCents = 0;

    for (const p of payments) {
      if (p.expenseId !== exp.id || p.userId !== userId) continue;
      const amtCents = toExactCents(p.amount);
      if (p.status === "verified" || p.status === "paid") {
        paidCents += amtCents;
      } else if (
        p.status === "pending" ||
        p.status === "pending_verification" ||
        p.status === "processing"
      ) {
        pendingCents += amtCents;
      }
    }

    const remainingCents = Math.max(0, shareCents - paidCents);
    const availableToSubmitCents = Math.max(0, remainingCents - pendingCents);
    let status: ExpenseObligationView["status"] = "unpaid";
    if (remainingCents === 0) {
      status = "settled";
    } else if (paidCents > 0) {
      status = "partial";
    } else if (pendingCents > 0) {
      status = "pending";
    }

    const profile = recipientProfiles.get(exp.paidBy);
    obligations.push({
      expenseId: exp.id,
      expenseTitle: exp.title,
      expenseDate: exp.date,
      totalExpenseAmount: exp.totalAmount,
      shareAmount: shareCents / 100,
      paidAmount: paidCents / 100,
      pendingAmount: pendingCents / 100,
      remainingAmount: remainingCents / 100,
      availableToSubmitAmount: availableToSubmitCents / 100,
      status,
      recipient: {
        userId: exp.paidBy,
        name: profile?.name || "Group Member",
        gcashQrUrl: profile?.gcashQrUrl ?? null,
        gcashAccountName: profile?.gcashAccountName ?? null,
        gcashNumber: profile?.gcashNumber ?? null,
        hasGcashQr: Boolean(profile?.gcashQrUrl),
      },
    });
  }

  // Unpaid & partial obligations first, settled at bottom
  const rank: Record<ExpenseObligationView["status"], number> = {
    unpaid: 0,
    partial: 1,
    pending: 2,
    settled: 3,
  };
  return obligations.sort((a, b) => rank[a.status] - rank[b.status]);
}

function mapDbPaymentRow(
  row: Record<string, unknown>,
  names: Map<string, string>,
  historyMap?: Map<string, PaymentStatusHistoryEntry[]>
): PaymentRecordView {
  const status = String(row.status || "pending") as PaymentLifecycleStatus;
  const userId = row.user_id ? String(row.user_id) : null;
  const recipientUserId = row.recipient_user_id ? String(row.recipient_user_id) : null;
  const verifiedBy = row.verified_by ? String(row.verified_by) : null;
  const id = String(row.id);
  return {
    hasProof: Boolean(row.has_proof || row.proof_url),
    id,
    roomId: String(row.room_id),
    expenseId: row.expense_id ? String(row.expense_id) : null,
    userId,
    recipientUserId,
    submittedByName: (userId && names.get(userId)) || (row.payer_name ? String(row.payer_name) : "Member"),
    amount: Number(row.amount),
    referenceNumber: row.reference_number ? String(row.reference_number) : null,
    paymentMethod: row.payment_method ? String(row.payment_method) : null,
    paymentChannel: row.payment_channel === "paymongo" ? "paymongo" : "manual",
    gatewayProvider: row.gateway_provider ? String(row.gateway_provider) : null,
    gatewaySessionId: row.gateway_session_id ? String(row.gateway_session_id) : null,
    gatewayPaymentId: row.gateway_payment_id ? String(row.gateway_payment_id) : null,
    gatewayCheckoutUrl: row.gateway_checkout_url ? String(row.gateway_checkout_url) : null,
    gatewayMode:
      row.gateway_mode === "live"
        ? "live"
        : row.gateway_mode === "sandbox"
          ? "sandbox"
          : null,
    proofUrl: row.proof_url ? String(row.proof_url) : null,
    payerName: row.payer_name ? String(row.payer_name) : null,
    recipientName:
      (recipientUserId && names.get(recipientUserId)) ||
      (row.recipient_name ? String(row.recipient_name) : null),
    transactionDate: row.transaction_date ? String(row.transaction_date) : null,
    transactionTime: row.transaction_time ? String(row.transaction_time) : null,
    status,
    statusLabel: toStatusLabel(status),
    verifiedBy,
    verifiedByName: verifiedBy ? names.get(verifiedBy) || "Recipient" : null,
    verifiedAt: row.verified_at ? String(row.verified_at) : null,
    rejectionReason: row.rejection_reason ? String(row.rejection_reason) : null,
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    createdAt: String(row.created_at),
    ...(historyMap ? { statusHistory: historyMap.get(id) ?? [] } : {}),
  };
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
      .select(PAYMENT_SELECT)
      .eq("room_id", roomId)
      .order("created_at", { ascending: false });

    if (error || !data) throw new Error("DB_QUERY_FAILED");

    const rows = data as Array<Record<string, unknown>>;
    const userIds = Array.from(
      new Set(
        rows
          .flatMap((r) => [r.user_id, r.recipient_user_id, r.verified_by])
          .filter((v): v is string => typeof v === "string" && v.length > 0)
      )
    );
    const paymentIds = rows.map((r) => String(r.id));

    let names = new Map<string, string>();
    const historyMap = new Map<string, PaymentStatusHistoryEntry[]>();

    const [usersRes, histRes] = await Promise.all([
      userIds.length > 0
        ? db.from("users").select("id, name").in("id", userIds)
        : Promise.resolve({ error: null, data: [] }),
      paymentIds.length > 0
        ? db
            .from("payment_status_history")
            .select("id, payment_id, from_status, to_status, actor_id, source, note, created_at")
            .in("payment_id", paymentIds)
            .order("created_at", { ascending: false })
        : Promise.resolve({ error: null, data: [] }),
    ]);

    if (!usersRes.error && usersRes.data) {
      names = new Map(
        (usersRes.data as Array<{ id: string; name: string }>).map((u) => [String(u.id), String(u.name)])
      );
    }
    if (!histRes.error && histRes.data) {
      for (const h of histRes.data as Array<Record<string, unknown>>) {
        const pid = String(h.payment_id);
        const list = historyMap.get(pid) ?? [];
        list.push({
          id: String(h.id),
          fromStatus: h.from_status ? String(h.from_status) : null,
          toStatus: String(h.to_status),
          actorId: h.actor_id ? String(h.actor_id) : null,
          source: String(h.source || "system"),
          note: h.note ? String(h.note) : null,
          createdAt: String(h.created_at),
        });
        historyMap.set(pid, list);
      }
    }

    return rows.map((row) => mapDbPaymentRow(row, names, historyMap));
  },

  async findById(paymentId) {
    const db = supabaseAdmin;
    if (!db) throw new Error("DB_UNAVAILABLE");

    const { data, error } = await db
      .from("payments")
      .select(PAYMENT_SELECT)
      .eq("id", paymentId)
      .maybeSingle();

    if (error) throw new Error("DB_QUERY_FAILED");
    if (!data) return null;

    return mapDbPaymentRow(data as unknown as Record<string, unknown>, new Map());
  },

  async findByIdempotencyKey(roomId, userId, idempotencyKey) {
    const db = supabaseAdmin;
    if (!db) return null;
    const { data, error } = await db
      .from("payments")
      .select(PAYMENT_SELECT)
      .eq("room_id", roomId)
      .eq("user_id", userId)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (error || !data) return null;
    return mapDbPaymentRow(data as unknown as Record<string, unknown>, new Map());
  },

  async findByGatewaySessionId(sessionId) {
    const db = supabaseAdmin;
    if (!db) return null;
    const { data, error } = await db
      .from("payments")
      .select(PAYMENT_SELECT)
      .eq("gateway_session_id", sessionId)
      .maybeSingle();
    if (error || !data) return null;
    return mapDbPaymentRow(data as unknown as Record<string, unknown>, new Map());
  },

  async findByReferenceNumber(referenceNumber) {
    const db = supabaseAdmin;
    if (!db) return null;
    const { data, error } = await db
      .from("payments")
      .select(PAYMENT_SELECT)
      .eq("reference_number", referenceNumber)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    return mapDbPaymentRow(data as unknown as Record<string, unknown>, new Map());
  },

  async getRoomContext(roomId) {
    const db = supabaseAdmin;
    if (!db) return null;
    const { data, error } = await db
      .from("rooms")
      .select("id, name, payment_instructions")
      .eq("id", roomId)
      .maybeSingle<{ id: string; name: string; payment_instructions?: unknown }>();
    if (error || !data) return null;
    return {
      roomId: String(data.id),
      roomName: String(data.name),
      instructions: normalizePaymentInstructions(data.payment_instructions),
    };
  },

  async getExpenseInfo(expenseId) {
    const db = supabaseAdmin;
    if (!db) return null;
    const { data, error } = await db
      .from("expenses")
      .select("id, room_id, title, paid_by, total_amount, splits")
      .eq("id", expenseId)
      .maybeSingle();
    if (error || !data) return null;
    return {
      id: String(data.id),
      roomId: String(data.room_id),
      title: String(data.title),
      paidBy: data.paid_by ? String(data.paid_by) : null,
      totalAmount: Number(data.total_amount),
      splits:
        data.splits && typeof data.splits === "object" && !Array.isArray(data.splits)
          ? (data.splits as Record<string, number>)
          : null,
    };
  },

  async listRoomExpenses(roomId) {
    const db = supabaseAdmin;
    if (!db) return [];
    const { data, error } = await db
      .from("expenses")
      .select("id, room_id, title, paid_by, total_amount, splits, expense_date, created_at")
      .eq("room_id", roomId)
      .order("created_at", { ascending: false });
    if (error || !data) return [];
    return data.map((row) => ({
      id: String(row.id),
      roomId: String(row.room_id),
      title: String(row.title),
      paidBy: row.paid_by ? String(row.paid_by) : null,
      totalAmount: Number(row.total_amount),
      splits:
        row.splits && typeof row.splits === "object" && !Array.isArray(row.splits)
          ? (row.splits as Record<string, number>)
          : null,
      date: String(row.expense_date || row.created_at),
    }));
  },

  async getUsersGcashProfiles(userIds) {
    const map = new Map<string, RecipientGcashProfile>();
    const db = supabaseAdmin;
    const unique = Array.from(new Set(userIds.filter(Boolean)));
    if (!db || unique.length === 0) return map;
    const { data, error } = await db
      .from("users")
      .select("id, name, gcash_qr_url, gcash_account_name, gcash_number")
      .in("id", unique);
    if (error || !data) return map;
    for (const u of data as Array<Record<string, unknown>>) {
      const uid = String(u.id);
      map.set(uid, {
        userId: uid,
        name: String(u.name || "Group Member"),
        gcashQrUrl: u.gcash_qr_url ? String(u.gcash_qr_url) : null,
        gcashAccountName: u.gcash_account_name ? String(u.gcash_account_name) : null,
        gcashNumber: u.gcash_number ? String(u.gcash_number) : null,
      });
    }
    return map;
  },

  async hasActiveReference(roomId, referenceNumber) {
    const db = supabaseAdmin;
    if (!db || !referenceNumber) return false;
    const { data, error } = await db
      .from("payments")
      .select("id")
      .eq("room_id", roomId)
      .ilike("reference_number", referenceNumber)
      .in("status", ["pending", "pending_verification", "processing", "verified", "paid"])
      .limit(1);
    return Boolean(!error && data && data.length > 0);
  },

  async checkDuplicate(roomId, referenceNumber, proofHash, userId) {
    const db = supabaseAdmin;
    if (!db) return false;
    const checks = [];
    if (referenceNumber) {
      let q = db
        .from("payments")
        .select("id")
        .eq("room_id", roomId)
        .eq("reference_number", referenceNumber);
      if (userId) q = q.eq("user_id", userId);
      checks.push(q.limit(1));
    }
    if (proofHash) {
      let q = db
        .from("payments")
        .select("id")
        .eq("room_id", roomId)
        .eq("proof_hash", proofHash);
      if (userId) q = q.eq("user_id", userId);
      checks.push(q.limit(1));
    }
    if (checks.length === 0) return false;
    const results = await Promise.all(checks);
    return results.some((r) => !r.error && r.data && r.data.length > 0);
  },

  async createPending(input) {
    const db = supabaseAdmin;
    if (!db) throw new Error("DB_UNAVAILABLE");

    const now = new Date().toISOString();
    const { data, error } = await db
      .from("payments")
      .insert({
        room_id: input.roomId,
        expense_id: input.expenseId,
        user_id: input.userId,
        recipient_user_id: input.recipientUserId ?? null,
        amount: input.amount,
        proof_url: input.proofUrl ?? null,
        reference_number: input.referenceNumber,
        payment_method: input.paymentMethod,
        payment_channel: input.paymentChannel ?? "manual",
        payer_name: input.payerName,
        recipient_name: input.recipientName,
        transaction_date: input.transactionDate,
        transaction_time: input.transactionTime,
        proof_hash: input.proofHash,
        has_proof: Boolean(input.extractedMetadata?.privateImage || input.proofUrl),
        extracted_metadata: input.extractedMetadata,
        status: "pending_verification",
        updated_at: now,
      })
      .select(PAYMENT_SELECT)
      .single();

    if(error?.code==="23505")throw new Error("DUPLICATE_PROOF");
    if (error || !data) throw new Error("PAYMENT_CREATE_FAILED");

    const mapped = mapDbPaymentRow(
      data as unknown as Record<string, unknown>,
      new Map([[input.userId, input.submittedByName]])
    );

    await this.recordStatusHistory?.({
      paymentId: mapped.id,
      fromStatus: null,
      toStatus: "pending_verification",
      actorId: input.userId,
      source: "member",
      note: `Manual ${input.paymentMethod || "repayment"} submitted for Treasurer verification.`,
    }).catch(() => {});

    return mapped;
  },

  async createGatewayPending(input) {
    const db = supabaseAdmin;
    if (!db) throw new Error("DB_UNAVAILABLE");

    const now = new Date().toISOString();
    const { data, error } = await db
      .from("payments")
      .insert({
        id: input.id,
        room_id: input.roomId,
        expense_id: input.expenseId,
        user_id: input.userId,
        amount: input.amount,
        reference_number: input.referenceNumber,
        payment_method: input.paymentMethod,
        payment_channel: "paymongo",
        gateway_provider: input.gatewayProvider,
        gateway_session_id: input.gatewaySessionId,
        gateway_checkout_url: input.gatewayCheckoutUrl,
        gateway_mode: input.gatewayMode,
        idempotency_key: input.idempotencyKey,
        expires_at: input.expiresAt,
        payer_name: input.submittedByName,
        status: "pending",
        extracted_metadata: {},
        updated_at: now,
      })
      .select(PAYMENT_SELECT)
      .single();

    if (error || !data) throw new Error("PAYMENT_CREATE_FAILED");

    const mapped = mapDbPaymentRow(
      data as unknown as Record<string, unknown>,
      new Map([[input.userId, input.submittedByName]])
    );

    await this.recordStatusHistory?.({
      paymentId: mapped.id,
      fromStatus: null,
      toStatus: "pending",
      actorId: input.userId,
      source: "member",
      note: `Created PayMongo (${input.gatewayMode}) ${input.paymentMethod} checkout session.`,
      metadata: { sessionId: input.gatewaySessionId, mode: input.gatewayMode },
    }).catch(() => {});

    return mapped;
  },

  async updateGatewayStatus(input) {
    const db = supabaseAdmin;
    if (!db) throw new Error("DB_UNAVAILABLE");

    const now = new Date().toISOString();
    const patch: Record<string, unknown> = {
      status: input.toStatus,
      updated_at: now,
    };
    if (input.gatewayPaymentId) patch.gateway_payment_id = input.gatewayPaymentId;
    if (input.toStatus === "paid") patch.verified_at = now;

    const { data, error } = await db
      .from("payments")
      .update(patch)
      .eq("id", input.paymentId)
      .select(PAYMENT_SELECT)
      .maybeSingle();

    if (error || !data) return null;

    await this.recordStatusHistory?.({
      paymentId: input.paymentId,
      fromStatus: input.fromStatus,
      toStatus: input.toStatus,
      actorId: input.actorId ?? null,
      source: input.source,
      note: input.note ?? null,
      metadata: input.metadata,
    }).catch(() => {});

    return mapDbPaymentRow(data as unknown as Record<string, unknown>, new Map());
  },

  async hasProcessedWebhookEvent(eventId) {
    const db = supabaseAdmin;
    if (!db) return false;
    const { data, error } = await db
      .from("payment_webhook_events")
      .select("event_id")
      .eq("event_id", eventId)
      .maybeSingle();
    return Boolean(!error && data);
  },

  async recordWebhookEvent(input) {
    const db = supabaseAdmin;
    if (!db) return false;
    const { error } = await db.from("payment_webhook_events").insert({
      event_id: input.eventId,
      provider: input.provider,
      event_type: input.eventType,
      payment_id: input.paymentId,
      livemode: input.livemode,
      payload_summary: input.payloadSummary,
    });
    // Unique PK violation means a concurrent duplicate delivery beat us
    if (error) return false;
    return true;
  },

  async recordStatusHistory(input) {
    const db = supabaseAdmin;
    if (!db) return;
    await db.from("payment_status_history").insert({
      payment_id: input.paymentId,
      from_status: input.fromStatus,
      to_status: input.toStatus,
      actor_id: input.actorId,
      source: input.source,
      note: input.note,
      metadata: input.metadata ?? {},
    });
  },

  async review(input) {
    const db = supabaseAdmin;
    if (!db) throw new Error("DB_UNAVAILABLE");

    // Preserve transactional review_repayment RPC contract for legacy Treasurer-reviewed pending payments
    if (!input.isP2pOrExtended) {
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
        status: data.status as PaymentLifecycleStatus,
        statusLabel: toStatusLabel(data.status),
        verifiedBy: input.reviewerId,
        verifiedByName: input.reviewerName,
        verifiedAt: data.verified_at,
        rejectionReason: data.rejection_reason ?? null,
        createdAt: String(data.created_at),
      };
    }

    const nextStatus: PaymentLifecycleStatus =
      input.decision === "approve" ? "verified" : "rejected";
    const now = new Date().toISOString();

    const { data, error } = await db
      .from("payments")
      .update({
        status: nextStatus,
        verified_by: input.reviewerId,
        verified_at: now,
        rejection_reason: input.decision === "reject" ? input.rejectionReason : null,
        updated_at: now,
      })
      .eq("id", input.paymentId)
      .in("status", ["pending", "pending_verification"])
      .select(PAYMENT_SELECT)
      .single();

    if (error || !data) throw new ReviewError();

    await this.recordStatusHistory?.({
      paymentId: input.paymentId,
      fromStatus: "pending_verification",
      toStatus: nextStatus,
      actorId: input.reviewerId,
      source: "verifier",
      note:
        input.decision === "approve"
          ? `Approved by ${input.reviewerName}.`
          : `Rejected by ${input.reviewerName}: ${input.rejectionReason}`,
    }).catch(() => {});

    return mapDbPaymentRow(
      data as unknown as Record<string, unknown>,
      new Map([[input.reviewerId, input.reviewerName]])
    );
  },

  async notifyGroup(roomId, senderId, senderName, text, type) {
    const db = supabaseAdmin;
    if (!db) return;
    await db.from("messages").insert({
      room_id: roomId,
      sender_id: senderId || null,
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
  getPayMongoConfig?: () => PayMongoConfig;
  fetchImpl?: FetchLike;
  checkoutRateLimiter?: RequestHandler;
}

export function createPaymentsRouter(deps: PaymentsRouterDeps = {}): Router {
  const router = Router();
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const roomAccessChecker = deps.roomAccessChecker ?? verifyRoomAccess;
  const repo = deps.repo ?? supabasePaymentsRepo;
  const resolvePayMongoConfig = deps.getPayMongoConfig ?? (() => getPayMongoConfig());
  const fetchImpl = deps.fetchImpl ?? fetch;

  const checkoutRateLimiter =
    deps.checkoutRateLimiter ??
    createRateLimiter({
      windowMs: 15 * 60 * 1000,
      maxRequests: 25,
      code: "RATE_LIMIT_EXCEEDED",
      message: "Too many payment attempts in a short period. Please wait a few minutes.",
    });

  // POST /api/payments/webhooks/paymongo — Verified via HMAC-SHA256 Paymongo-Signature (no user JWT)
  router.post("/webhooks/paymongo", async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    const config = resolvePayMongoConfig();
    const rawBody =
      typeof (req as Request & { rawBody?: string }).rawBody === "string"
        ? (req as Request & { rawBody?: string }).rawBody!
        : JSON.stringify(req.body ?? {});

    let parsedBody: unknown = req.body;
    if (!parsedBody || (typeof parsedBody === "object" && Object.keys(parsedBody).length === 0 && rawBody)) {
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        sendApiError(res, 400, "INVALID_JSON", "Webhook body is not valid JSON.");
        return;
      }
    }

    const event = parsePayMongoWebhookEvent(parsedBody);
    if (!event) {
      sendApiError(res, 400, "INVALID_WEBHOOK_PAYLOAD", "Malformed PayMongo webhook event.");
      return;
    }

    const sigHeader =
      req.header("paymongo-signature") || req.header("Paymongo-Signature") || "";
    const sigCheck = verifyPayMongoWebhookSignature({
      rawBody,
      signatureHeader: sigHeader,
      webhookSecret: config.webhookSecret,
      livemode: event.livemode,
    });

    if (!sigCheck.valid) {
      sendApiError(
        res,
        400,
        "INVALID_WEBHOOK_SIGNATURE",
        `Webhook signature verification failed (${sigCheck.reason}).`
      );
      return;
    }

    try {
      if (await repo.hasProcessedWebhookEvent?.(event.eventId)) {
        res.status(200).json({ received: true, duplicate: true, eventId: event.eventId });
        return;
      }

      let payment: PaymentRecordView | null = null;
      if (event.sessionId && repo.findByGatewaySessionId) {
        payment = await repo.findByGatewaySessionId(event.sessionId);
      }
      if (!payment && event.paymentIdFromMetadata) {
        payment = await repo.findById(event.paymentIdFromMetadata);
      }
      if (!payment && event.referenceNumber && repo.findByReferenceNumber) {
        payment = await repo.findByReferenceNumber(event.referenceNumber);
      }

      if (!payment) {
        await repo.recordWebhookEvent?.({
          eventId: event.eventId,
          provider: "paymongo",
          eventType: event.eventType,
          paymentId: null,
          livemode: event.livemode,
          payloadSummary: { ignored: true, reason: "payment_not_found" },
        });
        res.status(200).json({ received: true, matched: false });
        return;
      }

      // Amount integrity check before confirming payment as paid
      if (event.mappedStatus === "paid") {
        const expectedCents = Math.round(payment.amount * 100);
        if (event.paidAmountCents === null || event.paidAmountCents !== expectedCents) {
          await repo.recordStatusHistory?.({
            paymentId: payment.id,
            fromStatus: payment.status,
            toStatus: payment.status,
            actorId: null,
            source: "paymongo_webhook",
            note: `Amount mismatch rejected: expected ${expectedCents} centavos, received ${event.paidAmountCents ?? "unknown"}.`,
            metadata: { eventId: event.eventId, expectedCents, receivedCents: event.paidAmountCents },
          });
          sendApiError(
            res,
            400,
            "AMOUNT_MISMATCH",
            "Webhook payment amount does not match the recorded repayment amount."
          );
          return;
        }
      }

      // Claim event atomically before mutating payment (prevents concurrent duplicate notifications)
      if (repo.recordWebhookEvent) {
        const recorded = await repo.recordWebhookEvent({
          eventId: event.eventId,
          provider: "paymongo",
          eventType: event.eventType,
          paymentId: payment.id,
          livemode: event.livemode,
          payloadSummary: {
            mappedStatus: event.mappedStatus,
            paidAmountCents: event.paidAmountCents,
          },
        });
        if (!recorded) {
          res.status(200).json({ received: true, duplicate: true, eventId: event.eventId });
          return;
        }
      }

      // Prevent downgrading an already settled payment unless it is a refund
      const alreadySettled = payment.status === "paid" || payment.status === "verified";
      if (
        event.mappedStatus &&
        event.mappedStatus !== payment.status &&
        (!alreadySettled || event.mappedStatus === "refunded")
      ) {
        await repo.updateGatewayStatus?.({
          paymentId: payment.id,
          fromStatus: payment.status,
          toStatus: event.mappedStatus,
          gatewayPaymentId: event.gatewayPaymentId,
          source: "paymongo_webhook",
          note: `PayMongo event ${event.eventType} (${event.livemode ? "live" : "sandbox"}).`,
          metadata: { eventId: event.eventId, eventType: event.eventType, livemode: event.livemode },
        });

        const modeTag = event.livemode ? "" : " [Sandbox]";
        let notifText: string | null = null;
        if (event.mappedStatus === "paid") {
          notifText = `${payment.submittedByName}'s ₱${payment.amount.toFixed(2)} ${payment.paymentMethod || "PayMongo"} payment was confirmed${modeTag}.`;
        } else if (event.mappedStatus === "failed") {
          notifText = `${payment.submittedByName}'s ₱${payment.amount.toFixed(2)} ${payment.paymentMethod || "PayMongo"} payment failed${modeTag}.`;
        } else if (event.mappedStatus === "expired") {
          notifText = `${payment.submittedByName}'s ₱${payment.amount.toFixed(2)} ${payment.paymentMethod || "PayMongo"} checkout expired${modeTag}.`;
        } else if (event.mappedStatus === "refunded") {
          notifText = `${payment.submittedByName}'s ₱${payment.amount.toFixed(2)} payment was refunded${modeTag}.`;
        }

        if (notifText) {
          await repo
            .notifyGroup(payment.roomId, payment.userId || "", "AmbagUp Payments", notifText, "payment")
            .catch(() => {});
        }
      }

      res.status(200).json({ received: true, eventId: event.eventId, status: event.mappedStatus });
    } catch {
      sendApiError(res, 500, "WEBHOOK_PROCESSING_FAILED", "Could not process PayMongo webhook.");
    }
  });

  // GET /api/payments/obligations?roomId=... — Auto-identified recipients, personal GCash QR & exact partial-payment balances
  router.get("/obligations", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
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
        "You do not have permission to view repayment obligations for this group."
      );
      return;
    }

    try {
      const [expenses, payments] = await Promise.all([
        repo.listRoomExpenses ? repo.listRoomExpenses(roomId) : Promise.resolve([]),
        repo.listByRoom(roomId),
      ]);

      const recipientIds = Array.from(
        new Set(
          [
            user.id,
            ...expenses.map((e) => e.paidBy).filter((v): v is string => Boolean(v)),
          ]
        )
      );
      const profiles = repo.getUsersGcashProfiles
        ? await repo.getUsersGcashProfiles(recipientIds)
        : new Map<string, RecipientGcashProfile>();

      const obligations = computeUserExpenseObligations({
        userId: user.id,
        expenses,
        payments,
        recipientProfiles: profiles,
      });

      const incomingPendingCount = payments.filter(
        (p) =>
          isPendingVerificationStatus(p.status) &&
          p.recipientUserId === user.id &&
          p.userId !== user.id
      ).length;

      const myProfile = profiles.get(user.id);
      res.status(200).json({
        success: true,
        obligations,
        incomingPendingCount,
        myGcashRegistered: Boolean(myProfile?.gcashQrUrl),
      });
    } catch {
      sendApiError(res, 503, "OBLIGATIONS_LOAD_FAILED", "Could not calculate repayment obligations right now.");
    }
  });

  // POST /api/payments/p2p — Strict Peer-to-Peer GCash QR repayment (auto recipient, required proof & ref, partial payments)
  router.post(
    "/p2p",
    authMiddleware,
    checkoutRateLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      res.set("Cache-Control", "private, no-store");
      const user = req.authUser;
      if (!user) {
        sendApiError(res, 401, "UNAUTHORIZED", "Authentication required. Please sign in.");
        return;
      }

      const body = req.body ?? {};
      const roomId = typeof body.roomId === "string" ? body.roomId.trim() : "";
      const expenseId = typeof body.expenseId === "string" ? body.expenseId.trim() : "";
      const parsedAmount = typeof body.amount === "number" ? body.amount : Number(body.amount);
      const referenceNumber =
        typeof body.referenceNumber === "string" ? body.referenceNumber.trim().slice(0, 120) : "";

      if (!roomId) {
        sendApiError(res, 400, "MISSING_ROOM_ID", "A valid roomId is required.");
        return;
      }
      if (!expenseId) {
        sendApiError(
          res,
          400,
          "MISSING_EXPENSE_ID",
          "Please select the expense you are paying so AmbagUp can route it to the actual recipient."
        );
        return;
      }
      if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 1_000_000) {
        sendApiError(res, 400, "INVALID_AMOUNT", "Please enter a valid payment amount greater than ₱0.00.");
        return;
      }
      if (!referenceNumber || !/^[A-Za-z0-9\-_.\s/#]{3,120}$/.test(referenceNumber)) {
        sendApiError(
          res,
          400,
          "REFERENCE_REQUIRED",
          "A valid GCash transaction reference number (3–120 characters) is required."
        );
        return;
      }

      const proofCheck = validateProofAttachment(body.proofUrl);
      if (!proofCheck.valid || !proofCheck.value) {
        sendApiError(
          res,
          400,
          "PROOF_REQUIRED",
          proofCheck.valid
            ? "Transaction proof screenshot is required for P2P GCash verification."
            : proofCheck.error
        );
        return;
      }

      const access = await roomAccessChecker(user.id, roomId);
      if (!access.allowed) {
        sendApiError(
          res,
          access.reason === "db_unavailable" ? 503 : 403,
          access.reason === "db_unavailable" ? "DB_UNAVAILABLE" : "FORBIDDEN_ROOM_ACCESS",
          "You do not have permission to submit repayments in this group."
        );
        return;
      }

      try {
        const exp = repo.getExpenseInfo ? await repo.getExpenseInfo(expenseId) : null;
        if (!exp || exp.roomId !== roomId) {
          sendApiError(res, 404, "EXPENSE_NOT_FOUND", "Expense not found in this group.");
          return;
        }
        if (!exp.paidBy) {
          sendApiError(res, 400, "MISSING_RECIPIENT", "This expense has no recorded payer to receive repayment.");
          return;
        }
        if (exp.paidBy === user.id) {
          sendApiError(res, 400, "CANNOT_PAY_OWN_EXPENSE", "You paid this expense yourself and cannot pay yourself.");
          return;
        }

        const rawShare = exp.splits?.[user.id];
        if (typeof rawShare !== "number" || !Number.isFinite(rawShare) || rawShare <= 0) {
          sendApiError(res, 400, "NO_SHARE_OWED", "You do not owe a share on this expense.");
          return;
        }

        const allRoomPayments = await repo.listByRoom(roomId);
        const shareCents = toExactCents(rawShare);
        let paidCents = 0;
        let pendingCents = 0;
        for (const p of allRoomPayments) {
          if (p.expenseId !== expenseId || p.userId !== user.id) continue;
          const c = toExactCents(p.amount);
          if (p.status === "verified" || p.status === "paid") paidCents += c;
          else if (
            p.status === "pending" ||
            p.status === "pending_verification" ||
            p.status === "processing"
          ) {
            pendingCents += c;
          }
        }

        const remainingCents = Math.max(0, shareCents - paidCents);
        const availableCents = Math.max(0, remainingCents - pendingCents);
        const submitCents = toExactCents(parsedAmount);
        if (remainingCents === 0) {
          sendApiError(res, 409, "ALREADY_SETTLED", "Your share for this expense is already fully paid.");
          return;
        }
        if (submitCents > availableCents) {
          sendApiError(
            res,
            400,
            "AMOUNT_EXCEEDS_REMAINING_BALANCE",
            `Payment (₱${(submitCents / 100).toFixed(2)}) exceeds your available remaining balance (₱${(availableCents / 100).toFixed(2)}).`
          );
          return;
        }

        const hasDupRef = repo.hasActiveReference
          ? await repo.hasActiveReference(roomId, referenceNumber)
          : allRoomPayments.some(
              (p) =>
                p.referenceNumber?.toLowerCase() === referenceNumber.toLowerCase() &&
                ["pending", "pending_verification", "processing", "verified", "paid"].includes(p.status)
            );
        if (hasDupRef) {
          sendApiError(
            res,
            409,
            "DUPLICATE_REFERENCE_NUMBER",
            "This transaction reference number has already been submitted in this group."
          );
          return;
        }

        const recipientProfiles = repo.getUsersGcashProfiles
          ? await repo.getUsersGcashProfiles([exp.paidBy])
          : new Map<string, RecipientGcashProfile>();
        const recipientName = recipientProfiles.get(exp.paidBy)?.name || "Recipient";
        const isPartial = submitCents < remainingCents;
        const proofHash =
          typeof body.proofHash === "string" && body.proofHash.trim()
            ? body.proofHash.trim().slice(0, 64)
            : crypto.createHash("sha256").update(proofCheck.value).digest("hex");

        const created = await repo.createPending({
          roomId,
          userId: user.id,
          recipientUserId: exp.paidBy,
          submittedByName: user.name,
          expenseId,
          amount: submitCents / 100,
          referenceNumber,
          paymentMethod: "p2p_gcash_qr",
          paymentChannel: "manual",
          proofUrl: proofCheck.value,
          payerName: user.name,
          recipientName,
          transactionDate:
            typeof body.transactionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.transactionDate.trim())
              ? body.transactionDate.trim()
              : new Date().toISOString().slice(0, 10),
          transactionTime:
            typeof body.transactionTime === "string" && body.transactionTime.trim()
              ? body.transactionTime.trim().slice(0, 20)
              : null,
          proofHash,
          extractedMetadata: {
            p2p: true,
            isPartial,
            expenseTitle: exp.title,
            shareAmount: shareCents / 100,
            remainingBeforePayment: remainingCents / 100,
            ...(body.extractedMetadata && typeof body.extractedMetadata === "object"
              ? (body.extractedMetadata as Record<string, unknown>)
              : {}),
          },
        });

        await repo
          .notifyGroup(
            roomId,
            user.id,
            user.name,
            `${user.name} sent a ₱${(submitCents / 100).toFixed(2)} ${isPartial ? "partial " : ""}GCash QR payment to ${recipientName} for "${exp.title}" (Ref: ${referenceNumber}). Awaiting ${recipientName}'s verification.`,
            "payment"
          )
          .catch(() => {});

        res.status(201).json({
          success: true,
          payment: created,
          obligationSummary: {
            expenseId,
            recipientUserId: exp.paidBy,
            recipientName,
            shareAmount: shareCents / 100,
            paidAmount: paidCents / 100,
            pendingAmount: (pendingCents + submitCents) / 100,
            remainingAmount: remainingCents / 100,
            isPartial,
          },
        });
      } catch {
        sendApiError(res, 500, "PAYMENT_CREATE_FAILED", "Could not submit P2P payment. Please try again.");
      }
    }
  );

  // GET /api/payments/methods?roomId=...
  router.get("/methods", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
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
        "You do not have permission to view payment methods for this group."
      );
      return;
    }

    const config = resolvePayMongoConfig();
    const methods = getAvailablePaymentMethods(config);
    const roomCtx = repo.getRoomContext ? await repo.getRoomContext(roomId).catch(() => null) : null;

    res.status(200).json({
      success: true,
      ...methods,
      roomName: roomCtx?.roomName ?? null,
      instructions: roomCtx?.instructions ?? {},
      canEditInstructions: isTreasurerRole(access.role),
    });
  });

  // POST /api/payments/checkout — Creates a PayMongo hosted checkout session (GCash, Maya, QR Ph)
  router.post(
    "/checkout",
    authMiddleware,
    checkoutRateLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      res.set("Cache-Control", "private, no-store");
      const user = req.authUser;
      if (!user) {
        sendApiError(res, 401, "UNAUTHORIZED", "Authentication required. Please sign in.");
        return;
      }

      const body = req.body ?? {};
      const roomId = typeof body.roomId === "string" ? body.roomId.trim() : "";
      const methodRaw = typeof body.paymentMethod === "string" ? body.paymentMethod.trim().toLowerCase() : "";
      const parsedAmount = typeof body.amount === "number" ? body.amount : Number(body.amount);
      const expenseId =
        typeof body.expenseId === "string" && body.expenseId.trim() ? body.expenseId.trim() : null;
      const idempotencyKey =
        typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()
          ? body.idempotencyKey.trim().slice(0, 120)
          : null;

      if (!roomId) {
        sendApiError(res, 400, "MISSING_ROOM_ID", "A valid roomId is required.");
        return;
      }
      if (!isDigitalMethod(methodRaw)) {
        sendApiError(res, 400, "INVALID_PAYMENT_METHOD", "Please select a supported digital payment method.");
        return;
      }
      if (!Number.isFinite(parsedAmount) || parsedAmount < 1 || parsedAmount > 500_000) {
        sendApiError(
          res,
          400,
          "INVALID_AMOUNT",
          "Digital repayment amount must be between ₱1.00 and ₱500,000.00."
        );
        return;
      }

      const access = await roomAccessChecker(user.id, roomId);
      if (!access.allowed) {
        sendApiError(
          res,
          access.reason === "db_unavailable" ? 503 : 403,
          access.reason === "db_unavailable" ? "DB_UNAVAILABLE" : "FORBIDDEN_ROOM_ACCESS",
          "You do not have permission to pay in this group."
        );
        return;
      }

      const config = resolvePayMongoConfig();
      if (!config.configured || !config.mode) {
        sendApiError(
          res,
          503,
          "PAYMONGO_NOT_CONFIGURED",
          "PayMongo digital checkout is not configured yet. Please choose a manual payment method."
        );
        return;
      }

      const roundedAmount = Math.round((parsedAmount + Number.EPSILON) * 100) / 100;
      const amountCents = Math.round(roundedAmount * 100);

      // Idempotency: return existing pending checkout session if the same key was already created
      if (idempotencyKey && repo.findByIdempotencyKey) {
        const existing = await repo.findByIdempotencyKey(roomId, user.id, idempotencyKey);
        if (existing) {
          res.status(200).json({
            success: true,
            duplicate: true,
            payment: existing,
            checkoutUrl: existing.gatewayCheckoutUrl ?? null,
            gatewayMode: existing.gatewayMode ?? config.mode,
          });
          return;
        }
      }

      // Validate linked expense ownership & amount ceiling against DB record
      let expenseTitle: string | null = null;
      if (expenseId && repo.getExpenseInfo) {
        const exp = await repo.getExpenseInfo(expenseId);
        if (!exp || exp.roomId !== roomId) {
          sendApiError(res, 404, "EXPENSE_NOT_FOUND", "The selected expense was not found in this group.");
          return;
        }
        if (exp.paidBy === user.id) {
          sendApiError(res, 400, "CANNOT_PAY_OWN_EXPENSE", "You already paid this expense.");
          return;
        }
        const memberShare = exp.splits?.[user.id];
        const maxAllowed = typeof memberShare === "number" && memberShare > 0 ? memberShare : exp.totalAmount;
        if (roundedAmount > Math.round((maxAllowed + Number.EPSILON) * 100) / 100) {
          sendApiError(
            res,
            400,
            "AMOUNT_EXCEEDS_DUE",
            `Repayment amount (₱${roundedAmount.toFixed(2)}) exceeds your share (₱${maxAllowed.toFixed(2)}) for "${exp.title}".`
          );
          return;
        }
        expenseTitle = exp.title;
      }

      let targetOrigin: string;
      try {
        targetOrigin = resolveAllowedRedirectOrigin(
          typeof body.returnOrigin === "string" ? body.returnOrigin : undefined
        );
      } catch (err) {
        if (err instanceof RecoveryError) {
          sendApiError(res, err.status, err.code, err.message);
          return;
        }
        sendApiError(res, 400, "INVALID_REDIRECT_ORIGIN", "Return URL origin is not allowed.");
        return;
      }

      const roomCtx = repo.getRoomContext ? await repo.getRoomContext(roomId).catch(() => null) : null;
      const roomName = roomCtx?.roomName || "AmbagUp Group";
      const paymentId = crypto.randomUUID();
      const referenceNumber = `AMB-${Date.now().toString(36).toUpperCase()}-${paymentId.slice(0, 6).toUpperCase()}`;

      const successUrl = `${targetOrigin}/dashboard?payment_id=${encodeURIComponent(paymentId)}&room_id=${encodeURIComponent(roomId)}&gateway_return=success`;
      const cancelUrl = `${targetOrigin}/dashboard?payment_id=${encodeURIComponent(paymentId)}&room_id=${encodeURIComponent(roomId)}&gateway_return=cancelled`;

      try {
        const session = await createPayMongoCheckoutSession(
          {
            paymentId,
            roomId,
            roomName,
            userId: user.id,
            userName: user.name,
            userEmail: user.email,
            expenseId,
            expenseTitle,
            amountCents,
            method: methodRaw,
            referenceNumber,
            successUrl,
            cancelUrl,
            idempotencyKey: idempotencyKey ?? undefined,
          },
          config,
          fetchImpl
        );

        const created = repo.createGatewayPending
          ? await repo.createGatewayPending({
              id: paymentId,
              roomId,
              userId: user.id,
              submittedByName: user.name,
              expenseId,
              amount: roundedAmount,
              referenceNumber,
              paymentMethod: methodRaw,
              gatewayProvider: "paymongo",
              gatewaySessionId: session.sessionId,
              gatewayCheckoutUrl: session.checkoutUrl,
              gatewayMode: session.mode,
              idempotencyKey,
              expiresAt: session.expiresAt,
            })
          : await repo.createPending({
              roomId,
              userId: user.id,
              submittedByName: user.name,
              expenseId,
              amount: roundedAmount,
              referenceNumber,
              paymentMethod: methodRaw,
              paymentChannel: "paymongo",
              payerName: user.name,
              recipientName: null,
              transactionDate: new Date().toISOString().slice(0, 10),
              transactionTime: null,
              proofHash: null,
              extractedMetadata: { sessionId: session.sessionId, mode: session.mode },
            });

        res.status(201).json({
          success: true,
          payment: created,
          checkoutUrl: session.checkoutUrl,
          gatewayMode: session.mode,
        });
      } catch (err) {
        if (err instanceof PayMongoError) {
          sendApiError(res, err.status, err.code, err.message);
          return;
        }
        sendApiError(
          res,
          500,
          "CHECKOUT_CREATE_FAILED",
          "Could not start digital checkout right now. Please try again or pay manually."
        );
      }
    }
  );

  // GET /api/payments/:paymentId/status — Authoritative server-side payment status check
  router.get("/:paymentId/status", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    res.set("Cache-Control", "private, no-store");
    const user = req.authUser;
    if (!user) {
      sendApiError(res, 401, "UNAUTHORIZED", "Authentication required.");
      return;
    }

    const paymentId = String(req.params.paymentId || "").trim();
    if (!paymentId) {
      sendApiError(res, 400, "MISSING_PAYMENT_ID", "Payment ID is required.");
      return;
    }

    try {
      let payment = await repo.findById(paymentId);
      if (!payment) {
        sendApiError(res, 404, "PAYMENT_NOT_FOUND", "Payment transaction not found.");
        return;
      }

      const access = await roomAccessChecker(user.id, payment.roomId);
      if (!access.allowed) {
        sendApiError(res, 403, "FORBIDDEN_ROOM_ACCESS", "You do not have permission to view this payment.");
        return;
      }

      // Server-side expiry check for pending PayMongo checkouts
      if (
        payment.paymentChannel === "paymongo" &&
        (payment.status === "pending" || payment.status === "processing") &&
        payment.expiresAt &&
        Date.now() > Date.parse(payment.expiresAt)
      ) {
        const expired = await repo.updateGatewayStatus?.({
          paymentId: payment.id,
          fromStatus: payment.status,
          toStatus: "expired",
          source: "system",
          note: "Checkout session expired before payment confirmation.",
        });
        if (expired) payment = expired;
      }

      // Server-side sync with PayMongo API if still pending/processing (never trusts frontend query flags)
      if (
        payment.paymentChannel === "paymongo" &&
        payment.gatewaySessionId &&
        (payment.status === "pending" || payment.status === "processing")
      ) {
        const config = resolvePayMongoConfig();
        if (config.configured) {
          const snapshot = await fetchPayMongoCheckoutSession(
            payment.gatewaySessionId,
            config,
            fetchImpl
          );
          if (snapshot && snapshot.status !== payment.status) {
            const expectedCents = Math.round(payment.amount * 100);
            const amountOk =
              snapshot.status !== "paid" ||
              (snapshot.paidAmountCents !== null && snapshot.paidAmountCents === expectedCents);
            if (amountOk) {
              const updated = await repo.updateGatewayStatus?.({
                paymentId: payment.id,
                fromStatus: payment.status,
                toStatus: snapshot.status,
                gatewayPaymentId: snapshot.gatewayPaymentId,
                source: "paymongo_sync",
                note: `Synced status (${snapshot.status}) directly from PayMongo API.`,
              });
              if (updated) {
                payment = updated;
                if (snapshot.status === "paid") {
                  await repo
                    .notifyGroup(
                      payment.roomId,
                      payment.userId || "",
                      "AmbagUp Payments",
                      `${payment.submittedByName}'s ₱${payment.amount.toFixed(2)} ${payment.paymentMethod || "PayMongo"} payment was confirmed${snapshot.livemode ? "" : " [Sandbox]"}.`,
                      "payment"
                    )
                    .catch(() => {});
                }
              }
            }
          }
        }
      }

      res.status(200).json({ success: true, payment });
    } catch {
      sendApiError(res, 503, "PAYMENT_STATUS_FAILED", "Could not verify payment status right now.");
    }
  });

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
      const rawPayments = await repo.listByRoom(roomId);
      const treasurerAllowed = isTreasurerRole(access.role);
      const payments = rawPayments.map((p) => ({
        ...p,
        canVerify:
          isPendingVerificationStatus(p.status) &&
          p.paymentChannel !== "paymongo" &&
          p.userId !== user.id &&
          (p.recipientUserId ? p.recipientUserId === user.id : treasurerAllowed),
      }));
      const incomingPendingCount = payments.filter((p) => p.canVerify).length;
      res.status(200).json({
        success: true,
        payments:payments.map(p=>paymentView(p,user.id,access.role)),
        permissions: {
          currentUserId: user.id,
          role: access.role ?? "member",
          canReviewRepayments: treasurerAllowed,
          incomingPendingCount,
        },
      });
    } catch {
      sendApiError(res, 503, "PAYMENTS_LOAD_FAILED", "Could not load group repayments right now.");
    }
  });

  // POST /api/payments — Member submits manual repayment (ALWAYS starts as pending_verification; never auto-paid)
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
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 1_000_000) {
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

    const proofCheck = validateProofAttachment(body.proofUrl);
    if (!proofCheck.valid) {
      sendApiError(res, 400, "INVALID_PROOF_ATTACHMENT", proofCheck.error);
      return;
    }

    const roundedAmount = Math.round((parsedAmount + Number.EPSILON) * 100) / 100;
    const referenceNumber =
      typeof body.referenceNumber === "string" && body.referenceNumber.trim()
        ? body.referenceNumber.trim().slice(0, 120)
        : null;
    if (referenceNumber && !/^[A-Za-z0-9\-_.\s/#]{3,120}$/.test(referenceNumber)) {
      sendApiError(
        res,
        400,
        "INVALID_REFERENCE_NUMBER",
        "Transaction reference number must be 3–120 valid characters."
      );
      return;
    }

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
    const privateMeta = proofMetadata(body.proofImage);
    if (!privateMeta) {
      sendApiError(res, 400, "INVALID_PROOF", "Use a smaller payment screenshot.");
      return;
    }
    const baseMeta =
      body.extractedMetadata && typeof body.extractedMetadata === "object" && !Array.isArray(body.extractedMetadata)
        ? (body.extractedMetadata as Record<string, unknown>)
        : {};
    const extractedMetadata: Record<string, unknown> = { ...baseMeta, ...privateMeta };
    const proofHash =
      proofFingerprint(privateMeta.privateImage) ||
      (typeof body.proofHash === "string" && body.proofHash.trim()
        ? body.proofHash.trim().slice(0, 64)
        : proofCheck.value
          ? crypto.createHash("sha256").update(proofCheck.value).digest("hex")
          : null);

    if (expenseId && repo.getExpenseInfo) {
      const exp = await repo.getExpenseInfo(expenseId);
      if (!exp || exp.roomId !== roomId) {
        sendApiError(res, 404, "EXPENSE_NOT_FOUND", "The selected expense was not found in this group.");
        return;
      }
      if (exp.paidBy === user.id) {
        sendApiError(res, 400, "CANNOT_PAY_OWN_EXPENSE", "You already paid this expense.");
        return;
      }
    }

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
        paymentChannel: "manual",
        proofUrl: proofCheck.value,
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
          `${user.name} submitted a ₱${roundedAmount.toFixed(2)} manual repayment${paymentMethod ? ` via ${paymentMethod}` : ""} awaiting Treasurer verification.`,
          "payment"
        )
        .catch(() => {});

      res.status(201).json({
        success: true,
        payment: created,
        possibleDuplicate,
        warnings: possibleDuplicate
          ? [
              "A payment with the same reference number or screenshot already exists in this group. Treasurer should double-check before approving.",
            ]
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

        // Strict P2P recipient-only verification when recipientUserId is bound to the expense creditor
        if (existing.recipientUserId) {
          if (existing.userId === user.id) {
            sendApiError(
              res,
              403,
              "FORBIDDEN_SELF_APPROVAL",
              "You cannot approve or reject your own repayment submission."
            );
            return;
          }
          if (existing.recipientUserId !== user.id) {
            sendApiError(
              res,
              403,
              "FORBIDDEN_RECIPIENT_ONLY",
              "Only the actual payment recipient who paid the expense can verify this incoming payment."
            );
            return;
          }
        } else {
          if (!isTreasurerRole(access.role)) {
            sendApiError(
              res,
              403,
              "FORBIDDEN_TREASURER_ONLY",
              "Only a group Treasurer or Owner can approve or reject repayments."
            );
            return;
          }
          if (existing.userId === user.id) {
            sendApiError(
              res,
              403,
              "FORBIDDEN_SELF_APPROVAL",
              "You cannot approve or reject your own repayment submission."
            );
            return;
          }
        }

        if (!isPendingVerificationStatus(existing.status)) {
          sendApiError(
            res,
            409,
            "ALREADY_REVIEWED",
            `This repayment has already been marked as ${existing.statusLabel}.`
          );
          return;
        }

        // Guard cumulative partial payments on approval so verified total never exceeds member's share
        let remainingAfterApproveCents: number | null = null;
        if (decision === "approve" && existing.expenseId && existing.userId && repo.getExpenseInfo) {
          const exp = await repo.getExpenseInfo(existing.expenseId);
          const rawShare = exp?.splits?.[existing.userId];
          if (exp && typeof rawShare === "number" && rawShare > 0) {
            const shareCents = toExactCents(rawShare);
            const roomPayments = await repo.listByRoom(existing.roomId);
            const alreadyVerifiedCents = roomPayments
              .filter(
                (p) =>
                  p.id !== existing.id &&
                  p.expenseId === existing.expenseId &&
                  p.userId === existing.userId &&
                  (p.status === "verified" || p.status === "paid")
              )
              .reduce((sum, p) => sum + toExactCents(p.amount), 0);
            const approveCents = toExactCents(existing.amount);
            if (alreadyVerifiedCents + approveCents > shareCents) {
              sendApiError(
                res,
                409,
                "AMOUNT_EXCEEDS_REMAINING_BALANCE",
                `Approving ₱${(approveCents / 100).toFixed(2)} would exceed the member's remaining share (₱${(Math.max(0, shareCents - alreadyVerifiedCents) / 100).toFixed(2)}).`
              );
              return;
            }
            remainingAfterApproveCents = Math.max(0, shareCents - alreadyVerifiedCents - approveCents);
          }
        }

        const updated = await repo.review({
          paymentId,
          reviewerId: user.id,
          reviewerName: user.name,
          decision,
          rejectionReason: decision === "reject" ? cleanReason : null,
          isP2pOrExtended: Boolean(existing.recipientUserId) || existing.status === "pending_verification",
        });

        const verifierLabel = existing.recipientUserId ? user.name : `Treasurer ${user.name}`;
        const balanceSuffix =
          decision === "approve" && remainingAfterApproveCents !== null
            ? remainingAfterApproveCents === 0
              ? " — Fully settled!"
              : ` — ₱${(remainingAfterApproveCents / 100).toFixed(2)} remaining.`
            : ".";

        await repo
          .notifyGroup(
            existing.roomId,
            user.id,
            user.name,
            decision === "approve"
              ? `${verifierLabel} verified ₱${updated.amount.toFixed(2)} repayment from ${updated.submittedByName}${balanceSuffix}`
              : `${verifierLabel} rejected ₱${updated.amount.toFixed(2)} repayment from ${updated.submittedByName}: ${cleanReason}`,
            "system"
          )
          .catch(() => {});

        res.status(200).json({
          success: true,
          payment: updated,
          ...(remainingAfterApproveCents !== null
            ? { remainingAmount: remainingAfterApproveCents / 100 }
            : {}),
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
