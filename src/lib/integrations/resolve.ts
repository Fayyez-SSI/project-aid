import { config } from "@/lib/config";
import { errorDetail } from "@/lib/connectors/http";
import { getStore } from "@/lib/store";
import type { DeployTarget, Person, Project, SourceConfig, SourceKind } from "@/lib/types";
import { aadFor, decryptSecrets } from "./crypto";
import { getGraphToken } from "./msgraph";
import { getConnectionRepo } from "./repo";
import { isAllowedWebhookUrl } from "./urls";
import type { IntegrationKind, ResolvedConnection } from "./types";

/**
 * Server-side credential resolution for sync, delivery, cron and webhooks.
 * Nothing here is ever returned to the browser.
 */

/** Which integration supplies the credential of each source kind. */
export const SOURCE_INTEGRATION: Partial<Record<SourceKind, IntegrationKind>> = {
  github: "github",
  "azure-devops": "azure_devops",
  slack: "slack",
  teams: "teams",
  outlook: "teams",
};

export const DEPLOY_INTEGRATION: Partial<Record<DeployTarget["provider"], IntegrationKind>> = { github: "github" };

// --- host environment variables (administrators only) -----------------------------

const DEFAULT_SECRET_ENVS = ["GITHUB_TOKEN", "AZURE_DEVOPS_PAT", "JIRA_API_TOKEN", "MS_GRAPH_TOKEN", "TEAMS_GRAPH_TOKEN", "SLACK_BOT_TOKEN", "VERCEL_TOKEN"];

/**
 * Environment variables a source may name as its credential. Without this list a
 * director could name any server secret (for example SUPABASE_SECRET_KEY) and point the
 * source at a server they control. Extra names: SOURCE_SECRET_ENVS, or the PA_SOURCE_ prefix.
 */
export function isAllowedSecretEnv(name: string | undefined): boolean {
  if (!name) return false;
  if (DEFAULT_SECRET_ENVS.includes(name)) return true;
  if (/^PA_SOURCE_[A-Z0-9_]{1,50}$/.test(name)) return true;
  const extra = (process.env.SOURCE_SECRET_ENVS ?? "").split(/[,;\s]+/).filter(Boolean);
  return extra.includes(name);
}

export function secretFromEnv(name: string | undefined): string | undefined {
  return isAllowedSecretEnv(name) ? config.secret(name) : undefined;
}

// --- connections ---------------------------------------------------------------

/** The key that owns a person's connections: their Supabase user id, or their person id without Supabase. */
export function ownerKeyOf(person: Pick<Person, "id" | "authUserId"> | { id: string; authUserId?: string }): string | undefined {
  return config.authMode === "supabase" ? person.authUserId : person.id;
}

export type Resolution = { ok: true; connection: ResolvedConnection } | { ok: false; detail: string };

/** Loads and decrypts a connection, checking that it belongs to the given person. */
export async function resolveConnection(connectionId: string, ownerPersonId: string | undefined): Promise<Resolution> {
  if (!ownerPersonId) return { ok: false, detail: "This source has no connection owner. Choose a connection in the source settings." };
  const store = await getStore();
  const owner = await store.get("people", ownerPersonId);
  const ownerKey = owner ? ownerKeyOf(owner) : undefined;
  if (!owner || !ownerKey) return { ok: false, detail: "The person who connected this source can no longer sign in. Choose another connection." };
  let found;
  try {
    found = await getConnectionRepo().readWithCiphertext(connectionId);
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : "Saved credentials could not be loaded." };
  }
  if (!found || found.record.userId !== ownerKey) return { ok: false, detail: `${owner.name}'s connection was removed. Reconnect it under Integrations, or choose another connection.` };
  let secrets: Record<string, string> = {};
  if (found.ciphertext) {
    try {
      secrets = decryptSecrets(found.ciphertext, aadFor(connectionId, ownerKey));
    } catch {
      return { ok: false, detail: "The saved credentials could not be decrypted (the server's encryption key may have changed). Enter them again under Integrations." };
    }
  }
  return { ok: true, connection: { ...found.record, secrets } };
}

/** Reads a connection by id alone. Only for endpoints that then verify a signature made with its secret. */
export async function resolveConnectionById(connectionId: string): Promise<ResolvedConnection | null> {
  let found;
  try {
    found = await getConnectionRepo().readWithCiphertext(connectionId);
  } catch {
    return null;
  }
  if (!found) return null;
  try {
    const secrets = found.ciphertext ? decryptSecrets(found.ciphertext, aadFor(connectionId, found.record.userId)) : {};
    return { ...found.record, secrets };
  } catch {
    return null;
  }
}

/** Records a failure on the connection so its owner sees it under Integrations. */
export async function markConnectionProblem(connection: ResolvedConnection, detail: string): Promise<void> {
  await getConnectionRepo()
    .setStatusAsServer(connection.id, connection.userId, "error", detail)
    .catch(() => undefined);
}

// --- preparing sources and deployment targets --------------------------------------

export const CONNECTION_SECRET_PREFIX = "conn:";

export interface Prepared<T> {
  /** The source or target to hand to the connector (connection settings merged in). */
  item: T;
  /** Secrets the connector may read through ctx.secret(). */
  secrets: Record<string, string>;
  /** Set when the credential cannot be used; the connector is not called. */
  problem?: string;
  connection?: ResolvedConnection;
}

async function tokenFor(sourceKind: SourceKind | "deploy-github", connection: ResolvedConnection): Promise<{ token?: string; problem?: string }> {
  const { secrets, settings } = connection;
  switch (sourceKind) {
    case "github":
    case "deploy-github":
      return secrets.token ? { token: secrets.token } : { problem: "This GitHub connection has no token. Add one under Integrations." };
    case "azure-devops":
      return secrets.pat ? { token: secrets.pat } : { problem: "This Azure DevOps connection has no token. Add one under Integrations." };
    case "slack":
      return secrets.botToken ? { token: secrets.botToken } : { problem: "This Slack connection has no bot token, so it cannot read channels. Add one under Integrations." };
    case "teams":
    case "outlook": {
      if (!settings.tenantId || !settings.clientId || !secrets.clientSecret) return { problem: "Reading messages needs the Entra app details on this Teams connection. Add them under Integrations." };
      try {
        return { token: await getGraphToken({ tenantId: settings.tenantId, clientId: settings.clientId, clientSecret: secrets.clientSecret }) };
      } catch (error) {
        return { problem: errorDetail(error) };
      }
    }
    default:
      return { problem: "This kind of source cannot use an integration connection." };
  }
}

/** Defaults a connection contributes to a source's settings (the source's own values win). */
function connectionDefaults(sourceKind: SourceKind, connection: ResolvedConnection): Record<string, string> {
  if (sourceKind === "azure-devops") {
    const out: Record<string, string> = {};
    if (connection.settings.organization) out.organization = connection.settings.organization;
    if (connection.settings.baseUrl) out.baseUrl = connection.settings.baseUrl;
    return out;
  }
  return {};
}

export async function prepareSource(source: SourceConfig): Promise<Prepared<SourceConfig>> {
  if (!source.connectionId) return { item: source, secrets: {} };
  const resolution = await resolveConnection(source.connectionId, source.connectionOwnerId);
  if (!resolution.ok) return { item: source, secrets: {}, problem: resolution.detail };
  const { token, problem } = await tokenFor(source.kind, resolution.connection);
  if (problem || !token) return { item: source, secrets: {}, problem: problem ?? "No credential.", connection: resolution.connection };
  if (source.kind === "outlook" && !source.config.mailbox) return { item: source, secrets: {}, problem: "With an Entra app, Outlook needs the mailbox address to read. Set it in the source settings.", connection: resolution.connection };
  const key = `${CONNECTION_SECRET_PREFIX}${source.id}`;
  return {
    item: { ...source, config: { ...connectionDefaults(source.kind, resolution.connection), ...source.config }, secretEnv: key },
    secrets: { [key]: token },
    connection: resolution.connection,
  };
}

export async function prepareDeployTarget(target: DeployTarget): Promise<Prepared<DeployTarget>> {
  if (!target.connectionId) return { item: target, secrets: {} };
  const resolution = await resolveConnection(target.connectionId, target.connectionOwnerId);
  if (!resolution.ok) return { item: target, secrets: {}, problem: resolution.detail };
  if (target.provider !== "github") return { item: target, secrets: {}, problem: "This deployment provider cannot use an integration connection." };
  const { token, problem } = await tokenFor("deploy-github", resolution.connection);
  if (problem || !token) return { item: target, secrets: {}, problem: problem ?? "No credential.", connection: resolution.connection };
  const key = `${CONNECTION_SECRET_PREFIX}${target.id}`;
  return { item: { ...target, secretEnv: key }, secrets: { [key]: token }, connection: resolution.connection };
}

/**
 * The webhook a project's Slack or Teams notifications go to. Without a connection the
 * host variables (SLACK_WEBHOOK_URL / TEAMS_WEBHOOK_URL) still apply.
 */
export async function notifyWebhook(project: Pick<Project, "notifyChannel" | "notifyConnectionId" | "notifyConnectionOwnerId">): Promise<{ url?: string; problem?: string }> {
  const channel = project.notifyChannel;
  if ((channel !== "slack" && channel !== "teams") || !project.notifyConnectionId) return {};
  const resolution = await resolveConnection(project.notifyConnectionId, project.notifyConnectionOwnerId);
  if (!resolution.ok) return { problem: resolution.detail };
  const url = resolution.connection.secrets.webhookUrl;
  if (!url) return { problem: `The ${channel === "slack" ? "Slack" : "Teams"} connection "${resolution.connection.label}" has no webhook URL for notifications.` };
  if (!isAllowedWebhookUrl(channel, url)) return { problem: "The saved webhook URL is not an allowed Slack or Teams address." };
  return { url };
}

/** The GitHub token for a source: its connection's token, or an allowlisted host variable. */
export async function githubTokenForSource(source: SourceConfig): Promise<string | undefined> {
  if (source.connectionId) {
    const prepared = await prepareSource(source);
    return prepared.problem ? undefined : prepared.secrets[`${CONNECTION_SECRET_PREFIX}${source.id}`];
  }
  return secretFromEnv(source.secretEnv ?? "GITHUB_TOKEN");
}
