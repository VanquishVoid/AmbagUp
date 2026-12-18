import { Router } from "express";
import { createClient } from "@supabase/supabase-js";
import { userRepository } from "../repositories/userRepository";
import { signSessionToken } from "../utils/authCrypto";
import { isSupabaseConfigured } from "../lib/supabase";

const router = Router();

async function enabled(url: string, key: string) {
  const response = await fetch(new URL("/auth/v1/settings", url), {
    headers: { apikey: key }, signal: AbortSignal.timeout(6000),
  });
  return response.ok && (await response.json()).external?.google === true;
}

router.get("/providers", async (_req, res) => {
  const { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: key } = process.env;
  res.set("Cache-Control", "private, max-age=60");
  res.json({ google: Boolean(isSupabaseConfigured && url && key && await enabled(url, key).catch(() => false)) });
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

router.post("/google", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  const frontend = process.env.FRONTEND_URL || "http://localhost:3000";
  const unavailable = "Google sign-in isn’t enabled yet. Please use email.";
  if (!isSupabaseConfigured || !url || !key) {
    res.status(503).json({ error: unavailable });
    return;
  }
  try {
    const { code, verifier } = req.body ?? {};
    if (code === undefined) {
      if (!await enabled(url, key)) {
        res.status(503).json({ error: unavailable });
        return;
      }
      const flow = googleFlow(url, key);
      const { data, error } = await flow.auth.signInWithOAuth({
        provider: "google", options: { redirectTo: new URL("/?login=1", frontend).href, skipBrowserRedirect: true },
      });
      if (error || !data.url || !flow.verifier()) throw Error();
      res.json({ url: data.url, verifier: flow.verifier(), origin: new URL(frontend).origin });
      return;
    }
    if (typeof code !== "string" || !code || typeof verifier !== "string" || !/^[a-zA-Z0-9._~-]{43,128}$/.test(verifier)) {
      res.status(400).json({ error: "Restart Google sign-in in this tab." });
      return;
    }
    const { data, error } = await googleFlow(url, key, verifier).auth.exchangeCodeForSession(code);
    const identity = data.user;
    if (error || !identity?.email || !identity.email_confirmed_at || identity.app_metadata.provider !== "google") {
      res.status(401).json({ error: "Google sign-in expired or could not be verified." });
      return;
    }
    const email = identity.email.toLowerCase();
    const id = "google_" + identity.id;
    const existing = await userRepository.findByEmail(email);
    if (existing && (existing.id !== id || existing.provider !== "google")) {
      res.status(409).json({ error: "This email already has an account. Use the original sign-in method." });
      return;
    }
    const account = existing ?? await userRepository.createUser({
      email, provider: "google", passwordHash: null, avatarColor: "#ceff00",
      name: String(identity.user_metadata.full_name || email.split("@")[0]).slice(0, 40),
    }, id);
    const user = { id, email, name: account.name, avatarColor: account.avatarColor, provider: account.provider };
    res.json({ user, token: signSessionToken({ ...user, sub: id }) });
  } catch {
    res.status(503).json({ error: "Google sign-in is unavailable. Please try email." });
  }
});

export default router;
