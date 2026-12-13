import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { agreementUnitsLeft, listAssignmentsForStaff, listShifts } from "@/db/queries";
import { plannedTasksFor } from "@/app/(app)/visits/clock-core";
import { fromLocalInput } from "@/lib/format";
import { serviceTypeLabel } from "@/lib/hcpcs";
import { chicagoDate } from "@/lib/pay-period";

/**
 * What the caregiver app's Today tab draws (`GET /api/mobile/today`): today's and tomorrow's
 * shifts, the clients this caregiver is assigned to with their services, units left and location
 * (for the geofence readiness check), and any visit still open. Everything is this caregiver's own:
 * shifts and visits by `staffId`, clients by active assignment. A protected address is never sent.
 */

export interface MobileService { agreementId: string; serviceCode: string; modifiers: string[]; label: string; unitsLeft: number; endDate: string }
export interface MobileClient {
  personId: string;
  name: string;
  firstName: string;
  oriented: boolean;
  hasSigningCode: boolean;
  services: MobileService[];
  location: { label: string; address: string | null; lat: number | null; lng: number | null; posCode: string } | null;
  tasks: { code: string; label: string }[];
}
export interface MobileShift { shiftId: string; personId: string; clientName: string; agreementId: string; serviceCode: string; serviceLabel: string; startAt: string; endAt: string; status: string; visitId: string | null }
export interface MobileToday {
  now: string;
  today: string;
  tomorrow: string;
  geofenceMeters: number;
  shifts: MobileShift[];
  clients: MobileClient[];
  openVisit: { visitId: string; personId: string; clientName: string; serviceCode: string; clockInAt: string; gpsPending: boolean } | null;
}

const nextDay = (iso: string) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

export async function mobileToday(staffId: string, now = new Date()): Promise<MobileToday> {
  const db = await getDb();
  const today = chicagoDate(now);
  const tomorrow = nextDay(today);
  const from = fromLocalInput(`${today}T00:00`), to = fromLocalInput(`${nextDay(tomorrow)}T00:00`);

  const [shiftRows, assignments, [open], [policy]] = await Promise.all([
    listShifts(from, to, { staffId }),
    listAssignmentsForStaff(staffId),
    db.select({ v: schema.visits, first: schema.people.firstName, preferred: schema.people.preferredName, last: schema.people.lastName })
      .from(schema.visits).innerJoin(schema.people, eq(schema.people.id, schema.visits.personId))
      .where(and(eq(schema.visits.staffId, staffId), eq(schema.visits.status, "in_progress"), isNull(schema.visits.clockOutAt))).limit(1),
    db.select({ m: schema.evvPolicies.geofenceMeters }).from(schema.evvPolicies).limit(1),
  ]);

  const active = assignments.filter((a) => a.assignment.active && a.person.status === "active");
  const personIds = active.map((a) => a.person.id);
  const [agreements, locations, tasks] = personIds.length
    ? await Promise.all([
        db.select().from(schema.serviceAgreements).where(and(inArray(schema.serviceAgreements.personId, personIds), eq(schema.serviceAgreements.status, "active"), isNull(schema.serviceAgreements.archivedAt))),
        db.select().from(schema.clientLocations).where(inArray(schema.clientLocations.personId, personIds)),
        plannedTasksFor(personIds),
      ])
    : [[], [], new Map()];
  const current = agreements.filter((a) => a.startDate <= tomorrow && a.endDate >= today);
  const left = await agreementUnitsLeft(current.map((a) => a.id));

  const clients: MobileClient[] = active.map(({ assignment, person }) => {
    const locs = locations.filter((l) => l.personId === person.id);
    const loc = locs.find((l) => l.isDefault) ?? locs[0] ?? null;
    return {
      personId: person.id,
      name: `${person.preferredName || person.firstName} ${person.lastName}`,
      firstName: person.preferredName || person.firstName,
      oriented: Boolean(assignment.orientedOn),
      hasSigningCode: Boolean(person.signatureCodeHash),
      services: current.filter((a) => a.personId === person.id).map((a) => ({
        agreementId: a.id, serviceCode: a.serviceCode, modifiers: a.modifiers, label: serviceTypeLabel(a.serviceCode, a.modifiers), unitsLeft: left.get(a.id) ?? 0, endDate: a.endDate,
      })),
      location: loc ? {
        label: loc.label ?? (loc.type === "home" ? "Home" : "Community"),
        address: loc.protectedAddress ? null : [loc.address1, loc.city].filter(Boolean).join(", ") || null,
        lat: loc.lat, lng: loc.lng, posCode: loc.posCode,
      } : null,
      tasks: ((tasks as Map<string, { code: string; label: string }[]>).get(person.id) ?? []).map((t) => ({ code: t.code, label: t.label })),
    };
  });

  return {
    now: now.toISOString(),
    today,
    tomorrow,
    geofenceMeters: policy?.m ?? 500,
    shifts: shiftRows.map((r) => ({
      shiftId: r.shift.id, personId: r.shift.personId, clientName: `${r.personFirst} ${r.personLast}`, agreementId: r.shift.serviceAgreementId,
      serviceCode: r.serviceCode, serviceLabel: serviceTypeLabel(r.serviceCode, r.modifiers), startAt: r.shift.startAt.toISOString(), endAt: r.shift.endAt.toISOString(), status: r.shift.status, visitId: r.visitId,
    })),
    clients,
    openVisit: open ? {
      visitId: open.v.id, personId: open.v.personId, clientName: `${open.preferred || open.first} ${open.last}`, serviceCode: open.v.serviceCode,
      clockInAt: open.v.clockInAt.toISOString(), gpsPending: open.v.gpsPending,
    } : null,
  };
}
