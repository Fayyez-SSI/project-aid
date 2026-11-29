import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "@/lib/config";

let cached: { key: string; client: SupabaseClient } | undefined;

/**
 * Service-role client. It bypasses row-level security, so every query made with it
 * must filter by the owner explicitly. Returns null when the secret key is not set.
 */
export function getSupabaseAdmin(): SupabaseClient | null {
  const url = config.supabaseUrl;
  const key = config.supabaseSecretKey;
  if (!url || !key) return null;
  if (cached?.key !== `${url}|${key}`) {
    cached = {
      key: `${url}|${key}`,
      client: createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }),
    };
  }
  return cached.client;
}
