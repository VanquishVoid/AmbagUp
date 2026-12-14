/**
 * DB-Ready User Repository
 * ------------------------
 * Teammate DB Handoff: Replace the in-memory Maps below with your database
 * queries (Supabase / PostgreSQL / Prisma / MongoDB) while keeping the same
 * exported interface. None of the auth routes or frontend code need to change.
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

// Temporary in-memory stores until the DB teammate wires up Postgres/Supabase/Mongo
const usersByEmail = new Map<string, UserRecord>();
const resetCodesByEmail = new Map<string, PasswordResetRecord>();

export const userRepository = {
  async findByEmail(email: string): Promise<UserRecord | null> {
    return usersByEmail.get(email.toLowerCase()) ?? null;
  },

  async createUser(input: Omit<UserRecord, "id" | "createdAt">): Promise<UserRecord> {
    const normalizedEmail = input.email.toLowerCase();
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
    const user = usersByEmail.get(email.toLowerCase());
    if (!user) return false;
    user.passwordHash = newPasswordHash;
    usersByEmail.set(user.email, user);
    return true;
  },

  async saveResetCode(email: string, code: string, ttlMs = 15 * 60 * 1000): Promise<void> {
    resetCodesByEmail.set(email.toLowerCase(), {
      email: email.toLowerCase(),
      code,
      expiresAt: Date.now() + ttlMs,
    });
  },

  async verifyResetCode(email: string, code: string): Promise<boolean> {
    const record = resetCodesByEmail.get(email.toLowerCase());
    if (!record) return false;
    if (Date.now() > record.expiresAt) {
      resetCodesByEmail.delete(email.toLowerCase());
      return false;
    }
    return record.code === code.trim();
  },

  async consumeResetCode(email: string): Promise<void> {
    resetCodesByEmail.delete(email.toLowerCase());
  },
};
