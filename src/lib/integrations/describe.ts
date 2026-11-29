import { config } from "@/lib/config";
import { getStore } from "@/lib/store";
import type { Actor, Person } from "@/lib/types";
import { capabilitiesFor, type Capability } from "./catalog";
import { getConnectionRepo } from "./repo";
import { isAllowedSecretEnv, ownerKeyOf } from "./resolve";
import type { ConnectionRecord } from "./types";

/** Where a source, deployment target or notification channel gets its credential. Safe to send to the browser. */
export type CredentialState =
  | { state: "connection"; connectionId: string; mine: boolean; label: string; ownerName: string; status: ConnectionRecord["status"]; capabilities: Capability[] }
  | { state: "missing"; connectionId: string; mine: boolean; detail: string }
  | { state: "server"; env: string; set: boolean }
  | { state: "none" };

export interface CredentialHolder {
  connectionId?: string;
  connectionOwnerId?: string;
  secretEnv?: string;
}

/** Describes credentials for one page; lookups are shared between calls. */
export function credentialDescriber(actor: Actor) {
  const people = new Map<string, Promise<Person | null>>();
  const records = new Map<string, Promise<ConnectionRecord | null>>();
  const person = async (id: string) => {
    if (!people.has(id)) people.set(id, getStore().then((store) => store.get("people", id)));
    return people.get(id)!;
  };
  const record = (id: string) => {
    if (!records.has(id))
      records.set(
        id,
        getConnectionRepo()
          .readWithCiphertext(id)
          .then((found) => found?.record ?? null)
          .catch(() => null),
      );
    return records.get(id)!;
  };

  return async function describe(holder: CredentialHolder, defaultEnv?: string): Promise<CredentialState> {
    if (holder.connectionId) {
      const mine = holder.connectionOwnerId === actor.id;
      const owner = holder.connectionOwnerId ? await person(holder.connectionOwnerId) : null;
      const ownerKey = owner ? ownerKeyOf(owner) : undefined;
      const found = await record(holder.connectionId);
      if (!owner || !ownerKey) return { state: "missing", connectionId: holder.connectionId, mine, detail: "The person who connected this can no longer sign in." };
      if (!found || found.userId !== ownerKey) return { state: "missing", connectionId: holder.connectionId, mine, detail: mine ? "Your connection was removed." : `${owner.name}'s connection was removed.` };
      return { state: "connection", connectionId: found.id, mine, label: found.label, ownerName: owner.name, status: found.status, capabilities: capabilitiesFor(found.kind, found.settings, found.secretHints) };
    }
    const env = holder.secretEnv ?? defaultEnv;
    if (env) return { state: "server", env, set: isAllowedSecretEnv(env) && Boolean(config.secret(env)) };
    return { state: "none" };
  };
}
