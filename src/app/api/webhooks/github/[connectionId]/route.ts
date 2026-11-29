import { handleGithubWebhook, inboundConnection, unauthorized } from "@/lib/services/inbound";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/** GitHub webhook signed with the secret saved on one user's GitHub connection. */
export async function POST(request: Request, ctx: RouteContext<"/api/webhooks/github/[connectionId]">): Promise<Response> {
  const { connectionId } = await ctx.params;
  const connection = await inboundConnection(connectionId, "github", "webhookSecret");
  if (!connection) return unauthorized();
  return handleGithubWebhook(request, connection.secrets.webhookSecret, connection.id);
}
