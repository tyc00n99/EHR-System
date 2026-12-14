import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Executor } from "@/db/audited";
import { chicagoDate } from "@/lib/pay-period";
import { uncoveredVisits } from "@/lib/renewal-bridge";

const { visits, staff, billingExclusions } = schema;

/** A completed note an authorization does not cover, as the chart lists it for write-off or a renewal. */
export interface BridgeNote {
  id: string;
  date: string;
  units: number;
  uncoveredUnits: number;
  reason: "before_start" | "after_end" | "over_units";
  caregiver: string;
  /** On a claim already: nothing here can move or write it off. */
  locked: boolean;
  writtenOff: boolean;
}

type AgreementFacts = { id: string; startDate: string; endDate: string; authorizedUnits: number; priorUnitsUsed: number };

/** Every agreement's uncovered completed notes, in two reads. */
export async function bridgeNotesByAgreement(agreements: AgreementFacts[], db?: Executor): Promise<Map<string, BridgeNote[]>> {
  const out = new Map<string, BridgeNote[]>();
  if (!agreements.length) return out;
  const x = db ?? (await getDb());
  const ids = agreements.map((a) => a.id);
  const rows = await x.select({
    id: visits.id, agreementId: visits.serviceAgreementId, clockInAt: visits.clockInAt, units: visits.units, lockedAt: visits.lockedAt,
    first: staff.firstName, last: staff.lastName,
  }).from(visits).innerJoin(staff, eq(staff.id, visits.staffId))
    .where(and(inArray(visits.serviceAgreementId, ids), eq(visits.status, "completed")))
    .orderBy(asc(visits.clockInAt));
  if (!rows.length) return out;
  const excluded = new Set((await x.select({ visitId: billingExclusions.visitId }).from(billingExclusions)
    .where(inArray(billingExclusions.visitId, rows.map((r) => r.id)))).map((r) => r.visitId));
  for (const a of agreements) {
    const mine = rows.filter((r) => r.agreementId === a.id);
    const meta = new Map(mine.map((r) => [r.id, r]));
    const list = uncoveredVisits(a, mine.map((r) => ({ id: r.id, date: chicagoDate(r.clockInAt), units: r.units })));
    if (!list.length) continue;
    out.set(a.id, list.map((u) => {
      const r = meta.get(u.id)!;
      return { ...u, caregiver: `${r.first} ${r.last}`, locked: Boolean(r.lockedAt), writtenOff: excluded.has(u.id) };
    }));
  }
  return out;
}
