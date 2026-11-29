"use server";

import { revalidatePath } from "next/cache";
import { errorMessage, type ActionResult } from "@/lib/action-result";
import { requireActorOrThrow } from "@/lib/auth/current";
import type { SendResult } from "@/lib/connectors/types";
import { sendTestMessage } from "@/lib/integrations/deliver";
import * as integrations from "@/lib/integrations/service";
import { projectReadiness, type Readiness } from "@/lib/integrations/readiness";
import type { TestResult } from "@/lib/integrations/types";
import * as admin from "@/lib/services/admin";
import type { Actor } from "@/lib/types";

/**
 * Integration actions. Secrets travel browser to server only: every result carries
 * status, hints and capabilities, never a credential.
 */

async function act<T>(fn: (actor: Actor) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const actor = await requireActorOrThrow();
    const data = await fn(actor);
    revalidatePath("/integrations");
    return { ok: true, data };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

export async function saveConnectionAction(input: integrations.SaveConnectionInput): Promise<ActionResult<{ id: string; test: TestResult }>> {
  return act(async (actor) => {
    const { connection, test } = await integrations.saveConnection(actor, input);
    return { id: connection.id, test };
  });
}

export async function testConnectionAction(input: integrations.SaveConnectionInput): Promise<ActionResult<TestResult>> {
  return act((actor) => integrations.testConnection(actor, input));
}

export async function retestConnectionAction(id: string): Promise<ActionResult<TestResult>> {
  return act((actor) => integrations.retestConnection(actor, id));
}

export async function removeConnectionAction(id: string): Promise<ActionResult<{ affected: integrations.ConnectionUsage[] }>> {
  return act((actor) => integrations.removeConnection(actor, id));
}

export async function sendTestMessageAction(id: string): Promise<ActionResult<SendResult>> {
  return act((actor) => sendTestMessage(actor, id));
}

/** Whether questions in this project reach people outside the portal. */
export async function deliveryReadinessAction(projectId: string): Promise<ActionResult<Readiness>> {
  try {
    const actor = await requireActorOrThrow();
    return { ok: true, data: (await projectReadiness(actor, projectId)).delivery };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

export async function sendTestEmailAction(): Promise<ActionResult<SendResult>> {
  return act((actor) => admin.sendTestEmail(actor));
}
