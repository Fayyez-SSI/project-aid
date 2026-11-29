import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { config } from "@/lib/config";

/**
 * Supabase client bound to the current request's session cookies. Queries run as
 * the signed-in user, so row-level security applies. Create one per request.
 */
export async function createSupabaseServerClient() {
  const url = config.supabaseUrl;
  const key = config.supabasePublishableKey;
  if (!url || !key) throw new Error("Supabase is not configured.");
  const jar = await cookies();
  return createServerClient(url, key, {
    cookies: {
      getAll() {
        return jar.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) jar.set(name, value, options);
        } catch {
          // Server Components cannot write cookies; the proxy refreshes the session instead.
        }
      },
    },
  });
}
