import { IntegrationsManager, type IntegrationInfo } from "@/components/features/integrations/integrations-manager";
import { Callout, PageHeader } from "@/components/ui";
import { requireActor } from "@/lib/auth/current";
import { config } from "@/lib/config";
import { INTEGRATIONS } from "@/lib/integrations/catalog";
import { listMyConnections, type ConnectionView } from "@/lib/integrations/service";
import { errorMessage } from "@/lib/action-result";
import { getSetupStatus } from "@/lib/services/admin";
import { getStore } from "@/lib/store";

export const metadata = { title: "Integrations" };

export default async function IntegrationsPage() {
  const actor = await requireActor();
  let connections: ConnectionView[] = [];
  let loadError: string | undefined;
  try {
    connections = await listMyConnections(actor);
  } catch (error) {
    loadError = errorMessage(error);
  }
  // Plain data only: the catalog's test functions stay on the server.
  const integrations: IntegrationInfo[] = Object.values(INTEGRATIONS).map((def) => ({
    kind: def.kind,
    label: def.label,
    description: def.description,
    fields: def.fields,
    steps: def.steps,
    inbound: def.inbound.map(({ label, help, needs }) => ({ label, help, needs })),
  }));
  const emailCheck = getSetupStatus().checks.find((check) => check.id === "email");
  const me = await (await getStore()).get("people", actor.id);
  const chatHandles = { slack: Boolean(me?.handles.slack), teams: Boolean(me?.handles.teams) };
  const serverProblem = config.authMode === "supabase" && !config.supabaseSecretKey ? "The server is missing SUPABASE_SECRET_KEY, so saved connections cannot be used by syncs and webhooks yet. Ask your administrator." : undefined;

  return (
    <div className="space-y-5">
      <PageHeader title="Integrations" description="Connect the tools your projects use. Connect only what you need: everything else keeps working without it." />
      {loadError ? <Callout tone="danger" title="Your integrations could not be loaded">{loadError}</Callout> : null}
      {serverProblem ? <Callout tone="warning" title="Server setup incomplete">{serverProblem}</Callout> : null}
      <IntegrationsManager integrations={integrations} connections={connections} email={{ configured: config.emailConfigured, detail: emailCheck?.detail ?? "" }} isAdmin={actor.role === "admin"} chatHandles={chatHandles} />
    </div>
  );
}
