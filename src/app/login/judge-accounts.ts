import type { JudgeLoginAccount } from "./demo-login-help";
import { DEMO_ACCOUNTS } from "@/lib/seed";

const ROLE_LABEL = { pd: "Project director", admin: "Administrator" } as const;

/** Stable demo users shown on the login page for reviewers. */
export function judgeLoginAccounts(): JudgeLoginAccount[] {
  return DEMO_ACCOUNTS.map(({ name, email, role }) => ({
    name,
    email,
    role: ROLE_LABEL[role],
  }));
}