import { config } from "@/lib/config";
import { handleTeamsMessage } from "@/lib/services/inbound";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

/** Teams outgoing webhook signed with the server's TEAMS_OUTGOING_WEBHOOK_SECRET. */
export async function POST(request: Request): Promise<Response> {
  return handleTeamsMessage(request, config.teamsOutgoingWebhookSecret);
}
