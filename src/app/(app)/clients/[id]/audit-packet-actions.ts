"use server";

import { and, eq, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { canViewPerson, getPerson } from "@/db/queries";
import { requireAbility } from "@/lib/auth";
import { MAX_PACKET_DAYS, packetFacts, preflight } from "@/lib/audit-packet";

export type PacketPreflight =
  | { ok: true; notes: number; evvAccepted: number; agreementPdfs: number; planDocs: number; caregivers: number; blocking: number; flagged: number }
  | { ok: false; message: string };

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** What the DHS audit packet will hold for this range, before anyone waits for it to render. Reads only. */
export async function auditPacketPreflight(personId: string, from: string, to: string, code: string | null): Promise<PacketPreflight> {
  const user = await requireAbility("review");
  if (!ISO.test(from) || !ISO.test(to)) return { ok: false, message: "Choose a start and an end date." };
  if (from > to) return { ok: false, message: "The start date is after the end date." };
  if ((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000 >= MAX_PACKET_DAYS) return { ok: false, message: `A packet covers at most ${MAX_PACKET_DAYS} days. Narrow the range.` };
  const person = await getPerson(personId);
  if (!person || !(await canViewPerson(user, personId))) return { ok: false, message: "This client is not available to you." };
  try {
    return { ok: true, ...preflight(await packetFacts({ person, from, to, code: code && /^[A-Z0-9]{5}$/.test(code) ? code : null })) };
  } catch (e) {
    console.error("audit packet preflight", e instanceof Error ? e.message : "error");
    return { ok: false, message: "The check could not run. Try again in a moment." };
  }
}

/** The service codes this client has been authorized for, for the packet's optional code filter. */
export async function auditPacketCodes(personId: string): Promise<string[]> {
  const user = await requireAbility("review");
  if (!(await canViewPerson(user, personId))) return [];
  const db = await getDb();
  const rows = await db.selectDistinct({ code: schema.serviceAgreements.serviceCode }).from(schema.serviceAgreements)
    .where(and(eq(schema.serviceAgreements.personId, personId), isNull(schema.serviceAgreements.archivedAt)));
  return rows.map((r) => r.code).sort();
}
