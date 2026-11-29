"use client";

import { Pencil, Plus, Rocket, Trash2 } from "lucide-react";
import { useState } from "react";
import { removeDeployTargetAction, upsertDeployTargetAction } from "@/app/actions";
import { Badge, Button, Callout, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, Select, Table, TBody, Td, Th, THead, Tr } from "@/components/ui";
import type { CredentialState } from "@/lib/integrations/describe";
import { DEPLOY_INTEGRATION } from "@/lib/integrations/kinds";
import type { DeployTarget } from "@/lib/types";
import { ConnectionPicker, CredentialBadge, type ConnectionOption } from "./connection-picker";
import { useAction } from "./use-action";

export interface DeployTargetItem {
  id: string;
  environment: string;
  provider: string;
  config: Record<string, string>;
  connectionId?: string;
  secretEnv?: string;
  credential?: CredentialState;
}

interface ProviderInfo {
  label: string;
  description: string;
  fields: { key: string; label: string; required: boolean; placeholder?: string }[];
  defaultEnv?: string;
}

const PROVIDERS: Record<string, ProviderInfo> = {
  vercel: {
    label: "Vercel",
    description: "Reads deployments of a Vercel project. Uses a server credential an administrator sets (VERCEL_TOKEN by default).",
    fields: [
      { key: "projectId", label: "Vercel project id", required: true, placeholder: "prj_..." },
      { key: "teamId", label: "Team id", required: false, placeholder: "team_..." },
    ],
    defaultEnv: "VERCEL_TOKEN",
  },
  github: {
    label: "GitHub deployments",
    description: "Reads GitHub deployment statuses for a repository environment, with your GitHub connection.",
    fields: [
      { key: "owner", label: "Owner or organisation", required: true, placeholder: "acme" },
      { key: "repo", label: "Repository", required: true, placeholder: "web-app" },
      { key: "environment", label: "GitHub environment name", required: false, placeholder: "production" },
    ],
    defaultEnv: "GITHUB_TOKEN",
  },
  healthcheck: {
    label: "Health check URL",
    description: "Calls a public URL on every check and reports whether it responds.",
    fields: [{ key: "url", label: "Health check URL (https)", required: true, placeholder: "https://app.example.com/health" }],
  },
  azure: { label: "Azure", description: "Azure monitoring is not available yet: this target is recorded but not checked. Use a health check or GitHub for now.", fields: [] },
  simulated: { label: "Simulated", description: "Generates demo deployments so the project is explorable.", fields: [] },
};

interface Draft {
  id?: string;
  environment: string;
  provider: string;
  config: Record<string, string>;
  connectionId: string;
  secretEnv: string;
  credential?: CredentialState;
}

export function DeploymentsManager({ projectId, targets, connections, isAdmin }: { projectId: string; targets: DeployTargetItem[]; connections: ConnectionOption[]; isAdmin: boolean }) {
  const { run, pending } = useAction();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<DeployTargetItem | null>(null);
  const info = draft ? PROVIDERS[draft.provider] : undefined;
  const integration = draft ? DEPLOY_INTEGRATION[draft.provider as DeployTarget["provider"]] : undefined;
  const missing = draft && info ? !draft.environment.trim() || info.fields.some((field) => field.required && !(draft.config[field.key] ?? "").trim()) : true;
  const firstConnection = (provider: string) => connections.find((option) => option.kind === DEPLOY_INTEGRATION[provider as DeployTarget["provider"]])?.id ?? "";

  async function save() {
    if (!draft) return;
    const input = { id: draft.id, environment: draft.environment, provider: draft.provider, config: draft.config, connectionId: draft.connectionId || undefined, secretEnv: draft.connectionId ? undefined : draft.secretEnv.trim() || undefined };
    const result = await run(() => upsertDeployTargetAction(projectId, input), { success: draft.id ? "Target updated" : "Target added" });
    if (result.ok) setDraft(null);
  }
  async function remove() {
    if (!removing) return;
    const result = await run(() => removeDeployTargetAction(projectId, removing.id), { success: "Target removed" });
    if (result.ok) setRemoving(null);
  }
  const summary = (target: DeployTargetItem) =>
    Object.entries(target.config)
      .map(([key, value]) => `${key}: ${value}`)
      .join(", ") || "No extra settings";

  return (
    <Card as="section" aria-labelledby="deploy-heading">
      <CardHeader
        title={<span id="deploy-heading">Deployments</span>}
        description="The environments to watch. A failed deployment can open an incident."
        actions={
          <Button variant="primary" size="sm" icon={<Plus size={14} />} onClick={() => setDraft({ environment: "", provider: "healthcheck", config: {}, connectionId: "", secretEnv: "" })}>
            Add target
          </Button>
        }
      />
      <CardBody className="space-y-4">
        <Callout tone="info" title="No tokens on this page">
          GitHub targets use your GitHub connection from Integrations. Health checks need no credential. Vercel targets use a server credential set by an administrator.
        </Callout>
        {targets.length === 0 ? (
          <EmptyState icon={<Rocket size={20} />} title="No deployment targets" description="Add an environment such as production so deployment status shows on the project." />
        ) : (
          <Table>
            <THead>
              <Tr hover={false}>
                <Th>Environment</Th>
                <Th>Provider</Th>
                <Th>Settings</Th>
                <Th>Credential</Th>
                <Th>
                  <span className="sr-only">Actions</span>
                </Th>
              </Tr>
            </THead>
            <TBody>
              {targets.map((target) => (
                <Tr key={target.id}>
                  <Td className="font-medium">{target.environment}</Td>
                  <Td>
                    <Badge tone="neutral">{PROVIDERS[target.provider]?.label ?? target.provider}</Badge>
                  </Td>
                  <Td className="max-w-xs break-words" muted>
                    {summary(target)}
                  </Td>
                  <Td className="min-w-40">
                    <CredentialBadge credential={target.credential} />
                  </Td>
                  <Td>
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<Pencil size={13} />}
                        aria-label={`Edit ${target.environment}`}
                        onClick={() => setDraft({ id: target.id, environment: target.environment, provider: target.provider, config: { ...target.config }, connectionId: target.connectionId ?? "", secretEnv: target.secretEnv ?? "", credential: target.credential })}
                      >
                        Edit
                      </Button>
                      <Button variant="ghost" size="sm" icon={<Trash2 size={13} />} aria-label={`Remove ${target.environment}`} onClick={() => setRemoving(target)}>
                        Remove
                      </Button>
                    </div>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
      </CardBody>

      <Dialog
        open={draft !== null}
        onClose={() => setDraft(null)}
        title={draft?.id ? "Edit deployment target" : "Add a deployment target"}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDraft(null)} disabled={pending}>
              Cancel
            </Button>
            <Button variant="primary" loading={pending} disabled={missing} onClick={save}>
              {draft?.id ? "Save target" : "Add target"}
            </Button>
          </>
        }
      >
        {draft && info ? (
          <div className="space-y-4">
            <Field label="Environment" required hint="For example production or staging.">
              <Input value={draft.environment} onChange={(event) => setDraft({ ...draft, environment: event.target.value })} maxLength={40} />
            </Field>
            <Field label="Provider" hint={info.description}>
              <Select value={draft.provider} onChange={(event) => setDraft({ ...draft, provider: event.target.value, config: {}, connectionId: firstConnection(event.target.value), secretEnv: "", credential: undefined })}>
                {Object.entries(PROVIDERS).map(([value, provider]) => (
                  <option key={value} value={value}>
                    {provider.label}
                  </option>
                ))}
              </Select>
            </Field>
            {integration ? (
              <ConnectionPicker
                integration={integration}
                options={connections}
                value={draft.connectionId}
                current={draft.credential}
                needs="deployments"
                noneLabel={isAdmin ? "No connection (use a server variable)" : "No connection"}
                onChange={(connectionId) => setDraft({ ...draft, connectionId })}
              />
            ) : null}
            {info.fields.map((field) => (
              <Field key={field.key} label={field.label} required={field.required}>
                <Input value={draft.config[field.key] ?? ""} placeholder={field.placeholder} onChange={(event) => setDraft({ ...draft, config: { ...draft.config, [field.key]: event.target.value } })} />
              </Field>
            ))}
            {info.defaultEnv && !draft.connectionId && isAdmin ? (
              <Field label="Server credential variable (administrators)" hint={`The name of an allowed environment variable, not the secret. Leave empty to use ${info.defaultEnv}.`}>
                <Input className="font-mono" value={draft.secretEnv} placeholder={info.defaultEnv} onChange={(event) => setDraft({ ...draft, secretEnv: event.target.value.toUpperCase() })} spellCheck={false} />
              </Field>
            ) : null}
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        size="sm"
        title="Remove this target?"
        description={removing ? `The ${removing.environment} environment will no longer be monitored. Past deployments are kept.` : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(null)} disabled={pending}>
              Cancel
            </Button>
            <Button variant="danger" loading={pending} onClick={remove}>
              Remove target
            </Button>
          </>
        }
      />
    </Card>
  );
}
