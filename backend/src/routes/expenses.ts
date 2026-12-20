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
 * Divides a positive amount into exact cent-accurate equal shares across member IDs
 * so that the sum of shares matches totalAmount exactly (required by dashboard balance math).
 */
export function buildEqualSplits(
  memberIds: string[],
  totalAmount: number
): Record<string, number> {
  const uniqueIds = Array.from(new Set(memberIds));
  const totalCents = Math.round(totalAmount * 100);
  const count = uniqueIds.length;
  const baseCents = Math.floor(totalCents / count);
  let remainder = totalCents - baseCents * count;

  const splits: Record<string, number> = {};
  for (const id of uniqueIds) {
    const shareCents = baseCents + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder--;
    splits[id] = shareCents / 100;
  }
  return splits;
}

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
    const { data: memberRows, error: membersErr } = await db
      .from("room_members")
      .select("user_id")
      .eq("room_id", cleanRoomId);

    if (membersErr) {
      sendApiError(res, 503, "DB_UNAVAILABLE", "Could not load group members to split the expense.");
      return;
    }

    const memberIds = (memberRows ?? []).map((row) => String(row.user_id));
    if (!memberIds.includes(user.id)) {
      memberIds.push(user.id);
    }

    const resolvedPaidBy =
      typeof paidBy === "string" && memberIds.includes(paidBy.trim())
        ? paidBy.trim()
        : user.id;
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

    const splits = buildEqualSplits(memberIds, roundedTotal);
    const confirmedAt = new Date().toISOString();

    const { data: created, error: insertErr } = await db
      .from("expenses")
      .insert({
        room_id: cleanRoomId,
        created_by: user.id,
        paid_by: resolvedPaidBy,
        confirmed_by: user.id,
        confirmed_at: confirmedAt,
        expense_date: cleanDate,
        category: cleanCategory,
        title: cleanTitle,
        total_amount: roundedTotal,
        split_mode: "equal",
        splits,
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

export default router;
