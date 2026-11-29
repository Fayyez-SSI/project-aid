import { NextResponse, type NextRequest } from "next/server";
import { config as appConfig } from "@/lib/config";
import { redirectWithSession, updateSupabaseSession } from "@/lib/supabase/proxy";

/**
 * Optimistic gate: requests without a session are sent to the sign-in page before
 * any rendering happens. With Supabase the session is also refreshed here. The
 * caller's identity and project access are verified again, server-side, on every
 * page and action.
 */
export async function proxy(request: NextRequest) {
  const loginUrl = request.nextUrl.clone();
  loginUrl.pathname = "/login";
  loginUrl.search = "";

  if (appConfig.authMode === "supabase") {
    const { response, signedIn } = await updateSupabaseSession(request, appConfig.supabaseUrl!, appConfig.supabasePublishableKey!);
    return signedIn ? response : redirectWithSession(response, loginUrl);
  }
  if (request.cookies.has("pa_session")) return NextResponse.next();
  return NextResponse.redirect(loginUrl);
}

export const config = {
  // Public: sign-in and sign-up, auth callbacks, the tokenised reply page, API routes (they authenticate themselves) and static assets.
  matcher: ["/((?!login|signup|auth/|reply|api|dev|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|ico)$).*)"],
};
