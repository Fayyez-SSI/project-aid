"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { verifyPassword } from "@/lib/auth/password";
import { isEmailAllowed } from "@/lib/auth/provision";
import { SESSION_COOKIE, createSessionToken, sessionCookieOptions } from "@/lib/auth/session";
import { config } from "@/lib/config";
import { audit, rateLimit } from "@/lib/security/audit";
import { getStore } from "@/lib/store";

/**
 * Sign-in, sign-up and password recovery. With Supabase configured these go through
 * Supabase Auth; otherwise (local development) the seeded demo accounts are used.
 */

export interface AuthFormState {
  error?: string;
  notice?: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function clientIp(): Promise<string> {
  return (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
}

/** Tight in production; looser locally so automated checks can sign in repeatedly. */
async function limited(kind: string, email: string): Promise<boolean> {
  const scale = config.isProduction ? 1 : 50;
  const ip = await clientIp();
  return !rateLimit(`${kind}:${ip}`, 10 * scale, 10 * 60 * 1000).ok || !rateLimit(`${kind}:${email}`, 6 * scale, 10 * 60 * 1000).ok;
}

function readCredentials(formData: FormData) {
  return { email: String(formData.get("email") ?? "").trim().toLowerCase(), password: String(formData.get("password") ?? "") };
}

async function supabase() {
  const { createSupabaseServerClient } = await import("@/lib/supabase/server");
  return createSupabaseServerClient();
}

export async function loginAction(_previous: AuthFormState | undefined, formData: FormData): Promise<AuthFormState> {
  const { email, password } = readCredentials(formData);
  if (await limited("login", email)) return { error: "Too many attempts. Wait a few minutes and try again." };

  if (config.authMode === "supabase") {
    if (!isEmailAllowed(email)) return { error: "That email and password do not match an account." };
    const client = await supabase();
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) {
      await audit({ id: "anonymous" }, "auth.login_failed", { detail: email.slice(0, 80) });
      if (error.code === "email_not_confirmed") return { error: "Confirm your email first: open the link we sent you, then sign in." };
      return { error: "That email and password do not match an account." };
    }
    redirect("/");
  }

  if (config.authMode === "none") return { error: "Sign-in is not configured on this deployment. Connect Supabase and redeploy." };
  const store = await getStore();
  const person = (await store.list("people")).find((candidate) => candidate.email.toLowerCase() === email);
  // The same message for an unknown account and a wrong password.
  if (!person || person.role === "member" || !verifyPassword(password, person.passwordHash)) {
    await audit({ id: person?.id ?? "anonymous" }, "auth.login_failed", { detail: email.slice(0, 80) });
    return { error: "That email and password do not match an account." };
  }
  const token = createSessionToken(person.id);
  if (!token) return { error: "Sign-in is not configured on this deployment. Set AUTH_SECRET and redeploy." };
  (await cookies()).set(SESSION_COOKIE, token, sessionCookieOptions);
  await audit({ id: person.id }, "auth.login");
  redirect("/");
}

export async function signUpAction(_previous: AuthFormState | undefined, formData: FormData): Promise<AuthFormState> {
  if (config.authMode !== "supabase") return { error: "Sign-up needs Supabase. Ask your administrator." };
  const { email, password } = readCredentials(formData);
  const name = String(formData.get("name") ?? "").trim().slice(0, 80);
  if (!EMAIL.test(email)) return { error: "Enter a valid email address." };
  if (password.length < 10) return { error: "Use at least 10 characters for your password." };
  if (password !== String(formData.get("confirm") ?? "")) return { error: "The two passwords do not match." };
  if (await limited("signup", email)) return { error: "Too many attempts. Wait a few minutes and try again." };
  if (!isEmailAllowed(email)) return { error: "This email is not allowed to use this workspace. Ask your administrator to add it." };
  const client = await supabase();
  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: `${config.baseUrl}/auth/confirm?next=/`, data: name ? { full_name: name } : undefined },
  });
  if (error) {
    if (error.code === "weak_password") return { error: "Choose a stronger password." };
    if (error.code === "over_email_send_rate_limit") return { error: "Too many emails were sent. Try again in a few minutes." };
    return { error: "We could not create the account. Try again, or ask your administrator." };
  }
  await audit({ id: "anonymous" }, "auth.signup", { detail: email.slice(0, 80) });
  // With email confirmation on there is no session yet; without it the user is signed in.
  if (data.session) redirect("/");
  return { notice: `We sent a confirmation link to ${email}. Open it to finish creating your account.` };
}

export async function forgotPasswordAction(_previous: AuthFormState | undefined, formData: FormData): Promise<AuthFormState> {
  if (config.authMode !== "supabase") return { error: "Password reset needs Supabase. Ask your administrator." };
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!EMAIL.test(email)) return { error: "Enter a valid email address." };
  if (await limited("reset", email)) return { error: "Too many attempts. Wait a few minutes and try again." };
  const notice = `If an account exists for ${email}, we sent a link to reset the password.`;
  if (!isEmailAllowed(email)) return { notice };
  const client = await supabase();
  await client.auth.resetPasswordForEmail(email, { redirectTo: `${config.baseUrl}/auth/confirm?next=/auth/reset` });
  return { notice };
}

export async function resetPasswordAction(_previous: AuthFormState | undefined, formData: FormData): Promise<AuthFormState> {
  if (config.authMode !== "supabase") return { error: "Password reset needs Supabase." };
  const password = String(formData.get("password") ?? "");
  if (password.length < 10) return { error: "Use at least 10 characters for your password." };
  if (password !== String(formData.get("confirm") ?? "")) return { error: "The two passwords do not match." };
  const client = await supabase();
  const { data } = await client.auth.getClaims();
  if (!data?.claims?.sub) return { error: "This reset link has expired. Request a new one." };
  const { error } = await client.auth.updateUser({ password });
  if (error) return { error: error.code === "same_password" ? "Choose a password you have not used before." : "We could not update the password. Request a new link and try again." };
  await audit({ id: data.claims.sub }, "auth.password_reset");
  redirect("/");
}

export async function logoutAction(): Promise<void> {
  if (config.authMode === "supabase") {
    const client = await supabase();
    await client.auth.signOut();
  }
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
