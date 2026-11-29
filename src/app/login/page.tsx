import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { loginAction, logoutAction } from "@/app/auth-actions";
import { Button, Callout } from "@/components/ui";
import { getCurrentActor, getSupabaseUser } from "@/lib/auth/current";
import { config } from "@/lib/config";
import { DEMO_ACCOUNTS } from "@/lib/seed";
import { AuthForm } from "./auth-form";
import { AuthShell } from "./auth-shell";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

const NOTICES: Record<string, { tone: "success" | "warning"; title: string; body: string }> = {
  confirmed: { tone: "success", title: "Email confirmed", body: "Sign in with your email and password." },
  reset: { tone: "success", title: "Password updated", body: "Sign in with your new password." },
  link: { tone: "warning", title: "That link did not work", body: "It may have expired or been opened in a different browser. Request a new one, or sign in if you already confirmed your email." },
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  if (await getCurrentActor()) redirect("/");
  const query = await searchParams;
  const key = Array.isArray(query.notice) ? query.notice[0] : query.notice;
  const notice = key ? NOTICES[key] : undefined;

  if (config.authMode === "supabase") {
    const user = await getSupabaseUser();
    return (
      <AuthShell
        footer={
          <span>
            New here?{" "}
            <Link href="/signup" className="font-medium text-accent hover:underline">
              Create an account
            </Link>{" "}
            <span aria-hidden>·</span>{" "}
            <Link href="/auth/forgot" className="font-medium text-accent hover:underline">
              Forgot password
            </Link>
          </span>
        }
      >
        {notice ? (
          <Callout tone={notice.tone} title={notice.title}>
            {notice.body}
          </Callout>
        ) : null}
        {user ? (
          <>
            <Callout tone="warning" title="This account has no access">
              {user.email} is signed in, but it is not allowed to use this workspace. Ask your administrator to add it, or sign in with another account.
            </Callout>
            <form action={logoutAction}>
              <Button type="submit" variant="secondary" className="w-full justify-center">
                Sign out
              </Button>
            </form>
          </>
        ) : (
          <AuthForm
            action={loginAction}
            submitLabel="Sign in"
            fields={[
              { name: "email", label: "Email", type: "email", autoComplete: "username", placeholder: "you@company.com" },
              { name: "password", label: "Password", type: "password", autoComplete: "current-password" },
            ]}
          />
        )}
      </AuthShell>
    );
  }

  const signInReady = config.authMode === "demo" && Boolean(config.authSecret);
  const demoReady = config.seedDemo && Boolean(config.demoPassword);
  // The development default password is shown to make local demos one click; a configured password never is.
  const devPassword = !config.isProduction && !process.env.DEMO_PASSWORD ? config.demoPassword : undefined;
  return (
    <AuthShell>
      {!signInReady && (
        <Callout tone="danger" title="Sign-in is not configured">
          {config.authMode === "none" ? "Connect Supabase (NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) and redeploy." : "Set the AUTH_SECRET environment variable and restart."}
        </Callout>
      )}
      {signInReady && config.seedDemo && !demoReady && (
        <Callout tone="warning" title="Demo accounts are disabled">
          Set DEMO_PASSWORD to enable the seeded demo accounts.
        </Callout>
      )}
      {signInReady ? <LoginForm accounts={demoReady ? DEMO_ACCOUNTS.map(({ name, email, note }) => ({ name, email, note })) : []} devPassword={devPassword} /> : null}
    </AuthShell>
  );
}
