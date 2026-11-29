import { randomUUID } from "node:crypto";
import { AccessError, assertWrite, canAccessProject } from "@/lib/auth/access";
import { config } from "@/lib/config";
import { audit, rateLimit } from "@/lib/security/audit";
import { getStore } from "@/lib/store";
import type { Actor, Project } from "@/lib/types";
import { nowIso } from "@/lib/util";
import { capabilitiesFor, integrationDef, type Capability, type IntegrationDef } from "./catalog";
import { aadFor, decryptSecrets, encryptSecrets, hintFor } from "./crypto";
import { ownerKeyOf } from "./resolve";
import { getConnectionRepo } from "./repo";
import type { ConnectionRecord, IntegrationKind, TestResult } from "./types";

/**
 * The signed-in user's own integration connections. Every function takes the actor
 * and works only on that actor's connections; secrets go in, never out.
 */

export interface ConnectionUsage {
  projectId: string;
  projectName: string;
  where: string;
}

export interface ConnectionView {
  id: string;
  kind: IntegrationKind;
  label: string;
  settings: Record<string, string>;
  secretHints: Record<string, string>;
  status: ConnectionRecord["status"];
  statusDetail?: string;
  lastCheckedAt?: string;
  updatedAt: string;
  capabilities: Capability[];
  inbound: { label: string; url: string; help: string }[];
  usedBy: ConnectionUsage[];
  /** Projects using it that the user can no longer see. */
  hiddenUses: number;
}

export interface SaveConnectionInput {
  id?: string;
  kind: string;
  label?: string;
  settings?: Record<string, string>;
  /** New secret values. Empty or missing keys keep the saved value. */
  secrets?: Record<string, string>;
  /** Secret keys to remove. */
  clearSecrets?: string[];
}

function ownerKey(actor: Actor): string {
  if (actor.via === "system") throw new AccessError("Integrations belong to people, not the system.");
  const key = ownerKeyOf(actor);
  if (!key) throw new AccessError("Sign in with your own account to manage integrations.", 403);
  return key;
}

function requireDef(kind: string): IntegrationDef {
  const def = integrationDef(kind);
  if (!def) throw new Error("Unknown integration.");
  return def;
}

function cleanMap(input: Record<string, string> | undefined, allowed: string[], max: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of allowed) {
    const value = input?.[key];
    if (typeof value === "string" && value.trim()) out[key] = value.trim().slice(0, max);
  }
  return out;
}

function usageOf(projects: Project[], connectionId: string): (ConnectionUsage & { project: Project })[] {
  const uses: (ConnectionUsage & { project: Project })[] = [];
  for (const project of projects) {
    for (const source of project.sources) if (source.connectionId === connectionId) uses.push({ project, projectId: project.id, projectName: project.name, where: `Source: ${source.name}` });
    for (const target of project.deployTargets) if (target.connectionId === connectionId) uses.push({ project, projectId: project.id, projectName: project.name, where: `Deployments: ${target.environment}` });
    if (project.notifyConnectionId === connectionId) uses.push({ project, projectId: project.id, projectName: project.name, where: "Notifications" });
  }
  return uses;
}

function toView(actor: Actor, record: ConnectionRecord, projects: Project[]): ConnectionView {
  const def = requireDef(record.kind);
  const uses = usageOf(projects, record.id);
  const visible = uses.filter((use) => canAccessProject(actor, use.project));
  return {
    id: record.id,
    kind: record.kind,
    label: record.label,
    settings: record.settings,
    secretHints: record.secretHints,
    status: record.status,
    statusDetail: record.statusDetail,
    lastCheckedAt: record.lastCheckedAt,
    updatedAt: record.updatedAt,
    capabilities: capabilitiesFor(record.kind, record.settings, record.secretHints),
    inbound: def.inbound.filter((entry) => record.secretHints[entry.needs]).map((entry) => ({ label: entry.label, help: entry.help, url: `${config.baseUrl}${entry.path.replace("{id}", record.id)}` })),
    usedBy: visible.map(({ projectId, projectName, where }) => ({ projectId, projectName, where })),
    hiddenUses: uses.length - visible.length,
  };
}

export async function listMyConnections(actor: Actor): Promise<ConnectionView[]> {
  const key = ownerKey(actor);
  const [records, projects] = await Promise.all([getConnectionRepo().listForOwner(key), getStore().then((store) => store.list("projects"))]);
  return records.map((record) => toView(actor, record, projects));
}

/** Connections of the given kinds, for the pickers in project settings. */
export async function myConnectionOptions(actor: Actor): Promise<{ id: string; kind: IntegrationKind; label: string; status: ConnectionRecord["status"]; capabilities: Capability[] }[]> {
  if (actor.via === "system" || !ownerKeyOf(actor)) return [];
  const records = await getConnectionRepo().listForOwner(ownerKey(actor));
  return records.map((record) => ({ id: record.id, kind: record.kind, label: record.label, status: record.status, capabilities: capabilitiesFor(record.kind, record.settings, record.secretHints) }));
}

/** Decrypts the saved secrets of one of the actor's own connections. */
async function savedSecrets(key: string, id: string): Promise<Record<string, string>> {
  const found = await getConnectionRepo().readWithCiphertext(id);
  if (!found || found.record.userId !== key) throw new AccessError("Connection not found", 404);
  if (!found.ciphertext) return {};
  try {
    return decryptSecrets(found.ciphertext, aadFor(id, key));
  } catch {
    // Unreadable (for example, the server key changed): the user re-enters the values.
    return {};
  }
}

function mergeSecrets(def: IntegrationDef, saved: Record<string, string>, input: SaveConnectionInput): Record<string, string> {
  const secretKeys = def.fields.filter((field) => field.secret).map((field) => field.key);
  const fresh = cleanMap(input.secrets, secretKeys, 4000);
  const merged: Record<string, string> = {};
  for (const key of secretKeys) {
    if (input.clearSecrets?.includes(key)) continue;
    const value = fresh[key] ?? saved[key];
    if (value) merged[key] = value;
  }
  return merged;
}

function checkRequired(def: IntegrationDef, settings: Record<string, string>, secrets: Record<string, string>): void {
  for (const field of def.fields) {
    if (field.required && !(field.secret ? secrets[field.key] : settings[field.key])) throw new Error(`${field.label} is required.`);
  }
  const problem = def.validate(settings, secrets);
  if (problem) throw new Error(problem);
}

function limitTests(actor: Actor): void {
  if (!rateLimit(`integration-test:${actor.id}`, 30, 10 * 60_000).ok) throw new Error("Too many connection tests. Wait a few minutes and try again.");
}

/** Tests credentials without saving them. With an id, unsaved fields fall back to the saved values. */
export async function testConnection(actor: Actor, input: SaveConnectionInput): Promise<TestResult> {
  assertWrite(actor);
  const key = ownerKey(actor);
  const def = requireDef(input.kind);
  limitTests(actor);
  const settings = cleanMap(input.settings, def.fields.filter((field) => !field.secret).map((field) => field.key), 300);
  const saved = input.id ? await savedSecrets(key, input.id) : {};
  const secrets = mergeSecrets(def, saved, input);
  const result = await def.test(settings, secrets);
  return { ok: result.ok, detail: result.detail.slice(0, 400) };
}

/** Creates or updates one of the actor's connections, testing it on the way. */
export async function saveConnection(actor: Actor, input: SaveConnectionInput): Promise<{ connection: ConnectionView; test: TestResult }> {
  assertWrite(actor);
  const key = ownerKey(actor);
  const def = requireDef(input.kind);
  const repo = getConnectionRepo();
  const existing = input.id ? await repo.getForOwner(key, input.id) : null;
  if (input.id && !existing) throw new AccessError("Connection not found", 404);
  if (existing && existing.kind !== def.kind) throw new Error("The kind of a connection cannot change.");

  const label = (input.label ?? "").trim().slice(0, 80) || existing?.label || def.label;
  const settings = cleanMap(input.settings, def.fields.filter((field) => !field.secret).map((field) => field.key), 300);
  const saved = existing ? await savedSecrets(key, existing.id) : {};
  const secrets = mergeSecrets(def, saved, input);
  checkRequired(def, settings, secrets);

  limitTests(actor);
  const test = await def.test(settings, secrets);
  const id = existing?.id ?? randomUUID();
  const ciphertext = Object.keys(secrets).length ? encryptSecrets(secrets, aadFor(id, key)) : null;
  const hints = Object.fromEntries(Object.entries(secrets).map(([field, value]) => [field, hintFor(value)]));
  const status = { status: test.ok ? ("ok" as const) : ("error" as const), statusDetail: test.detail.slice(0, 500), lastCheckedAt: nowIso() };

  const record = existing
    ? await repo.update(key, existing.id, { label, settings, ciphertext, hints, ...status })
    : await repo.insert(key, { id, kind: def.kind, label, settings, ciphertext: ciphertext ?? undefined, hints, ...status });
  if (!record) throw new AccessError("Connection not found", 404);
  await audit(actor, existing ? "integration.updated" : "integration.connected", { target: `${def.kind}:${record.id}`, detail: `${label} (${test.ok ? "test passed" : "test failed"})` });
  const projects = await (await getStore()).list("projects");
  return { connection: toView(actor, record, projects), test };
}

/** Re-runs the test of a saved connection and records the result. */
export async function retestConnection(actor: Actor, id: string): Promise<TestResult> {
  const key = ownerKey(actor);
  const repo = getConnectionRepo();
  const record = await repo.getForOwner(key, id);
  if (!record) throw new AccessError("Connection not found", 404);
  const result = await testConnection(actor, { id, kind: record.kind, settings: record.settings });
  await repo.update(key, id, { status: result.ok ? "ok" : "error", statusDetail: result.detail, lastCheckedAt: nowIso() });
  return result;
}

export async function removeConnection(actor: Actor, id: string): Promise<{ affected: ConnectionUsage[] }> {
  assertWrite(actor);
  const key = ownerKey(actor);
  const repo = getConnectionRepo();
  const record = await repo.getForOwner(key, id);
  if (!record) throw new AccessError("Connection not found", 404);
  const projects = await (await getStore()).list("projects");
  const affected = usageOf(projects, id)
    .filter((use) => canAccessProject(actor, use.project))
    .map(({ projectId, projectName, where }) => ({ projectId, projectName, where }));
  await repo.remove(key, id);
  await audit(actor, "integration.removed", { target: `${record.kind}:${id}`, detail: record.label });
  return { affected };
}

/** Checks that a connection the actor wants to attach is theirs and of the right kind. */
export async function assertOwnConnection(actor: Actor, id: string, kinds: IntegrationKind[]): Promise<ConnectionRecord> {
  const key = ownerKey(actor);
  const record = await getConnectionRepo().getForOwner(key, id);
  if (!record) throw new Error("Choose one of your own connections. Set one up under Integrations first.");
  if (!kinds.includes(record.kind)) throw new Error(`That connection is for ${requireDef(record.kind).label}, not this kind of source.`);
  return record;
}
