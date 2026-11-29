import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonResponse } from "@/lib/connectors/fixtures";
import { INTEGRATIONS, capabilitiesFor } from "./catalog";

afterEach(() => vi.unstubAllGlobals());

function stubFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const mock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => handler(String(url), init));
  vi.stubGlobal("fetch", mock);
  return mock;
}

describe("GitHub test", () => {
  it("reports the account and checks the repository", async () => {
    stubFetch((url) => (url.endsWith("/user") ? jsonResponse({ login: "octo" }) : new Response("Not Found", { status: 404 })));
    expect(await INTEGRATIONS.github.test({}, { token: "t" })).toEqual({ ok: true, detail: "Connected as octo." });
    const repo = await INTEGRATIONS.github.test({ testRepo: "acme/web" }, { token: "t" });
    expect(repo).toMatchObject({ ok: false, detail: expect.stringContaining("cannot see acme/web") });
  });

  it("explains a rejected or unreachable token", async () => {
    stubFetch(() => new Response("Bad credentials", { status: 401 }));
    expect((await INTEGRATIONS.github.test({}, { token: "t" })).detail).toMatch(/rejected the token/);
    stubFetch(() => Promise.reject(new TypeError("fetch failed")));
    expect((await INTEGRATIONS.github.test({}, { token: "t" })).detail).toMatch(/Could not reach/);
    expect(await INTEGRATIONS.github.test({}, {})).toMatchObject({ ok: false });
  });
});

describe("Azure DevOps test", () => {
  it("counts the visible projects with basic auth", async () => {
    const mock = stubFetch(() => jsonResponse({ value: [{}, {}] }));
    expect(await INTEGRATIONS.azure_devops.test({ organization: "contoso" }, { pat: "p" })).toEqual({ ok: true, detail: "Connected. The token can see 2 projects." });
    const [url, init] = mock.mock.calls[0];
    expect(String(url)).toMatch(/^https:\/\/dev\.azure\.com\/contoso\/_apis\/projects/);
    expect(new Headers(init?.headers).get("authorization")).toMatch(/^Basic /);
  });

  it("treats the HTML sign-in page as a rejected token and refuses private servers", async () => {
    stubFetch(() => new Response("<html>sign in</html>", { status: 200, headers: { "content-type": "text/html" } }));
    expect((await INTEGRATIONS.azure_devops.test({ organization: "contoso" }, { pat: "p" })).detail).toMatch(/rejected the token/);
    expect(INTEGRATIONS.azure_devops.validate({ baseUrl: "https://10.0.0.5/tfs" }, {})).toMatch(/reachable from the internet/);
  });
});

describe("Slack and Teams", () => {
  it("checks the bot token with auth.test", async () => {
    stubFetch(() => jsonResponse({ ok: false, error: "invalid_auth" }));
    expect((await INTEGRATIONS.slack.test({}, { botToken: "xoxb-1" })).detail).toMatch(/invalid_auth/);
    stubFetch(() => jsonResponse({ ok: true, user: "aid", team: "Acme" }));
    expect(await INTEGRATIONS.slack.test({}, { botToken: "xoxb-1" })).toMatchObject({ ok: true, detail: "Bot aid connected to Acme." });
  });

  it("validates webhook hosts and needs at least one part", () => {
    expect(INTEGRATIONS.slack.validate({}, {})).toMatch(/at least one/);
    expect(INTEGRATIONS.slack.validate({}, { webhookUrl: "https://hooks.slack.com.evil.io/x" })).toMatch(/hooks\.slack\.com/);
    expect(INTEGRATIONS.teams.validate({}, { webhookUrl: "https://example.com/hook" })).toMatch(/Workflows/);
    expect(INTEGRATIONS.teams.validate({}, { webhookUrl: "https://prod-1.westus.logic.azure.com/workflows/abc" })).toBeNull();
  });

  it("signs in to Graph with the Entra app", async () => {
    const mock = stubFetch(() => jsonResponse({ access_token: "graph", expires_in: 3600 }));
    const settings = { tenantId: "11111111-1111-1111-1111-111111111111", clientId: "22222222-2222-2222-2222-222222222222" };
    expect(await INTEGRATIONS.teams.test(settings, { clientSecret: "s" })).toMatchObject({ ok: true });
    expect(String(mock.mock.calls[0][0])).toContain(`login.microsoftonline.com/${settings.tenantId}/oauth2/v2.0/token`);
  });

  it("derives capabilities from what is filled in", () => {
    expect(capabilitiesFor("slack", {}, { webhookUrl: "URL on hooks.slack.com" })).toEqual(["notify"]);
    expect(capabilitiesFor("teams", { tenantId: "t", clientId: "c" }, { clientSecret: "x" })).toEqual(["channel_read", "mail_read"]);
    expect(capabilitiesFor("github", {}, {})).toEqual([]);
  });
});
