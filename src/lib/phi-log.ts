import "server-only";
import { getDb } from "@/db";
import { audited } from "@/db/audited";
import type { PhiAccessAction, PhiMeta } from "./phi-audit";

/** One line for routes and pages: record a PHI view or export by the signed-in user (ids and counts only). */
export async function logPhiAccess(userId: string, action: PhiAccessAction, resource: string, recordId: string | null, meta?: PhiMeta): Promise<void> {
  await audited(await getDb(), { userId }).phiAccess({ action, resource, recordId, meta });
}
