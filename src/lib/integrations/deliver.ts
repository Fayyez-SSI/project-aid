import { AccessError, assertWrite } from "@/lib/auth/access";
import { postSlackCard, postTeamsCard } from "@/lib/connectors/messengers";
import type { SendResult } from "@/lib/connectors/types";
import { rateLimit } from "@/lib/security/audit";
import type { Actor } from "@/lib/types";
import { resolveConnection } from "./resolve";
import { isAllowedWebhookUrl } from "./urls";

/** Posts a test notice through one of the actor's Slack or Teams webhooks. */
export async function sendTestMessage(actor: Actor, connectionId: string): Promise<SendResult> {
  assertWrite(actor);
  if (!rateLimit(`test-message:${actor.id}`, 10, 10 * 60_000).ok) throw new Error("Too many test messages. Wait a few minutes.");
  const resolution = await resolveConnection(connectionId, actor.id);
  if (!resolution.ok) throw new AccessError("Connection not found", 404);
  const { kind, secrets, label } = resolution.connection;
  if (kind !== "slack" && kind !== "teams") throw new Error("Only Slack and Teams connections post messages.");
  const url = secrets.webhookUrl;
  if (!url) throw new Error("Add the incoming webhook URL to this connection first.");
  if (!isAllowedWebhookUrl(kind, url)) throw new Error("The saved webhook URL is not an allowed Slack or Teams address.");
  const card = { subject: "Project Aid test message", context: `Sent by ${actor.name} from the "${label}" connection`, body: "If you can see this, Project Aid can deliver questions to this channel." };
  return kind === "slack" ? postSlackCard(url, card) : postTeamsCard(url, card);
}
