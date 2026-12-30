import type { Server, Socket } from "socket.io";
import { userRepository } from "../repositories/userRepository";
import { verifyRoomAccess, RoomAccessChecker } from "../middleware/auth";
import { SessionPayload, verifySessionToken } from "../utils/authCrypto";

export interface AuthenticatedSocketUser {
  id: string;
  email: string;
  name: string;
}

export interface SocketAuthDeps {
  verifyToken?: (token: string) => SessionPayload | null;
  findUserById?: (id: string) => Promise<{ id: string; email: string; name: string } | null>;
  checkRoomAccess?: RoomAccessChecker;
}

function extractSocketToken(socket: Socket): string | null {
  const authToken = socket.handshake.auth?.token;
  if (typeof authToken === "string" && authToken.trim()) {
    return authToken.trim().replace(/^Bearer\s+/i, "");
  }
  const header = socket.handshake.headers?.authorization;
  if (typeof header === "string" && header.startsWith("Bearer ")) {
    const token = header.slice(7).trim();
    return token || null;
  }
  return null;
}

export function attachAuthenticatedSocketHandlers(
  io: Server,
  deps: SocketAuthDeps = {}
): void {
  const verifyToken = deps.verifyToken ?? verifySessionToken;
  const findUserById =
    deps.findUserById ??
    (async (id: string) => {
      const user = await userRepository.findById(id);
      return user ? { id: user.id, email: user.email, name: user.name } : null;
    });
  const checkRoomAccess = deps.checkRoomAccess ?? verifyRoomAccess;

  // Enforce authenticated JWT handshake on every Socket.io connection
  io.use(async (socket, next) => {
    try {
      const token = extractSocketToken(socket);
      if (!token) {
        next(new Error("UNAUTHORIZED"));
        return;
      }
      const payload = verifyToken(token);
      if (!payload) {
        next(new Error("UNAUTHORIZED"));
        return;
      }
      const user = await findUserById(payload.sub);
      if (!user || user.id !== payload.sub) {
        next(new Error("UNAUTHORIZED"));
        return;
      }
      socket.data.user = {
        id: user.id,
        email: user.email,
        name: user.name,
      } satisfies AuthenticatedSocketUser;
      next();
    } catch {
      next(new Error("UNAUTHORIZED"));
    }
  });

  io.on("connection", (socket) => {
    const user = socket.data.user as AuthenticatedSocketUser | undefined;
    if (!user) {
      socket.disconnect(true);
      return;
    }

    socket.on(
      "join_room",
      async (
        roomId: unknown,
        ack?: (result: { ok: boolean; error?: string }) => void
      ) => {
        const cleanRoomId = typeof roomId === "string" ? roomId.trim() : "";
        if (!cleanRoomId) {
          ack?.({ ok: false, error: "INVALID_ROOM_ID" });
          return;
        }
        try {
          const access = await checkRoomAccess(user.id, cleanRoomId);
          if (!access.allowed) {
            ack?.({ ok: false, error: "FORBIDDEN_ROOM_ACCESS" });
            return;
          }
          await socket.join(cleanRoomId);
          ack?.({ ok: true });
        } catch {
          ack?.({ ok: false, error: "ROOM_ACCESS_CHECK_FAILED" });
        }
      }
    );

    socket.on(
      "send_message",
      async (
        payload: { roomId?: unknown; text?: unknown; type?: unknown } | null,
        ack?: (result: { ok: boolean; error?: string }) => void
      ) => {
        const cleanRoomId =
          typeof payload?.roomId === "string" ? payload.roomId.trim() : "";
        const cleanText =
          typeof payload?.text === "string" ? payload.text.trim() : "";
        if (!cleanRoomId || !cleanText || cleanText.length > 1000) {
          ack?.({ ok: false, error: "INVALID_MESSAGE" });
          return;
        }

        try {
          const access = await checkRoomAccess(user.id, cleanRoomId);
          if (!access.allowed) {
            ack?.({ ok: false, error: "FORBIDDEN_ROOM_ACCESS" });
            return;
          }

          // Always derive sender identity from the verified session (never trust client sender field)
          const timestamp = new Date().toISOString();
          io.to(cleanRoomId).emit("receive_message", {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            roomId: cleanRoomId,
            senderId: user.id,
            senderName: user.name,
            sender: user.name,
            text: cleanText,
            type: payload?.type === "chat" ? "chat" : "chat",
            createdAt: timestamp,
            timestamp,
          });
          ack?.({ ok: true });
        } catch {
          ack?.({ ok: false, error: "MESSAGE_SEND_FAILED" });
        }
      }
    );
  });
}
