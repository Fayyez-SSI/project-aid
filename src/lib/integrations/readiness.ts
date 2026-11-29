import { cache } from "react";
import { requireProject } from "@/lib/auth/access";
import { config } from "@/lib/config";
import { getConnector } from "@/lib/connectors";
import type { Actor, Project } from "@/lib/types";
import { credentialDescriber, type CredentialState } from "./describe";
import { SOURCE_CAPABILITY } from "./kinds";

/**
 * Which integration-dependent features of a project can work right now, and what to
 * do when one cannot. Pages show these as notices instead of failing later.
 */

export type ReadinessFeature = "activity" | "incidents" | "delivery" | "ticketMirroring";

export interface Readiness {
  ready: boolean;
  /** Shown only when there is something to say. */
  notice?: { tone: "info" | "warning" | "danger"; title: string; detail: string; fix?: { label: string; href: string } };
}

export type ProjectReadiness = Record<ReadinessFeature, Readiness>;

const usable = (credential: CredentialState) => credential.state === "connection" || (credential.state === "server" && credential.set);

function problemOf(name: string, credential: CredentialState): string | null {
  if (credential.state === "missing") return `${name} needs reconnecting: ${credential.detail}`;
  if (credential.state === "server" && !credential.set) return `${name} is not connected.`;
  if (credential.state === "connection" && credential.status === "error") return `${name}'s connection failed its last check.`;
  return null;
}

export async function getProjectReadiness(actor: Actor, project: Project): Promise<ProjectReadiness> {
  const describe = credentialDescriber(actor);
  const settings = (tab: string) => `/projects/${project.id}/settings?tab=${tab}`;

  // --- activity sources ---
  const enabled = project.sources.filter((source) => source.enabled);
  const real = enabled.filter((source) => source.kind !== "simulated");
  const sourceStates = await Promise.all(
    real.map(async (source) => {
      const credential = await describe(source, getConnector(source.kind)?.defaultSecretEnv);
      const needs = SOURCE_CAPABILITY[source.kind];
      const lacking = credential.state === "connection" && needs && !credential.capabilities.includes(needs);
      return { source, credential, problem: lacking ? `${source.name}'s connection is missing what it needs. Edit it under Integrations.` : problemOf(source.name, credential), works: usable(credential) && !lacking };
    }),
  );
  let activity: Readiness;
  if (real.length === 0) {
    activity = enabled.length
      ? { ready: false, notice: { tone: "info", title: "Showing simulated demo data", detail: "No real source is connected, so summaries, risks and incidents come from generated activity.", fix: { label: "Connect a source", href: settings("sources") } } }
      : { ready: false, notice: { tone: "info", title: "No activity source connected", detail: "Syncs, daily summaries, incident detection and the assistant need activity to work with. Connect GitHub or Azure DevOps first.", fix: { label: "Connect a source", href: settings("sources") } } };
  } else {
    const problems = sourceStates.map((entry) => entry.problem).filter((problem): problem is string => Boolean(problem));
    const working = sourceStates.filter((entry) => entry.works).length;
    activity = problems.length
      ? { ready: working > 0, notice: { tone: working > 0 ? "warning" : "danger", title: working > 0 ? "Some sources cannot sync" : "No source can sync", detail: problems.join(" "), fix: { label: "Fix sources", href: settings("sources") } } }
      : { ready: true };
  }

  // --- deployments, for incident detection ---
  let incidents: Readiness;
  if (project.deployTargets.length === 0) {
    incidents = { ready: false, notice: { tone: "info", title: "Incident detection is off", detail: "Incidents are opened when a watched deployment fails. Add a deployment target (a GitHub environment or a health check URL) to turn it on.", fix: { label: "Add a deployment target", href: settings("deployments") } } };
  } else {
    const problems = (
      await Promise.all(
        project.deployTargets
          .filter((target) => target.provider === "github" || target.provider === "vercel")
          .map(async (target) => problemOf(`The ${target.environment} target`, await describe(target, target.provider === "vercel" ? "VERCEL_TOKEN" : "GITHUB_TOKEN"))),
      )
    ).filter((problem): problem is string => Boolean(problem));
    incidents = problems.length ? { ready: true, notice: { tone: "warning", title: "Some deployments are not watched", detail: problems.join(" "), fix: { label: "Fix deployments", href: settings("deployments") } } } : { ready: true };
  }

  // --- delivery of questions ---
  let delivery: Readiness;
  const channel = project.notifyChannel;
  const inboxOnly = (detail: string): Readiness => ({ ready: false, notice: { tone: "warning", title: "Questions will only reach the in-app inbox", detail, fix: { label: "Notification settings", href: settings("details") } } });
  if (channel === "in_app") {
    delivery = { ready: true, notice: { tone: "info", title: "Delivered in the portal only", detail: "The person sees the question in their inbox here. To also send it by email, Slack or Teams, change the project's notification channel.", fix: { label: "Notification settings", href: settings("details") } } };
  } else if (channel === "email") {
    delivery = config.emailConfigured ? { ready: true } : inboxOnly("System email is not set up on the server yet. Ask an administrator.");
  } else {
    const label = channel === "slack" ? "Slack" : "Teams";
    const hostWebhook = channel === "slack" ? config.slackWebhookUrl : config.teamsWebhookUrl;
    if (!project.notifyConnectionId) {
      delivery = hostWebhook ? { ready: true } : inboxOnly(`No ${label} connection is chosen for notifications.`);
    } else {
      const credential = await describe({ connectionId: project.notifyConnectionId, connectionOwnerId: project.notifyConnectionOwnerId });
      if (credential.state === "missing") delivery = inboxOnly(`The ${label} connection needs reconnecting: ${credential.detail}`);
      else if (credential.state === "connection" && !credential.capabilities.includes("notify")) delivery = inboxOnly(`The ${label} connection "${credential.label}" has no webhook URL.`);
      else delivery = { ready: true };
    }
  }

  // --- mirroring tickets to GitHub issues ---
  let ticketMirroring: Readiness;
  const mirror = project.sources.find((source) => source.kind === "github" && source.enabled && source.config.createIssues === "true");
  if (!mirror) {
    ticketMirroring = { ready: false };
  } else {
    const state = sourceStates.find((entry) => entry.source.id === mirror.id);
    ticketMirroring =
      state && state.works
        ? { ready: true }
        : { ready: false, notice: { tone: "warning", title: "Tickets will not be mirrored to GitHub", detail: state?.problem ?? `${mirror.name} has no usable GitHub connection. Tickets are still created here.`, fix: { label: "Fix sources", href: settings("sources") } } };
  }

  return { activity, incidents, delivery, ticketMirroring };
}

/** Per-request cached readiness, so a layout and its page share one computation. */
export const projectReadiness = cache(async (actor: Actor, projectId: string): Promise<ProjectReadiness> => getProjectReadiness(actor, await requireProject(actor, projectId)));
