import { Request, Response, Router } from "express";
import { createClient } from "@supabase/supabase-js";
import { userRepository } from "../repositories/userRepository";
import { signSessionToken } from "../utils/authCrypto";
import { isSupabaseConfigured } from "../lib/supabase";

const router = Router();

type OAuthProvider = "google" | "discord" | "facebook";
const SUPPORTED_PROVIDERS: readonly OAuthProvider[] = ["google", "discord", "facebook"];
const PROVIDER_META: Record<OAuthProvider, { label: string; color: string }> = {
  google: { label: "Google", color: "#ceff00" },
  discord: { label: "Discord", color: "#5865f2" },
  facebook: { label: "Facebook", color: "#1877f2" },
};

async function getEnabledProviders(url: string, key: string): Promise<Record<OAuthProvider, boolean>> {
  const response = await fetch(new URL("/auth/v1/settings", url), {
    headers: { apikey: key },
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) return { google: false, discord: false, facebook: false };
  const ext = ((await response.json()) as { external?: Record<string, boolean> }).external ?? {};
  return {
    google: ext.google === true,
    discord: ext.discord === true,
    facebook: ext.facebook === true,
  };
}

router.get("/providers", async (_req, res) => {
  const { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: key } = process.env;
  res.set("Cache-Control", "private, max-age=60");
  if (!isSupabaseConfigured || !url || !key) {
    res.json({ google: false, discord: false, facebook: false });
    return;
  }
  const providers = await getEnabledProviders(url, key).catch(() => ({
    google: false,
    discord: false,
    facebook: false,
  }));
  res.json(providers);
});

// Each browser keeps its own PKCE verifier. Never sign in the shared admin client.
export function googleFlow(url: string, key: string, verifier = "") {
  const store = new Map<string, string>();
  const verifierKey = "ambagup-code-verifier";
  if (verifier) store.set(verifierKey, JSON.stringify(verifier));
  const client = createClient(url, key, {
    auth: {
      flowType: "pkce", storageKey: "ambagup", autoRefreshToken: false,
      detectSessionInUrl: false, persistSession: true,
      storage: {
        getItem: name => store.get(name) ?? null,
        setItem: (name, value) => { store.set(name, value); },
        removeItem: name => { store.delete(name); },
      },
    },
  });
  return { auth: client.auth, verifier: (): string | undefined => {
    const value = store.get(verifierKey);
    return value ? JSON.parse(value) : undefined;
  } };
}

async function handleOAuthProvider(provider: OAuthProvider, req: Request, res: Response) {
  res.set("Cache-Control", "no-store");
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  const frontend = process.env.FRONTEND_URL || "http://localhost:3000";
  const meta = PROVIDER_META[provider];
  const unavailable = `${meta.label} sign-in isn’t enabled yet. Please use email or another provider.`;
  if (!isSupabaseConfigured || !url || !key) {
    res.status(503).json({ error: unavailable });
    return;
  }
  try {
    const { code, verifier } = req.body ?? {};
    if (code === undefined) {
      const enabledMap = await getEnabledProviders(url, key);
      if (!enabledMap[provider]) {
        res.status(503).json({ error: unavailable });
        return;
      }
      const flow = googleFlow(url, key);
      const { data, error } = await flow.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo: new URL("/?login=1", frontend).href,
          skipBrowserRedirect: true,
        },
      });
      if (error || !data.url || !flow.verifier()) throw Error();
      res.json({ url: data.url, verifier: flow.verifier(), origin: new URL(frontend).origin, provider });
      return;
    }
    if (typeof code !== "string" || !code || typeof verifier !== "string" || !/^[a-zA-Z0-9._~-]{43,128}$/.test(verifier)) {
      res.status(400).json({ error: `Restart ${meta.label} sign-in in this tab.` });
      return;
    }
    const { data, error } = await googleFlow(url, key, verifier).auth.exchangeCodeForSession(code);
    const identity = data.user;
    const providerMatches =
      identity?.app_metadata?.provider === provider ||
      (Array.isArray(identity?.app_metadata?.providers) && identity.app_metadata.providers.includes(provider));
    if (error || !identity?.email || !identity.email_confirmed_at || !providerMatches) {
      res.status(401).json({ error: `${meta.label} sign-in expired or could not be verified.` });
      return;
    }
    const email = identity.email.toLowerCase();
    const id = `${provider}_${identity.id}`;
    const existing = await userRepository.findByEmail(email);
    const displayName = String(
      identity.user_metadata?.full_name ||
      identity.user_metadata?.custom_claims?.global_name ||
      identity.user_metadata?.name ||
      email.split("@")[0]
    ).slice(0, 40);
    const account = existing ?? await userRepository.createUser({
      email,
      provider,
      passwordHash: null,
      avatarColor: meta.color,
      name: displayName,
    }, id);
    const user = { id: account.id, email: account.email, name: account.name, avatarColor: account.avatarColor, provider: account.provider };
    res.json({ user, token: signSessionToken({ ...user, sub: account.id }) });
  } catch {
    res.status(503).json({ error: `${meta.label} sign-in is unavailable. Please try email.` });
  }
}

router.post("/google", (req, res) => {
  void handleOAuthProvider("google", req, res);
});

router.post("/oauth/:provider", (req, res) => {
  const provider = String(req.params.provider || "").toLowerCase() as OAuthProvider;
  if (!SUPPORTED_PROVIDERS.includes(provider)) {
    res.status(400).json({ error: "Unsupported OAuth provider." });
    return;
  }
  void handleOAuthProvider(provider, req, res);
});

export default router;
