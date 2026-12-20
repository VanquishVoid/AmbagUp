import { Response, Router } from "express";
import { supabaseAdmin } from "../lib/supabase";
import { AuthenticatedRequest, requireAuth, sendApiError } from "../middleware/auth";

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
    const { data: room, error: roomErr } = await db
      .from("rooms")
      .insert({
        name,
        biome,
        mode,
        target_amount: targetAmount,
        current_amount: 0,
        created_by: user.id,
      })
      .select("id, name, biome, mode, invite_code, target_amount, current_amount, created_at")
      .single();

    if (roomErr || !room) {
      sendApiError(res, 500, "ROOM_CREATE_FAILED", "Could not create the group. Please try again.");
      return;
    }

    const { error: memberErr } = await db.from("room_members").insert({
      room_id: room.id,
      user_id: user.id,
      role: "owner",
    });

    if (memberErr) {
      const membership = { room_id: room.id, user_id: user.id };
      const existing = await db.from("room_members").select("user_id").match(membership).maybeSingle();
      if (existing.error) {
        sendApiError(res, 503, "ROOM_CHECK_FAILED", "Refresh your groups before retrying.");
        return;
      }
      if (!existing.data && (memberErr.code !== "23514" || (await db.from("room_members").insert(membership)).error)) {
        await db.from("rooms").delete().eq("id", room.id).eq("created_by", user.id);
        sendApiError(res, 500, "ROOM_MEMBER_CREATE_FAILED", "Could not register group ownership. Please try again.");
        return;
      }
    }

    res.status(201).json({
      success: true,
      room: {
        id: room.id,
        name: room.name,
        biome: room.biome,
        mode: room.mode,
        inviteCode: room.invite_code ?? null,
        targetAmount: Number(room.target_amount ?? 0),
        currentAmount: Number(room.current_amount ?? 0),
        members: 1,
        balance: 0,
        expenses: [],
      },
    });
  } catch {
    sendApiError(res, 500, "ROOM_CREATE_FAILED", "An unexpected error occurred while creating the group.");
  }
});

/**
 * POST /api/rooms/join
 * Joins an existing group room in Supabase using its 6-character invite code.
 */
router.post("/join", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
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
    const { data: room, error: roomErr } = await db
      .from("rooms")
      .select("id, name, biome, invite_code, target_amount")
      .eq("invite_code", rawCode)
      .maybeSingle();

    if (roomErr) {
      sendApiError(res, 503, "DB_UNAVAILABLE", "Could not look up that invite code right now.");
      return;
    }
    if (!room) {
      sendApiError(res, 404, "ROOM_NOT_FOUND", "No group found with that invite code.");
      return;
    }

    const { data: existing } = await db
      .from("room_members")
      .select("id")
      .eq("room_id", room.id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (!existing) {
      const { error: joinErr } = await db.from("room_members").insert({
        room_id: room.id,
        user_id: user.id,
        role: "member",
      });
      if (joinErr) {
        sendApiError(res, 500, "JOIN_FAILED", "Could not join the group. Please try again.");
        return;
      }
    }

    res.json({
      success: true,
      alreadyMember: Boolean(existing),
      room: {
        id: room.id,
        name: room.name,
        biome: room.biome,
        inviteCode: room.invite_code ?? rawCode,
        targetAmount: Number(room.target_amount ?? 0),
      },
    });
  } catch {
    sendApiError(res, 500, "JOIN_FAILED", "An unexpected error occurred while joining the group.");
  }
});

export default router;
