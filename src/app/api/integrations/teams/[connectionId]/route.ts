import { handleTeamsMessage, inboundConnection, unauthorized } from "@/lib/services/inbound";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

/** Teams outgoing webhook signed with the security token saved on one user's Teams connection. */
export async function POST(request: Request, ctx: RouteContext<"/api/integrations/teams/[connectionId]">): Promise<Response> {
  const { connectionId } = await ctx.params;
  const connection = await inboundConnection(connectionId, "teams", "outgoingToken");
  if (!connection) return unauthorized();
  return handleTeamsMessage(request, connection.secrets.outgoingToken);
}
