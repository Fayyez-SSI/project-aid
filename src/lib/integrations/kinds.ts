import type { DeployTarget, MessageChannel, SourceKind } from "@/lib/types";
import type { Capability } from "./catalog";
import type { IntegrationKind } from "./types";

/** Plain lookup tables, safe to import from client components. */

/** Which integration supplies the credential of each source kind. */
export const SOURCE_INTEGRATION: Partial<Record<SourceKind, IntegrationKind>> = {
  github: "github",
  "azure-devops": "azure_devops",
  slack: "slack",
  teams: "teams",
  outlook: "teams",
};

/** What a connection must be able to do for each source kind. */
export const SOURCE_CAPABILITY: Partial<Record<SourceKind, Capability>> = {
  github: "code",
  "azure-devops": "code",
  slack: "channel_read",
  teams: "channel_read",
  outlook: "mail_read",
};

export const DEPLOY_INTEGRATION: Partial<Record<DeployTarget["provider"], IntegrationKind>> = { github: "github" };

export const NOTIFY_INTEGRATION: Partial<Record<MessageChannel, IntegrationKind>> = { slack: "slack", teams: "teams" };

export const INTEGRATION_LABELS: Record<IntegrationKind, string> = {
  github: "GitHub",
  azure_devops: "Azure DevOps",
  slack: "Slack",
  teams: "Microsoft Teams",
};
