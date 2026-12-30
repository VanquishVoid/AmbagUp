import { liquidation,paymentParams } from "../services/liquidation";
import { roomSummary } from "../services/settlement";
import { activityParams, roleParams } from "../services/activity";
import { groupParams, newGroup } from "../services/group";
import { Response, Router } from "express";
import { supabaseAdmin } from "../lib/supabase";
import { AuthenticatedRequest, requireAuth, sendApiError, createRateLimiter } from "../middleware/auth";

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

async function typing(req:AuthenticatedRequest,res:Response){
  res.set("Cache-Control","private, no-store");
  const active=req.method==="GET"?null:req.body?.active;
  if(req.method==="POST" && typeof active!=="boolean")return sendApiError(res,400,"INVALID_TYPING","Invalid typing status.");
  const result=await supabaseAdmin?.rpc("room_typing",{p_room:req.params.roomId,p_user:req.authUser!.id,p_active:active});
  if(!result||result.error)return sendApiError(res,503,"UNAVAILABLE","Typing status unavailable.");
  if(!result.data)return sendApiError(res,403,"FORBIDDEN_ROOM_ACCESS","Access denied.");
  res.json(result.data);
}
const typingLimit=createRateLimiter({windowMs:60000,maxRequests:100,message:"Too many status updates."});
router.get("/:roomId/typing",requireAuth,typingLimit,typing);
router.post("/:roomId/typing",requireAuth,typingLimit,typing);

async function activity(req: AuthenticatedRequest, res: Response) {
  res.set("Cache-Control","private, no-store");
  const room = String(req.params.roomId);
  const args = activityParams(room,req.authUser!.id,req.method === "POST" ? req.body ?? null : undefined);
  if (!args) return sendApiError(res,400,"INVALID_ACTIVITY","Check the amount, selection or message.");
  try {
    const result = await supabaseAdmin?.rpc("room_stream",args);
    if (!result || result.error) throw Error();
    if (!result.data) return sendApiError(res,403,"FORBIDDEN_ROOM_ACCESS","Access denied.");
    if (result.data.conflict) return sendApiError(res,409,"ACTIVITY_CONFLICT",result.data.conflict);
    if (req.method==="POST") req.app.get("io")?.to("room:"+room).emit("room_changed");
    res.json(roomSummary(result.data,req.authUser!.id));
  } catch {
    sendApiError(res,503,"ACTIVITY_UNAVAILABLE","Could not load group activity.");
  }
}
router.get("/:roomId/activity",requireAuth,createRateLimiter({windowMs:60000,maxRequests:90,message:"Please wait before refreshing."}),activity);
router.post("/:roomId/activity",requireAuth,createRateLimiter({windowMs:60000,maxRequests:30,message:"Please wait before posting again."}),activity);

router.post("/:roomId/treasurer", requireAuth, async (req:AuthenticatedRequest,res:Response)=>{
  const args = roleParams(String(req.params.roomId),req.authUser!.id,req.body);
  if (!args) return void sendApiError(res,400,"INVALID_MEMBER","Check the member and role.");
  const result = await supabaseAdmin?.rpc("set_treasurer",args);
  if (!result || result.error) return void sendApiError(res,503,"UPDATE_FAILED","Reload to check this role.");
  if (!result.data) return void sendApiError(res,403,"FORBIDDEN","Only the owner can change member roles.");
  req.app.get("io")?.to("room:"+args.p_room).emit("room_changed");
  res.json({success:true});
});

router.get("/:roomId/export", requireAuth, createRateLimiter({windowMs:60000,maxRequests:10,message:"Wait before exporting again."}), async (req:AuthenticatedRequest,res:Response)=>{
  res.set("Cache-Control","private, no-store");
  const result=await supabaseAdmin?.rpc("ledger_export",{p_room:req.params.roomId,p_user:req.authUser!.id});
  if(!result || result.error) return void sendApiError(res,503,"EXPORT_UNAVAILABLE","Could not load the ledger.");
  if(!result.data) return void sendApiError(res,403,"FORBIDDEN","Owner or treasurer access required.");
  if(result.data.length>2000) return void sendApiError(res,413,"EXPORT_LIMIT","Export supports 2,000 bills.");
  res.json(result.data);
});

const detailsLimit=createRateLimiter({windowMs:60000,maxRequests:40,message:"Please wait before updating payment details."});
async function details(req:AuthenticatedRequest,res:Response){
  res.set("Cache-Control","private, no-store");
  const params=paymentParams(String(req.params.roomId),req.authUser!.id,req.query.member,req.method==="POST"?req.body??null:undefined);
  if(!params)return sendApiError(res,400,"INVALID_DETAILS","Check the account and QR image.");
  const result=await supabaseAdmin?.rpc("room_payment_details",params);
  if(!result||result.error)return sendApiError(res,503,"DETAILS_UNAVAILABLE","Payment details unavailable.");
  if(!result.data)return sendApiError(res,403,"FORBIDDEN","Access denied.");
  res.json(result.data);
}
router.get("/:roomId/payment-details",requireAuth,detailsLimit,details);
router.post("/:roomId/payment-details",requireAuth,detailsLimit,details);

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

export default router;
