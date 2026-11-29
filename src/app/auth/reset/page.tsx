import type { Metadata } from "next";
import Link from "next/link";
import { resetPasswordAction } from "@/app/auth-actions";
import { AuthForm } from "@/app/login/auth-form";
import { AuthShell } from "@/app/login/auth-shell";
import { Callout } from "@/components/ui";
import { getSupabaseUser } from "@/lib/auth/current";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage() {
  const user = await getSupabaseUser();
  return (
    <AuthShell
      subtitle="Choose a new password for your account."
      footer={
        <Link href="/login" className="font-medium text-accent hover:underline">
          Back to sign in
        </Link>
      }
    >
      {user ? (
        <AuthForm
          action={resetPasswordAction}
          submitLabel="Save new password"
          fields={[
            { name: "password", label: "New password", type: "password", autoComplete: "new-password", minLength: 10, hint: "At least 10 characters." },
            { name: "confirm", label: "Repeat the password", type: "password", autoComplete: "new-password", minLength: 10 },
          ]}
        />
      ) : (
        <Callout tone="warning" title="This reset link has expired">
          Request a new link from the <Link href="/auth/forgot" className="font-medium underline">password reset page</Link>, then open it in this browser.
        </Callout>
      )}
    </AuthShell>
  );
}
