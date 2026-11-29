import { HttpError, arr, basicAuth, rec, requestJson, str } from "@/lib/connectors/http";
import { getGraphToken, graphAppProblem } from "./msgraph";
import type { IntegrationKind, TestResult } from "./types";
import { isAllowedWebhookUrl, safePublicUrl } from "./urls";

/**
 * Every integration a user can connect, described once: the fields of its setup form,
 * the steps to get the credentials, how to test it, and what it unlocks. Adding or
 * removing an integration means changing this file (and its connector).
 */

export type Capability =
  | "code" // commits and pull requests
  | "work_items"
  | "deployments"
  | "issue_mirroring"
  | "webhook" // real-time updates pushed to /api/webhooks
  | "channel_read"
  | "mail_read"
  | "notify" // deliver questions to people
  | "chat_command"; // ask the assistant from the chat tool

export interface IntegrationField {
  key: string;
  label: string;
  /** Secrets are encrypted at rest and never sent back to the browser. */
  secret: boolean;
  required?: boolean;
  placeholder?: string;
  help?: string;
}

export interface SetupStep {
  title: string;
  body: string;
  link?: { label: string; href: string };
}

export interface InboundUrl {
  label: string;
  path: string;
  help: string;
  /** Only shown once this secret is saved. */
  needs: string;
}

export interface IntegrationDef {
  kind: IntegrationKind;
  label: string;
  description: string;
  fields: IntegrationField[];
  steps: SetupStep[];
  inbound: InboundUrl[];
  /** What the saved fields unlock. `present` holds the keys that have a value. */
  capabilities(present: Set<string>): Capability[];
  /** Cross-field validation before saving. Returns a message for the user, or null. */
  validate(settings: Record<string, string>, secrets: Record<string, string>): string | null;
  test(settings: Record<string, string>, secrets: Record<string, string>): Promise<TestResult>;
}

function failure(error: unknown, rejected: string): TestResult {
  if (error instanceof HttpError) {
    if (error.status === 401 || error.status === 403) return { ok: false, detail: rejected };
    if (error.status === 0) return { ok: false, detail: `Could not reach the service: ${error.message}.` };
    return { ok: false, detail: `The service answered ${error.message}.` };
  }
  return { ok: false, detail: "Unexpected error while contacting the service." };
}

// ---------------------------------------------------------------------------
// GitHub
// ---------------------------------------------------------------------------

const GITHUB_HEADERS = (token: string) => ({ Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "project-aid", Authorization: `Bearer ${token}` });

const github: IntegrationDef = {
  kind: "github",
  label: "GitHub",
  description: "Commits, pull requests, issues, deployments and Actions runs. Optionally mirrors tickets as issues and pushes changes in real time.",
  fields: [
    { key: "token", label: "Fine-grained personal access token", secret: true, required: true, placeholder: "github_pat_...", help: "Read access to the repositories you will connect." },
    { key: "testRepo", label: "Repository to check (optional)", secret: false, placeholder: "acme/web-app", help: "Used by Test connection to confirm the token can see it." },
    { key: "webhookSecret", label: "Webhook secret (optional)", secret: true, placeholder: "a long random string", help: "Only for real-time updates. Use the same value in the repository's webhook." },
  ],
  steps: [
    { title: "Create a token", body: "In GitHub open Settings, Developer settings, Fine-grained tokens, and generate a new token for the repositories you want to follow.", link: { label: "Create a fine-grained token", href: "https://github.com/settings/personal-access-tokens/new" } },
    { title: "Give it read permissions", body: "Repository permissions, read-only: Contents, Pull requests, Issues, Deployments, Actions and Metadata. Add Issues: read and write only if you want tickets mirrored as GitHub issues." },
    { title: "Paste it here and test", body: "Paste the token below, optionally name a repository to check, then Test connection and Save." },
    { title: "Optional: real-time updates", body: "Choose a webhook secret and save it here. Then in each repository open Settings, Webhooks, Add webhook: use the payload URL shown below, content type application/json, the same secret, and the events Pushes, Pull requests, Issues, Deployment statuses and Workflow runs." },
  ],
  inbound: [{ label: "Webhook payload URL", path: "/api/webhooks/github/{id}", help: "Repository Settings, Webhooks, Payload URL.", needs: "webhookSecret" }],
  capabilities: (present) => (present.has("token") ? ["code", "deployments", "issue_mirroring", ...(present.has("webhookSecret") ? (["webhook"] as const) : [])] : []),
  validate(settings) {
    if (settings.testRepo && !/^[\w.-]+\/[\w.-]+$/.test(settings.testRepo)) return "Write the repository as owner/name, for example acme/web-app.";
    return null;
  },
  async test(settings, secrets) {
    if (!secrets.token) return { ok: false, detail: "Enter a token first." };
    try {
      const user = rec(await requestJson("https://api.github.com/user", { headers: GITHUB_HEADERS(secrets.token) }));
      const login = str(user.login) ?? "your account";
      if (settings.testRepo) {
        try {
          await requestJson(`https://api.github.com/repos/${settings.testRepo.split("/").map(encodeURIComponent).join("/")}`, { headers: GITHUB_HEADERS(secrets.token) });
        } catch (error) {
          if (error instanceof HttpError && (error.status === 404 || error.status === 403)) return { ok: false, detail: `The token works (signed in as ${login}) but cannot see ${settings.testRepo}. Give the token access to that repository.` };
          throw error;
        }
        return { ok: true, detail: `Connected as ${login}; can read ${settings.testRepo}.` };
      }
      return { ok: true, detail: `Connected as ${login}.` };
    } catch (error) {
      return failure(error, "GitHub rejected the token. It may be expired, revoked or mistyped.");
    }
  },
};

// ---------------------------------------------------------------------------
// Azure DevOps / TFS
// ---------------------------------------------------------------------------

function azureBase(settings: Record<string, string>): string | null {
  if (settings.baseUrl) return safePublicUrl(settings.baseUrl)?.toString().replace(/\/$/, "") ?? null;
  if (settings.organization) return `https://dev.azure.com/${encodeURIComponent(settings.organization)}`;
  return null;
}

const azureDevOps: IntegrationDef = {
  kind: "azure_devops",
  label: "Azure DevOps / TFS",
  description: "Commits, pull requests and work items from Azure DevOps Services or an internet-reachable Azure DevOps Server (TFS).",
  fields: [
    { key: "organization", label: "Organization (Azure DevOps Services)", secret: false, placeholder: "contoso", help: "The name in https://dev.azure.com/contoso. Leave empty for a server URL." },
    { key: "baseUrl", label: "Server or collection URL (Azure DevOps Server / TFS)", secret: false, placeholder: "https://tfs.contoso.com/tfs/DefaultCollection", help: "Must be https and reachable from the internet." },
    { key: "pat", label: "Personal access token", secret: true, required: true, placeholder: "52 characters" },
  ],
  steps: [
    { title: "Create a personal access token", body: "In Azure DevOps open User settings, Personal access tokens, New Token. Pick the organization and an expiry date.", link: { label: "How to create a token", href: "https://learn.microsoft.com/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate" } },
    { title: "Choose the scopes", body: "Custom defined: Code (Read) and Work Items (Read). Nothing else is needed." },
    { title: "Enter the organization and token", body: "Fill in the organization name (or the server URL for Azure DevOps Server), paste the token, then Test connection and Save. You choose the project and repository when you add the source to a project." },
  ],
  inbound: [],
  capabilities: (present) => (present.has("pat") ? ["code", "work_items"] : []),
  validate(settings) {
    if (!settings.organization && !settings.baseUrl) return "Enter the organization name or the server URL.";
    if (settings.organization && !/^[\w.-]{1,100}$/.test(settings.organization)) return "The organization name can only contain letters, digits, dots, dashes and underscores.";
    if (settings.baseUrl && !safePublicUrl(settings.baseUrl)) return "The server URL must start with https:// and be reachable from the internet.";
    return null;
  },
  async test(settings, secrets) {
    if (!secrets.pat) return { ok: false, detail: "Enter a personal access token first." };
    const base = azureBase(settings);
    if (!base) return { ok: false, detail: "Enter the organization name or an https server URL." };
    try {
      const data = rec(await requestJson(`${base}/_apis/projects?$top=100&api-version=7.1`, { headers: { Authorization: basicAuth("", secrets.pat), Accept: "application/json" } }));
      const count = arr(data.value).length;
      return { ok: true, detail: `Connected. The token can see ${count} project${count === 1 ? "" : "s"}.` };
    } catch (error) {
      // A rejected token is answered with an HTML sign-in page rather than JSON.
      if (error instanceof HttpError && error.message === "response was not valid JSON") return { ok: false, detail: "Azure DevOps rejected the token. Check that it is valid for this organization." };
      if (error instanceof HttpError && error.status === 404) return { ok: false, detail: "That organization or server URL was not found." };
      return failure(error, "Azure DevOps rejected the token. Check that it is valid and has Code (Read) and Work Items (Read).");
    }
  },
};

// ---------------------------------------------------------------------------
// Slack
// ---------------------------------------------------------------------------

const slack: IntegrationDef = {
  kind: "slack",
  label: "Slack",
  description: "Read project channels, deliver questions to the team, and ask the assistant with a slash command. Set up any of the three.",
  fields: [
    { key: "botToken", label: "Bot token (to read channels)", secret: true, placeholder: "xoxb-...", help: "Needs channels:history. Invite the bot to each channel." },
    { key: "webhookUrl", label: "Incoming webhook URL (to deliver questions)", secret: true, placeholder: "https://hooks.slack.com/services/...", help: "Questions to the team are posted to this channel." },
    { key: "signingSecret", label: "Signing secret (for the slash command)", secret: true, placeholder: "32 characters", help: "From Basic Information in your Slack app." },
  ],
  steps: [
    { title: "Create a Slack app", body: "Create an app from scratch in your workspace. You only need to do this once.", link: { label: "Open Slack apps", href: "https://api.slack.com/apps?new_app=1" } },
    { title: "To read channels", body: "OAuth & Permissions, Bot Token Scopes: add channels:history and channels:read (groups:history for private channels). Install the app, copy the Bot User OAuth Token (xoxb-...) and invite the bot to each channel with /invite." },
    { title: "To deliver questions", body: "Incoming Webhooks: turn them on, Add New Webhook to Workspace, pick the channel and copy the URL." },
    { title: "To ask from Slack", body: "Slash Commands, Create New Command (for example /aid) with the request URL shown below. Copy the Signing Secret from Basic Information. Add your Slack member id to your profile under Settings, People." },
  ],
  inbound: [{ label: "Slash command request URL", path: "/api/integrations/slack/{id}", help: "Slack app, Slash Commands, Request URL.", needs: "signingSecret" }],
  capabilities: (present) => [
    ...(present.has("botToken") ? (["channel_read"] as const) : []),
    ...(present.has("webhookUrl") ? (["notify"] as const) : []),
    ...(present.has("signingSecret") ? (["chat_command"] as const) : []),
  ],
  validate(_settings, secrets) {
    if (!secrets.botToken && !secrets.webhookUrl && !secrets.signingSecret) return "Fill in at least one of the bot token, webhook URL or signing secret.";
    if (secrets.botToken && !/^xox[bp]-/.test(secrets.botToken)) return "The bot token starts with xoxb-.";
    if (secrets.webhookUrl && !isAllowedWebhookUrl("slack", secrets.webhookUrl)) return "The webhook URL must start with https://hooks.slack.com/.";
    if (secrets.signingSecret && !/^[0-9a-f]{20,}$/i.test(secrets.signingSecret)) return "The signing secret is the hexadecimal value from Basic Information.";
    return null;
  },
  async test(settings, secrets) {
    const problem = this.validate(settings, secrets);
    if (problem) return { ok: false, detail: problem };
    const parts: string[] = [];
    if (secrets.botToken) {
      try {
        const data = rec(await requestJson("https://slack.com/api/auth.test", { method: "POST", headers: { Authorization: `Bearer ${secrets.botToken}` } }));
        if (data.ok !== true) return { ok: false, detail: `Slack rejected the bot token (${str(data.error) ?? "unknown error"}).` };
        parts.push(`Bot ${str(data.user) ?? ""} connected to ${str(data.team) ?? "the workspace"}.`.replace("  ", " "));
      } catch (error) {
        return failure(error, "Slack rejected the bot token.");
      }
    }
    if (secrets.webhookUrl) parts.push("Webhook URL looks right (use Send test message to post to the channel).");
    if (secrets.signingSecret) parts.push("Signing secret saved for the slash command.");
    return { ok: true, detail: parts.join(" ") };
  },
};

// ---------------------------------------------------------------------------
// Microsoft Teams (and Outlook, through the same Entra app)
// ---------------------------------------------------------------------------

const teams: IntegrationDef = {
  kind: "teams",
  label: "Microsoft Teams",
  description: "Deliver questions to a Teams channel, @mention the assistant, and (with an Entra app) read channel messages and Outlook mail. Set up any of them.",
  fields: [
    { key: "webhookUrl", label: "Workflows webhook URL (to deliver questions)", secret: true, placeholder: "https://...logic.azure.com/workflows/...", help: "From the channel's Workflows: Post to a channel when a webhook request is received." },
    { key: "outgoingToken", label: "Outgoing webhook security token (to @mention the assistant)", secret: true, placeholder: "base64 value shown once by Teams" },
    { key: "tenantId", label: "Directory (tenant) id", secret: false, placeholder: "00000000-0000-0000-0000-000000000000", help: "Only to read channel messages or mail." },
    { key: "clientId", label: "Application (client) id", secret: false, placeholder: "00000000-0000-0000-0000-000000000000" },
    { key: "clientSecret", label: "Client secret", secret: true, placeholder: "secret value from Certificates & secrets" },
  ],
  steps: [
    { title: "To deliver questions to a channel", body: "In Teams open the channel's menu (...), Workflows, and pick \"Post to a channel when a webhook request is received\". Finish the wizard and copy the URL it shows." },
    { title: "To @mention the assistant", body: "Open the team, Manage team, Apps, Create an outgoing webhook. Use the callback URL shown below, then copy the security token Teams shows once. Add your Teams name to your profile under Settings, People.", link: { label: "About outgoing webhooks", href: "https://learn.microsoft.com/microsoftteams/platform/webhooks-and-connectors/how-to/add-outgoing-webhook" } },
    { title: "Optional: read channel messages and mail", body: "In the Entra admin center register an app, create a client secret, and add Microsoft Graph application permissions ChannelMessage.Read.All (and Mail.Read for Outlook). A tenant administrator must grant consent. Reading channel messages with application permissions is a protected Microsoft API that may need Microsoft's approval.", link: { label: "Register an app in Entra", href: "https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade" } },
  ],
  inbound: [{ label: "Outgoing webhook callback URL", path: "/api/integrations/teams/{id}", help: "Teams, Create an outgoing webhook, Callback URL.", needs: "outgoingToken" }],
  capabilities: (present) => [
    ...(present.has("webhookUrl") ? (["notify"] as const) : []),
    ...(present.has("outgoingToken") ? (["chat_command"] as const) : []),
    ...(present.has("tenantId") && present.has("clientId") && present.has("clientSecret") ? (["channel_read", "mail_read"] as const) : []),
  ],
  validate(settings, secrets) {
    const anyApp = Boolean(settings.tenantId || settings.clientId || secrets.clientSecret);
    if (!secrets.webhookUrl && !secrets.outgoingToken && !anyApp) return "Fill in at least the webhook URL, the outgoing webhook token, or the Entra app details.";
    if (secrets.webhookUrl && !isAllowedWebhookUrl("teams", secrets.webhookUrl)) return "That does not look like a Teams Workflows webhook URL (it should be on logic.azure.com or powerplatform.com).";
    if (secrets.outgoingToken && Buffer.from(secrets.outgoingToken, "base64").length < 16) return "The outgoing webhook token is the base64 value Teams showed when you created the webhook.";
    if (anyApp) return graphAppProblem({ tenantId: settings.tenantId, clientId: settings.clientId, clientSecret: secrets.clientSecret });
    return null;
  },
  async test(settings, secrets) {
    const problem = this.validate(settings, secrets);
    if (problem) return { ok: false, detail: problem };
    const parts: string[] = [];
    if (settings.tenantId && settings.clientId && secrets.clientSecret) {
      try {
        await getGraphToken({ tenantId: settings.tenantId, clientId: settings.clientId, clientSecret: secrets.clientSecret });
        parts.push("Signed in to Microsoft Graph with the Entra app.");
      } catch (error) {
        return failure(error, "Microsoft rejected the app credentials.");
      }
    }
    if (secrets.webhookUrl) parts.push("Webhook URL looks right (use Send test message to post to the channel).");
    if (secrets.outgoingToken) parts.push("Outgoing webhook token saved.");
    return { ok: true, detail: parts.join(" ") };
  },
};

export const INTEGRATIONS: Record<IntegrationKind, IntegrationDef> = { github, azure_devops: azureDevOps, slack, teams };

export function integrationDef(kind: string): IntegrationDef | undefined {
  return (INTEGRATIONS as Record<string, IntegrationDef | undefined>)[kind];
}

export function capabilitiesFor(kind: IntegrationKind, settings: Record<string, string>, secretHints: Record<string, string>): Capability[] {
  const present = new Set([...Object.keys(secretHints), ...Object.entries(settings).filter(([, value]) => value).map(([key]) => key)]);
  return INTEGRATIONS[kind].capabilities(present);
}
