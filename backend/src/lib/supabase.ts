import { createClient, SupabaseClient } from "@supabase/supabase-js";
import dotenv from "dotenv";

dotenv.config();

// A freshly copied .env.example should still use the development fallback.
const supabaseUrl = process.env.SUPABASE_URL?.trim();
const supabaseSecretKey =
  [process.env.SUPABASE_SECRET_KEY, process.env.SUPABASE_SERVICE_ROLE_KEY]
    .map(key => key?.trim())
    .find(key => key && key !== "sb_secret_your_key_here");

/**
 * Server-side Supabase admin client (bypasses RLS for Express backend routes).
 * Returns null if SUPABASE_URL or SUPABASE_SECRET_KEY is not configured yet,
 * allowing repositories to fall back cleanly to in-memory dev storage.
 */
export const supabaseAdmin: SupabaseClient | null =
  supabaseUrl && supabaseUrl !== "https://your-project-ref.supabase.co" && supabaseSecretKey
    ? createClient(supabaseUrl, supabaseSecretKey, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      })
    : null;

export const isSupabaseConfigured = Boolean(supabaseAdmin);
