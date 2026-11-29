import { config } from "@/lib/config";
import { handleGithubWebhook } from "@/lib/services/inbound";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/** GitHub webhook signed with the server's GITHUB_WEBHOOK_SECRET (sources without a connection). */
export async function POST(request: Request): Promise<Response> {
  return handleGithubWebhook(request, config.githubWebhookSecret);
}
