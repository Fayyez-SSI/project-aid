import type { EmailOtpType } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";

const OTP_TYPES = new Set<EmailOtpType>(["signup", "invite", "magiclink", "recovery", "email_change", "email"]);

/** Only same-site paths, so the link cannot bounce the user to another site. */
function safeNext(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  return value;
}

/**
 * Target of the links in Supabase Auth emails (sign-up confirmation, password reset).
 * Accepts both the PKCE `code` and the `token_hash` form of the link.
 */
export async function GET(request: Request): Promise<never> {
  const url = new URL(request.url);
  const next = safeNext(url.searchParams.get("next"));
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;

  if (config.authMode !== "supabase") redirect("/login");
  const { createSupabaseServerClient } = await import("@/lib/supabase/server");
  const supabase = await createSupabaseServerClient();

  let ok = false;
  if (code) {
    ok = !(await supabase.auth.exchangeCodeForSession(code)).error;
  } else if (tokenHash && type && OTP_TYPES.has(type)) {
    ok = !(await supabase.auth.verifyOtp({ type, token_hash: tokenHash })).error;
  }
  if (ok) redirect(next);
  // The email address is confirmed by Supabase before it redirects here, even when the
  // session cannot be created (for example, the link was opened in another browser).
  redirect(next === "/auth/reset" ? "/login?notice=link" : url.searchParams.get("error") ? "/login?notice=link" : "/login?notice=confirmed");
}
