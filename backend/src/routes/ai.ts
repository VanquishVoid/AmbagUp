import { RequestHandler, Response, Router } from "express";
import { supabaseAdmin } from "../lib/supabase";
import {
  AuthenticatedRequest,
  createRateLimiter,
  requireAuth,
  RoomAccessChecker,
  sendApiError,
  verifyRoomAccess,
} from "../middleware/auth";
import {
  ReceiptImageValidationError,
  uploadPaymentProofMiddleware,
  uploadReceiptMiddleware,
  validateReceiptImage,
} from "../middleware/receiptUpload";
import {
  askGroupAssistantWithGemini,
  computeGroupFinancialSummary,
  enrichGroupSummaryWithGemini,
  extractPaymentProofWithGemini,
  parseChatMessageWithGemini,
  ProofImageInvoker,
  SummaryDbInput,
  TextModelInvoker,
} from "../services/geminiGroupAiService";
import {
  GeminiServiceError,
  ReceiptModelInvoker,
  scanReceiptImageWithGemini,
} from "../services/geminiReceiptService";
import {
  checkAndRecordDuplicateScan,
  InvalidGeminiResponseError,
  UnreadableReceiptError,
} from "../services/receiptValidation";

export interface AiRouterDeps {
  authMiddleware?: RequestHandler;
  rateLimiter?: RequestHandler;
  roomAccessChecker?: RoomAccessChecker;
  modelInvoker?: ReceiptModelInvoker;
  chatInvoker?: TextModelInvoker;
  proofInvoker?: ProofImageInvoker;
  summaryInvoker?: TextModelInvoker;
  summaryLoader?: (roomId: string) => Promise<SummaryDbInput | null>;
}

const defaultScanRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 30,
  code: "RATE_LIMIT_EXCEEDED",
  message: "Too many AI requests in a short period. Please wait a few minutes or continue manually.",
});

async function defaultLoadSummaryInput(roomId: string): Promise<SummaryDbInput | null> {
  const db = supabaseAdmin;
  if (!db) return null;

  const [roomRes, membersRes, expensesRes, paymentsRes] = await Promise.all([
    db.from("rooms").select("id, name").eq("id", roomId).maybeSingle<{ id: string; name: string }>(),
    db.from("room_members").select("user_id, role").eq("room_id", roomId),
    db
      .from("expenses")
      .select("id, title, total_amount, paid_by, splits, created_at, expense_date, category, confirmed_by, confirmed_at")
      .eq("room_id", roomId)
      .order("created_at", { ascending: false }),
    db
      .from("payments")
      .select("id, expense_id, user_id, amount, status, created_at")
      .eq("room_id", roomId)
      .order("created_at", { ascending: false }),
  ]);

  if (roomRes.error || !roomRes.data || membersRes.error || expensesRes.error || paymentsRes.error) {
    return null;
  }

  const memberIds = Array.from(
    new Set([
      ...(membersRes.data ?? []).map((m) => String(m.user_id)),
      ...(expensesRes.data ?? []).map((e) => e.paid_by).filter((v): v is string => Boolean(v)),
      ...(paymentsRes.data ?? []).map((p) => p.user_id).filter((v): v is string => Boolean(v)),
    ])
  );

  let usersById = new Map<string, string>();
  if (memberIds.length > 0) {
    const usersRes = await db.from("users").select("id, name").in("id", memberIds);
    if (!usersRes.error && usersRes.data) {
      usersById = new Map(usersRes.data.map((u) => [String(u.id), String(u.name)]));
    }
  }

  const roleById = new Map(
    (membersRes.data ?? []).map((m) => [String(m.user_id), String(m.role || "member")])
  );

  return {
    roomId: roomRes.data.id,
    roomName: roomRes.data.name,
    members: memberIds.map((uid) => ({
      userId: uid,
      name: usersById.get(uid) || "Member",
      role: roleById.get(uid) || "member",
    })),
    expenses: (expensesRes.data ?? []).map((e) => ({
      ...e,
      total_amount: Number(e.total_amount),
    })),
    payments: (paymentsRes.data ?? []).map((p) => ({
      ...p,
      amount: Number(p.amount),
    })),
  };
}

export function createAiRouter(deps: AiRouterDeps = {}): Router {
  const router = Router();
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const rateLimiter = deps.rateLimiter ?? defaultScanRateLimiter;
  const roomAccessChecker = deps.roomAccessChecker ?? verifyRoomAccess;
  const summaryLoader = deps.summaryLoader ?? defaultLoadSummaryInput;

  // -------------------------------------------------------------------------
  // POST /api/ai/scan-receipt
  // -------------------------------------------------------------------------
  router.post(
    "/scan-receipt",
    authMiddleware,
    rateLimiter,
    uploadReceiptMiddleware,
    async (req: AuthenticatedRequest, res: Response) => {
      res.set("Cache-Control", "private, no-store");

      const user = req.authUser;
      if (!user) {
        sendApiError(res, 401, "UNAUTHORIZED", "Authentication required. Please sign in.");
        return;
      }

      const rawRoomId =
        typeof req.body?.roomId === "string"
          ? req.body.roomId.trim()
          : typeof req.query?.roomId === "string"
            ? req.query.roomId.trim()
            : "";

      if (!rawRoomId) {
        sendApiError(
          res,
          400,
          "MISSING_ROOM_ID",
          "A valid roomId is required to scan a receipt for a group.",
          { canRetry: true, canUseManualEntry: true }
        );
        return;
      }

      const access = await roomAccessChecker(user.id, rawRoomId);
      if (!access.allowed) {
        if (access.reason === "db_unavailable") {
          sendApiError(
            res,
            503,
            "ROOM_CHECK_UNAVAILABLE",
            "Could not verify room permissions right now. Please try again shortly.",
            { canRetry: true, canUseManualEntry: true }
          );
          return;
        }
        sendApiError(
          res,
          403,
          "FORBIDDEN_ROOM_ACCESS",
          "You do not have permission to scan receipts for this group room.",
          { canRetry: false, canUseManualEntry: false }
        );
        return;
      }

      let validatedImage;
      try {
        validatedImage = validateReceiptImage(req.file);
      } catch (err) {
        if (err instanceof ReceiptImageValidationError) {
          sendApiError(res, err.status, err.code, err.message, {
            canRetry: true,
            canUseManualEntry: true,
          });
          return;
        }
        sendApiError(res, 400, "INVALID_IMAGE", "Uploaded receipt image could not be validated.", {
          canRetry: true,
          canUseManualEntry: true,
        });
        return;
      }

      try {
        const { data, model } = await scanReceiptImageWithGemini(
          req.file!.buffer,
          validatedImage.mimeType,
          deps.modelInvoker
        );

        const dup = await checkAndRecordDuplicateScan(
          rawRoomId,
          validatedImage.sha256,
          data
        );
        if (dup.isDuplicate) {
          data.possibleDuplicate = true;
          if (dup.reason && !data.warnings.includes(dup.reason)) {
            data.warnings.push(dup.reason);
          }
        }

        res.status(200).json({
          success: true,
          data,
          meta: { model, requiresReview: true },
        });
      } catch (err) {
        if (err instanceof GeminiServiceError) {
          sendApiError(res, err.status, err.code, err.message, {
            canRetry: true,
            canUseManualEntry: true,
          });
          return;
        }
        if (err instanceof InvalidGeminiResponseError) {
          sendApiError(
            res,
            502,
            "INVALID_AI_RESPONSE",
            "The AI service returned an unreadable response. Please retry scanning or enter the expense manually.",
            { canRetry: true, canUseManualEntry: true }
          );
          return;
        }
        if (err instanceof UnreadableReceiptError) {
          sendApiError(res, 422, "UNREADABLE_RECEIPT", err.message, {
            canRetry: true,
            canUseManualEntry: true,
          });
          return;
        }
        sendApiError(
          res,
          500,
          "RECEIPT_SCAN_FAILED",
          "An unexpected error occurred while scanning the receipt. You can retry or enter the expense manually.",
          { canRetry: true, canUseManualEntry: true }
        );
      }
    }
  );

  // -------------------------------------------------------------------------
  // POST /api/ai/parse-chat
  // -------------------------------------------------------------------------
  router.post(
    "/parse-chat",
    authMiddleware,
    rateLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      res.set("Cache-Control", "private, no-store");
      const user = req.authUser;
      if (!user) {
        sendApiError(res, 401, "UNAUTHORIZED", "Authentication required. Please sign in.");
        return;
      }

      const roomId = typeof req.body?.roomId === "string" ? req.body.roomId.trim() : "";
      const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";

      if (!roomId) {
        sendApiError(res, 400, "MISSING_ROOM_ID", "A valid roomId is required.", {
          canRetry: true,
          canUseManualEntry: true,
        });
        return;
      }
      if (!message || message.length < 3 || message.length > 1000) {
        sendApiError(
          res,
          400,
          "INVALID_MESSAGE",
          "Please enter a chat message between 3 and 1000 characters.",
          { canRetry: true, canUseManualEntry: true }
        );
        return;
      }

      const access = await roomAccessChecker(user.id, roomId);
      if (!access.allowed) {
        sendApiError(
          res,
          access.reason === "db_unavailable" ? 503 : 403,
          access.reason === "db_unavailable" ? "ROOM_CHECK_UNAVAILABLE" : "FORBIDDEN_ROOM_ACCESS",
          access.reason === "db_unavailable"
            ? "Could not verify room permissions right now."
            : "You do not have permission to parse messages in this group room.",
          { canRetry: access.reason === "db_unavailable", canUseManualEntry: false }
        );
        return;
      }

      try {
        let memberNames = [user.name];
        if (supabaseAdmin) {
          const { data: memberRows } = await supabaseAdmin
            .from("room_members")
            .select("user_id")
            .eq("room_id", roomId);
          const ids = (memberRows ?? []).map((r) => String(r.user_id));
          if (ids.length > 0) {
            const { data: userRows } = await supabaseAdmin
              .from("users")
              .select("name")
              .in("id", ids);
            if (userRows && userRows.length > 0) {
              memberNames = userRows.map((u) => String(u.name));
            }
          }
        }

        const { data, model } = await parseChatMessageWithGemini({
          roomId,
          message,
          senderName: user.name,
          memberNames,
          invoker: deps.chatInvoker,
        });

        res.status(200).json({
          success: true,
          data,
          meta: { model, requiresReview: true },
        });
      } catch (err) {
        if (err instanceof GeminiServiceError) {
          sendApiError(res, err.status, err.code, err.message, {
            canRetry: true,
            canUseManualEntry: true,
          });
          return;
        }
        if (err instanceof InvalidGeminiResponseError) {
          sendApiError(
            res,
            502,
            "INVALID_AI_RESPONSE",
            "Could not read the AI chat parser response. You can retry or enter the expense manually.",
            { canRetry: true, canUseManualEntry: true }
          );
          return;
        }
        sendApiError(
          res,
          500,
          "CHAT_PARSE_FAILED",
          "Could not analyze the message right now. You can enter the expense manually.",
          { canRetry: true, canUseManualEntry: true }
        );
      }
    }
  );

  // -------------------------------------------------------------------------
  // POST /api/ai/scan-payment-proof
  // -------------------------------------------------------------------------
  router.post(
    "/scan-payment-proof",
    authMiddleware,
    rateLimiter,
    uploadPaymentProofMiddleware,
    async (req: AuthenticatedRequest, res: Response) => {
      res.set("Cache-Control", "private, no-store");
      const user = req.authUser;
      if (!user) {
        sendApiError(res, 401, "UNAUTHORIZED", "Authentication required. Please sign in.");
        return;
      }

      const roomId =
        typeof req.body?.roomId === "string"
          ? req.body.roomId.trim()
          : typeof req.query?.roomId === "string"
            ? req.query.roomId.trim()
            : "";

      if (!roomId) {
        sendApiError(res, 400, "MISSING_ROOM_ID", "A valid roomId is required.", {
          canRetry: true,
          canUseManualEntry: true,
        });
        return;
      }

      const access = await roomAccessChecker(user.id, roomId);
      if (!access.allowed) {
        sendApiError(
          res,
          access.reason === "db_unavailable" ? 503 : 403,
          access.reason === "db_unavailable" ? "ROOM_CHECK_UNAVAILABLE" : "FORBIDDEN_ROOM_ACCESS",
          access.reason === "db_unavailable"
            ? "Could not verify room permissions right now."
            : "You do not have permission to upload payment proof for this group room.",
          { canRetry: access.reason === "db_unavailable", canUseManualEntry: false }
        );
        return;
      }

      let validatedImage;
      try {
        validatedImage = validateReceiptImage(req.file);
      } catch (err) {
        if (err instanceof ReceiptImageValidationError) {
          sendApiError(res, err.status, err.code, err.message, {
            canRetry: true,
            canUseManualEntry: true,
          });
          return;
        }
        sendApiError(res, 400, "INVALID_IMAGE", "Uploaded payment proof could not be validated.", {
          canRetry: true,
          canUseManualEntry: true,
        });
        return;
      }

      try {
        const { data, model } = await extractPaymentProofWithGemini({
          roomId,
          imageBuffer: req.file!.buffer,
          mimeType: validatedImage.mimeType,
          proofHash: validatedImage.sha256, userId:user.id,
          invoker: deps.proofInvoker,
        });

        res.status(200).json({
          success: true,
          data,
          meta: {
            model,
            requiresReview: true,
            requiresTreasurerApproval: true,
          },
        });
      } catch (err) {
        if (err instanceof GeminiServiceError) {
          sendApiError(res, err.status, err.code, err.message, {
            canRetry: true,
            canUseManualEntry: true,
          });
          return;
        }
        if (err instanceof InvalidGeminiResponseError) {
          sendApiError(
            res,
            502,
            "INVALID_AI_RESPONSE",
            "The AI service returned an unreadable response. You can retry or submit payment details manually.",
            { canRetry: true, canUseManualEntry: true }
          );
          return;
        }
        if (err instanceof UnreadableReceiptError) {
          sendApiError(res, 422, "UNREADABLE_PROOF", err.message, {
            canRetry: true,
            canUseManualEntry: true,
          });
          return;
        }
        sendApiError(
          res,
          500,
          "PROOF_SCAN_FAILED",
          "Could not analyze the payment proof right now. You can enter payment details manually.",
          { canRetry: true, canUseManualEntry: true }
        );
      }
    }
  );

  // -------------------------------------------------------------------------
  // GET /api/ai/group-summary?roomId=...&includeAi=true|false
  // -------------------------------------------------------------------------
  router.get(
    "/group-summary",
    authMiddleware,
    rateLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      res.set("Cache-Control", "private, no-store");
      const user = req.authUser;
      if (!user) {
        sendApiError(res, 401, "UNAUTHORIZED", "Authentication required. Please sign in.");
        return;
      }

      const roomId = typeof req.query?.roomId === "string" ? req.query.roomId.trim() : "";
      if (!roomId) {
        sendApiError(res, 400, "MISSING_ROOM_ID", "A valid roomId query parameter is required.");
        return;
      }

      const access = await roomAccessChecker(user.id, roomId);
      if (!access.allowed) {
        sendApiError(
          res,
          access.reason === "db_unavailable" ? 503 : 403,
          access.reason === "db_unavailable" ? "ROOM_CHECK_UNAVAILABLE" : "FORBIDDEN_ROOM_ACCESS",
          access.reason === "db_unavailable"
            ? "Could not verify room permissions right now."
            : "You do not have permission to view this group's financial summary."
        );
        return;
      }

      const dbInput = await summaryLoader(roomId);
      if (!dbInput) {
        sendApiError(
          res,
          503,
          "SUMMARY_LOAD_FAILED",
          "Could not load verified financial records for this group."
        );
        return;
      }

      const computed = computeGroupFinancialSummary(dbInput);
      const includeAi = req.query?.includeAi !== "false";
      const result = includeAi
        ? await enrichGroupSummaryWithGemini(computed, deps.summaryInvoker)
        : computed;

      res.status(200).json({
        success: true,
        data: result,
        meta: {
          source: "supabase_verified",
          role: access.role ?? "member",
        },
      });
    }
  );

  // -------------------------------------------------------------------------
  // POST /api/ai/chat-assistant — Conversational @AmbagAI grounded in verified Supabase ledger
  // -------------------------------------------------------------------------
  router.post(
    "/chat-assistant",
    authMiddleware,
    rateLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      res.set("Cache-Control", "private, no-store");
      const user = req.authUser;
      if (!user) {
        sendApiError(res, 401, "UNAUTHORIZED", "Authentication required. Please sign in.");
        return;
      }

      const roomId = typeof req.body?.roomId === "string" ? req.body.roomId.trim() : "";
      const rawMessage = typeof req.body?.message === "string" ? req.body.message.trim() : "";
      const skipSaveUserMessage = req.body?.skipSaveUserMessage === true;

      if (!roomId) {
        sendApiError(res, 400, "MISSING_ROOM_ID", "A valid roomId is required.");
        return;
      }
      if (!rawMessage || rawMessage.length > 1000) {
        sendApiError(
          res,
          400,
          "INVALID_MESSAGE",
          "Please enter a message between 1 and 1,000 characters."
        );
        return;
      }

      const access = await roomAccessChecker(user.id, roomId);
      if (!access.allowed) {
        sendApiError(
          res,
          access.reason === "db_unavailable" ? 503 : 403,
          access.reason === "db_unavailable" ? "ROOM_CHECK_UNAVAILABLE" : "FORBIDDEN_ROOM_ACCESS",
          access.reason === "db_unavailable"
            ? "Could not verify room permissions right now."
            : "You do not have permission to use AmbagAI in this group."
        );
        return;
      }

      const dbInput = await summaryLoader(roomId);
      if (!dbInput) {
        sendApiError(
          res,
          503,
          "SUMMARY_LOAD_FAILED",
          "Could not load verified group data for AmbagAI."
        );
        return;
      }

      const summary = computeGroupFinancialSummary(dbInput);
      const db = supabaseAdmin;

      // Load recent chat context & optionally persist user message
      let recentMessages: Array<{ senderName: string; text: string; type?: string }> = [];
      let savedUserMsg: Record<string, unknown> | null = null;

      if (db) {
        const { data: recent } = await db
          .from("messages")
          .select("sender_name, text, type")
          .eq("room_id", roomId)
          .order("created_at", { ascending: false })
          .limit(12);
        if (recent) {
          recentMessages = [...recent].reverse().map((m) => ({
            senderName: String(m.sender_name || "Member"),
            text: String(m.text || ""),
            type: String(m.type || "chat"),
          }));
        }

        if (!skipSaveUserMessage) {
          const { data: insUser } = await db
            .from("messages")
            .insert({
              room_id: roomId,
              sender_id: user.id,
              sender_name: user.name,
              text: rawMessage,
              type: "chat",
              metadata: {},
            })
            .select("id, room_id, sender_id, sender_name, text, type, created_at")
            .single();
          if (insUser) {
            savedUserMsg = {
              id: String(insUser.id),
              roomId: String(insUser.room_id),
              senderId: insUser.sender_id ? String(insUser.sender_id) : null,
              senderName: String(insUser.sender_name || user.name),
              text: String(insUser.text),
              type: String(insUser.type || "chat"),
              createdAt: String(insUser.created_at),
              mine: true,
            };
          }
        }
      }

      try {
        const assistant = await askGroupAssistantWithGemini({
          roomId,
          message: rawMessage,
          senderName: user.name,
          summary,
          recentMessages,
          invoker: deps.chatInvoker,
        });

        let savedAiMsg: Record<string, unknown> | null = null;
        if (db) {
          const { data: insAi } = await db
            .from("messages")
            .insert({
              room_id: roomId,
              sender_id: null,
              sender_name: "AmbagAI",
              text: assistant.reply,
              type: "ai",
              metadata: {
                model: assistant.model,
                containsExpense: assistant.containsExpense,
              },
            })
            .select("id, room_id, sender_id, sender_name, text, type, created_at")
            .single();
          if (insAi) {
            savedAiMsg = {
              id: String(insAi.id),
              roomId: String(insAi.room_id),
              senderId: null,
              senderName: "AmbagAI",
              text: String(insAi.text),
              type: "ai",
              createdAt: String(insAi.created_at),
              mine: false,
            };
          }
        }

        res.status(200).json({
          success: true,
          userMessage: savedUserMsg,
          aiMessage: savedAiMsg,
          reply: assistant.reply,
          containsExpense: assistant.containsExpense,
          expenseDraft: assistant.expenseDraft,
          meta: {
            model: assistant.model,
            source: "supabase_verified",
            requiresReview: assistant.containsExpense,
          },
        });
      } catch (err) {
        if (err instanceof GeminiServiceError) {
          sendApiError(res, err.status, err.code, err.message, {
            canRetry: true,
            canUseManualEntry: true,
          });
          return;
        }
        sendApiError(
          res,
          502,
          "INVALID_AI_RESPONSE",
          "AmbagAI could not respond right now. Please try again or enter expenses manually.",
          { canRetry: true, canUseManualEntry: true }
        );
      }
    }
  );

  return router;
}

export default createAiRouter();
