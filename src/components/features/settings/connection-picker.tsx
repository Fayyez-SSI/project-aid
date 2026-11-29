"use client";

import Link from "next/link";
import { Badge, Field, Select } from "@/components/ui";
import type { Capability } from "@/lib/integrations/catalog";
import type { CredentialState } from "@/lib/integrations/describe";
import { INTEGRATION_LABELS } from "@/lib/integrations/kinds";
import type { ConnectionStatus, IntegrationKind } from "@/lib/integrations/types";

export interface ConnectionOption {
  id: string;
  kind: IntegrationKind;
  label: string;
  status: ConnectionStatus;
  capabilities: Capability[];
}

const STATUS_SUFFIX: Record<ConnectionStatus, string> = { ok: "", error: " (needs attention)", untested: " (not tested)" };

/** Chooses which of the user's connections a source, target or channel uses. */
export function ConnectionPicker({
  integration,
  options,
  value,
  current,
  onChange,
  needs,
  allowNone = true,
  noneLabel = "No connection",
}: {
  integration: IntegrationKind;
  options: ConnectionOption[];
  value: string;
  /** The saved credential, to offer keeping a co-director's connection. */
  current?: CredentialState;
  onChange: (connectionId: string) => void;
  /** The capability required; connections without it are listed but marked. */
  needs?: Capability;
  allowNone?: boolean;
  noneLabel?: string;
}) {
  const mine = options.filter((option) => option.kind === integration);
  const keepOther = current && current.state === "connection" && !current.mine ? current : undefined;
  const label = INTEGRATION_LABELS[integration];
  const chosen = mine.find((option) => option.id === value);
  const lacking = chosen && needs && !chosen.capabilities.includes(needs);
  return (
    <Field
      label={`${label} connection`}
      hint={
        lacking ? (
          <span className="text-warning">This connection is missing what this needs. Edit it under Integrations.</span>
        ) : mine.length === 0 && !keepOther ? (
          <>
            You have no {label} connection yet.{" "}
            <Link href="/integrations" className="text-accent hover:underline">
              Connect {label}
            </Link>{" "}
            first, then come back.
          </>
        ) : (
          <>
            Your own connections. Manage them under{" "}
            <Link href="/integrations" className="text-accent hover:underline">
              Integrations
            </Link>
            .
          </>
        )
      }
    >
      <Select value={value} onChange={(event) => onChange(event.target.value)}>
        {allowNone || !value ? <option value="">{noneLabel}</option> : null}
        {keepOther ? (
          <option value={keepOther.connectionId}>
            {`${keepOther.ownerName}'s connection: ${keepOther.label} (kept)`}
          </option>
        ) : null}
        {mine.map((option) => (
          <option key={option.id} value={option.id}>
            {`${option.label}${STATUS_SUFFIX[option.status]}${needs && !option.capabilities.includes(needs) ? " - missing a required permission" : ""}`}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** Compact description of a credential for tables. */
export function CredentialBadge({ credential, fallback = "None needed" }: { credential?: CredentialState; fallback?: string }) {
  if (!credential || credential.state === "none") return <span className="text-muted">{fallback}</span>;
  if (credential.state === "missing") {
    return (
      <span>
        <Badge tone="danger" dot>
          Needs reconnecting
        </Badge>
        <span className="mt-0.5 block text-xs text-muted">{credential.detail}</span>
      </span>
    );
  }
  if (credential.state === "server") {
    return (
      <span>
        <Badge tone={credential.set ? "neutral" : "warning"}>{credential.set ? "Server credential" : "Not connected"}</Badge>
        <span className="mt-0.5 block font-mono text-xs text-muted">{credential.env}</span>
      </span>
    );
  }
  return (
    <span>
      <Badge tone={credential.status === "error" ? "danger" : credential.status === "ok" ? "success" : "neutral"} dot>
        {credential.mine ? "Your connection" : `${credential.ownerName}'s connection`}
      </Badge>
      <span className="mt-0.5 block text-xs text-muted">{credential.label}</span>
    </span>
  );
}
