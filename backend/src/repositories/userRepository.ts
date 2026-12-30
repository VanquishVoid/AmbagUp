import { supabaseAdmin } from "../lib/supabase";

/**
 * User Repository (Supabase-backed with in-memory fallback)
 * ---------------------------------------------------------
 * Uses Supabase PostgreSQL (`public.users` & `public.password_resets`) when
 * SUPABASE_URL and SUPABASE_SECRET_KEY are set in `backend/.env`.
 * Falls back to in-memory Maps if SUPABASE_SECRET_KEY has not been added yet.
 */

export type AuthProvider = "local" | "google" | "discord";

export type ThemePreference = "light" | "dark" | "system";

export interface PrivacySettings {
  profileVisibility: "members" | "restricted";
  hideEmail: boolean;
  showAvatar: boolean;
  showActivityStats: boolean;
  themePreference?: ThemePreference;
}

export const DEFAULT_PRIVACY_SETTINGS: PrivacySettings = {
  profileVisibility: "members",
  hideEmail: true,
  showAvatar: true,
  showActivityStats: true,
  themePreference: "system",
};

export function normalizePrivacySettings(
  input?: Partial<PrivacySettings> | Record<string, unknown> | null,
  base: PrivacySettings = DEFAULT_PRIVACY_SETTINGS
): PrivacySettings {
  const src = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const vis = src.profileVisibility;
  const theme = src.themePreference;
  return {
    profileVisibility: vis === "restricted" || vis === "members" ? vis : base.profileVisibility,
    hideEmail: typeof src.hideEmail === "boolean" ? src.hideEmail : base.hideEmail,
    showAvatar: typeof src.showAvatar === "boolean" ? src.showAvatar : base.showAvatar,
    showActivityStats:
      typeof src.showActivityStats === "boolean" ? src.showActivityStats : base.showActivityStats,
    themePreference:
      theme === "light" || theme === "dark" || theme === "system"
        ? theme
        : base.themePreference ?? "system",
  };
}

const MAX_AVATAR_DATA_URI_CHARS = 350_000;
const MAX_GCASH_QR_DATA_URI_CHARS = 900_000;

export interface GcashQrProfile {
  qrUrl: string | null;
  accountName: string | null;
  number: string | null;
  updatedAt: string | null;
}

export function validateGcashQrUrl(
  value: unknown
): { valid: true; value: string | null } | { valid: false; error: string } {
  if (value === null || value === "") {
    return { valid: true, value: null };
  }
  if (typeof value !== "string") {
    return { valid: false, error: "Invalid GCash QR image format." };
  }
  const trimmed = value.trim();
  if (!trimmed) return { valid: true, value: null };

  if (trimmed.startsWith("data:")) {
    if (!/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
      return { valid: false, error: "GCash QR must be a valid JPG, PNG, or WebP image." };
    }
    if (trimmed.length > MAX_GCASH_QR_DATA_URI_CHARS) {
      return { valid: false, error: "GCash QR image is too large. Please upload a smaller image." };
    }
    return { valid: true, value: trimmed };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || trimmed.length > 2048) {
      return { valid: false, error: "GCash QR URL must use HTTPS." };
    }
    return { valid: true, value: trimmed };
  } catch {
    return { valid: false, error: "Invalid GCash QR URL." };
  }
}

export function validateGcashNumber(
  value: unknown
): { valid: true; value: string | null } | { valid: false; error: string } {
  if (value === null || value === "") return { valid: true, value: null };
  if (typeof value !== "string") return { valid: false, error: "Invalid GCash mobile number." };
  const cleaned = value.replace(/[\s\-()]/g, "").trim();
  if (!cleaned) return { valid: true, value: null };
  if (/^09\d{9}$/.test(cleaned)) return { valid: true, value: cleaned };
  if (/^\+639\d{9}$/.test(cleaned)) return { valid: true, value: "0" + cleaned.slice(3) };
  if (/^639\d{9}$/.test(cleaned)) return { valid: true, value: "0" + cleaned.slice(2) };
  return {
    valid: false,
    error: "Enter a valid Philippine GCash mobile number (e.g. 09171234567).",
  };
}

export function validateAvatarUrl(
  value: unknown
): { valid: true; value: string | null } | { valid: false; error: string } {
  if (value === null || value === "") {
    return { valid: true, value: null };
  }
  if (typeof value !== "string") {
    return { valid: false, error: "Invalid profile picture format." };
  }
  const trimmed = value.trim();
  if (!trimmed) return { valid: true, value: null };

  if (trimmed.startsWith("data:")) {
    if (!/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
      return { valid: false, error: "Profile picture must be a valid JPG, PNG, or WebP image." };
    }
    if (trimmed.length > MAX_AVATAR_DATA_URI_CHARS) {
      return { valid: false, error: "Profile picture is too large. Please choose a smaller image." };
    }
    return { valid: true, value: trimmed };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || trimmed.length > 2048) {
      return { valid: false, error: "Profile picture URL must use HTTPS." };
    }
    return { valid: true, value: trimmed };
  } catch {
    return { valid: false, error: "Invalid profile picture URL." };
  }
}

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  avatarColor: string;
  avatarUrl?: string | null;
  privacySettings?: PrivacySettings;
  gcashQrUrl?: string | null;
  gcashAccountName?: string | null;
  gcashNumber?: string | null;
  gcashQrUpdatedAt?: string | null;
  provider: AuthProvider;
  passwordHash: string | null; // null for OAuth-only users
  createdAt: string;
}

export interface PasswordResetRecord {
  email: string;
  code: string;
  expiresAt: number; // epoch ms
}

interface DbUserRow {
  id: string;
  email: string;
  name: string;
  avatar_color: string;
  avatar_url?: string | null;
  privacy_settings?: Partial<PrivacySettings> | null;
  gcash_qr_url?: string | null;
  gcash_account_name?: string | null;
  gcash_number?: string | null;
  gcash_qr_updated_at?: string | null;
  provider: AuthProvider;
  password_hash: string | null;
  created_at: string;
}

const USER_SELECT =
  "id, email, name, avatar_color, avatar_url, privacy_settings, gcash_qr_url, gcash_account_name, gcash_number, gcash_qr_updated_at, provider, password_hash, created_at";

function mapRowToUser(row: DbUserRow): UserRecord {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarColor: row.avatar_color,
    avatarUrl: row.avatar_url ?? null,
    privacySettings: normalizePrivacySettings(row.privacy_settings),
    gcashQrUrl: row.gcash_qr_url ?? null,
    gcashAccountName: row.gcash_account_name ?? null,
    gcashNumber: row.gcash_number ?? null,
    gcashQrUpdatedAt: row.gcash_qr_updated_at ?? null,
    provider: row.provider,
    passwordHash: row.password_hash,
    createdAt: row.created_at,
  };
}

// In-memory fallback stores when SUPABASE_SECRET_KEY is not configured yet
const usersByEmail = new Map<string, UserRecord>();
const usersById = new Map<string, UserRecord>();
const resetCodesByEmail = new Map<string, PasswordResetRecord>();

export const userRepository = {
  async findById(id: string): Promise<UserRecord | null> {
    if (supabaseAdmin) {
      const { data, error } = await supabaseAdmin
        .from("users")
        .select(USER_SELECT)
        .eq("id", id)
        .maybeSingle<DbUserRow>();

      if (error) {
        throw new Error(`Supabase findById failed: ${error.message}`);
      }
      return data ? mapRowToUser(data) : null;
    }

    return usersById.get(id) ?? null;
  },

  async findByEmail(email: string): Promise<UserRecord | null> {
    const normalizedEmail = email.toLowerCase();

    if (supabaseAdmin) {
      const { data, error } = await supabaseAdmin
        .from("users")
        .select(USER_SELECT)
        .eq("email", normalizedEmail)
        .maybeSingle<DbUserRow>();

      if (error) {
        throw new Error(`Supabase findByEmail failed: ${error.message}`);
      }
      return data ? mapRowToUser(data) : null;
    }

    return usersByEmail.get(normalizedEmail) ?? null;
  },

  async createUser(input: Omit<UserRecord, "id" | "createdAt">, id?: string): Promise<UserRecord> {
    const normalizedEmail = input.email.toLowerCase();

    if (supabaseAdmin) {
      const { data, error } = await supabaseAdmin
        .from("users")
        .insert({
          ...(id ? { id } : {}),
          email: normalizedEmail,
          name: input.name,
          avatar_color: input.avatarColor,
          ...(input.avatarUrl ? { avatar_url: input.avatarUrl } : {}),
          provider: input.provider,
          password_hash: input.passwordHash,
        })
        .select(USER_SELECT)
        .single<DbUserRow>();

      if (error) {
        throw new Error(`Supabase createUser failed: ${error.message}`);
      }
      return mapRowToUser(data);
    }

    const record: UserRecord = {
      ...input,
      id: id || `usr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      email: normalizedEmail,
      avatarUrl: input.avatarUrl ?? null,
      privacySettings: normalizePrivacySettings(input.privacySettings),
      createdAt: new Date().toISOString(),
    };
    usersByEmail.set(normalizedEmail, record);
    usersById.set(record.id, record);
    return record;
  },

  /**
   * Synchronizes OAuth profile picture ONLY when the existing user does not already
   * have one, avoiding unnecessary overwrites of user-customized profile data.
   */
  async syncAvatarUrlIfMissing(id: string, avatarUrl: string): Promise<void> {
    if (!avatarUrl) return;
    if (supabaseAdmin) {
      await supabaseAdmin
        .from("users")
        .update({ avatar_url: avatarUrl })
        .eq("id", id)
        .is("avatar_url", null);
      return;
    }
    const existing = usersById.get(id);
    if (existing && !existing.avatarUrl) {
      existing.avatarUrl = avatarUrl;
    }
  },

  async updateProfile(
    id: string,
    updates: {
      name?: string;
      avatarColor?: string;
      avatarUrl?: string | null;
      privacySettings?: Partial<PrivacySettings>;
      gcashQrUrl?: string | null;
      gcashAccountName?: string | null;
      gcashNumber?: string | null;
    }
  ): Promise<UserRecord | null> {
    const existingUser = await this.findById(id);
    if (!existingUser) return null;

    const patch: Record<string, unknown> = {};
    if (typeof updates.name === "string" && updates.name.trim()) {
      patch.name = updates.name.trim().slice(0, 40);
    }
    if (typeof updates.avatarColor === "string" && /^#[0-9a-fA-F]{6}$/.test(updates.avatarColor.trim())) {
      patch.avatar_color = updates.avatarColor.trim();
    }
    if (updates.avatarUrl !== undefined) {
      patch.avatar_url = updates.avatarUrl;
    }
    if (updates.privacySettings !== undefined) {
      patch.privacy_settings = normalizePrivacySettings(
        updates.privacySettings,
        normalizePrivacySettings(existingUser.privacySettings)
      );
    }
    const nowIso = new Date().toISOString();
    if (updates.gcashQrUrl !== undefined) {
      patch.gcash_qr_url = updates.gcashQrUrl;
      patch.gcash_qr_updated_at = updates.gcashQrUrl ? nowIso : null;
    }
    if (updates.gcashAccountName !== undefined) {
      const cleanAcc =
        typeof updates.gcashAccountName === "string" && updates.gcashAccountName.trim()
          ? updates.gcashAccountName.trim().slice(0, 80)
          : null;
      patch.gcash_account_name = cleanAcc;
    }
    if (updates.gcashNumber !== undefined) {
      patch.gcash_number = updates.gcashNumber;
    }
    if (Object.keys(patch).length === 0) {
      return existingUser;
    }

    if (supabaseAdmin) {
      const { data, error } = await supabaseAdmin
        .from("users")
        .update(patch)
        .eq("id", id)
        .select(USER_SELECT)
        .maybeSingle<DbUserRow>();

      if (error) {
        throw new Error(`Supabase updateProfile failed: ${error.message}`);
      }
      return data ? mapRowToUser(data) : null;
    }

    const existing = usersById.get(id);
    if (!existing) return null;
    if (typeof patch.name === "string") existing.name = patch.name;
    if (typeof patch.avatar_color === "string") existing.avatarColor = patch.avatar_color;
    if (updates.avatarUrl !== undefined) existing.avatarUrl = updates.avatarUrl;
    if (patch.privacy_settings) {
      existing.privacySettings = patch.privacy_settings as PrivacySettings;
    }
    if (updates.gcashQrUrl !== undefined) {
      existing.gcashQrUrl = updates.gcashQrUrl;
      existing.gcashQrUpdatedAt = updates.gcashQrUrl ? nowIso : null;
    }
    if (updates.gcashAccountName !== undefined) {
      existing.gcashAccountName = (patch.gcash_account_name as string | null) ?? null;
    }
    if (updates.gcashNumber !== undefined) {
      existing.gcashNumber = updates.gcashNumber;
    }
    return { ...existing };
  },

  async updatePassword(email: string, newPasswordHash: string): Promise<boolean> {
    const normalizedEmail = email.toLowerCase();

    if (supabaseAdmin) {
      const { data, error } = await supabaseAdmin
        .from("users")
        .update({ password_hash: newPasswordHash })
        .eq("email", normalizedEmail)
        .select("id");

      if (error) {
        throw new Error(`Supabase updatePassword failed: ${error.message}`);
      }
      return Boolean(data && data.length > 0);
    }

    const user = usersByEmail.get(normalizedEmail);
    if (!user) return false;
    user.passwordHash = newPasswordHash;
    usersByEmail.set(user.email, user);
    return true;
  },

  async saveResetCode(email: string, code: string, ttlMs = 15 * 60 * 1000): Promise<void> {
    const normalizedEmail = email.toLowerCase();
    const expiresAtMs = Date.now() + ttlMs;

    if (supabaseAdmin) {
      const { error } = await supabaseAdmin.from("password_resets").upsert(
        {
          email: normalizedEmail,
          code,
          expires_at: new Date(expiresAtMs).toISOString(),
        },
        { onConflict: "email" }
      );

      if (error) {
        throw new Error(`Supabase saveResetCode failed: ${error.message}`);
      }
      return;
    }

    resetCodesByEmail.set(normalizedEmail, {
      email: normalizedEmail,
      code,
      expiresAt: expiresAtMs,
    });
  },

  async verifyResetCode(email: string, code: string): Promise<boolean> {
    const normalizedEmail = email.toLowerCase();

    if (supabaseAdmin) {
      const { data, error } = await supabaseAdmin
        .from("password_resets")
        .select("code, expires_at")
        .eq("email", normalizedEmail)
        .maybeSingle<{ code: string; expires_at: string }>();

      if (error) {
        throw new Error(`Supabase verifyResetCode failed: ${error.message}`);
      }
      if (!data) return false;

      if (Date.now() > new Date(data.expires_at).getTime()) {
        await supabaseAdmin
          .from("password_resets")
          .delete()
          .eq("email", normalizedEmail);
        return false;
      }

      return data.code === code.trim();
    }

    const record = resetCodesByEmail.get(normalizedEmail);
    if (!record) return false;
    if (Date.now() > record.expiresAt) {
      resetCodesByEmail.delete(normalizedEmail);
      return false;
    }
    return record.code === code.trim();
  },

  async consumeResetCode(email: string): Promise<void> {
    const normalizedEmail = email.toLowerCase();

    if (supabaseAdmin) {
      const { error } = await supabaseAdmin
        .from("password_resets")
        .delete()
        .eq("email", normalizedEmail);

      if (error) {
        throw new Error(`Supabase consumeResetCode failed: ${error.message}`);
      }
      return;
    }

    resetCodesByEmail.delete(normalizedEmail);
  },
};
