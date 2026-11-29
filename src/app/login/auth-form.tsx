"use client";

import { useActionState } from "react";
import type { AuthFormState } from "@/app/auth-actions";
import { Button, Callout, Field, Input } from "@/components/ui";

export interface AuthField {
  name: string;
  label: string;
  type?: "email" | "password" | "text";
  autoComplete?: string;
  placeholder?: string;
  hint?: string;
  minLength?: number;
  required?: boolean;
}

/** A small form bound to one auth server action, showing its error or notice. */
export function AuthForm({ action, fields, submitLabel }: { action: (previous: AuthFormState | undefined, formData: FormData) => Promise<AuthFormState>; fields: AuthField[]; submitLabel: string }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  if (state?.notice) {
    return (
      <Callout tone="success" title="Check your inbox">
        {state.notice}
      </Callout>
    );
  }
  return (
    <form action={formAction} className="space-y-4">
      {fields.map((field, index) => (
        <Field key={field.name} label={field.label} hint={field.hint} error={index === fields.length - 1 ? state?.error : undefined}>
          <Input
            name={field.name}
            type={field.type ?? "text"}
            autoComplete={field.autoComplete}
            placeholder={field.placeholder}
            minLength={field.minLength}
            required={field.required ?? true}
          />
        </Field>
      ))}
      <Button type="submit" variant="primary" loading={pending} className="w-full justify-center">
        {submitLabel}
      </Button>
    </form>
  );
}
