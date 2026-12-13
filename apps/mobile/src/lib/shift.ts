import * as Crypto from "expo-crypto";
import * as Network from "expo-network";
import { enqueue, kvGet, kvSet } from "./offline-queue";
import type { Client, Gps, Service, TaskStatus } from "./types";

/**
 * The visit in progress, kept on the phone (encrypted) so a caregiver can clock in, write the note
 * and clock out in a basement with no signal. The server learns about each step through the queue.
 */

export interface ActiveVisit {
  clockInEventId: string | null;
  visitId: string | null;
  personId: string;
  clientName: string;
  firstName: string;
  agreementId: string;
  serviceCode: string;
  serviceLabel: string;
  clockInAt: string;
  tasks: { code: string; label: string }[];
}

export interface NoteDraft {
  tasks: Record<string, TaskStatus>;
  narrative: string;
}

const ACTIVE = "active_visit";
const draftKey = (v: ActiveVisit) => `draft:${v.visitId ?? v.clockInEventId}`;

export const getActiveVisit = () => kvGet<ActiveVisit>(ACTIVE);
export const setActiveVisit = (v: ActiveVisit | null) => kvSet(ACTIVE, v);
export const getDraft = async (v: ActiveVisit) => (await kvGet<NoteDraft>(draftKey(v))) ?? { tasks: {}, narrative: "" };
export const saveDraft = (v: ActiveVisit, d: NoteDraft) => kvSet(draftKey(v), d);

async function isOffline(): Promise<boolean> {
  try {
    const s = await Network.getNetworkStateAsync();
    return s.isConnected === false || s.isInternetReachable === false;
  } catch {
    return false;
  }
}

/** One tap. GPS is attached when the phone has a fix; with none the visit still starts. */
export async function clockIn(client: Client, service: Service, gps: Gps | null): Promise<ActiveVisit> {
  const clientEventId = Crypto.randomUUID();
  const recordedAt = new Date().toISOString();
  await enqueue({
    type: "clock_in",
    clientEventId,
    recordedAt,
    offline: await isOffline(),
    gps,
    personId: client.personId,
    serviceAgreementId: service.agreementId,
    placeOfService: client.location?.posCode === "99" ? "99" : "12",
  });
  const visit: ActiveVisit = {
    clockInEventId: clientEventId,
    visitId: null,
    personId: client.personId,
    clientName: client.name,
    firstName: client.firstName,
    agreementId: service.agreementId,
    serviceCode: service.serviceCode,
    serviceLabel: service.label,
    clockInAt: recordedAt,
    tasks: client.tasks,
  };
  await setActiveVisit(visit);
  return visit;
}

/** Saves the note without ending the visit. */
export async function queueNote(v: ActiveVisit, draft: NoteDraft): Promise<void> {
  await saveDraft(v, draft);
  await enqueue({
    type: "service_note",
    clientEventId: Crypto.randomUUID(),
    recordedAt: new Date().toISOString(),
    offline: await isOffline(),
    gps: null,
    ...(v.visitId ? { visitId: v.visitId } : { clockInEventId: v.clockInEventId ?? undefined }),
    tasks: draft.tasks,
    narrative: draft.narrative,
  });
}

export async function clockOut(
  v: ActiveVisit,
  draft: NoteDraft,
  signature: { mode: "pin"; code: string } | { mode: "unable"; reason: string },
  gps: Gps | null,
): Promise<void> {
  await enqueue({
    type: "clock_out",
    clientEventId: Crypto.randomUUID(),
    recordedAt: new Date().toISOString(),
    offline: await isOffline(),
    gps,
    ...(v.visitId ? { visitId: v.visitId } : { clockInEventId: v.clockInEventId ?? undefined }),
    tasks: draft.tasks,
    narrative: draft.narrative,
    signature,
  });
  await kvSet(draftKey(v), null);
  await setActiveVisit(null);
}
