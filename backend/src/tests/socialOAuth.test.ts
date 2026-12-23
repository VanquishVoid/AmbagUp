import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import express from "express";
import { UserRecord } from "../repositories/userRepository";
import { createAuthRouter } from "../routes/auth";
import {
  createSocialOAuthRouter,
  OAuthProvider,
  SupabaseOAuthIdentity,
} from "../routes/google";
import { hashPassword } from "../utils/authCrypto";

function createInMemoryUserStore(initial: UserRecord[] = []) {
  const byId = new Map<string, UserRecord>();
  const byEmail = new Map<string, UserRecord>();

  for (const u of initial) {
    const copy = { ...u, email: u.email.toLowerCase() };
    byId.set(copy.id, copy);
    byEmail.set(copy.email, copy);
  }

  return {
    all: () => Array.from(byId.values()),
    async findById(id: string) {
      return byId.get(id) ? { ...byId.get(id)! } : null;
    },
    async findByEmail(email: string) {
      const hit = byEmail.get(email.toLowerCase());
      return hit ? { ...hit } : null;
    },
    async createUser(input: Omit<UserRecord, "id" | "createdAt">, id?: string) {
      const rec: UserRecord = {
        ...input,
        id: id || `usr_${byId.size + 1}`,
        email: input.email.toLowerCase(),
        avatarUrl: input.avatarUrl ?? null,
        createdAt: new Date().toISOString(),
      };
      byId.set(rec.id, rec);
      byEmail.set(rec.email, rec);
      return { ...rec };
    },
    async syncAvatarUrlIfMissing(id: string, avatarUrl: string) {
      const u = byId.get(id);
      if (u && !u.avatarUrl) {
        u.avatarUrl = avatarUrl;
      }
    },
  };
}

describe("Social OAuth (Google & Discord) Integration & Security", () => {
  const VALID_VERIFIER = "v".repeat(64);
  let server: http.Server;
  let baseUrl = "";
  let enabledProviders: Record<OAuthProvider, boolean>;
  let nextIdentity: SupabaseOAuthIdentity | null;
  let userStore: ReturnType<typeof createInMemoryUserStore>;

  async function bootServer() {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    enabledProviders = { google: true, discord: true };
    nextIdentity = null;
    userStore = createInMemoryUserStore([
      {
        id: "usr_local_existing",
        email: "localuser@ambagup.dev",
        name: "Local Account",
        avatarColor: "#38bdf8",
        avatarUrl: null,
        provider: "local",
        passwordHash: hashPassword("StrongPass123"),
        createdAt: "2026-12-01T00:00:00Z",
      },
      {
        id: "google_supa-uid-shared",
        email: "linked@ambagup.dev",
        name: "Linked Google User",
        avatarColor: "#ceff00",
        avatarUrl: null,
        provider: "google",
        passwordHash: null,
        createdAt: "2026-12-01T00:00:00Z",
      },
    ]);

    const app = express();
    app.use(express.json());
    app.use(
      "/api/auth",
      createSocialOAuthRouter({
        isConfigured: () => true,
        getProvidersStatus: async () => ({ ...enabledProviders }),
        startPkce: async (provider, redirectTo) => ({
          url: `https://vpbhypymupgqxvpkvtao.supabase.co/auth/v1/authorize?provider=${provider}&redirect_to=${encodeURIComponent(redirectTo)}`,
          verifier: VALID_VERIFIER,
        }),
        exchangeCode: async (code) => {
          if (code === "invalid_code") return null;
          return nextIdentity;
        },
        users: userStore,
      })
    );
    app.use("/api/auth", createAuthRouter());

    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Bind failed");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  }

  before(async () => {
    process.env.FRONTEND_URL = "http://localhost:3000";
    process.env.ALLOWED_ORIGINS = "http://localhost:3000,https://app.ambagup.workers.dev";
    await bootServer();
  });

  beforeEach(async () => {
    await bootServer();
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("1. GET /api/auth/providers dynamically reports Google and Discord status", async () => {
    enabledProviders = { google: true, discord: true };
    const res = await fetch(`${baseUrl}/api/auth/providers`);
    const body = (await res.json()) as any;
    assert.equal(res.status, 200);
    assert.deepEqual(body, { google: true, discord: true });
  });

  it("2. Starting Google & Discord OAuth returns Supabase PKCE authorize URL for allowlisted origins", async () => {
    for (const provider of ["google", "discord"] as const) {
      const res = await fetch(`${baseUrl}/api/auth/oauth/${provider}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ redirectOrigin: "https://app.ambagup.workers.dev" }),
      });
      const body = (await res.json()) as any;
      assert.equal(res.status, 200);
      assert.equal(body.provider, provider);
      assert.equal(body.origin, "https://app.ambagup.workers.dev");
      assert.equal(body.verifier, VALID_VERIFIER);
      assert.ok(body.url.includes(`provider=${provider}`));
      assert.ok(body.url.includes(encodeURIComponent("https://app.ambagup.workers.dev/?login=1")));
    }
  });

  it("3. Rejects unauthorized redirect destinations and unsupported providers", async () => {
    const res = await fetch(`${baseUrl}/api/auth/oauth/discord`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ redirectOrigin: "https://evil.example.com" }),
    });
    const body = (await res.json()) as any;
    assert.equal(res.status, 400);
    assert.equal(body.code, "INVALID_REDIRECT_ORIGIN");

    const unsupported = await fetch(`${baseUrl}/api/auth/oauth/facebook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ redirectOrigin: "http://localhost:3000" }),
    });
    assert.equal(unsupported.status, 400);
  });

  it("4. First-time & returning Google user creates profile once without overwriting existing profile", async () => {
    nextIdentity = {
      id: "g-uid-001",
      email: "maria@gmail.example.com",
      email_confirmed_at: "2026-12-20T12:00:00Z",
      app_metadata: { provider: "google", providers: ["google"] },
      user_metadata: {
        full_name: "Maria Santos",
        picture: "https://lh3.googleusercontent.com/a/maria-pic",
      },
    };

    const first = await fetch(`${baseUrl}/api/auth/oauth/google`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "g_auth_code_1", verifier: VALID_VERIFIER }),
    });
    const firstBody = (await first.json()) as any;
    assert.equal(first.status, 200);
    assert.ok(firstBody.token);
    assert.equal(firstBody.user.id, "google_g-uid-001");
    assert.equal(firstBody.user.name, "Maria Santos");
    assert.equal(firstBody.user.provider, "google");
    assert.equal(firstBody.user.avatarUrl, "https://lh3.googleusercontent.com/a/maria-pic");

    // Returning login with a changed display name must NOT duplicate or overwrite profile
    nextIdentity = {
      ...nextIdentity,
      user_metadata: { full_name: "Maria Updated Name" },
    };
    const returning = await fetch(`${baseUrl}/api/auth/oauth/google`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "g_auth_code_2", verifier: VALID_VERIFIER }),
    });
    const retBody = (await returning.json()) as any;
    assert.equal(returning.status, 200);
    assert.equal(retBody.user.id, "google_g-uid-001");
    assert.equal(retBody.user.name, "Maria Santos");
    assert.equal(userStore.all().filter((u) => u.id === "google_g-uid-001").length, 1);
  });

  it("5. First-time & returning Discord user syncs global_name & avatar and handles missing email safely", async () => {
    nextIdentity = {
      id: "disc-uid-777",
      email: null, // Missing email scenario
      email_confirmed_at: null,
      app_metadata: { provider: "discord", providers: ["discord"] },
      user_metadata: {
        custom_claims: { global_name: "KuyaMarnol" },
        avatar_url: "https://cdn.discordapp.com/avatars/777/hash.png",
      },
    };

    const first = await fetch(`${baseUrl}/api/auth/oauth/discord`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "dc_code_1", verifier: VALID_VERIFIER }),
    });
    const body = (await first.json()) as any;
    assert.equal(first.status, 200);
    assert.equal(body.user.id, "discord_disc-uid-777");
    assert.equal(body.user.name, "KuyaMarnol");
    assert.equal(body.user.provider, "discord");
    assert.equal(body.user.avatarUrl, "https://cdn.discordapp.com/avatars/777/hash.png");
    assert.ok(body.user.email.endsWith("@oauth.ambagup.invalid"));

    // Returning Discord login with no email finds exact same profile by ID
    const second = await fetch(`${baseUrl}/api/auth/oauth/discord`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "dc_code_2", verifier: VALID_VERIFIER }),
    });
    const body2 = (await second.json()) as any;
    assert.equal(second.status, 200);
    assert.equal(body2.user.id, "discord_disc-uid-777");
    assert.equal(userStore.all().filter((u) => u.id === "discord_disc-uid-777").length, 1);
  });

  it("6. Security: blocks silent account linking based only on matching email (409), allows Supabase-linked same UUID", async () => {
    // Attempt Discord login with email belonging to an unlinked local password account
    nextIdentity = {
      id: "disc-new-uid-999",
      email: "localuser@ambagup.dev",
      email_confirmed_at: "2026-12-20T12:00:00Z",
      app_metadata: { provider: "discord", providers: ["discord"] },
      user_metadata: { full_name: "Attacker Or Unlinked" },
    };
    const blocked = await fetch(`${baseUrl}/api/auth/oauth/discord`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "dc_code_conflict", verifier: VALID_VERIFIER }),
    });
    const blockedBody = (await blocked.json()) as any;
    assert.equal(blocked.status, 409);
    assert.equal(blockedBody.code, "ACCOUNT_EXISTS_DIFFERENT_PROVIDER");

    // Supabase-verified linked identity sharing exact same Supabase Auth UUID succeeds
    nextIdentity = {
      id: "supa-uid-shared",
      email: "linked@ambagup.dev",
      email_confirmed_at: "2026-12-20T12:00:00Z",
      app_metadata: { provider: "google", providers: ["google", "discord"] },
      identities: [{ provider: "google" }, { provider: "discord" }],
      user_metadata: { avatar_url: "https://cdn.discordapp.com/avatars/shared/pic.png" },
    };
    const linkedRes = await fetch(`${baseUrl}/api/auth/oauth/discord`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "dc_code_linked", verifier: VALID_VERIFIER }),
    });
    const linkedBody = (await linkedRes.json()) as any;
    assert.equal(linkedRes.status, 200);
    assert.equal(linkedBody.user.id, "google_supa-uid-shared");
    assert.equal(linkedBody.user.name, "Linked Google User"); // existing name preserved
    assert.equal(linkedBody.user.avatarUrl, "https://cdn.discordapp.com/avatars/shared/pic.png"); // missing avatar synced
  });

  it("7. Authorization failure / invalid verifier / disabled provider return safe errors without leaking secrets", async () => {
    const badVerifier = await fetch(`${baseUrl}/api/auth/oauth/discord`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "abc", verifier: "too-short" }),
    });
    assert.equal(badVerifier.status, 400);

    const failedExchange = await fetch(`${baseUrl}/api/auth/oauth/discord`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "invalid_code", verifier: VALID_VERIFIER }),
    });
    assert.equal(failedExchange.status, 401);

    enabledProviders.discord = false;
    const disabledRes = await fetch(`${baseUrl}/api/auth/oauth/discord`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ redirectOrigin: "http://localhost:3000" }),
    });
    assert.equal(disabledRes.status, 503);
  });

  it("8. Existing Google OAuth & logout continue working cleanly", async () => {
    nextIdentity = {
      id: "supa-uid-shared",
      email: "linked@ambagup.dev",
      email_confirmed_at: "2026-12-20T12:00:00Z",
      app_metadata: { provider: "google", providers: ["google"] },
      user_metadata: { full_name: "Linked Google User" },
    };
    const googleRes = await fetch(`${baseUrl}/api/auth/google`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "google_code_1", verifier: VALID_VERIFIER }),
    });
    const googleBody = (await googleRes.json()) as any;
    assert.equal(googleRes.status, 200);
    assert.ok(googleBody.token);
    assert.equal(googleBody.user.id, "google_supa-uid-shared");

    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, { method: "POST" });
    assert.equal(logoutRes.status, 200);
  });
});
