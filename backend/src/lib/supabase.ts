import { createClient, SupabaseClient } from "@supabase/supabase-js";
import dotenv from "dotenv";

dotenv.config();

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseSecretKey =
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

/**
 * Server-side Supabase admin client (bypasses RLS for Express backend routes).
 * Returns null if SUPABASE_URL or SUPABASE_SECRET_KEY is not configured yet,
 * allowing repositories to fall back cleanly to in-memory dev storage.
 */
export const supabaseAdmin: SupabaseClient | null =
  supabaseUrl && supabaseSecretKey
    ? createClient(supabaseUrl, supabaseSecretKey, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      })
    : null;

export const isSupabaseConfigured = Boolean(supabaseAdmin);
