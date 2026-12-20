import { Request, Response, Router } from "express";
import { createClient } from "@supabase/supabase-js";
import { AuthProvider, UserRecord, userRepository } from "../repositories/userRepository";
import { signSessionToken } from "../utils/authCrypto";
import { isSupabaseConfigured } from "../lib/supabase";
import { resolveAllowedRedirectOrigin, RecoveryError } from "../services/passwordRecoveryService";

export type OAuthProvider = "google" | "discord" | "facebook";
export const SUPPORTED_OAUTH_PROVIDERS: readonly OAuthProvider[] = ["google", "discord", "facebook"];

const PROVIDER_META: Record<OAuthProvider, { label: string; color: string; scopes?: string }> = {
  google: { label: "Google", color: "#ceff00" },
  discord: { label: "Discord", color: "#5865f2", scopes: "identify email" },
  facebook: { label: "Facebook", color: "#1877f2", scopes: "email public_profile" },
};

const PROVIDER_LABELS: Record<AuthProvider, string> = {
  local: "Email & Password",
  google: "Google",
  discord: "Discord",
  facebook: "Facebook",
};

export interface SupabaseOAuthIdentity {
  id: string;
  email?: string | null;
  email_confirmed_at?: string | null;
  app_metadata?: {
    provider?: string;
    providers?: string[];
  };
  user_metadata?: {
    full_name?: string;
    name?: string;
    preferred_username?: string;
    user_name?: string;
    avatar_url?: string;
    picture?: string;
    custom_claims?: { global_name?: string };
  };
  identities?: Array<{ provider?: string; id?: string }>;
}

export interface SocialOAuthDeps {
  isConfigured?: () => boolean;
  getProvidersStatus?: () => Promise<Record<OAuthProvider, boolean>>;
  startPkce?: (
    provider: OAuthProvider,
    redirectTo: string
  ) => Promise<{ url: string; verifier: string }>;
  exchangeCode?: (
    code: string,
    verifier: string
  ) => Promise<SupabaseOAuthIdentity | null>;
  users?: Pick<
    typeof userRepository,
    "findById" | "findByEmail" | "createUser" | "syncAvatarUrlIfMissing"
  >;
}

function sanitizeAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

function resolveDisplayName(identity: SupabaseOAuthIdentity, provider: OAuthProvider, fallbackEmail?: string | null): string {
  const meta = identity.user_metadata;
  const candidate =
    meta?.full_name ||
    meta?.custom_claims?.global_name ||
    meta?.name ||
    meta?.preferred_username ||
    meta?.user_name ||
    (fallbackEmail ? fallbackEmail.split("@")[0] : "") ||
    `${PROVIDER_META[provider].label} User`;
  return String(candidate).trim().slice(0, 40) || `${PROVIDER_META[provider].label} User`;
}

function hasVerifiedProviderIdentity(identity: SupabaseOAuthIdentity, provider: OAuthProvider): boolean {
  if (identity.app_metadata?.provider === provider) return true;
  if (Array.isArray(identity.app_metadata?.providers) && identity.app_metadata.providers.includes(provider)) {
    return true;
  }
  if (Array.isArray(identity.identities) && identity.identities.some((i) => i.provider === provider)) {
    return true;
  }
  return false;
}

async function fetchSupabaseEnabledProviders(url: string, key: string): Promise<Record<OAuthProvider, boolean>> {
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

// Each browser keeps its own PKCE verifier. Never sign in the shared admin client.
export function googleFlow(url: string, key: string, verifier = "") {
  const store = new Map<string, string>();
  const verifierKey = "ambagup-code-verifier";
  if (verifier) store.set(verifierKey, JSON.stringify(verifier));
  const client = createClient(url, key, {
    auth: {
      flowType: "pkce",
      storageKey: "ambagup",
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: true,
      storage: {
        getItem: (name) => store.get(name) ?? null,
        setItem: (name, value) => {
          store.set(name, value);
        },
        removeItem: (name) => {
          store.delete(name);
        },
      },
    },
  });
  return {
    auth: client.auth,
    verifier: (): string | undefined => {
      const value = store.get(verifierKey);
      return value ? JSON.parse(value) : undefined;
    },
  };
}

export function createSocialOAuthRouter(deps: SocialOAuthDeps = {}): Router {
  const router = Router();
  const users = deps.users ?? userRepository;

  const checkConfigured = () => {
    if (deps.isConfigured) return deps.isConfigured();
    return Boolean(isSupabaseConfigured && process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY);
  };

  const getProvidersStatus = async (): Promise<Record<OAuthProvider, boolean>> => {
    if (deps.getProvidersStatus) return deps.getProvidersStatus();
    const { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: key } = process.env;
    if (!isSupabaseConfigured || !url || !key) {
      return { google: false, discord: false, facebook: false };
    }
    return fetchSupabaseEnabledProviders(url, key).catch(() => ({
      google: false,
      discord: false,
      facebook: false,
    }));
  };

  const startPkce = async (provider: OAuthProvider, redirectTo: string) => {
    if (deps.startPkce) return deps.startPkce(provider, redirectTo);
    const url = process.env.SUPABASE_URL!;
    const key = process.env.SUPABASE_PUBLISHABLE_KEY!;
    const flow = googleFlow(url, key);
    const scopes = PROVIDER_META[provider].scopes;
    const { data, error } = await flow.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo,
        skipBrowserRedirect: true,
        ...(scopes ? { scopes } : {}),
      },
    });
    const verifier = flow.verifier();
    if (error || !data.url || !verifier) {
      throw new Error("Could not initialize OAuth flow.");
    }
    return { url: data.url, verifier };
  };

  const exchangeCode = async (code: string, verifier: string): Promise<SupabaseOAuthIdentity | null> => {
    if (deps.exchangeCode) return deps.exchangeCode(code, verifier);
    const url = process.env.SUPABASE_URL!;
    const key = process.env.SUPABASE_PUBLISHABLE_KEY!;
    const { data, error } = await googleFlow(url, key, verifier).auth.exchangeCodeForSession(code);
    if (error || !data.user) return null;
    return data.user as unknown as SupabaseOAuthIdentity;
  };

  router.get("/providers", async (_req, res) => {
    res.set("Cache-Control", "private, max-age=60");
    if (!checkConfigured()) {
      res.json({ google: false, discord: false, facebook: false });
      return;
    }
    res.json(await getProvidersStatus());
  });

  async function handleOAuthProvider(provider: OAuthProvider, req: Request, res: Response) {
    res.set("Cache-Control", "no-store");
    const meta = PROVIDER_META[provider];
    const unavailable = `${meta.label} sign-in isn’t enabled yet. Please use email or another provider.`;

    if (!checkConfigured()) {
      res.status(503).json({ error: unavailable, code: "PROVIDER_UNAVAILABLE" });
      return;
    }

    try {
      const { code, verifier, redirectOrigin } = req.body ?? {};

      // Step 1: Begin PKCE OAuth authorization
      if (code === undefined) {
        const enabledMap = await getProvidersStatus();
        if (!enabledMap[provider]) {
          res.status(503).json({ error: unavailable, code: "PROVIDER_NOT_ENABLED" });
          return;
        }

        let targetOrigin: string;
        try {
          targetOrigin = resolveAllowedRedirectOrigin(
            typeof redirectOrigin === "string" ? redirectOrigin : undefined
          );
        } catch (err) {
          if (err instanceof RecoveryError) {
            res.status(err.status).json({ error: err.message, code: err.code });
            return;
          }
          res.status(400).json({ error: "Redirect destination is not allowed.", code: "INVALID_REDIRECT_ORIGIN" });
          return;
        }

        const redirectTo = new URL("/?login=1", targetOrigin).href;
        const pkce = await startPkce(provider, redirectTo);
        res.json({ url: pkce.url, verifier: pkce.verifier, origin: targetOrigin, provider });
        return;
      }

      // Step 2: Validate and exchange PKCE authorization code
      if (
        typeof code !== "string" ||
        !code.trim() ||
        typeof verifier !== "string" ||
        !/^[a-zA-Z0-9._~-]{43,128}$/.test(verifier)
      ) {
        res.status(400).json({ error: `Restart ${meta.label} sign-in in this tab.`, code: "INVALID_OAUTH_STATE" });
        return;
      }

      const identity = await exchangeCode(code.trim(), verifier);
      if (!identity?.id || !hasVerifiedProviderIdentity(identity, provider)) {
        res.status(401).json({ error: `${meta.label} sign-in expired or could not be verified.`, code: "OAUTH_VERIFICATION_FAILED" });
        return;
      }

      // Require confirmed email when an email address is returned by Google
      const rawEmail = typeof identity.email === "string" && identity.email.trim() ? identity.email.trim().toLowerCase() : null;
      if (provider === "google" && (!rawEmail || !identity.email_confirmed_at)) {
        res.status(401).json({ error: "Google sign-in expired or could not be verified.", code: "OAUTH_VERIFICATION_FAILED" });
        return;
      }

      const providerUserId = `${provider}_${identity.id}`;
      const avatarUrl = sanitizeAvatarUrl(identity.user_metadata?.avatar_url || identity.user_metadata?.picture);

      // 1) Look up exact provider identity first (returning user, even if email missing or changed)
      let account: UserRecord | null = await users.findById(providerUserId);

      // 2) If not found by this provider ID, check if Supabase Auth explicitly linked this provider
      //    to an existing Supabase Auth identity with the SAME Supabase auth user UUID (`identity.id`).
      if (!account) {
        const linkedProviders = new Set<string>([
          ...(Array.isArray(identity.app_metadata?.providers) ? identity.app_metadata.providers : []),
          ...(Array.isArray(identity.identities) ? identity.identities.map((i) => i.provider || "") : []),
        ]);
        for (const other of SUPPORTED_OAUTH_PROVIDERS) {
          if (other !== provider && linkedProviders.has(other)) {
            const linkedAccount = await users.findById(`${other}_${identity.id}`);
            if (linkedAccount) {
              account = linkedAccount;
              break;
            }
          }
        }
      }

      // 3) Safe duplicate/account-linking check: NEVER silently link an account solely by matching email
      if (!account && rawEmail) {
        const existingByEmail = await users.findByEmail(rawEmail);
        if (existingByEmail) {
          const originalLabel = PROVIDER_LABELS[existingByEmail.provider] || existingByEmail.provider;
          res.status(409).json({
            code: "ACCOUNT_EXISTS_DIFFERENT_PROVIDER",
            error: `An account with this email already exists using ${originalLabel}. Please sign in with ${originalLabel} instead.`,
          });
          return;
        }
      }

      // 4) Create new profile for first-time OAuth user, handling missing email safely
      if (!account) {
        const resolvedEmail = rawEmail ?? `${provider}.${identity.id}@oauth.ambagup.invalid`;
        account = await users.createUser(
          {
            email: resolvedEmail,
            provider,
            passwordHash: null,
            avatarColor: meta.color,
            avatarUrl,
            name: resolveDisplayName(identity, provider, rawEmail),
          },
          providerUserId
        );
      } else if (avatarUrl && !account.avatarUrl) {
        // Fill missing profile photo without overwriting existing user data
        await users.syncAvatarUrlIfMissing(account.id, avatarUrl).catch(() => {});
        account = { ...account, avatarUrl };
      }

      const user = {
        id: account.id,
        email: account.email,
        name: account.name,
        avatarColor: account.avatarColor,
        avatarUrl: account.avatarUrl ?? null,
        provider: account.provider,
      };
      res.json({ user, token: signSessionToken({ ...user, sub: account.id }) });
    } catch {
      res.status(503).json({
        error: `${meta.label} sign-in is unavailable. Please try email.`,
        code: "OAUTH_UNAVAILABLE",
      });
    }
  }

  router.post("/google", (req, res) => {
    void handleOAuthProvider("google", req, res);
  });

  router.post("/oauth/:provider", (req, res) => {
    const provider = String(req.params.provider || "").toLowerCase() as OAuthProvider;
    if (!SUPPORTED_OAUTH_PROVIDERS.includes(provider)) {
      res.status(400).json({ error: "Unsupported OAuth provider.", code: "UNSUPPORTED_PROVIDER" });
      return;
    }
    void handleOAuthProvider(provider, req, res);
  });

  return router;
}

export default createSocialOAuthRouter();
