import { config } from "@/lib/config";
import { audit } from "@/lib/security/audit";
import { getStore } from "@/lib/store";
import type { Person } from "@/lib/types";
import { nowIso } from "@/lib/util";

/** Sign-up allowlist. With neither list set, any confirmed email may use the platform. */
export function isEmailAllowed(email: string, lists: { emails: string[]; domains: string[] } = { emails: config.allowedSignupEmails, domains: config.allowedSignupDomains }): boolean {
  const normalized = email.trim().toLowerCase();
  if (!normalized.includes("@")) return false;
  if (lists.emails.length === 0 && lists.domains.length === 0) return true;
  if (lists.emails.includes(normalized)) return true;
  const domain = normalized.split("@").pop() ?? "";
  return lists.domains.some((allowed) => domain === allowed || domain.endsWith(`.${allowed}`));
}

export function personIdForAuthUser(authUserId: string): string {
  return `per_${authUserId.replace(/-/g, "")}`;
}

function displayName(email: string, name?: string): string {
  const clean = name?.trim().slice(0, 80);
  if (clean) return clean;
  const local = email.split("@")[0] ?? email;
  return local.replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 80) || email;
}

/**
 * Finds or creates the Person behind a Supabase user. A person in the team directory
 * with the same (confirmed) email is linked rather than duplicated. Sign-in gives at
 * least director access; ADMIN_EMAILS grants administrator. Returns null when the
 * email is not on the sign-up allowlist.
 */
export async function linkAuthUser(input: { authUserId: string; email: string; name?: string }, now: Date = new Date()): Promise<Person | null> {
  const email = input.email.trim().toLowerCase();
  if (!email || !isEmailAllowed(email)) return null;
  const store = await getStore();
  const people = await store.list("people");
  const wantAdmin = config.adminEmails.includes(email);

  const linked = people.find((person) => person.authUserId === input.authUserId);
  if (linked) {
    const role = wantAdmin ? "admin" : linked.role === "member" ? "pd" : linked.role;
    if (role === linked.role && linked.email === email) return linked;
    const updated: Person = { ...linked, role, email };
    await store.put("people", updated);
    return updated;
  }

  const byEmail = people.find((person) => person.email.toLowerCase() === email && !person.authUserId);
  const person: Person = byEmail
    ? { ...byEmail, authUserId: input.authUserId, role: wantAdmin ? "admin" : byEmail.role === "member" ? "pd" : byEmail.role }
    : {
        id: personIdForAuthUser(input.authUserId),
        name: displayName(email, input.name),
        email,
        role: wantAdmin ? "admin" : "pd",
        authUserId: input.authUserId,
        handles: {},
        createdAt: now.toISOString(),
      };
  await store.put("people", person);
  await audit({ id: person.id }, byEmail ? "auth.account_linked" : "auth.account_created", { target: person.id, detail: `${email} as ${person.role}` });
  await recordProfile(input.authUserId, person).catch(() => undefined);
  return person;
}

/** Mirrors the link into Supabase `profiles` (informational; never used for authorization). */
async function recordProfile(authUserId: string, person: Person): Promise<void> {
  if (!config.supabaseSecretKey) return;
  const { getSupabaseAdmin } = await import("@/lib/supabase/admin");
  const admin = getSupabaseAdmin();
  if (!admin) return;
  await admin.from("profiles").upsert({ id: authUserId, display_name: person.name, app_person_id: person.id, updated_at: nowIso() });
}
