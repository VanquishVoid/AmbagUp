import { correctionParams,correctionFailure } from "../services/expenseChanges";
import { createRateLimiter } from "../middleware/auth";
import { splitExpense } from "../services/splits";
import { Response, Router } from "express";
import { supabaseAdmin } from "../lib/supabase";
import {
  AuthenticatedRequest,
  requireAuth,
  sendApiError,
  verifyRoomAccess,
} from "../middleware/auth";

const router = Router();

/**
 * POST /api/expenses
 * Creates a confirmed group expense in `public.expenses` after user review (or manual entry).
 */
router.post("/", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  res.set("Cache-Control", "private, no-store");

  const user = req.authUser;
  if (!user) {
    sendApiError(res, 401, "UNAUTHORIZED", "Authentication required. Please sign in.");
    return;
  }

  const { roomId, title, totalAmount, date, category, paidBy } = req.body ?? {};

  const cleanRoomId = typeof roomId === "string" ? roomId.trim() : "";
  const cleanTitle = typeof title === "string" ? title.trim().slice(0, 160) : "";
  const parsedTotal = typeof totalAmount === "number" ? totalAmount : Number(totalAmount);

  if (!cleanRoomId) {
    sendApiError(res, 400, "MISSING_ROOM_ID", "A valid roomId is required.");
    return;
  }
  if (!cleanTitle) {
    sendApiError(res, 400, "MISSING_TITLE", "Please enter an expense title or merchant name.");
    return;
  }
  if (!Number.isFinite(parsedTotal) || parsedTotal <= 0) {
    sendApiError(res, 400, "INVALID_AMOUNT", "Please enter a valid expense total greater than 0.");
    return;
  }

  const roundedTotal = Math.round((parsedTotal + Number.EPSILON) * 100) / 100;

  const access = await verifyRoomAccess(user.id, cleanRoomId);
  if (!access.allowed) {
    if (access.reason === "db_unavailable") {
      sendApiError(res, 503, "DB_UNAVAILABLE", "Could not verify group membership right now.");
      return;
    }
    sendApiError(res, 403, "FORBIDDEN_ROOM_ACCESS", "You do not have permission to add expenses to this group.");
    return;
  }

  const db = supabaseAdmin;
  if (!db) {
    sendApiError(res, 503, "DB_UNAVAILABLE", "Database is not configured.");
    return;
  }

  try {
    const { data: memberRows, error: membersErr, count } = await db
      .from("room_members")
      .select("user_id", {count:"exact"})
      .eq("room_id", cleanRoomId);

    if (membersErr || !memberRows || count!==memberRows.length) {
      sendApiError(res, 503, "DB_UNAVAILABLE", "Could not load group members to split the expense.");
      return;
    }

    const memberIds = (memberRows ?? []).map((row) => String(row.user_id));
    if (!memberIds.includes(user.id) || (paidBy !== undefined && paidBy !== user.id)) {
      return void sendApiError(res,403,"INVALID_PAYER","You can only record your own expenses.");
    }
    const split = splitExpense(memberIds,parsedTotal,req.body.splitMode,req.body.shares);
    if (!split) return void sendApiError(res,400,"INVALID_SPLIT","Check the members and split totals.");
    const cleanDate =
      typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())
        ? date.trim()
        : null;
    const cleanCategory =
      typeof category === "string" && category.trim()
        ? category.trim().slice(0, 60)
        : null;

    // Detect possible duplicate expense (flag only; never silently delete/block confirmed submission)
    const { data: dupRows } = await db
      .from("expenses")
      .select("id, title")
      .eq("room_id", cleanRoomId)
      .eq("total_amount", roundedTotal)
      .limit(10);
    const possibleDuplicate = Boolean(
      dupRows?.some(
        (r) => String(r.title || "").trim().toLowerCase() === cleanTitle.toLowerCase()
      )
    );


    const confirmedAt = new Date().toISOString();

    const { data: created, error: insertErr } = await db
      .from("expenses")
      .insert({
        room_id: cleanRoomId,
        created_by: user.id,
        paid_by: user.id,
        confirmed_by: user.id,
        confirmed_at: confirmedAt,
        expense_date: cleanDate,
        category: cleanCategory,
        title: cleanTitle,
        total_amount: roundedTotal,
        split_mode: split.mode,
        splits: split.splits,
      })
      .select("id, room_id, title, total_amount, paid_by, confirmed_by, confirmed_at, expense_date, category, created_at")
      .single();

    if (insertErr || !created) {
      sendApiError(res, 500, "EXPENSE_CREATE_FAILED", "Could not save the expense. Please try again.");
      return;
    }

    // Touch room updated_at so recently active groups float to top
    await db
      .from("rooms")
      .update({ updated_at: confirmedAt })
      .eq("id", cleanRoomId);

    res.status(201).json({
      success: true,
      possibleDuplicate,
      expense: {
        id: created.id,
        roomId: created.room_id,
        title: created.title,
        amount: Number(created.total_amount),
        date: created.expense_date || created.created_at,
        category: created.category ?? null,
        confirmedBy: created.confirmed_by ?? user.id,
        confirmedAt: created.confirmed_at ?? confirmedAt,
        mine: created.paid_by === user.id,
      },
    });
  } catch {
    sendApiError(res, 500, "EXPENSE_CREATE_FAILED", "An unexpected error occurred while saving the expense.");
  }
});

router.post("/:id/correction",requireAuth,createRateLimiter({windowMs:60000,maxRequests:25,message:"Wait before editing again."}),async(req:AuthenticatedRequest,res:Response)=>{
 res.set("Cache-Control","private, no-store");
 const params=correctionParams(String(req.params.id),req.authUser!.id,req.body);
 if(!params)return void sendApiError(res,400,"INVALID_CORRECTION","Check the date, total and split amounts.");
 const result=await supabaseAdmin?.rpc("correct_expense",params);
 if(!result||result.error)return void sendApiError(res,503,"CORRECTION_UNAVAILABLE","Could not save the correction.");
 const failure=correctionFailure(result.data);
 if(failure)return void sendApiError(res,failure.status,failure.code,failure.message);
 req.app.get("io")?.to("room:"+params.p_room).emit("room_changed");
 res.json(result.data);
});
export default router;
