import type { Metadata } from "next";
import Link from "next/link";
import { forgotPasswordAction } from "@/app/auth-actions";
import { AuthForm } from "@/app/login/auth-form";
import { AuthShell } from "@/app/login/auth-shell";

export const metadata: Metadata = { title: "Reset your password" };

export default function ForgotPasswordPage() {
  return (
    <AuthShell
      subtitle="We will email you a link to choose a new password."
      footer={
        <Link href="/login" className="font-medium text-accent hover:underline">
          Back to sign in
        </Link>
      }
    >
      <AuthForm action={forgotPasswordAction} submitLabel="Send reset link" fields={[{ name: "email", label: "Email", type: "email", autoComplete: "email", placeholder: "you@company.com" }]} />
    </AuthShell>
  );
}
