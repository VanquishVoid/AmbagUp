import { liquidation,paymentParams } from "../services/liquidation";
import { roomSummary } from "../services/settlement";
import { activityParams, roleParams } from "../services/activity";
import { groupParams, newGroup } from "../services/group";
import { Response, Router } from "express";
import { supabaseAdmin } from "../lib/supabase";
import {
  AuthenticatedRequest,
  createRateLimiter,
  requireAuth,
  sendApiError,
  verifyRoomAccess,
} from "../middleware/auth";
import { normalizePaymentInstructions } from "../services/paymongoService";

const router = Router();
const VALID_BIOMES = new Set(["beach", "camp", "foodtrip", "class"]);
const VALID_MODES = new Set(["pool", "splitter"]);

/**
 * POST /api/rooms
 * Creates a new group room in Supabase and adds the authenticated creator as owner.
 */
router.post("/", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  res.set("Cache-Control", "private, no-store");
  const user = req.authUser;
  if (!user) {
    sendApiError(res, 401, "UNAUTHORIZED", "Authentication required. Please sign in.");
    return;
  }

  const db = supabaseAdmin;
  if (!db) {
    sendApiError(res, 503, "DB_UNAVAILABLE", "Database is not configured.");
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 60) : "";
  if (!name) {
    sendApiError(res, 400, "MISSING_NAME", "Please enter a group name.");
    return;
  }

  const rawGoal = body.targetAmount ?? body.goal ?? 0;
  const parsedGoal = typeof rawGoal === "number" ? rawGoal : Number(rawGoal);
  if (!Number.isFinite(parsedGoal) || parsedGoal < 0 || parsedGoal > 999_999_999) {
    sendApiError(res, 400, "INVALID_GOAL", "Goal amount must be between 0 and 999,999,999.");
    return;
  }
  const targetAmount = Math.round((parsedGoal + Number.EPSILON) * 100) / 100;

  const rawBiome = typeof body.biome === "string" ? body.biome.trim().toLowerCase() : "beach";
  const biome = VALID_BIOMES.has(rawBiome) ? rawBiome : "beach";

  const rawMode = typeof body.mode === "string" ? body.mode.trim().toLowerCase() : "pool";
  const mode = VALID_MODES.has(rawMode) ? rawMode : "pool";

  try {
    const {data, error} = await db.rpc("create_group", groupParams(user.id,name,biome,targetAmount,mode));
    if (error || !data) {
      sendApiError(res, 503, "ROOM_CREATE_FAILED", "Check your groups before retrying.");
      return;
    }
    res.status(201).json({ success: true, room: newGroup(data) });
  } catch {
    sendApiError(res, 500, "ROOM_CREATE_FAILED", "An unexpected error occurred while creating the group.");
  }
});

/**
 * POST /api/rooms/join
 * Joins an existing group room in Supabase using its 6-character invite code.
 */
router.post("/join", requireAuth, createRateLimiter({windowMs:60000,maxRequests:12,message:"Too many invitations. Try again shortly."}), async (req: AuthenticatedRequest, res: Response) => {
  res.set("Cache-Control", "private, no-store");
  const user = req.authUser;
  if (!user) {
    sendApiError(res, 401, "UNAUTHORIZED", "Authentication required. Please sign in.");
    return;
  }

  const db = supabaseAdmin;
  if (!db) {
    sendApiError(res, 503, "DB_UNAVAILABLE", "Database is not configured.");
    return;
  }

  const rawCode = typeof req.body?.inviteCode === "string" ? req.body.inviteCode.trim().toUpperCase() : "";
  if (!/^[A-Z0-9]{4,12}$/.test(rawCode)) {
    sendApiError(res, 400, "INVALID_INVITE_CODE", "Please enter a valid group invite code.");
    return;
  }

  try {
    const {data, error} = await db.rpc("join_group", { p_user:user.id, p_code:rawCode });
    if (error) return void sendApiError(res,503,"JOIN_FAILED","Could not join the group. Try again.");
    if (!data) return void sendApiError(res,404,"ROOM_NOT_FOUND","No group found with that invite code.");
    res.json(data);
  } catch {
    sendApiError(res, 500, "JOIN_FAILED", "An unexpected error occurred while joining the group.");
  }
});

router.get("/:roomId/liquidation",requireAuth,createRateLimiter({windowMs:60000,maxRequests:10,message:"Wait before exporting again."}),async(req:AuthenticatedRequest,res:Response)=>{
  res.set("Cache-Control","private, no-store");
  const result=await supabaseAdmin?.rpc("liquidation",{p_room:req.params.roomId,p_user:req.authUser!.id});
  if(!result||result.error)return void sendApiError(res,503,"EXPORT_UNAVAILABLE","Could not load the ledger.");
  if(!result.data)return void sendApiError(res,403,"FORBIDDEN","Owner or treasurer access required.");
  const report=liquidation(result.data);
  if(report==="limit")return void sendApiError(res,413,"EXPORT_LIMIT","Ledger exceeds report limits.");
  if(!report)return void sendApiError(res,409,"INVALID_LEDGER","Check the ledger before exporting.");
  res.json(report);
});

/**
 * PATCH /api/rooms/:roomId/payment-instructions
 * Allows a group Owner or Treasurer to configure recipient payment instructions (GCash, Bank, Cash).
 */
router.patch("/:roomId/payment-instructions", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  res.set("Cache-Control", "private, no-store");
  const user = req.authUser;
  if (!user) {
    sendApiError(res, 401, "UNAUTHORIZED", "Authentication required.");
    return;
  }

  const roomId = typeof req.params.roomId === "string" ? req.params.roomId.trim() : "";
  if (!roomId) {
    sendApiError(res, 400, "MISSING_ROOM_ID", "Valid roomId is required.");
    return;
  }

  const access = await verifyRoomAccess(user.id, roomId);
  if (!access.allowed) {
    sendApiError(res, 403, "FORBIDDEN_ROOM_ACCESS", "You do not have access to this group.");
    return;
  }
  if (access.role !== "owner" && access.role !== "treasurer") {
    sendApiError(
      res,
      403,
      "FORBIDDEN_TREASURER_ONLY",
      "Only a group Treasurer or Owner can edit payment instructions."
    );
    return;
  }

  const db = supabaseAdmin;
  if (!db) {
    sendApiError(res, 503, "DB_UNAVAILABLE", "Database is not configured.");
    return;
  }

  const instructions = normalizePaymentInstructions(req.body?.instructions ?? req.body);
  const { data, error } = await db
    .from("rooms")
    .update({ payment_instructions: instructions, updated_at: new Date().toISOString() })
    .eq("id", roomId)
    .select("id, payment_instructions")
    .maybeSingle();

  if (error || !data) {
    sendApiError(res, 500, "INSTRUCTIONS_UPDATE_FAILED", "Could not save payment instructions.");
    return;
  }

  res.json({
    success: true,
    roomId: data.id,
    instructions: normalizePaymentInstructions(data.payment_instructions),
  });
});

export default router;
