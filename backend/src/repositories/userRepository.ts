import { supabaseAdmin } from "../lib/supabase";

/**
 * User Repository (Supabase-backed with in-memory fallback)
 * ---------------------------------------------------------
 * Uses Supabase PostgreSQL (`public.users` & `public.password_resets`) when
 * SUPABASE_URL and SUPABASE_SECRET_KEY are set in `backend/.env`.
 * Falls back to in-memory Maps if SUPABASE_SECRET_KEY has not been added yet.
 */

export type AuthProvider = "local" | "google" | "discord" | "facebook";

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  avatarColor: string;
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
  provider: AuthProvider;
  password_hash: string | null;
  created_at: string;
}

function mapRowToUser(row: DbUserRow): UserRecord {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarColor: row.avatar_color,
    provider: row.provider,
    passwordHash: row.password_hash,
    createdAt: row.created_at,
  };
}

// In-memory fallback stores when SUPABASE_SECRET_KEY is not configured yet
const usersByEmail = new Map<string, UserRecord>();
const resetCodesByEmail = new Map<string, PasswordResetRecord>();

export const userRepository = {
  async findByEmail(email: string): Promise<UserRecord | null> {
    const normalizedEmail = email.toLowerCase();

    if (supabaseAdmin) {
      const { data, error } = await supabaseAdmin
        .from("users")
        .select("id, email, name, avatar_color, provider, password_hash, created_at")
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
          provider: input.provider,
          password_hash: input.passwordHash,
        })
        .select("id, email, name, avatar_color, provider, password_hash, created_at")
        .single<DbUserRow>();

      if (error) {
        throw new Error(`Supabase createUser failed: ${error.message}`);
      }
      return mapRowToUser(data);
    }

    const record: UserRecord = {
      ...input,
      id: `usr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      email: normalizedEmail,
      createdAt: new Date().toISOString(),
    };
    usersByEmail.set(normalizedEmail, record);
    return record;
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
