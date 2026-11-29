import { createHash } from "node:crypto";
import { HttpError, rec, requestJson, str } from "@/lib/connectors/http";

/**
 * Microsoft Graph app-only tokens (OAuth client credentials) for an Entra app
 * registration. Tokens last about an hour; they are cached per instance and
 * renewed a few minutes before they expire.
 */

export interface GraphApp {
  tenantId: string;
  clientId: string;
  clientSecret: string;
}

const cache = new Map<string, { token: string; expiresAt: number }>();

const TENANT = /^[a-z0-9][a-z0-9.-]{0,252}$/i;
const CLIENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function graphAppProblem(app: Partial<GraphApp>): string | null {
  if (!app.tenantId || !app.clientId || !app.clientSecret) return "Enter the tenant id, client id and client secret of the Entra app.";
  if (!TENANT.test(app.tenantId)) return "The tenant id should be a GUID or a domain such as contoso.onmicrosoft.com.";
  if (!CLIENT.test(app.clientId)) return "The client id should be a GUID (Application (client) ID in Entra).";
  return null;
}

export async function getGraphToken(app: GraphApp, now: number = Date.now()): Promise<string> {
  const problem = graphAppProblem(app);
  if (problem) throw new HttpError(0, problem);
  const key = createHash("sha256").update(`${app.tenantId}|${app.clientId}|${app.clientSecret}`).digest("hex");
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now) return hit.token;
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: app.clientId,
    client_secret: app.clientSecret,
    scope: "https://graph.microsoft.com/.default",
  });
  let data: Record<string, unknown>;
  try {
    data = rec(
      await requestJson(`https://login.microsoftonline.com/${encodeURIComponent(app.tenantId)}/oauth2/v2.0/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      }),
    );
  } catch (error) {
    if (error instanceof HttpError && (error.status === 400 || error.status === 401)) throw new HttpError(error.status, "Microsoft sign-in rejected the app credentials (check the tenant id, client id and secret)");
    throw error;
  }
  const token = str(data.access_token);
  if (!token) throw new HttpError(0, "Microsoft sign-in did not return a token");
  const lifetime = typeof data.expires_in === "number" ? data.expires_in : Number(data.expires_in) || 3600;
  cache.set(key, { token, expiresAt: now + Math.max(60, lifetime - 300) * 1000 });
  return token;
}

/** Test helper. */
export function clearGraphTokenCache(): void {
  cache.clear();
}
