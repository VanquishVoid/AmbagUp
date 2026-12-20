import { NextFunction, Request, Response } from "express";
import { supabaseAdmin } from "../lib/supabase";
import { UserRecord, userRepository } from "../repositories/userRepository";
import { verifySessionToken } from "../utils/authCrypto";

export interface AuthenticatedRequest extends Request {
  authUser?: UserRecord;
}

export type RoomRole = "owner" | "treasurer" | "member";

export interface RoomAccessCheckResult {
  allowed: boolean;
  role?: RoomRole;
  reason?: "not_found" | "forbidden" | "db_unavailable";
}

export type RoomAccessChecker = (
  userId: string,
  roomId: string
) => Promise<RoomAccessCheckResult>;

export function sendApiError(
  res: Response,
  status: number,
  code: string,
  message: string,
  options?: { canRetry?: boolean; canUseManualEntry?: boolean }
) {
  res.status(status).json({
    success: false,
    error: {
      code,
      message,
      ...(options?.canRetry !== undefined ? { canRetry: options.canRetry } : {}),
      ...(options?.canUseManualEntry !== undefined
        ? { canUseManualEntry: options.canUseManualEntry }
        : {}),
    },
  });
}

/**
 * Verifies the Bearer session token using the existing authCrypto + userRepository flow.
 */
export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  res.set("Cache-Control", "private, no-store");

  try {
    const header = req.get("Authorization");
    if (!header || !header.startsWith("Bearer ")) {
      sendApiError(res, 401, "UNAUTHORIZED", "Authentication required. Please sign in.");
      return;
    }

    const session = verifySessionToken(header.slice(7));
    if (!session) {
      sendApiError(res, 401, "UNAUTHORIZED", "Invalid or expired session token. Please sign in again.");
      return;
    }

    const user = await userRepository.findByEmail(session.email);
    if (!user || user.id !== session.sub) {
      sendApiError(res, 401, "UNAUTHORIZED", "Account session could not be verified. Please sign in again.");
      return;
    }

    req.authUser = user;
    next();
  } catch {
    sendApiError(res, 503, "AUTH_UNAVAILABLE", "Authentication service is temporarily unavailable.");
  }
}

/**
 * Verifies that an authenticated user is a member or creator of the target group room.
 */
export const verifyRoomAccess: RoomAccessChecker = async (
  userId: string,
  roomId: string
): Promise<RoomAccessCheckResult> => {
  const db = supabaseAdmin;
  if (!db) {
    return { allowed: false, reason: "db_unavailable" };
  }

  const [membershipRes, roomRes] = await Promise.all([
    db
      .from("room_members")
      .select("room_id, role")
      .eq("room_id", roomId)
      .eq("user_id", userId)
      .maybeSingle<{ room_id: string; role: RoomRole }>(),
    db
      .from("rooms")
      .select("id, created_by")
      .eq("id", roomId)
      .maybeSingle<{ id: string; created_by: string | null }>(),
  ]);

  if (membershipRes.error || roomRes.error) {
    return { allowed: false, reason: "db_unavailable" };
  }

  if (!roomRes.data) {
    return { allowed: false, reason: "not_found" };
  }

  if (roomRes.data.created_by === userId) {
    return { allowed: true, role: "owner" };
  }

  if (membershipRes.data) {
    return { allowed: true, role: membershipRes.data.role || "member" };
  }

  return { allowed: false, reason: "forbidden" };
};

/**
 * In-memory sliding-window rate limiter keyed by authenticated user ID (or IP fallback).
 */
export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  code?: string;
  message?: string;
}) {
  const buckets = new Map<string, number[]>();

  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const key = req.authUser?.id || req.ip || "anonymous";
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const timestamps = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);

    if (timestamps.length >= options.maxRequests) {
      const oldest = timestamps[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.set("Retry-After", String(retryAfterSeconds));
      sendApiError(
        res,
        429,
        options.code || "RATE_LIMIT_EXCEEDED",
        options.message || "Too many receipt scan requests. Please wait a moment and try again.",
        { canRetry: true, canUseManualEntry: true }
      );
      return;
    }

    timestamps.push(now);
    buckets.set(key, timestamps);

    // Opportunistic cleanup to avoid unbounded memory growth
    if (buckets.size > 1000) {
      for (const [k, list] of buckets.entries()) {
        if (list.every((ts) => ts <= cutoff)) buckets.delete(k);
      }
    }

    next();
  };
}
