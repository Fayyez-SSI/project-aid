"use client";

import { useState } from "react";
import { updateProjectDetailsAction } from "@/app/actions";
import { Button, Callout, Card, CardBody, CardHeader, Field, Input, Select, Textarea } from "@/components/ui";
import { isoDate } from "@/lib/format";
import type { CredentialState } from "@/lib/integrations/describe";
import { NOTIFY_INTEGRATION } from "@/lib/integrations/kinds";
import type { MessageChannel, Project } from "@/lib/types";
import { ConnectionPicker, CredentialBadge, type ConnectionOption } from "./connection-picker";
import { useAction } from "./use-action";

export interface DetailsValues {
  name: string;
  client: string;
  description: string;
  status: Project["status"];
  startDate: string;
  targetDate: string;
  notifyChannel: MessageChannel;
  notifyConnectionId: string;
}

export function DetailsForm({
  projectId,
  initial,
  connections,
  notifyCredential,
  emailReady,
}: {
  projectId: string;
  initial: DetailsValues;
  connections: ConnectionOption[];
  notifyCredential?: CredentialState;
  emailReady: boolean;
}) {
  const { run, pending } = useAction();
  const [values, setValues] = useState<DetailsValues>({ ...initial, startDate: isoDate(initial.startDate), targetDate: isoDate(initial.targetDate) });
  const set = <K extends keyof DetailsValues>(key: K, value: DetailsValues[K]) => setValues((current) => ({ ...current, [key]: value }));
  const integration = NOTIFY_INTEGRATION[values.notifyChannel];

  async function save(event: React.FormEvent) {
    event.preventDefault();
    await run(() => updateProjectDetailsAction(projectId, { ...values, notifyConnectionId: integration ? values.notifyConnectionId : "" }), { success: "Project details saved" });
  }

  function chooseChannel(channel: MessageChannel) {
    const kind = NOTIFY_INTEGRATION[channel];
    const keep = initial.notifyChannel === channel ? initial.notifyConnectionId : "";
    const first = connections.find((option) => option.kind === kind && option.capabilities.includes("notify"))?.id ?? "";
    setValues((current) => ({ ...current, notifyChannel: channel, notifyConnectionId: kind ? keep || first : "" }));
  }

  return (
    <Card as="section" aria-labelledby="details-heading">
      <CardHeader title={<span id="details-heading">Project details</span>} description="The basics shown in the project header and on reports." />
      <CardBody>
        <form onSubmit={save} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Project name" required>
              <Input value={values.name} onChange={(event) => set("name", event.target.value)} maxLength={80} required />
            </Field>
            <Field label="Client" required>
              <Input value={values.client} onChange={(event) => set("client", event.target.value)} maxLength={80} required />
            </Field>
          </div>
          <Field label="Description" hint="One or two sentences on what the project delivers. The assistant uses it as context.">
            <Textarea rows={3} value={values.description} onChange={(event) => set("description", event.target.value)} maxLength={600} />
          </Field>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Field label="Status" hint="Paused and completed projects stay visible but are flagged.">
              <Select value={values.status} onChange={(event) => set("status", event.target.value as Project["status"])}>
                <option value="active">Active</option>
                <option value="paused">Paused</option>
                <option value="completed">Completed</option>
              </Select>
            </Field>
            <Field label="Start date" required>
              <Input type="date" value={values.startDate} onChange={(event) => set("startDate", event.target.value)} required />
            </Field>
            <Field label="Target date" required hint="Pace and health are measured against this date.">
              <Input type="date" value={values.targetDate} onChange={(event) => set("targetDate", event.target.value)} required />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Where questions to the team are sent" hint="When you ask a team member something, it is delivered here. The in-app inbox always keeps a copy.">
              <Select value={values.notifyChannel} onChange={(event) => chooseChannel(event.target.value as MessageChannel)}>
                <option value="in_app">In-app inbox only</option>
                <option value="email">Email</option>
                <option value="teams">Microsoft Teams</option>
                <option value="slack">Slack</option>
              </Select>
            </Field>
            {integration ? (
              <ConnectionPicker
                integration={integration}
                options={connections}
                value={values.notifyConnectionId}
                current={initial.notifyChannel === values.notifyChannel ? notifyCredential : undefined}
                needs="notify"
                noneLabel="No connection (use the shared server webhook, if any)"
                onChange={(connectionId) => set("notifyConnectionId", connectionId)}
              />
            ) : null}
          </div>
          {integration && initial.notifyChannel === values.notifyChannel && notifyCredential && notifyCredential.state !== "connection" && notifyCredential.state !== "none" ? (
            <div className="text-[13px]">
              <CredentialBadge credential={notifyCredential} />
            </div>
          ) : null}
          {values.notifyChannel === "email" && !emailReady ? (
            <Callout tone="warning" title="System email is not set up">
              Questions are kept in the in-app inbox until an administrator sets up email on the server.
            </Callout>
          ) : null}
          <div className="flex justify-end">
            <Button type="submit" variant="primary" loading={pending}>
              Save details
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
