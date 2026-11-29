/**
 * End-to-end check of the Supabase side: Auth sign-in, RLS isolation between two users,
 * and the write-only ciphertext column. Optionally smoke-tests a running app.
 *
 *   npm run check:supabase                         (database only)
 *   APP_URL=http://localhost:3000 npm run check:supabase
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY
 * (.env.local and .env are loaded if present). Creates two throwaway confirmed users and
 * deletes them at the end. Prints no secrets. Exits non-zero when any check fails.
 */
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

for (const file of [".env.local", ".env"]) {
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match || process.env[match[1]] !== undefined) continue;
    const raw = match[2];
    const quoted = /^(["'])(.*)\1/.exec(raw);
    process.env[match[1]] = quoted ? quoted[2] : raw.replace(/\s+#.*$/, "");
  }
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishable = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const secret = process.env.SUPABASE_SECRET_KEY;
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

async function signedIn(email: string, password: string): Promise<SupabaseClient> {
  const client = createClient(url!, publishable!, options);
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`sign-in failed for a test user: ${error.message}`);
  return client;
}

async function database(admin: SupabaseClient, userIds: string[]) {
  const password = randomBytes(18).toString("base64url");
  const emails = ["a", "b"].map((who) => `pa-e2e-${who}-${randomBytes(4).toString("hex")}@example.com`);
  for (const email of emails) {
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !data.user) throw new Error(`could not create a test user: ${error?.message}`);
    userIds.push(data.user.id);
  }
  const [aId, bId] = userIds;
  const a = await signedIn(emails[0], password);
  const b = await signedIn(emails[1], password);
  check("confirmed users can sign in with a password", true);

  const ciphertext = "v1.e2e.not.real";
  const inserted = await a.from("integration_connections").insert({ kind: "github", label: "E2E", secret_ciphertext: ciphertext, secret_hints: { token: "ends in 1234" } }).select("id, user_id").single();
  check("a user can save their own connection", !inserted.error && inserted.data?.user_id === aId, inserted.error?.message);
  const id = inserted.data?.id as string;

  const readBack = await a.from("integration_connections").select("secret_ciphertext").eq("id", id);
  check("the owner cannot read the ciphertext back", Boolean(readBack.error), readBack.error ? "permission denied" : "ciphertext was readable");

  const visible = await a.from("integration_connections").select("id, label, secret_hints").eq("id", id);
  check("the owner sees the label and hints", visible.data?.length === 1 && visible.data[0].label === "E2E");

  const forged = await a.from("integration_connections").insert({ kind: "github", label: "Forged", user_id: bId });
  check("a user cannot create a connection for someone else", Boolean(forged.error));

  const peek = await b.from("integration_connections").select("id").eq("id", id);
  check("another user cannot see it", !peek.error && peek.data?.length === 0, peek.error?.message);
  const hijack = await b.from("integration_connections").update({ label: "Hijacked" }).eq("id", id).select("id");
  check("another user cannot change it", (hijack.data?.length ?? 0) === 0);
  const wipe = await b.from("integration_connections").delete().eq("id", id).select("id");
  check("another user cannot delete it", (wipe.data?.length ?? 0) === 0);

  const anon = await createClient(url!, publishable!, options).from("integration_connections").select("id");
  check("signed-out visitors see nothing", Boolean(anon.error) || anon.data?.length === 0);

  const claim = await a.from("profiles").upsert({ id: aId, app_person_id: "per_admin" });
  check("a user cannot link their profile to another person", Boolean(claim.error));

  const server = await admin.from("integration_connections").select("secret_ciphertext, label").eq("id", id).single();
  check("the server can read the ciphertext and the row is unchanged", server.data?.secret_ciphertext === ciphertext && server.data?.label === "E2E", server.error?.message);
}

async function app(appUrl: string) {
  let reachable = true;
  const page = await fetch(new URL("/integrations", appUrl), { redirect: "manual" }).catch(() => {
    reachable = false;
    return null;
  });
  if (!reachable || !page) {
    console.log(`SKIP  app checks: nothing answered at ${appUrl}`);
    return;
  }
  check("/integrations sends signed-out visitors to sign in", page.status >= 300 && page.status < 400 && /\/login/.test(page.headers.get("location") ?? ""), `status ${page.status}`);
  const login = await fetch(new URL("/login", appUrl));
  check("/login renders", login.ok, `status ${login.status}`);
  const hook = await fetch(new URL(`/api/webhooks/github/${randomUUID()}`, appUrl), { method: "POST", body: "{}", headers: { "x-github-event": "ping", "x-hub-signature-256": "sha256=00" } });
  check("an unknown webhook connection is refused", hook.status === 401, `status ${hook.status}`);
  const slack = await fetch(new URL(`/api/integrations/slack/${randomUUID()}`, appUrl), { method: "POST", body: "text=hi" });
  check("an unsigned Slack command is refused", slack.status === 401, `status ${slack.status}`);
}

async function main() {
  const missing = Object.entries({ NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishable, SUPABASE_SECRET_KEY: secret })
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length) {
    console.error(`Set ${missing.join(", ")} first (in .env or the environment).`);
    process.exit(2);
  }
  const admin = createClient(url!, secret!, options);
  const userIds: string[] = [];
  try {
    await database(admin, userIds);
  } catch (error) {
    check("database checks ran", false, error instanceof Error ? error.message : String(error));
  } finally {
    for (const id of userIds) {
      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) console.error(`Could not delete test user ${id}: ${error.message}`);
    }
  }
  if (process.env.APP_URL) await app(process.env.APP_URL);
  console.log(failures ? `\n${failures} check(s) failed.` : "\nAll checks passed.");
  process.exit(failures ? 1 : 0);
}

void main();
