import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actorFromPerson } from "@/lib/auth/access";
import { makeConnectorContext } from "@/lib/connectors";
import { jsonResponse } from "@/lib/connectors/fixtures";
import * as commands from "@/lib/services/commands";
import { useFreshMemoryStore, type Store } from "@/lib/store";
import type { Actor, Person, Project } from "@/lib/types";
import { aadFor, encryptSecrets } from "./crypto";
import { credentialDescriber } from "./describe";
import { getProjectReadiness } from "./readiness";
import { isAllowedSecretEnv, notifyWebhook, prepareSource, resolveConnection } from "./resolve";
import { listMyConnections, removeConnection, saveConnection, testConnection } from "./service";

const person = (id: string, role: Person["role"]): Person => ({ id, name: id.toUpperCase(), email: `${id}@example.com`, role, handles: {}, createdAt: "2026-01-01T00:00:00Z" });

let store: Store;
let ana: Actor;
let ben: Actor;
let root: Actor;
let project: Project;

const TOKEN = "github_pat_ana_0123456789abcd";

function stubGithub(): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const auth = new Headers(init?.headers).get("authorization");
    if (auth !== `Bearer ${TOKEN}`) return new Response("Bad credentials", { status: 401 });
    return String(url).endsWith("/user") ? jsonResponse({ login: "ana" }) : jsonResponse({ full_name: "acme/web" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function anasGithub() {
  const { connection } = await saveConnection(ana, { kind: "github", label: "Work", secrets: { token: TOKEN } });
  return connection;
}

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("SUPABASE_URL", "");
  store = useFreshMemoryStore();
  for (const p of [person("ana", "pd"), person("ben", "pd"), person("root", "admin")]) await store.put("people", p);
  [ana, ben, root] = ["ana", "ben", "root"].map((id) => actorFromPerson({ ...person(id, id === "root" ? "admin" : "pd") }, "session"));
  project = await commands.createProject(ana, { name: "Atlas", key: "ATL", client: "Acme", startDate: "2026-01-01", targetDate: "2026-12-01" });
  project = { ...project, pdIds: ["ana", "ben"] };
  await store.put("projects", project);
  stubGithub();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const latest = async () => (await store.get("projects", project.id))!;

describe("saving connections", () => {
  it("tests on save, keeps only hints and encrypts the token at rest", async () => {
    const connection = await anasGithub();
    expect(connection.status).toBe("ok");
    expect(connection.statusDetail).toContain("ana");
    expect(connection.secretHints.token).toBe("ends in abcd");
    expect(JSON.stringify(connection)).not.toContain(TOKEN);
    const stored = await store.get("connections", connection.id);
    expect(stored?.secretCiphertext).toBeDefined();
    expect(JSON.stringify(stored)).not.toContain(TOKEN);
  });

  it("keeps a saved secret when the field is left empty, and records a failing test", async () => {
    const connection = await anasGithub();
    const renamed = await saveConnection(ana, { id: connection.id, kind: "github", label: "Renamed", secrets: { token: "" } });
    expect(renamed.test.ok).toBe(true);
    const wrong = await saveConnection(ana, { id: connection.id, kind: "github", secrets: { token: "github_pat_wrong_000000000" } });
    expect(wrong.test.ok).toBe(false);
    expect(wrong.connection.status).toBe("error");
  });

  it("is invisible and unusable to everyone else", async () => {
    const connection = await anasGithub();
    expect(await listMyConnections(ben)).toEqual([]);
    expect(await listMyConnections(root)).toEqual([]);
    await expect(testConnection(ben, { id: connection.id, kind: "github" })).rejects.toThrow(/not found/i);
    await expect(saveConnection(ben, { id: connection.id, kind: "github", label: "mine now" })).rejects.toThrow(/not found/i);
    await expect(removeConnection(ben, connection.id)).rejects.toThrow(/not found/i);
  });
});

describe("attaching connections to sources", () => {
  it("only the owner can attach a connection", async () => {
    const connection = await anasGithub();
    await expect(commands.upsertSource(ben, project.id, { kind: "github", name: "Web", enabled: true, config: { owner: "acme", repo: "web" }, connectionId: connection.id })).rejects.toThrow(/your own connections/);
    const saved = await commands.upsertSource(ana, project.id, { kind: "github", name: "Web", enabled: true, config: { owner: "acme", repo: "web" }, connectionId: connection.id });
    expect(saved.sources[0]).toMatchObject({ connectionId: connection.id, connectionOwnerId: "ana" });
  });

  it("a co-director may pause it but not repoint it", async () => {
    const connection = await anasGithub();
    const saved = await commands.upsertSource(ana, project.id, { kind: "github", name: "Web", enabled: true, config: { owner: "acme", repo: "web" }, connectionId: connection.id });
    const source = saved.sources[0];
    await commands.upsertSource(ben, project.id, { id: source.id, kind: "github", name: "Web (paused)", enabled: false, config: { owner: "acme", repo: "web" }, connectionId: connection.id });
    expect((await latest()).sources[0]).toMatchObject({ enabled: false, connectionOwnerId: "ana" });
    await expect(commands.upsertSource(ben, project.id, { id: source.id, kind: "github", name: "Web", enabled: true, config: { owner: "evil", repo: "exfil" }, connectionId: connection.id })).rejects.toThrow(/only they can change/);
  });

  it("resolves the token for sync, and reports a removed connection instead of failing", async () => {
    const connection = await anasGithub();
    const source = (await commands.upsertSource(ana, project.id, { kind: "github", name: "Web", enabled: true, config: { owner: "acme", repo: "web" }, connectionId: connection.id })).sources[0];
    const prepared = await prepareSource(source);
    expect(prepared.problem).toBeUndefined();
    const ctx = makeConnectorContext(project, "2026-01-01T00:00:00Z", new Date(), prepared.secrets);
    expect(ctx.secret(prepared.item.secretEnv)).toBe(TOKEN);

    const describe = credentialDescriber(ana);
    expect(await describe(source)).toMatchObject({ state: "connection", mine: true, label: "Work" });
    await removeConnection(ana, connection.id);
    expect((await prepareSource(source)).problem).toMatch(/removed/);
    expect(await credentialDescriber(ana)(source)).toMatchObject({ state: "missing" });
  });

  it("refuses a connection claimed for someone who does not own it", async () => {
    const connection = await anasGithub();
    expect((await resolveConnection(connection.id, "ben")).ok).toBe(false);
    expect((await resolveConnection(connection.id, "ana")).ok).toBe(true);
  });

  it("refuses a ciphertext copied into another person's row", async () => {
    const connection = await anasGithub();
    const anas = (await store.get("connections", connection.id))!;
    await store.put("connections", { ...anas, id: "00000000-0000-4000-8000-000000000001", userId: "ben", secretCiphertext: anas.secretCiphertext });
    const result = await resolveConnection("00000000-0000-4000-8000-000000000001", "ben");
    expect(result).toMatchObject({ ok: false, detail: expect.stringMatching(/decrypted/) });
    // Correctly bound ciphertext for ben works.
    await store.put("connections", { ...anas, id: "00000000-0000-4000-8000-000000000002", userId: "ben", secretCiphertext: encryptSecrets({ token: "x" }, aadFor("00000000-0000-4000-8000-000000000002", "ben")) });
    expect((await resolveConnection("00000000-0000-4000-8000-000000000002", "ben")).ok).toBe(true);
  });
});

describe("server credential variables", () => {
  it("are for administrators, from an allowlist", async () => {
    const input = { kind: "github", name: "Web", enabled: true, config: { owner: "acme", repo: "web" } };
    await expect(commands.upsertSource(ana, project.id, { ...input, secretEnv: "GITHUB_TOKEN" })).rejects.toThrow(/Administrator/);
    await expect(commands.upsertSource(root, project.id, { ...input, secretEnv: "SUPABASE_SECRET_KEY" })).rejects.toThrow(/not on the list/);
    const saved = await commands.upsertSource(root, project.id, { ...input, secretEnv: "PA_SOURCE_ACME" });
    expect(saved.sources[0].secretEnv).toBe("PA_SOURCE_ACME");
    // A director can still rename it, as long as the settings stay the same.
    await commands.upsertSource(ana, project.id, { ...input, id: saved.sources[0].id, name: "Renamed", secretEnv: "PA_SOURCE_ACME" });
  });

  it("cannot be read by connectors unless allowlisted", () => {
    vi.stubEnv("GITHUB_TOKEN", "host-token");
    vi.stubEnv("SUPABASE_SECRET_KEY", "service-role");
    const ctx = makeConnectorContext(project, "2026-01-01T00:00:00Z");
    expect(ctx.secret("GITHUB_TOKEN")).toBe("host-token");
    expect(ctx.secret("SUPABASE_SECRET_KEY")).toBeUndefined();
    expect(ctx.secret("conn:anything")).toBeUndefined();
    expect(isAllowedSecretEnv("CREDENTIALS_ENCRYPTION_KEY")).toBe(false);
    vi.stubEnv("SOURCE_SECRET_ENVS", "ACME_TOKEN");
    expect(isAllowedSecretEnv("ACME_TOKEN")).toBe(true);
  });

  it("rejects private or plain-http base URLs", async () => {
    await expect(commands.upsertSource(ana, project.id, { kind: "jira", name: "Jira", enabled: true, config: { baseUrl: "http://169.254.169.254", projectKey: "A", email: "a@b.c" } })).rejects.toThrow(/https/);
  });
});

describe("notifications", () => {
  it("only the owner can choose their Slack webhook, and a removed one is reported", async () => {
    const slack = (await saveConnection(ana, { kind: "slack", label: "Team", secrets: { webhookUrl: "https://hooks.slack.com/services/T0/B0/abc" } })).connection;
    expect(slack.capabilities).toContain("notify");
    await expect(commands.updateProjectDetails(ben, project.id, { notifyChannel: "slack", notifyConnectionId: slack.id })).rejects.toThrow(/your own connections/);
    const updated = await commands.updateProjectDetails(ana, project.id, { notifyChannel: "slack", notifyConnectionId: slack.id });
    expect(await notifyWebhook(updated)).toEqual({ url: "https://hooks.slack.com/services/T0/B0/abc" });
    await removeConnection(ana, slack.id);
    expect((await notifyWebhook(updated)).problem).toMatch(/removed/);
  });

  it("refuses a Slack webhook on another host", async () => {
    await expect(saveConnection(ana, { kind: "slack", secrets: { webhookUrl: "https://evil.example.com/hook" } })).rejects.toThrow();
  });
});

describe("readiness", () => {
  it("explains what is missing for a fresh project", async () => {
    vi.stubEnv("SMTP_HOST", "");
    vi.stubEnv("RESEND_API_KEY", "");
    const fresh = await latest();
    const readiness = await getProjectReadiness(ana, fresh);
    expect(readiness.activity).toMatchObject({ ready: false, notice: { title: "No activity source connected" } });
    expect(readiness.incidents).toMatchObject({ ready: false, notice: { title: "Incident detection is off" } });
    expect(readiness.ticketMirroring.ready).toBe(false);
    expect(readiness.ticketMirroring.notice).toBeUndefined();
    const email = await getProjectReadiness(ana, { ...fresh, notifyChannel: "email" });
    expect(email.delivery).toMatchObject({ ready: false, notice: { tone: "warning" } });
    const slack = await getProjectReadiness(ana, { ...fresh, notifyChannel: "slack" });
    expect(slack.delivery.ready).toBe(false);
  });

  it("flags simulated-only data, broken sources and broken mirroring", async () => {
    const simulated = await getProjectReadiness(ana, { ...(await latest()), sources: [{ id: "s", kind: "simulated", name: "Demo", enabled: true, config: {} }] });
    expect(simulated.activity.notice?.title).toMatch(/simulated/i);

    const connection = await anasGithub();
    await commands.upsertSource(ana, project.id, { kind: "github", name: "Web", enabled: true, config: { owner: "acme", repo: "web", createIssues: "true" }, connectionId: connection.id });
    expect((await getProjectReadiness(ana, await latest())).activity.ready).toBe(true);
    expect((await getProjectReadiness(ana, await latest())).ticketMirroring.ready).toBe(true);

    await removeConnection(ana, connection.id);
    const broken = await getProjectReadiness(ben, await latest());
    expect(broken.activity).toMatchObject({ ready: false, notice: { tone: "danger" } });
    expect(broken.activity.notice?.detail).toMatch(/needs reconnecting/);
    expect(broken.ticketMirroring).toMatchObject({ ready: false, notice: { title: "Tickets will not be mirrored to GitHub" } });
  });
});
