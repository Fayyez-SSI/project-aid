import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { IncidentList } from "@/components/features/incidents/incident-list";
import { IntegrationNotice } from "@/components/features/integration-notice";
import { AccessError } from "@/lib/auth/access";
import { requireActor } from "@/lib/auth/current";
import { projectReadiness } from "@/lib/integrations/readiness";
import { listIncidents } from "@/lib/services/queries";

export const metadata: Metadata = { title: "Incidents" };

export default async function ProjectIncidentsPage({ params }: PageProps<"/projects/[id]/incidents">) {
  const actor = await requireActor();
  const { id } = await params;
  let incidents: Awaited<ReturnType<typeof listIncidents>>;
  try {
    incidents = await listIncidents(actor, id);
  } catch (error) {
    if (error instanceof AccessError) notFound();
    throw error;
  }
  const readiness = await projectReadiness(actor, id);
  return (
    <div className="space-y-4">
      <IntegrationNotice readiness={readiness.incidents} />
      <IncidentList incidents={incidents} showProject={false} />
    </div>
  );
}
