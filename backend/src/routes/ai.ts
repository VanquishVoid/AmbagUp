import { RequestHandler, Response, Router } from "express";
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
  uploadReceiptMiddleware,
  validateReceiptImage,
} from "../middleware/receiptUpload";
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
}

const defaultScanRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  maxRequests: 20,
  code: "RATE_LIMIT_EXCEEDED",
  message: "Too many receipt scans in a short period. Please wait a few minutes or enter the expense manually.",
});

export function createAiRouter(deps: AiRouterDeps = {}): Router {
  const router = Router();
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const rateLimiter = deps.rateLimiter ?? defaultScanRateLimiter;
  const roomAccessChecker = deps.roomAccessChecker ?? verifyRoomAccess;

  /**
   * POST /api/ai/scan-receipt
   * Multipart form-data:
   * - receipt: JPEG | JPG | PNG | WebP image file (max 8 MB)
   * - roomId: target group room ID (or query param ?roomId=...)
   *
   * Never saves the extracted receipt as a confirmed expense; returns structured
   * extraction output for the user to review, edit, and confirm in the UI.
   */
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

      // 1. Enforce room-level authorization BEFORE validating or sending anything to Gemini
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

      // 2. Validate uploaded receipt file (presence, size, magic bytes, structural integrity)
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
        sendApiError(
          res,
          400,
          "INVALID_IMAGE",
          "Uploaded receipt image could not be validated.",
          { canRetry: true, canUseManualEntry: true }
        );
        return;
      }

      // 3. Call Gemini API & validate structured JSON response
      try {
        const { data, model } = await scanReceiptImageWithGemini(
          req.file!.buffer,
          validatedImage.mimeType,
          deps.modelInvoker
        );

        // 4. Flag possible duplicate submissions without blocking or altering amounts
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
          meta: {
            model,
            requiresReview: true,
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

        // Safe fallback without logging sensitive receipt data or credentials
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

  return router;
}

export default createAiRouter();
