"use client";

import { useActionState, useState } from "react";
import { loginAction } from "@/app/auth-actions";
import { Button, Field, Input } from "@/components/ui";
import { DemoLoginHelp, type JudgeLoginAccount } from "./demo-login-help";

export function LoginForm({ judgeAccounts, judgePassword }: { judgeAccounts: JudgeLoginAccount[]; judgePassword?: string }) {
  const [state, formAction, pending] = useActionState(loginAction, undefined);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  return (
    <form action={formAction} className="space-y-4">
      <Field label="Email">
        <Input name="email" type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@company.com" />
      </Field>
      <Field label="Password" error={state?.error}>
        <Input name="password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
      </Field>
      <Button type="submit" variant="primary" loading={pending} className="w-full justify-center">
        Sign in
      </Button>
      <DemoLoginHelp
        accounts={judgeAccounts}
        password={judgePassword}
        onSelect={(accountEmail, accountPassword) => {
          setEmail(accountEmail);
          setPassword(accountPassword);
        }}
      />
    </form>
  );
}