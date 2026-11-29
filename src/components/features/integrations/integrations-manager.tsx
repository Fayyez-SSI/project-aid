"use client";

import { ExternalLink, Mail, Pencil, Plug, Plus, RefreshCw, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { removeConnectionAction, retestConnectionAction, saveConnectionAction, sendTestEmailAction, sendTestMessageAction, testConnectionAction } from "@/app/integration-actions";
import { useAction } from "@/components/features/settings/use-action";
import { Badge, Button, Callout, Card, CardBody, CardHeader, Checkbox, CopyButton, Dialog, Drawer, Field, Input, RelativeTime, toast } from "@/components/ui";
import type { Capability, IntegrationField, SetupStep } from "@/lib/integrations/catalog";
import type { ConnectionView } from "@/lib/integrations/service";
import type { IntegrationKind, TestResult } from "@/lib/integrations/types";

export interface IntegrationInfo {
  kind: IntegrationKind;
  label: string;
  description: string;
  fields: IntegrationField[];
  steps: SetupStep[];
  inbound: { label: string; help: string; needs: string }[];
}

export const CAPABILITY_LABELS: Record<Capability, string> = {
  code: "Code activity",
  work_items: "Work items",
  deployments: "Deployments",
  issue_mirroring: "Ticket mirroring",
  webhook: "Real-time updates",
  channel_read: "Channel messages",
  mail_read: "Mailbox",
  notify: "Notifications",
  chat_command: "Chat commands",
};

const STATUS = {
  ok: { tone: "success", label: "Working" },
  error: { tone: "danger", label: "Needs attention" },
  untested: { tone: "neutral", label: "Not tested" },
} as const;

interface Draft {
  id?: string;
  kind: IntegrationKind;
  label: string;
  settings: Record<string, string>;
  /** Only values typed in this session; saved secrets are never sent to the browser. */
  secrets: Record<string, string>;
  clear: string[];
  hints: Record<string, string>;
}

export function IntegrationsManager({
  integrations,
  connections,
  email,
  isAdmin,
  chatHandles,
}: {
  integrations: IntegrationInfo[];
  connections: ConnectionView[];
  email: { configured: boolean; detail: string };
  isAdmin: boolean;
  /** Whether the user's profile links their chat identity, which chat commands need. */
  chatHandles: { slack: boolean; teams: boolean };
}) {
  const { run, pending } = useAction();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [result, setResult] = useState<TestResult | null>(null);
  const [removing, setRemoving] = useState<ConnectionView | null>(null);
  const info = draft ? integrations.find((candidate) => candidate.kind === draft.kind) : undefined;
  const editing = draft?.id ? connections.find((connection) => connection.id === draft.id) : undefined;

  function open(kind: IntegrationKind, connection?: ConnectionView) {
    setResult(null);
    setDraft({
      id: connection?.id,
      kind,
      label: connection?.label ?? "",
      settings: { ...(connection?.settings ?? {}) },
      secrets: {},
      clear: [],
      hints: { ...(connection?.secretHints ?? {}) },
    });
  }

  const payload = (d: Draft) => ({ id: d.id, kind: d.kind, label: d.label, settings: d.settings, secrets: d.secrets, clearSecrets: d.clear });

  async function test() {
    if (!draft) return;
    const outcome = await run(() => testConnectionAction(payload(draft)), { refresh: false });
    if (outcome.ok) setResult(outcome.data);
  }

  async function save() {
    if (!draft) return;
    const outcome = await run(() => saveConnectionAction(payload(draft)));
    if (!outcome.ok) return;
    if (outcome.data.test.ok) {
      toast({ tone: "success", title: "Connection saved and working" });
      setDraft(null);
    } else {
      // Saved, but keep the panel open so the problem can be fixed.
      setResult(outcome.data.test);
      setDraft({ ...draft, id: outcome.data.id, secrets: {}, clear: [], hints: { ...draft.hints, ...Object.fromEntries(Object.keys(draft.secrets).map((key) => [key, "saved"])) } });
      toast({ tone: "warning", title: "Saved, but the test failed" });
    }
  }

  async function retest(connection: ConnectionView) {
    const outcome = await run(() => retestConnectionAction(connection.id));
    if (outcome.ok) toast({ tone: outcome.data.ok ? "success" : "danger", title: outcome.data.ok ? "Connection works" : "Test failed", description: outcome.data.detail });
  }

  async function testMessage(connection: ConnectionView) {
    const outcome = await run(() => sendTestMessageAction(connection.id), { refresh: false });
    if (outcome.ok) toast({ tone: outcome.data.status === "sent" ? "success" : "danger", title: outcome.data.status === "sent" ? "Test message sent" : "Could not send", description: outcome.data.detail });
  }

  async function testEmail() {
    const outcome = await run(() => sendTestEmailAction(), { refresh: false });
    if (outcome.ok) toast({ tone: outcome.data.status === "sent" ? "success" : "danger", title: outcome.data.status === "sent" ? "Test email sent to your address" : "Email not sent", description: outcome.data.detail });
  }

  async function remove() {
    if (!removing) return;
    const outcome = await run(() => removeConnectionAction(removing.id), { success: "Connection removed" });
    if (outcome.ok) setRemoving(null);
  }

  const missingRequired =
    draft && info
      ? info.fields.some((field) => {
          if (!field.required) return false;
          if (field.secret) return !draft.secrets[field.key]?.trim() && (!draft.hints[field.key] || draft.clear.includes(field.key));
          return !draft.settings[field.key]?.trim();
        })
      : false;

  return (
    <div className="space-y-4">
      <Callout tone="info" title="Your credentials stay yours">
        Each person connects their own accounts. Tokens are encrypted on the server and are never shown again, not even to you. Projects you direct can use your connections; nobody else can see or reuse them.
      </Callout>

      <div className="grid gap-4 lg:grid-cols-2">
        {integrations.map((integration) => {
          const mine = connections.filter((connection) => connection.kind === integration.kind);
          return (
            <Card key={integration.kind} as="section" aria-labelledby={`int-${integration.kind}`}>
              <CardHeader
                title={<span id={`int-${integration.kind}`}>{integration.label}</span>}
                description={integration.description}
                actions={
                  <Button variant={mine.length ? "secondary" : "primary"} size="sm" icon={<Plus size={14} />} onClick={() => open(integration.kind)}>
                    {mine.length ? "Add another" : "Connect"}
                  </Button>
                }
              />
              <CardBody className="space-y-3">
                {mine.length === 0 ? (
                  <p className="text-[13px] text-muted">Not connected. Features that need {integration.label} stay off until you connect it.</p>
                ) : (
                  mine.map((connection) => (
                    <div key={connection.id} className="rounded-lg border border-line p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-medium">{connection.label}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <Badge tone={STATUS[connection.status].tone} dot>
                              {STATUS[connection.status].label}
                            </Badge>
                            {connection.capabilities.map((capability) => (
                              <Badge key={capability} tone="neutral">
                                {CAPABILITY_LABELS[capability]}
                              </Badge>
                            ))}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          <Button variant="ghost" size="sm" icon={<RefreshCw size={13} />} disabled={pending} onClick={() => retest(connection)} aria-label={`Test ${connection.label}`}>
                            Test
                          </Button>
                          {connection.capabilities.includes("notify") ? (
                            <Button variant="ghost" size="sm" icon={<Send size={13} />} disabled={pending} onClick={() => testMessage(connection)} aria-label={`Send a test message through ${connection.label}`}>
                              Test message
                            </Button>
                          ) : null}
                          <Button variant="ghost" size="sm" icon={<Pencil size={13} />} onClick={() => open(connection.kind, connection)} aria-label={`Edit ${connection.label}`}>
                            Edit
                          </Button>
                          <Button variant="ghost" size="sm" icon={<Trash2 size={13} />} onClick={() => setRemoving(connection)} aria-label={`Remove ${connection.label}`}>
                            Remove
                          </Button>
                        </div>
                      </div>
                      {connection.statusDetail ? <p className={connection.status === "error" ? "mt-2 text-xs text-danger" : "mt-2 text-xs text-muted"}>{connection.statusDetail}</p> : null}
                      <p className="mt-1 text-xs text-muted">
                        {connection.lastCheckedAt ? (
                          <>
                            Checked <RelativeTime iso={connection.lastCheckedAt} />.{" "}
                          </>
                        ) : null}
                        {connection.usedBy.length ? `Used by ${connection.usedBy.map((use) => `${use.projectName} (${use.where})`).join(", ")}.` : "Not used by any project yet: choose it in a project's settings."}
                        {connection.hiddenUses ? ` Also used by ${connection.hiddenUses} project${connection.hiddenUses === 1 ? "" : "s"} you no longer direct.` : ""}
                      </p>
                      {connection.capabilities.includes("chat_command") && (connection.kind === "slack" || connection.kind === "teams") && !chatHandles[connection.kind] ? (
                        <Callout tone="warning" className="mt-2">
                          Chat commands only answer people whose {connection.kind === "slack" ? "Slack member ID" : "Teams user (Entra object id or name)"} is on their profile.{" "}
                          {isAdmin ? "Add yours under Settings, People." : "Ask an administrator to add yours under Settings, People."}
                        </Callout>
                      ) : null}
                      {connection.inbound.map((entry) => (
                        <div key={entry.label} className="mt-2 rounded-md bg-surface-2 px-2.5 py-2 text-xs">
                          <p className="font-medium">{entry.label}</p>
                          <div className="mt-0.5 flex items-center gap-1">
                            <code className="min-w-0 flex-1 truncate font-mono">{entry.url}</code>
                            <CopyButton value={entry.url} label={`Copy ${entry.label}`} />
                          </div>
                          <p className="mt-0.5 text-muted">{entry.help}</p>
                        </div>
                      ))}
                    </div>
                  ))
                )}
              </CardBody>
            </Card>
          );
        })}

        <Card as="section" aria-labelledby="int-email">
          <CardHeader
            title={<span id="int-email">Email</span>}
            description="The platform sends email itself (for example questions to team members). Nothing to connect per person."
            actions={
              isAdmin ? (
                <Button variant="secondary" size="sm" icon={<Mail size={14} />} disabled={pending || !email.configured} onClick={testEmail}>
                  Send test email
                </Button>
              ) : null
            }
          />
          <CardBody>
            <Badge tone={email.configured ? "success" : "warning"} dot>
              {email.configured ? "Ready" : "Not set up"}
            </Badge>
            <p className="mt-2 text-[13px] text-muted">{email.configured ? email.detail : isAdmin ? email.detail : "Ask an administrator to set up system email. Until then, projects that notify by email keep messages in the in-app inbox."}</p>
          </CardBody>
        </Card>
      </div>

      <Drawer
        open={draft !== null}
        onClose={() => setDraft(null)}
        width="38rem"
        title={draft?.id ? `Edit ${info?.label ?? ""} connection` : `Connect ${info?.label ?? ""}`}
        description="Secret values are encrypted when you save. Leave a saved secret empty to keep it."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDraft(null)} disabled={pending}>
              Cancel
            </Button>
            <Button variant="secondary" onClick={test} loading={pending} disabled={missingRequired}>
              Test connection
            </Button>
            <Button variant="primary" onClick={save} loading={pending} disabled={missingRequired}>
              Save
            </Button>
          </>
        }
      >
        {draft && info ? (
          <div className="space-y-5 px-5 py-4">
            <ol className="space-y-3">
              {info.steps.map((step, index) => (
                <li key={step.title} className="flex gap-3 text-[13px]">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-3 text-xs font-semibold">{index + 1}</span>
                  <div className="min-w-0">
                    <p className="font-medium">{step.title}</p>
                    <p className="mt-0.5 text-muted">{step.body}</p>
                    {step.link ? (
                      <a href={step.link.href} target="_blank" rel="noreferrer noopener" className="mt-1 inline-flex items-center gap-1 text-accent hover:underline">
                        {step.link.label} <ExternalLink size={12} aria-hidden />
                      </a>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>

            <div className="space-y-4 border-t border-line pt-4">
              <Field label="Connection name" hint="To tell connections apart, for example Work account or Client org.">
                <Input value={draft.label} placeholder={info.label} maxLength={80} onChange={(event) => setDraft({ ...draft, label: event.target.value })} />
              </Field>
              {info.fields.map((field) => {
                if (!field.secret) {
                  return (
                    <Field key={field.key} label={field.label} hint={field.help} required={field.required}>
                      <Input value={draft.settings[field.key] ?? ""} placeholder={field.placeholder} spellCheck={false} onChange={(event) => setDraft({ ...draft, settings: { ...draft.settings, [field.key]: event.target.value } })} />
                    </Field>
                  );
                }
                const saved = draft.hints[field.key];
                const clearing = draft.clear.includes(field.key);
                return (
                  <div key={field.key} className="space-y-1.5">
                    <Field label={field.label} hint={saved && !clearing ? `Saved (${saved}). Type a new value to replace it.` : field.help} required={field.required}>
                      <Input
                        type="password"
                        autoComplete="new-password"
                        spellCheck={false}
                        className="font-mono"
                        value={draft.secrets[field.key] ?? ""}
                        disabled={clearing}
                        placeholder={saved && !clearing ? "••••••••  (unchanged)" : field.placeholder}
                        onChange={(event) => setDraft({ ...draft, secrets: { ...draft.secrets, [field.key]: event.target.value } })}
                      />
                    </Field>
                    {saved && !field.required ? (
                      <Checkbox
                        label="Remove the saved value"
                        checked={clearing}
                        onChange={(event) => {
                          const { [field.key]: _dropped, ...rest } = draft.secrets;
                          setDraft({ ...draft, secrets: event.target.checked ? rest : draft.secrets, clear: event.target.checked ? [...draft.clear, field.key] : draft.clear.filter((key) => key !== field.key) });
                        }}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>

            {result ? (
              <Callout tone={result.ok ? "success" : "danger"} title={result.ok ? "Test passed" : "Test failed"}>
                {result.detail}
              </Callout>
            ) : null}

            {info.inbound.length ? (
              <div className="rounded-lg border border-line bg-surface-2 p-3 text-[13px]">
                <p className="font-medium">Addresses to paste into {info.label}</p>
                {editing?.inbound.length ? (
                  editing.inbound.map((entry) => (
                    <div key={entry.label} className="mt-2">
                      <p className="text-xs text-muted">{entry.label}</p>
                      <div className="flex items-center gap-1">
                        <code className="min-w-0 flex-1 truncate font-mono text-xs">{entry.url}</code>
                        <CopyButton value={entry.url} label={`Copy ${entry.label}`} />
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="mt-1 text-muted">Save the connection with the {info.inbound.map((entry) => info.fields.find((field) => field.key === entry.needs)?.label.toLowerCase() ?? entry.needs).join(" or ")} to get its address.</p>
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </Drawer>

      <Dialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        size="sm"
        title="Remove this connection?"
        description={
          removing
            ? removing.usedBy.length || removing.hiddenUses
              ? `${removing.label} is used by ${removing.usedBy.length + removing.hiddenUses} project setting${removing.usedBy.length + removing.hiddenUses === 1 ? "" : "s"}. They will show "Needs reconnecting" until someone picks another connection. The saved credentials are deleted.`
              : `The saved credentials for ${removing.label} are deleted.`
            : undefined
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(null)} disabled={pending}>
              Cancel
            </Button>
            <Button variant="danger" loading={pending} onClick={remove} icon={<Plug size={14} />}>
              Remove connection
            </Button>
          </>
        }
      />
    </div>
  );
}
