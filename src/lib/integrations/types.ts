/** Integrations a user connects with their own credentials. Email is platform-wide. */
export type IntegrationKind = "github" | "azure_devops" | "slack" | "teams";

export const INTEGRATION_KINDS: IntegrationKind[] = ["github", "azure_devops", "slack", "teams"];

export type ConnectionStatus = "untested" | "ok" | "error";

/** What the browser may see of a connection: never the secrets. */
export interface ConnectionRecord {
  id: string;
  /** Owner key: the Supabase user id, or the person id when Supabase is not configured. */
  userId: string;
  kind: IntegrationKind;
  label: string;
  settings: Record<string, string>;
  /** For example { token: "ends in 1a2b" }. */
  secretHints: Record<string, string>;
  status: ConnectionStatus;
  statusDetail?: string;
  lastCheckedAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** Server-only: a connection with its decrypted secrets. */
export interface ResolvedConnection extends ConnectionRecord {
  secrets: Record<string, string>;
}

export interface TestResult {
  ok: boolean;
  detail: string;
}
