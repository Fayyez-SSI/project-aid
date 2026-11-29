import { createHmac, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as githubPost } from "@/app/api/webhooks/github/[connectionId]/route";
import { POST as slackPost } from "@/app/api/integrations/slack/[connectionId]/route";
import { POST as teamsPost } from "@/app/api/integrations/teams/[connectionId]/route";
import { actorFromPerson } from "@/lib/auth/access";
import { jsonResponse } from "@/lib/connectors/fixtures";
import { saveConnection } from "@/lib/integrations/service";
import * as commands from "@/lib/services/commands";
import { useFreshMemoryStore } from "@/lib/store";
import type { Actor, Person } from "@/lib/types";

vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: vi.fn() }));

const person = (id: string): Person => ({ id, name: id, email: `${id}@example.com`, role: "pd", handles: {}, createdAt: "2026-01-01T00:00:00Z" });
const ctx = (connectionId: string) => ({ params: Promise.resolve({ connectionId }) }) as never;

const WEBHOOK_SECRET = "ana-webhook-secret-123";
const SIGNING_SECRET = "0123456789abcdef0123456789abcdef";
const TEAMS_TOKEN = randomBytes(32).toString("base64");

let ana: Actor;
let ben: Actor;

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("SUPABASE_URL", "");
  vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ login: "ana" })));
  const store = useFreshMemoryStore();
  for (const id of ["ana", "ben"]) await store.put("people", person(id));
  ana = actorFromPerson(person("ana"), "session");
  ben = actorFromPerson(person("ben"), "session");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const githubSign = (secret: string, body: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

function githubRequest(body: string, signature: string, event = "push") {
  return new Request("https://aid.example.com/api/webhooks/github/x", { method: "POST", body, headers: { "x-hub-signature-256": signature, "x-github-event": event } });
}

describe("per-connection GitHub webhook", () => {
  it("accepts only the secret saved on that connection", async () => {
    const anas = (await saveConnection(ana, { kind: "github", secrets: { token: "github_pat_ana_000000000000", webhookSecret: WEBHOOK_SECRET } })).connection;
    const bens = (await saveConnection(ben, { kind: "github", secrets: { token: "github_pat_ben_000000000000", webhookSecret: "ben-secret-456789" } })).connection;
    const project = await commands.createProject(ana, { name: "Atlas", key: "ATL", client: "Acme", startDate: "2026-01-01", targetDate: "2026-12-01" });
    await commands.upsertSource(ana, project.id, { kind: "github", name: "Web", enabled: true, config: { owner: "acme", repo: "web" }, connectionId: anas.id });

    const body = JSON.stringify({ repository: { full_name: "acme/web" } });
    const ok = await githubPost(githubRequest(body, githubSign(WEBHOOK_SECRET, body)), ctx(anas.id));
    expect(await ok.json()).toEqual({ ok: true, projects: 1 });

    // Ben's connection with Ben's secret is valid, but never reaches Ana's sources.
    const other = await githubPost(githubRequest(body, githubSign("ben-secret-456789", body)), ctx(bens.id));
    expect(await other.json()).toEqual({ ok: true, projects: 0 });

    expect((await githubPost(githubRequest(body, githubSign("ben-secret-456789", body)), ctx(anas.id))).status).toBe(401);
    expect((await githubPost(githubRequest(body, "sha256=00"), ctx(anas.id))).status).toBe(401);
    expect((await githubPost(githubRequest(body, githubSign(WEBHOOK_SECRET, body)), ctx("no-such-connection"))).status).toBe(401);
  });

  it("is closed for a connection without a webhook secret", async () => {
    const plain = (await saveConnection(ana, { kind: "github", secrets: { token: "github_pat_ana_000000000000" } })).connection;
    const body = "{}";
    expect((await githubPost(githubRequest(body, githubSign("", body), "ping"), ctx(plain.id))).status).toBe(401);
  });
});

describe("per-connection Slack command", () => {
  function slackRequest(body: string, secret: string, ts = String(Math.floor(Date.now() / 1000))) {
    const signature = `v0=${createHmac("sha256", secret).update(`v0:${ts}:${body}`).digest("hex")}`;
    return new Request("https://aid.example.com/api/integrations/slack/x", { method: "POST", body, headers: { "x-slack-request-timestamp": ts, "x-slack-signature": signature } });
  }

  it("verifies the signing secret of that connection", async () => {
    const slack = (await saveConnection(ana, { kind: "slack", secrets: { signingSecret: SIGNING_SECRET } })).connection;
    const body = "user_id=U999&text=hello";
    const ok = await slackPost(slackRequest(body, SIGNING_SECRET), ctx(slack.id));
    expect(ok.status).toBe(200);
    expect((await ok.json()).text).toMatch(/link/i);
    expect((await slackPost(slackRequest(body, "f".repeat(32)), ctx(slack.id))).status).toBe(401);
    expect((await slackPost(slackRequest(body, SIGNING_SECRET, "1000"), ctx(slack.id))).status).toBe(401);
  });

  it("refuses a connection of another kind", async () => {
    const github = (await saveConnection(ana, { kind: "github", secrets: { token: "github_pat_ana_000000000000", webhookSecret: SIGNING_SECRET } })).connection;
    expect((await slackPost(slackRequest("text=hi", SIGNING_SECRET), ctx(github.id))).status).toBe(401);
  });
});

describe("per-connection Teams outgoing webhook", () => {
  function teamsRequest(body: string, token: string) {
    const signature = `HMAC ${createHmac("sha256", Buffer.from(token, "base64")).update(body).digest("base64")}`;
    return new Request("https://aid.example.com/api/integrations/teams/x", { method: "POST", body, headers: { authorization: signature } });
  }

  it("verifies the outgoing token of that connection", async () => {
    const teams = (await saveConnection(ana, { kind: "teams", secrets: { outgoingToken: TEAMS_TOKEN } })).connection;
    const body = JSON.stringify({ text: "<at>Aid</at> hello", from: { name: "Stranger" } });
    const ok = await teamsPost(teamsRequest(body, TEAMS_TOKEN), ctx(teams.id));
    expect(ok.status).toBe(200);
    expect((await ok.json()).type).toBe("message");
    expect((await teamsPost(teamsRequest(body, randomBytes(32).toString("base64")), ctx(teams.id))).status).toBe(401);
  });
});
