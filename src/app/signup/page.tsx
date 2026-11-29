import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signUpAction } from "@/app/auth-actions";
import { AuthForm } from "@/app/login/auth-form";
import { AuthShell } from "@/app/login/auth-shell";
import { Callout } from "@/components/ui";
import { getCurrentActor } from "@/lib/auth/current";
import { config } from "@/lib/config";

export const metadata: Metadata = { title: "Create an account" };

export default async function SignUpPage() {
  if (await getCurrentActor()) redirect("/");
  const restricted = config.allowedSignupDomains.length > 0 || config.allowedSignupEmails.length > 0;
  return (
    <AuthShell
      subtitle="Create your account to see the projects you direct."
      footer={
        <span>
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-accent hover:underline">
            Sign in
          </Link>
        </span>
      }
    >
      {config.authMode !== "supabase" ? (
        <Callout tone="warning" title="Sign-up is not available">
          This deployment uses demo accounts. Sign in with one of them instead.
        </Callout>
      ) : (
        <>
          {restricted ? (
            <p className="text-[13px] text-muted">
              Sign-up is limited to {config.allowedSignupDomains.length > 0 ? config.allowedSignupDomains.map((domain) => `@${domain}`).join(", ") : "invited"} addresses.
            </p>
          ) : null}
          <AuthForm
            action={signUpAction}
            submitLabel="Create account"
            fields={[
              { name: "name", label: "Your name", autoComplete: "name", placeholder: "Sara Khan", required: false },
              { name: "email", label: "Work email", type: "email", autoComplete: "email", placeholder: "you@company.com" },
              { name: "password", label: "Password", type: "password", autoComplete: "new-password", minLength: 10, hint: "At least 10 characters." },
              { name: "confirm", label: "Repeat the password", type: "password", autoComplete: "new-password", minLength: 10 },
            ]}
          />
        </>
      )}
    </AuthShell>
  );
}
