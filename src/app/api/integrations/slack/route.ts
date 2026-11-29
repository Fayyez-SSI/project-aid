import { config } from "@/lib/config";
import { handleSlackCommand } from "@/lib/services/inbound";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/** Slack slash command signed with the server's SLACK_SIGNING_SECRET. */
export async function POST(request: Request): Promise<Response> {
  return handleSlackCommand(request, config.slackSigningSecret);
}
