import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import express from "express";
import type { Server, Socket } from "socket.io";
import { attachAuthenticatedSocketHandlers } from "../lib/socketAuth";
import { createRateLimiter } from "../middleware/auth";
import { createAuthRouter } from "../routes/auth";
import {
  generateResetCode,
  resolveAuthSecret,
  signSessionToken,
  verifySessionToken,
} from "../utils/authCrypto";

function createFakeIo() {
  const middlewares: Array<(socket: Socket, next: (err?: Error) => void) => void | Promise<void>> = [];
  let connectionHandler: ((socket: Socket) => void) | null = null;
  const emitted: Array<{ room: string; event: string; payload: unknown }> = [];

  const io = {
    use(fn: (socket: Socket, next: (err?: Error) => void) => void | Promise<void>) {
      middlewares.push(fn);
    },
    on(event: string, fn: (socket: Socket) => void) {
      if (event === "connection") connectionHandler = fn;
    },
    to(room: string) {
      return {
        emit(event: string, payload: unknown) {
          emitted.push({ room, event, payload });
        },
      };
    },
  } as unknown as Server;

  async function connectSocket(handshake: { auth?: Record<string, unknown>; headers?: Record<string, unknown> }) {
    const joinedRooms: string[] = [];
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    let disconnected = false;
    const socket = {
      handshake,
      data: {} as Record<string, unknown>,
      async join(room: string) {
        joinedRooms.push(room);
      },
      on(event: string, fn: (...args: unknown[]) => unknown) {
        handlers.set(event, fn);
      },
      disconnect() {
        disconnected = true;
      },
    } as unknown as Socket;

    for (const mw of middlewares) {
      let err: Error | undefined;
      await mw(socket, (e?: Error) => {
        err = e;
      });
      if (err) {
        return { accepted: false as const, error: err, joinedRooms, handlers, disconnected };
      }
    }
    connectionHandler?.(socket);
    return { accepted: true as const, socket, joinedRooms, handlers, disconnected };
  }

  return { io, emitted, connectSocket };
}

describe("Security Hardening (SEC-01, SEC-02, SEC-03, BUG-06)", () => {
  describe("SEC-01: Authenticated Socket.io & Room Isolation", () => {
    it("rejects unauthenticated and forged Socket.io handshakes", async () => {
      const { io, connectSocket } = createFakeIo();
      attachAuthenticatedSocketHandlers(io, {
        findUserById: async () => ({ id: "usr_1", email: "a@b.com", name: "Alice" }),
        checkRoomAccess: async () => ({ allowed: true, role: "member" }),
      });

      const noToken = await connectSocket({ auth: {}, headers: {} });
      assert.equal(noToken.accepted, false);
      assert.equal(noToken.error.message, "UNAUTHORIZED");

      const badToken = await connectSocket({ auth: { token: "forged.jwt.token" }, headers: {} });
      assert.equal(badToken.accepted, false);
      assert.equal(badToken.error.message, "UNAUTHORIZED");
    });

    it("enforces room membership on join_room and prevents sender spoofing on send_message", async () => {
      const { io, emitted, connectSocket } = createFakeIo();
      attachAuthenticatedSocketHandlers(io, {
        findUserById: async (id) =>
          id === "usr_alice" ? { id: "usr_alice", email: "alice@ambagup.dev", name: "Alice" } : null,
        checkRoomAccess: async (userId, roomId) =>
          userId === "usr_alice" && roomId === "room_allowed"
            ? { allowed: true, role: "member" }
            : { allowed: false, reason: "forbidden" },
      });

      const token = signSessionToken({
        sub: "usr_alice",
        email: "alice@ambagup.dev",
        name: "Alice",
        avatarColor: "#ceff00",
        provider: "local",
      });

      const conn = await connectSocket({ auth: { token }, headers: {} });
      assert.equal(conn.accepted, true);

      // Unauthorized room join is denied
      let joinResult: { ok: boolean; error?: string } | undefined;
      await conn.handlers.get("join_room")?.("room_secret", (res: { ok: boolean; error?: string }) => {
        joinResult = res;
      });
      assert.deepEqual(joinResult, { ok: false, error: "FORBIDDEN_ROOM_ACCESS" });
      assert.deepEqual(conn.joinedRooms, []);

      // Authorized room join succeeds
      await conn.handlers.get("join_room")?.("room_allowed", (res: { ok: boolean; error?: string }) => {
        joinResult = res;
      });
      assert.deepEqual(joinResult, { ok: true });
      assert.deepEqual(conn.joinedRooms, ["room_allowed"]);

      // Sending to unauthorized room is denied
      let sendRes: { ok: boolean; error?: string } | undefined;
      await conn.handlers.get("send_message")?.(
        { roomId: "room_secret", sender: "SpoofedAdmin", text: "Hello" },
        (res: { ok: boolean; error?: string }) => {
          sendRes = res;
        }
      );
      assert.deepEqual(sendRes, { ok: false, error: "FORBIDDEN_ROOM_ACCESS" });
      assert.equal(emitted.length, 0);

      // Sending to authorized room ignores spoofed sender and uses verified session identity
      await conn.handlers.get("send_message")?.(
        { roomId: "room_allowed", sender: "SpoofedAdmin", text: "Paid lunch!" },
        (res: { ok: boolean; error?: string }) => {
          sendRes = res;
        }
      );
      assert.deepEqual(sendRes, { ok: true });
      assert.equal(emitted.length, 1);
      assert.equal(emitted[0].room, "room_allowed");
      assert.equal((emitted[0].payload as Record<string, unknown>).sender, "Alice");
      assert.equal((emitted[0].payload as Record<string, unknown>).senderId, "usr_alice");
    });
  });

  describe("SEC-02: Auth Rate Limiting on Login, Register & Change Password", () => {
    let server: http.Server;
    let baseUrl = "";

    before(async () => {
      const app = express();
      app.use(express.json());
      app.use(
        "/api/auth",
        createAuthRouter({
          loginRateLimiter: createRateLimiter({
            windowMs: 60_000,
            maxRequests: 2,
            code: "RATE_LIMIT_EXCEEDED",
            message: "Too many login attempts.",
          }),
          registerRateLimiter: createRateLimiter({
            windowMs: 60_000,
            maxRequests: 2,
            code: "RATE_LIMIT_EXCEEDED",
            message: "Too many registration attempts.",
          }),
          changePasswordRateLimiter: createRateLimiter({
            windowMs: 60_000,
            maxRequests: 2,
            code: "RATE_LIMIT_EXCEEDED",
            message: "Too many password change attempts.",
          }),
        })
      );
      server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("Bind failed");
      baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    after(async () => {
      if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it("rate-limits /login, /register, and /change-password with 429 and Retry-After", async () => {
      for (const path of ["/api/auth/login", "/api/auth/register", "/api/auth/change-password"]) {
        for (let i = 0; i < 2; i++) {
          const r = await fetch(`${baseUrl}${path}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
          });
          assert.notEqual(r.status, 429);
        }
        const blocked = await fetch(`${baseUrl}${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        assert.equal(blocked.status, 429);
        assert.ok(blocked.headers.get("retry-after"));
      }
    });
  });

  describe("SEC-03 & BUG-06: Production AUTH_SECRET Fail-Closed & OTP Range", () => {
    it("fails closed in production when AUTH_SECRET is missing or weak, and works when strong", () => {
      const prevNodeEnv = process.env.NODE_ENV;
      const prevSecret = process.env.AUTH_SECRET;
      try {
        process.env.NODE_ENV = "production";
        delete process.env.AUTH_SECRET;
        assert.throws(() => resolveAuthSecret(), /AUTH_SECRET/);

        process.env.AUTH_SECRET = "ambagup-dev-secret-change-in-production";
        assert.throws(() => resolveAuthSecret(), /AUTH_SECRET/);

        process.env.AUTH_SECRET = "short";
        assert.throws(() => resolveAuthSecret(), /AUTH_SECRET/);
        assert.equal(verifySessionToken("a.b.c"), null);

        process.env.AUTH_SECRET = "a-strong-production-secret-32-bytes";
        const tok = signSessionToken({
          sub: "usr_prod",
          email: "prod@ambagup.dev",
          name: "Prod",
          avatarColor: "#ceff00",
          provider: "local",
        });
        const decoded = verifySessionToken(tok);
        assert.equal(decoded?.sub, "usr_prod");
      } finally {
        if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevNodeEnv;
        if (prevSecret === undefined) delete process.env.AUTH_SECRET;
        else process.env.AUTH_SECRET = prevSecret;
      }
    });

    it("generateResetCode produces valid 6-digit numeric strings", () => {
      for (let i = 0; i < 50; i++) {
        const code = generateResetCode();
        assert.match(code, /^\d{6}$/);
        const n = Number(code);
        assert.ok(n >= 100000 && n <= 999999);
      }
    });
  });
});
