import { handleSlackCommand, inboundConnection, unauthorized } from "@/lib/services/inbound";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/** Slack slash command signed with the signing secret saved on one user's Slack connection. */
export async function POST(request: Request, ctx: RouteContext<"/api/integrations/slack/[connectionId]">): Promise<Response> {
  const { connectionId } = await ctx.params;
  const connection = await inboundConnection(connectionId, "slack", "signingSecret");
  if (!connection) return unauthorized();
  return handleSlackCommand(request, connection.secrets.signingSecret);
}
