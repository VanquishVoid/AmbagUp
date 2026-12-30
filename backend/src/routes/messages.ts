import { Response, Router } from "express";
import type { Server as SocketServer } from "socket.io";
import { supabaseAdmin } from "../lib/supabase";
import {
  AuthenticatedRequest,
  requireAuth,
  sendApiError,
  verifyRoomAccess,
} from "../middleware/auth";

export interface GroupChatMessageDto {
  id: string;
  roomId: string;
  senderId: string | null;
  senderName: string;
  text: string;
  type: string;
  createdAt: string;
  mine: boolean;
}

export function createMessagesRouter(io?: SocketServer): Router {
  const router = Router();

  /**
   * GET /api/messages?roomId=<id>
   * Lists persisted group chat messages for an authorized room member.
   */
  router.get("/", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    res.set("Cache-Control", "private, no-store");
    const user = req.authUser;
    if (!user) {
      sendApiError(res, 401, "UNAUTHORIZED", "Authentication required.");
      return;
    }

    const roomId = typeof req.query.roomId === "string" ? req.query.roomId.trim() : "";
    if (!roomId) {
      sendApiError(res, 400, "MISSING_ROOM_ID", "roomId query parameter is required.");
      return;
    }

    const access = await verifyRoomAccess(user.id, roomId);
    if (!access.allowed) {
      sendApiError(
        res,
        access.reason === "db_unavailable" ? 503 : 403,
        access.reason === "db_unavailable" ? "DB_UNAVAILABLE" : "FORBIDDEN_ROOM_ACCESS",
        access.reason === "db_unavailable"
          ? "Could not verify group membership right now."
          : "You do not have permission to view this group chat."
      );
      return;
    }

    const db = supabaseAdmin;
    if (!db) {
      sendApiError(res, 503, "DB_UNAVAILABLE", "Database is not configured.");
      return;
    }

    const { data, error } = await db
      .from("messages")
      .select("id, room_id, sender_id, sender_name, text, type, created_at")
      .eq("room_id", roomId)
      .order("created_at", { ascending: true })
      .limit(100);

    if (error) {
      sendApiError(res, 503, "DB_UNAVAILABLE", "Could not load group messages.");
      return;
    }

    const messages: GroupChatMessageDto[] = (data ?? []).map((row) => ({
      id: String(row.id),
      roomId: String(row.room_id),
      senderId: row.sender_id ? String(row.sender_id) : null,
      senderName: String(row.sender_name || "Member"),
      text: String(row.text || ""),
      type: String(row.type || "chat"),
      createdAt: String(row.created_at),
      mine: row.sender_id === user.id,
    }));

    res.json({ success: true, messages });
  });

  /**
   * POST /api/messages
   * Persists a new chat message to `public.messages` and broadcasts it to the room via Socket.io.
   */
  router.post("/", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    res.set("Cache-Control", "private, no-store");
    const user = req.authUser;
    if (!user) {
      sendApiError(res, 401, "UNAUTHORIZED", "Authentication required.");
      return;
    }

    const roomId = typeof req.body?.roomId === "string" ? req.body.roomId.trim() : "";
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";

    if (!roomId) {
      sendApiError(res, 400, "MISSING_ROOM_ID", "A valid roomId is required.");
      return;
    }
    if (!text || text.length > 1000) {
      sendApiError(
        res,
        400,
        "INVALID_MESSAGE",
        "Please enter a message between 1 and 1,000 characters."
      );
      return;
    }

    const access = await verifyRoomAccess(user.id, roomId);
    if (!access.allowed) {
      sendApiError(
        res,
        access.reason === "db_unavailable" ? 503 : 403,
        access.reason === "db_unavailable" ? "DB_UNAVAILABLE" : "FORBIDDEN_ROOM_ACCESS",
        access.reason === "db_unavailable"
          ? "Could not verify group membership right now."
          : "You do not have permission to post in this group chat."
      );
      return;
    }

    const db = supabaseAdmin;
    if (!db) {
      sendApiError(res, 503, "DB_UNAVAILABLE", "Database is not configured.");
      return;
    }

    const { data: created, error } = await db
      .from("messages")
      .insert({
        room_id: roomId,
        sender_id: user.id,
        sender_name: user.name,
        text,
        type: "chat",
        metadata: {},
      })
      .select("id, room_id, sender_id, sender_name, text, type, created_at")
      .single();

    if (error || !created) {
      sendApiError(res, 500, "MESSAGE_CREATE_FAILED", "Could not send message. Please try again.");
      return;
    }

    const dto: GroupChatMessageDto = {
      id: String(created.id),
      roomId: String(created.room_id),
      senderId: created.sender_id ? String(created.sender_id) : null,
      senderName: String(created.sender_name || user.name),
      text: String(created.text),
      type: String(created.type || "chat"),
      createdAt: String(created.created_at),
      mine: true,
    };

    io?.to(roomId).emit("receive_message", {
      ...dto,
      sender: dto.senderName,
      timestamp: dto.createdAt,
    });

    res.status(201).json({ success: true, message: dto });
  });

  /**
   * DELETE /api/messages/:id
   * Deletes a chat message (sender, group owner, or treasurer only).
   */
  router.delete("/:id", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    res.set("Cache-Control", "private, no-store");
    const user = req.authUser;
    if (!user) {
      sendApiError(res, 401, "UNAUTHORIZED", "Authentication required.");
      return;
    }

    const messageId = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!messageId) {
      sendApiError(res, 400, "INVALID_MESSAGE_ID", "Valid message ID is required.");
      return;
    }

    const db = supabaseAdmin;
    if (!db) {
      sendApiError(res, 503, "DB_UNAVAILABLE", "Database is not configured.");
      return;
    }

    const { data: existing } = await db
      .from("messages")
      .select("id, room_id, sender_id")
      .eq("id", messageId)
      .maybeSingle();

    if (!existing) {
      sendApiError(res, 404, "MESSAGE_NOT_FOUND", "Message not found.");
      return;
    }

    const access = await verifyRoomAccess(user.id, String(existing.room_id));
    if (!access.allowed) {
      sendApiError(res, 403, "FORBIDDEN_ROOM_ACCESS", "Access denied.");
      return;
    }

    const canDelete =
      existing.sender_id === user.id ||
      access.role === "owner" ||
      access.role === "treasurer";
    if (!canDelete) {
      sendApiError(res, 403, "FORBIDDEN", "You can only delete your own messages.");
      return;
    }

    const { error } = await db.from("messages").delete().eq("id", messageId);
    if (error) {
      sendApiError(res, 500, "MESSAGE_DELETE_FAILED", "Could not delete message.");
      return;
    }

    res.json({ success: true, deletedId: messageId });
  });

  return router;
}

export default createMessagesRouter();
