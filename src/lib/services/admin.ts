import { AccessError, assertAdmin, assertWrite, createApiToken, visibleProjects } from "@/lib/auth/access";
import { config } from "@/lib/config";
import { listConnectors, listMessengers } from "@/lib/connectors";
import { sendSystemEmail } from "@/lib/connectors/messengers";
import type { SendResult } from "@/lib/connectors/types";
import { credentialsKey } from "@/lib/integrations/crypto";
import { llmStatus, type LlmStatus } from "@/lib/llm";
import { audit, rateLimit } from "@/lib/security/audit";
import { getStore, resetStore } from "@/lib/store";
import type { Actor, ApiToken, AuditEntry } from "@/lib/types";
import { byNewest } from "@/lib/util";

export interface SetupCheck {
  id: string;
  label: string;
  ok: boolean;
  /** required = the platform is not safe or usable without it. */
  level: "required" | "recommended" | "optional";
  detail: string;
  env?: string;
}

export interface SetupStatus {
  llm: LlmStatus;
  store: "memory" | "redis";
  baseUrl: string;
  checks: SetupCheck[];
  connectors: { kind: string; label: string; defaultSecretEnv?: string; hasDefaultSecret: boolean }[];
  messengers: { channel: string; label: string; configured: boolean }[];
}

/** What is and is not configured. Reports only presence, never values. */
function credentialKeyCheck(): SetupCheck {
  let problem: string | undefined;
  try {
    credentialsKey();
  } catch (error) {
    problem = error instanceof Error ? error.message : "The key is not valid.";
  }
  const set = Boolean(config.credentialsKey);
  return {
    id: "credentials-key",
    label: "Credential encryption key",
    ok: set && !problem,
    level: "required",
    env: "CREDENTIALS_ENCRYPTION_KEY",
    detail: problem ?? (set ? "Saved integration credentials are encrypted with your key." : "Not set: a development-only key is in use. Set 32 random bytes (base64) before real users save credentials."),
  };
}

function authChecks(): SetupCheck[] {
  if (config.authMode === "supabase") {
    return [
      { id: "supabase", label: "Supabase Auth", ok: config.supabaseConfigured, level: "required", env: "NEXT_PUBLIC_SUPABASE_URL", detail: "People sign in with Supabase Auth (email and password)." },
      { id: "supabase-secret", label: "Supabase secret key", ok: Boolean(config.supabaseSecretKey), level: "required", env: "SUPABASE_SECRET_KEY", detail: config.supabaseSecretKey ? "Server work (sync, webhooks, cron) can use saved credentials." : "Not set: new accounts are not linked to profiles, and scheduled syncs cannot use saved credentials." },
      { id: "admins", label: "Administrators", ok: config.adminEmails.length > 0, level: "recommended", env: "ADMIN_EMAILS", detail: config.adminEmails.length ? `${config.adminEmails.length} administrator email${config.adminEmails.length === 1 ? "" : "s"} configured.` : "Not set: nobody becomes an administrator on sign-up." },
      {
        id: "signup",
        label: "Who may sign up",
        ok: config.allowedSignupEmails.length + config.allowedSignupDomains.length > 0,
        level: "recommended",
        env: "ALLOWED_SIGNUP_DOMAINS",
        detail: config.allowedSignupEmails.length + config.allowedSignupDomains.length ? "Sign-up is limited to the allowed emails and domains." : "Not set: anyone with the link can create an account (as a project director with no projects).",
      },
      credentialKeyCheck(),
    ];
  }
  return [
    { id: "auth", label: "Session signing secret", ok: Boolean(process.env.AUTH_SECRET), level: "required", env: "AUTH_SECRET", detail: process.env.AUTH_SECRET ? "Sessions are signed with your secret." : config.isProduction ? "Not set: nobody can sign in. Set a long random value." : "Not set: a development-only default is in use." },
    { id: "demo", label: "Demo account password", ok: Boolean(process.env.DEMO_PASSWORD), level: "required", env: "DEMO_PASSWORD", detail: process.env.DEMO_PASSWORD ? "Demo accounts use your password." : config.isProduction ? "Not set: the seeded demo accounts cannot sign in." : "Not set: the development default demo1234 is in use." },
    { ...credentialKeyCheck(), level: "recommended" },
  ];
}

function emailCheck(): SetupCheck {
  const smtp = config.smtp;
  if (smtp) return { id: "email", label: "System email", ok: Boolean(smtp.user && smtp.password), level: "recommended", env: "SMTP_HOST", detail: smtp.user && smtp.password ? `Email is sent through ${smtp.host} as ${config.emailFrom}.` : "SMTP_HOST is set but SMTP_USER or SMTP_PASSWORD is missing." };
  if (config.resendApiKey) return { id: "email", label: "System email", ok: true, level: "recommended", env: "RESEND_API_KEY", detail: `Email is sent through Resend as ${config.emailFrom}.` };
  return { id: "email", label: "System email", ok: false, level: "recommended", env: "SMTP_HOST", detail: "Not set: projects that notify by email record the message as stubbed. Set SMTP_HOST, SMTP_USER and SMTP_PASSWORD (a Gmail app password works)." };
}

export function getSetupStatus(): SetupStatus {
  const store = config.storeKind;
  const checks: SetupCheck[] = [
    ...authChecks(),
    emailCheck(),
    config.litellmBaseUrl
      ? { id: "llm", label: "LiteLLM gateway", ok: true, level: "recommended", env: "LITELLM_BASE_URL", detail: `Every model call goes through LiteLLM: reasoning on "${config.litellmSmartModel}", summarising on "${config.litellmCheapModel}"${config.litellmLocalModel ? `, private code on "${config.litellmLocalModel}"` : ""}.` }
      : { id: "llm", label: "Model access", ok: config.anthropicConfigured, level: "recommended", env: "ANTHROPIC_API_KEY", detail: config.anthropicConfigured ? `Agents reason on ${config.smartModel} and summarise on ${config.cheapModel}, called directly.` : "Not set: every agent runs on its deterministic fallback. Set ANTHROPIC_API_KEY, or LITELLM_BASE_URL to use a LiteLLM gateway." },
    { id: "store", label: "Durable storage", ok: store === "redis", level: "recommended", env: "UPSTASH_REDIS_REST_URL", detail: store === "redis" ? "Data is stored in Redis." : "Using the in-memory store. On serverless hosting, data resets when an instance restarts; connect Upstash Redis (Vercel Marketplace) for persistence." },
    {
      id: "local",
      label: "Local model for private code",
      ok: Boolean(config.localLlmBaseUrl || (config.litellmBaseUrl && config.litellmLocalModel)),
      level: "optional",
      env: config.litellmBaseUrl ? "LITELLM_LOCAL_MODEL" : "LOCAL_LLM_BASE_URL",
      detail:
        config.litellmBaseUrl && config.litellmLocalModel
          ? `Projects in "local" privacy mode summarise code on "${config.litellmLocalModel}" through LiteLLM.`
          : config.localLlmBaseUrl
            ? `Projects in "local" privacy mode summarise code on ${config.localLlmModel}.`
            : "Not set: projects in \"local\" privacy mode summarise from commit metadata only.",
    },
    { id: "cron", label: "Scheduled sync secret", ok: Boolean(config.cronSecret), level: "optional", env: "CRON_SECRET", detail: config.cronSecret ? "The scheduled sync endpoint is protected." : "Not set: the scheduled sync endpoint refuses all calls." },
    { id: "github-webhook", label: "Shared GitHub webhook secret", ok: Boolean(config.githubWebhookSecret), level: "optional", env: "GITHUB_WEBHOOK_SECRET", detail: config.githubWebhookSecret ? "The shared GitHub webhook endpoint is verified." : `Not needed when people connect GitHub under Integrations; each connection has its own webhook URL.` },
    { id: "teams", label: "Shared Teams webhook", ok: Boolean(config.teamsWebhookUrl), level: "optional", env: "TEAMS_WEBHOOK_URL", detail: config.teamsWebhookUrl ? "Projects without their own Teams connection post here." : "Not needed when projects choose a Teams connection for notifications." },
    { id: "slack", label: "Shared Slack webhook", ok: Boolean(config.slackWebhookUrl), level: "optional", env: "SLACK_WEBHOOK_URL", detail: config.slackWebhookUrl ? "Projects without their own Slack connection post here." : "Not needed when projects choose a Slack connection for notifications." },
  ];
  return {
    llm: llmStatus(),
    store,
    baseUrl: config.baseUrl,
    checks,
    connectors: listConnectors().map((connector) => ({ kind: connector.kind, label: connector.label, defaultSecretEnv: connector.defaultSecretEnv, hasDefaultSecret: Boolean(config.secret(connector.defaultSecretEnv)) })),
    messengers: listMessengers().map((messenger) => ({ channel: messenger.channel, label: messenger.label, configured: messenger.isConfigured() })),
  };
}

/** Sends a test email to the administrator's own address. */
export async function sendTestEmail(actor: Actor): Promise<SendResult> {
  assertWrite(actor);
  assertAdmin(actor);
  if (!rateLimit(`test-email:${actor.id}`, 5, 10 * 60_000).ok) throw new Error("Too many test emails. Wait a few minutes.");
  const store = await getStore();
  const email = (await store.get("people", actor.id))?.email;
  if (!email) throw new Error("Your profile has no email address.");
  const result = await sendSystemEmail({ to: email, subject: "Project Aid test email", text: `This is a test email from Project Aid at ${config.baseUrl}. If you can read it, system email works.` });
  await audit(actor, "admin.test_email", { detail: result.status });
  return result;
}

export async function resetDemo(actor: Actor): Promise<void> {
  assertWrite(actor);
  assertAdmin(actor);
  await resetStore();
  await audit(actor, "admin.demo_reset");
}

export async function listAudit(actor: Actor, limit = 100): Promise<(AuditEntry & { actorName: string; projectName?: string })[]> {
  const store = await getStore();
  const projects = await visibleProjects(actor);
  const projectNames = new Map(projects.map((project) => [project.id, project.name]));
  const people = new Map((await store.list("people")).map((person) => [person.id, person.name]));
  return (await store.list("audit"))
    .filter((entry) => actor.role === "admin" || entry.actorId === actor.id || (entry.projectId !== undefined && projectNames.has(entry.projectId)))
    .sort(byNewest((entry) => entry.at))
    .slice(0, limit)
    .map((entry) => ({ ...entry, actorName: entry.actorId === "system" ? "Project Aid" : (people.get(entry.actorId) ?? entry.actorId), projectName: entry.projectId ? projectNames.get(entry.projectId) : undefined }));
}

export type TokenView = Omit<ApiToken, "tokenHash">;

export async function listTokens(actor: Actor): Promise<TokenView[]> {
  const store = await getStore();
  return (await store.list("tokens"))
    .filter((token) => token.userId === actor.id)
    .sort(byNewest((token) => token.createdAt))
    .map(({ tokenHash: _hash, ...rest }) => rest);
}

/** Creates a personal access token for MCP and API clients. The secret is returned once. */
export async function createToken(actor: Actor, name: string, scope: "read" | "write"): Promise<{ token: string; record: TokenView }> {
  if (actor.via !== "session") throw new AccessError("Tokens can only be created from the portal.");
  assertWrite(actor);
  const { token, record } = await createApiToken(actor, name, scope === "write" ? ["read", "write"] : ["read"]);
  await audit(actor, "token.created", { target: record.id, detail: `${record.name} (${scope})` });
  const { tokenHash: _hash, ...view } = record;
  return { token, record: view };
}

export async function revokeToken(actor: Actor, tokenId: string): Promise<void> {
  const store = await getStore();
  const token = await store.get("tokens", tokenId);
  if (!token || token.userId !== actor.id) throw new AccessError("Token not found", 404);
  await store.remove("tokens", tokenId);
  await audit(actor, "token.revoked", { target: tokenId });
}
