import { config } from "@/lib/config";
import { getStore } from "@/lib/store";
import type { StoredConnection } from "@/lib/types";
import { nowIso } from "@/lib/util";
import { INTEGRATION_KINDS, type ConnectionRecord, type ConnectionStatus, type IntegrationKind } from "./types";

/**
 * Persistence for integration connections.
 *
 * - Owner-scoped methods run as the signed-in user: with Supabase they go through the
 *   user's session, so row-level security decides what is visible. They also filter by
 *   owner explicitly, as a second line of defence.
 * - `readWithCiphertext` and `setStatusAsServer` are for server work without a user
 *   session (sync, cron, webhooks). They use the service role and must never be
 *   reachable from a request without an ownership check by the caller.
 */
export interface ConnectionRepo {
  readonly kind: "supabase" | "store";
  listForOwner(ownerKey: string): Promise<ConnectionRecord[]>;
  getForOwner(ownerKey: string, id: string): Promise<ConnectionRecord | null>;
  insert(ownerKey: string, row: NewConnectionRow): Promise<ConnectionRecord>;
  update(ownerKey: string, id: string, patch: ConnectionPatch): Promise<ConnectionRecord | null>;
  remove(ownerKey: string, id: string): Promise<boolean>;
  readWithCiphertext(id: string): Promise<{ record: ConnectionRecord; ciphertext?: string } | null>;
  setStatusAsServer(id: string, ownerKey: string, status: ConnectionStatus, detail?: string): Promise<void>;
}

export interface NewConnectionRow {
  id: string;
  kind: IntegrationKind;
  label: string;
  settings: Record<string, string>;
  ciphertext?: string;
  hints: Record<string, string>;
  status: ConnectionStatus;
  statusDetail?: string;
  lastCheckedAt?: string;
}

export interface ConnectionPatch {
  label?: string;
  settings?: Record<string, string>;
  ciphertext?: string | null;
  hints?: Record<string, string>;
  status?: ConnectionStatus;
  statusDetail?: string | null;
  lastCheckedAt?: string;
}

export class ConnectionStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConnectionStoreError";
  }
}

function asKind(value: unknown): IntegrationKind {
  return INTEGRATION_KINDS.includes(value as IntegrationKind) ? (value as IntegrationKind) : "github";
}

function stringMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

// ---------------------------------------------------------------------------
// App store (local development without Supabase, and tests)
// ---------------------------------------------------------------------------

function fromStored(doc: StoredConnection): ConnectionRecord {
  return {
    id: doc.id,
    userId: doc.userId,
    kind: asKind(doc.kind),
    label: doc.label,
    settings: { ...doc.settings },
    secretHints: { ...doc.secretHints },
    status: doc.status,
    statusDetail: doc.statusDetail,
    lastCheckedAt: doc.lastCheckedAt,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export class StoreConnectionRepo implements ConnectionRepo {
  readonly kind = "store" as const;

  async listForOwner(ownerKey: string) {
    const store = await getStore();
    return (await store.list("connections"))
      .filter((doc) => doc.userId === ownerKey)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(fromStored);
  }

  async getForOwner(ownerKey: string, id: string) {
    const store = await getStore();
    const doc = await store.get("connections", id);
    return doc && doc.userId === ownerKey ? fromStored(doc) : null;
  }

  async insert(ownerKey: string, row: NewConnectionRow) {
    const store = await getStore();
    const existing = await store.list("connections");
    if (existing.some((doc) => doc.id === row.id)) throw new ConnectionStoreError("That connection already exists.");
    if (existing.some((doc) => doc.userId === ownerKey && doc.kind === row.kind && doc.label === row.label)) throw new ConnectionStoreError("You already have a connection with that name.");
    const now = nowIso();
    const doc: StoredConnection = {
      id: row.id,
      userId: ownerKey,
      kind: row.kind,
      label: row.label,
      settings: row.settings,
      secretCiphertext: row.ciphertext,
      secretHints: row.hints,
      status: row.status,
      statusDetail: row.statusDetail,
      lastCheckedAt: row.lastCheckedAt,
      createdAt: now,
      updatedAt: now,
    };
    await store.put("connections", doc);
    return fromStored(doc);
  }

  async update(ownerKey: string, id: string, patch: ConnectionPatch) {
    const store = await getStore();
    const doc = await store.get("connections", id);
    if (!doc || doc.userId !== ownerKey) return null;
    const next: StoredConnection = {
      ...doc,
      label: patch.label ?? doc.label,
      settings: patch.settings ?? doc.settings,
      secretCiphertext: patch.ciphertext === undefined ? doc.secretCiphertext : (patch.ciphertext ?? undefined),
      secretHints: patch.hints ?? doc.secretHints,
      status: patch.status ?? doc.status,
      statusDetail: patch.statusDetail === undefined ? doc.statusDetail : (patch.statusDetail ?? undefined),
      lastCheckedAt: patch.lastCheckedAt ?? doc.lastCheckedAt,
      updatedAt: nowIso(),
    };
    await store.put("connections", next);
    return fromStored(next);
  }

  async remove(ownerKey: string, id: string) {
    const store = await getStore();
    const doc = await store.get("connections", id);
    if (!doc || doc.userId !== ownerKey) return false;
    await store.remove("connections", id);
    return true;
  }

  async readWithCiphertext(id: string) {
    const store = await getStore();
    const doc = await store.get("connections", id);
    return doc ? { record: fromStored(doc), ciphertext: doc.secretCiphertext } : null;
  }

  async setStatusAsServer(id: string, ownerKey: string, status: ConnectionStatus, detail?: string) {
    await this.update(ownerKey, id, { status, statusDetail: detail ?? null, lastCheckedAt: nowIso() });
  }
}

// ---------------------------------------------------------------------------
// Supabase (production)
// ---------------------------------------------------------------------------

const TABLE = "integration_connections";
// Never `*`: the authenticated role has no SELECT privilege on secret_ciphertext.
const COLUMNS = "id, user_id, kind, label, settings, secret_hints, status, status_detail, last_checked_at, created_at, updated_at";

interface Row {
  id: string;
  user_id: string;
  kind: string;
  label: string;
  settings: unknown;
  secret_hints: unknown;
  status: ConnectionStatus;
  status_detail: string | null;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
  secret_ciphertext?: string | null;
}

function fromRow(row: Row): ConnectionRecord {
  return {
    id: row.id,
    userId: row.user_id,
    kind: asKind(row.kind),
    label: row.label,
    settings: stringMap(row.settings),
    secretHints: stringMap(row.secret_hints),
    status: row.status,
    statusDetail: row.status_detail ?? undefined,
    lastCheckedAt: row.last_checked_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function fail(error: { code?: string; message?: string } | null): never {
  if (error?.code === "23505") throw new ConnectionStoreError("You already have a connection with that name.");
  throw new ConnectionStoreError("The connection could not be saved. Try again in a moment.");
}

export class SupabaseConnectionRepo implements ConnectionRepo {
  readonly kind = "supabase" as const;

  private async user() {
    const { createSupabaseServerClient } = await import("@/lib/supabase/server");
    return createSupabaseServerClient();
  }

  private async admin() {
    const { getSupabaseAdmin } = await import("@/lib/supabase/admin");
    const client = getSupabaseAdmin();
    if (!client) throw new ConnectionStoreError("The server is missing SUPABASE_SECRET_KEY, so saved credentials cannot be used. Ask your administrator.");
    return client;
  }

  async listForOwner(ownerKey: string) {
    const client = await this.user();
    const { data, error } = await client.from(TABLE).select(COLUMNS).eq("user_id", ownerKey).order("created_at");
    if (error) throw new ConnectionStoreError("Your integrations could not be loaded. Try again in a moment.");
    return ((data ?? []) as Row[]).map(fromRow);
  }

  async getForOwner(ownerKey: string, id: string) {
    if (!isUuid(id)) return null;
    const client = await this.user();
    const { data, error } = await client.from(TABLE).select(COLUMNS).eq("id", id).eq("user_id", ownerKey).maybeSingle();
    if (error) throw new ConnectionStoreError("The connection could not be loaded.");
    return data ? fromRow(data as Row) : null;
  }

  async insert(_ownerKey: string, row: NewConnectionRow) {
    const client = await this.user();
    // user_id defaults to auth.uid(); the role has no privilege to set it.
    const { data, error } = await client
      .from(TABLE)
      .insert({
        id: row.id,
        kind: row.kind,
        label: row.label,
        settings: row.settings,
        secret_ciphertext: row.ciphertext ?? null,
        secret_hints: row.hints,
        status: row.status,
        status_detail: row.statusDetail ?? null,
        last_checked_at: row.lastCheckedAt ?? null,
      })
      .select(COLUMNS)
      .single();
    if (error || !data) fail(error);
    return fromRow(data as Row);
  }

  async update(ownerKey: string, id: string, patch: ConnectionPatch) {
    if (!isUuid(id)) return null;
    const client = await this.user();
    const values: Record<string, unknown> = {};
    if (patch.label !== undefined) values.label = patch.label;
    if (patch.settings !== undefined) values.settings = patch.settings;
    if (patch.ciphertext !== undefined) values.secret_ciphertext = patch.ciphertext;
    if (patch.hints !== undefined) values.secret_hints = patch.hints;
    if (patch.status !== undefined) values.status = patch.status;
    if (patch.statusDetail !== undefined) values.status_detail = patch.statusDetail;
    if (patch.lastCheckedAt !== undefined) values.last_checked_at = patch.lastCheckedAt;
    const { data, error } = await client.from(TABLE).update(values).eq("id", id).eq("user_id", ownerKey).select(COLUMNS).maybeSingle();
    if (error) fail(error);
    return data ? fromRow(data as Row) : null;
  }

  async remove(ownerKey: string, id: string) {
    if (!isUuid(id)) return false;
    const client = await this.user();
    const { data, error } = await client.from(TABLE).delete().eq("id", id).eq("user_id", ownerKey).select("id");
    if (error) throw new ConnectionStoreError("The connection could not be removed.");
    return (data ?? []).length > 0;
  }

  async readWithCiphertext(id: string) {
    if (!isUuid(id)) return null;
    const admin = await this.admin();
    const { data, error } = await admin.from(TABLE).select(`${COLUMNS}, secret_ciphertext`).eq("id", id).maybeSingle();
    if (error) throw new ConnectionStoreError("Saved credentials could not be loaded.");
    if (!data) return null;
    const row = data as Row;
    return { record: fromRow(row), ciphertext: row.secret_ciphertext ?? undefined };
  }

  async setStatusAsServer(id: string, ownerKey: string, status: ConnectionStatus, detail?: string) {
    if (!isUuid(id)) return;
    const admin = await this.admin();
    await admin.from(TABLE).update({ status, status_detail: detail ? detail.slice(0, 500) : null, last_checked_at: nowIso() }).eq("id", id).eq("user_id", ownerKey);
  }
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

let override: ConnectionRepo | undefined;

export function getConnectionRepo(): ConnectionRepo {
  if (override) return override;
  return config.authMode === "supabase" ? new SupabaseConnectionRepo() : new StoreConnectionRepo();
}

/** Test helper. */
export function setConnectionRepoForTests(repo: ConnectionRepo | undefined): void {
  override = repo;
}
