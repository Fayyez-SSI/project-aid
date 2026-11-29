import { after } from "next/server";
import { errorMessage } from "@/lib/action-result";
import { SYSTEM_ACTOR } from "@/lib/auth/access";
import { resolveConnectionById } from "@/lib/integrations/resolve";
import type { IntegrationKind, ResolvedConnection } from "@/lib/integrations/types";
import { audit, rateLimit } from "@/lib/security/audit";
import { verifyGithubSignature, verifySlackSignature, verifyTeamsSignature } from "@/lib/security/signatures";
import type { Project } from "@/lib/types";
import { getStore } from "@/lib/store";
import { syncProject } from "@/lib/workflows/ingest";
import { NOT_LINKED, answerInChat, directorFromChatIdentity } from "./chatops";

/**
 * Inbound calls from GitHub, Slack and Teams. Each is authenticated by a signature
 * made with a shared secret: the host's secret on the legacy routes, or the secret
 * saved on one user's connection on the per-connection routes.
 */

/** Also used for unknown connections, so the routes do not reveal which ids exist. */
export const unauthorized = () => Response.json({ error: "Invalid signature" }, { status: 401 });

/** The connection behind a per-connection route, if it is of the right kind and has the secret. */
export async function inboundConnection(connectionId: string, kind: IntegrationKind, secretKey: string): Promise<ResolvedConnection | null> {
  const connection = await resolveConnectionById(connectionId);
  if (!connection || connection.kind !== kind || !connection.secrets[secretKey]) return null;
  return connection;
}
// --- GitHub ----------------------------------------------------------------------

const RELEVANT = new Set(["push", "pull_request", "deployment_status", "workflow_run", "issues", "release"]);

/**
 * The payload is only used to find which project the repository belongs to; the data
 * is then pulled through the GitHub connector, so nothing in the payload is trusted.
 * With `connectionId`, only sources using that connection are synced.
 */
export async function handleGithubWebhook(request: Request, secret: string | undefined, connectionId?: string): Promise<Response> {
  const body = await request.text();
  if (!verifyGithubSignature(secret, body, request.headers.get("x-hub-signature-256"))) return unauthorized();
  const event = request.headers.get("x-github-event") ?? "";
  if (event === "ping") return Response.json({ ok: true });
  if (!RELEVANT.has(event)) return Response.json({ ok: true, ignored: event });

  let fullName = "";
  try {
    const payload = JSON.parse(body) as { repository?: { full_name?: string } };
    fullName = String(payload.repository?.full_name ?? "").toLowerCase();
  } catch {
    return Response.json({ error: "Invalid payload" }, { status: 400 });
  }
  const store = await getStore();
  const matches = (project: Project) =>
    project.status === "active" &&
    project.sources.some(
      (source) => source.enabled && source.kind === "github" && (connectionId ? source.connectionId === connectionId : !source.connectionId) && `${source.config.owner}/${source.config.repo}`.toLowerCase() === fullName,
    );
  const projects = (await store.list("projects")).filter(matches);
  // Acknowledge quickly; the sync (and any incident triage it triggers) runs after the response.
  after(async () => {
    for (const project of projects) {
      try {
        await syncProject({ project, actor: SYSTEM_ACTOR, trigger: "webhook" });
      } catch (error) {
        await audit(SYSTEM_ACTOR, "webhook.sync_failed", { projectId: project.id, detail: error instanceof Error ? error.message : "unknown error" });
      }
    }
  });
  return Response.json({ ok: true, projects: projects.length });
}

// --- Slack -----------------------------------------------------------------------

const ephemeral = (text: string) => Response.json({ response_type: "ephemeral", text });

/**
 * Slack slash command (for example "/aid which projects need me?"). Slack needs an answer
 * within three seconds, so the request is acknowledged at once and the answer is posted
 * to the command's response URL afterwards.
 */
export async function handleSlackCommand(request: Request, signingSecret: string | undefined): Promise<Response> {
  const body = await request.text();
  if (!verifySlackSignature(signingSecret, body, request.headers.get("x-slack-request-timestamp"), request.headers.get("x-slack-signature"))) return unauthorized();
  const form = new URLSearchParams(body);
  const actor = await directorFromChatIdentity("slack", [form.get("user_id") ?? undefined, form.get("user_name") ?? undefined]);
  if (!actor) return ephemeral(NOT_LINKED);
  if (!rateLimit(`slack:${actor.id}`, 20, 5 * 60_000).ok) return ephemeral("You are asking very quickly. Try again in a few minutes.");
  const question = (form.get("text") ?? "").trim();
  if (!question) return ephemeral("Ask me about your projects, for example: /aid which projects need my attention?");

  // Only ever post back to Slack itself, whatever the form claims.
  let responseUrl: URL | null = null;
  try {
    const candidate = new URL(form.get("response_url") ?? "");
    if (candidate.protocol === "https:" && candidate.hostname === "hooks.slack.com") responseUrl = candidate;
  } catch {
    responseUrl = null;
  }
  if (!responseUrl) return ephemeral("Slack did not provide a response address for this command.");
  const target = responseUrl;
  after(async () => {
    let text: string;
    try {
      text = (await answerInChat(actor, question)).text;
    } catch (error) {
      text = errorMessage(error);
    }
    await fetch(target, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ response_type: "ephemeral", text }), signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
  });
  return ephemeral("Looking through your projects...");
}

// --- Teams -----------------------------------------------------------------------

interface TeamsActivity {
  text?: string;
  from?: { id?: string; name?: string; aadObjectId?: string };
}

const teamsReply = (text: string) => Response.json({ type: "message", text });

/**
 * Teams outgoing webhook: a director @mentions the assistant in a channel and gets the
 * answer in the thread. Teams signs each call and expects an answer within ten seconds.
 */
export async function handleTeamsMessage(request: Request, secret: string | undefined): Promise<Response> {
  const body = await request.text();
  if (!verifyTeamsSignature(secret, body, request.headers.get("authorization"))) return unauthorized();
  let activity: TeamsActivity;
  try {
    activity = JSON.parse(body) as TeamsActivity;
  } catch {
    return Response.json({ error: "Invalid payload" }, { status: 400 });
  }
  const actor = await directorFromChatIdentity("teams", [activity.from?.aadObjectId, activity.from?.id, activity.from?.name]);
  if (!actor) return teamsReply(NOT_LINKED);
  if (!rateLimit(`teams:${actor.id}`, 20, 5 * 60_000).ok) return teamsReply("You are asking very quickly. Try again in a few minutes.");
  // Remove the @mention markup and any other tags Teams adds.
  const question = String(activity.text ?? "").replace(/<at>.*?<\/at>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").trim();
  if (!question) return teamsReply("Ask me about your projects, for example: which projects need my attention?");
  try {
    return teamsReply((await answerInChat(actor, question, 8000)).text);
  } catch (error) {
    return teamsReply(errorMessage(error));
  }
}
