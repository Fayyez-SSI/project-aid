/**
 * URL checks for values users type in. Outbound calls to user-supplied URLs are limited
 * to https on public hosts, and webhook URLs to the hosts their service actually uses,
 * so a saved setting cannot make the server call internal addresses.
 */

const PRIVATE_V4 = [/^10\./, /^127\./, /^169\.254\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./];

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return PRIVATE_V4.some((pattern) => pattern.test(host));
  if (host.includes(":")) return host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80") || host.startsWith("::ffff:");
  return false;
}

/** An https URL on a public host, or null. */
export function safePublicUrl(value: string | undefined): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || isPrivateHost(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

const WEBHOOK_HOSTS: Record<"slack" | "teams", RegExp[]> = {
  slack: [/^hooks\.slack\.com$/],
  // Teams Workflows (Power Automate) webhooks, and the older Office 365 connector webhooks.
  teams: [/\.logic\.azure\.com$/, /\.powerplatform\.com$/, /\.webhook\.office\.com$/, /^outlook\.office\.com$/],
};

export function isAllowedWebhookUrl(service: "slack" | "teams", value: string | undefined): boolean {
  const url = safePublicUrl(value);
  if (!url) return false;
  return WEBHOOK_HOSTS[service].some((pattern) => pattern.test(url.hostname.toLowerCase()));
}
