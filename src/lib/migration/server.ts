import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, or } from "drizzle-orm";
import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { audited, type Executor } from "@/db/audited";
import { fromLocalInput } from "@/lib/format";
import { matchStaff, type MigrationSource, type RosterClient } from "./roster";
import { planActivation, weeklyDates, type MigrationClient } from "./readiness";

/**
 * The database side of /clients/migrate (Dec 12, 2026). Every function takes the database and the
 * acting user, so the server actions and the tests run the same code. Every write is audited.
 * Nothing here deletes or overwrites: a client already on file keeps every value it has.
 */

type Actor = { userId: string | null };

/**
 * The clients the playbook is about: everyone imported from another system, and anyone still in
 * intake, unless discharged.
 */
export async function loadMigrationClients(db: Db, opts: { today: string; texting: boolean }): Promise<MigrationClient[]> {
  const { people, serviceAgreements, assignments, staff, clientDocuments, documentTypes, migrationShiftTemplates } = schema;
  const rows = await db.select().from(people)
    .where(and(ne(people.status, "discharged"), or(isNotNull(people.importSource), eq(people.status, "intake"))))
    .orderBy(people.lastName, people.firstName);
  if (!rows.length) return [];
  const ids = rows.map((p) => p.id);
  const [agreements, crew, plans, templates] = await Promise.all([
    db.select({ personId: serviceAgreements.personId }).from(serviceAgreements)
      .where(and(inArray(serviceAgreements.personId, ids), eq(serviceAgreements.status, "active"), isNull(serviceAgreements.archivedAt), gte(serviceAgreements.endDate, opts.today))),
    db.select({ id: assignments.id, personId: assignments.personId, staffId: assignments.staffId, orientedOn: assignments.orientedOn, first: staff.firstName, last: staff.lastName })
      .from(assignments).innerJoin(staff, eq(assignments.staffId, staff.id))
      .where(and(inArray(assignments.personId, ids), eq(assignments.active, true))),
    db.select({ personId: clientDocuments.personId }).from(clientDocuments)
      .leftJoin(documentTypes, eq(clientDocuments.documentTypeId, documentTypes.id))
      .where(and(inArray(clientDocuments.personId, ids), isNull(clientDocuments.archivedAt), or(eq(documentTypes.key, "support_plan"), and(isNull(clientDocuments.documentTypeId), eq(clientDocuments.category, "support_plan"))))),
    db.select({ personId: migrationShiftTemplates.personId }).from(migrationShiftTemplates)
      .where(and(inArray(migrationShiftTemplates.personId, ids), isNull(migrationShiftTemplates.stagedAt))),
  ]);
  const count = (list: { personId: string }[]) => { const m = new Map<string, number>(); for (const r of list) m.set(r.personId, (m.get(r.personId) ?? 0) + 1); return m; };
  const ag = count(agreements), pl = count(plans), tp = count(templates);
  return rows.map((p) => ({
    id: p.id, firstName: p.firstName, lastName: p.lastName, pmi: p.pmi, status: p.status, waiver: p.waiverProgram, county: p.county, city: p.city, phone: p.phone,
    canText: opts.texting && Boolean(p.phone) && p.smsConsent,
    activeAgreements: ag.get(p.id) ?? 0,
    assignments: crew.filter((a) => a.personId === p.id).map((a) => ({ id: a.id, staffId: a.staffId, staffName: `${a.first} ${a.last}`, oriented: Boolean(a.orientedOn) })),
    hasCode: Boolean(p.signatureCodeHash),
    hasPlan: (pl.get(p.id) ?? 0) > 0,
    pendingShifts: tp.get(p.id) ?? 0,
    importSource: p.importSource,
  }));
}

export interface ImportResult {
  created: number;
  matched: number;
  agreements: number;
  caregiversLinked: number;
  caregiversMissing: string[];
  shifts: number;
  problems: string[];
}

/**
 * Adds an export's clients as intake records. A PMI already on file is matched, never changed:
 * only authorizations, caregiver pairings and weekly visits it does not have yet are added to it.
 * Authorizations keep the units the old system already used, so the remaining balance carries over.
 */
export async function importRoster(db: Db, actor: Actor, input: { source: MigrationSource; clients: RosterClient[]; today: string; now: Date }): Promise<ImportResult> {
  const out: ImportResult = { created: 0, matched: 0, agreements: 0, caregiversLinked: 0, caregiversMissing: [], shifts: 0, problems: [] };
  const team = await db.select({ id: schema.staff.id, firstName: schema.staff.firstName, lastName: schema.staff.lastName }).from(schema.staff).where(eq(schema.staff.active, true));
  const missing = new Set<string>();

  for (const c of input.clients) {
    try {
      await db.transaction(async (tx) => {
        const log = audited(tx, actor);
        const [existing] = await tx.select().from(schema.people).where(eq(schema.people.pmi, c.pmi)).limit(1);
        let personId: string;
        if (existing) {
          personId = existing.id;
          out.matched++;
        } else {
          if (!c.waiver) { out.problems.push(`PMI ${c.pmi} (${c.firstName} ${c.lastName}): no waiver program, skipped. Add a Waiver column with CADI, BI, DD, EW, CFSS or CAC.`); return; }
          const person = await log.insert(schema.people, {
            firstName: c.firstName, lastName: c.lastName, dob: c.dob!, pmi: c.pmi, waiverProgram: c.waiver, county: c.county,
            caseManagerName: c.caseManagerName ?? "", caseManagerPhone: c.caseManagerPhone, phone: c.phone,
            address1: c.address1, city: c.city, zip: c.zip, status: "intake", importSource: input.source, importedAt: input.now,
          });
          personId = person.id;
          out.created++;
        }

        const onFile = await tx.select({ number: schema.serviceAgreements.agreementNumber, code: schema.serviceAgreements.serviceCode, mods: schema.serviceAgreements.modifiers })
          .from(schema.serviceAgreements).where(eq(schema.serviceAgreements.personId, personId));
        const key = (n: string, code: string, mods: string[]) => `${n}|${code}|${mods.join(" ")}`;
        const have = new Set(onFile.map((a) => key(a.number, a.code, a.mods)));
        for (const a of c.agreements) {
          if (have.has(key(a.agreementNumber, a.serviceCode, a.modifiers))) continue;
          await log.insert(schema.serviceAgreements, {
            personId, agreementNumber: a.agreementNumber, serviceCode: a.serviceCode, modifiers: a.modifiers, authorizedUnits: a.authorizedUnits,
            priorUnitsUsed: a.priorUnitsUsed, unitRate: a.unitRate.toFixed(2), startDate: a.startDate, endDate: a.endDate,
            authorizingCounty: c.county || existing?.county || "", status: a.endDate < input.today ? "expired" : a.priorUnitsUsed >= a.authorizedUnits ? "exhausted" : "active",
          });
          out.agreements++;
        }

        const pairs = await tx.select({ staffId: schema.assignments.staffId }).from(schema.assignments).where(eq(schema.assignments.personId, personId));
        const paired = new Set(pairs.map((p) => p.staffId));
        const staffFor = new Map<string, string>();
        for (const name of c.caregivers) {
          const s = matchStaff(name, team);
          if (!s) { missing.add(name); continue; }
          staffFor.set(name, s.id);
          if (paired.has(s.id)) continue;
          await log.insert(schema.assignments, { staffId: s.id, personId, active: true });
          paired.add(s.id);
          out.caregiversLinked++;
        }

        const templates = await tx.select().from(schema.migrationShiftTemplates).where(eq(schema.migrationShiftTemplates.personId, personId));
        for (const sh of c.shifts) {
          const staffId = staffFor.get(sh.caregiver);
          if (!staffId) continue;
          if (templates.some((t) => t.staffId === staffId && t.weekday === sh.weekday && t.startTime === sh.startTime)) continue;
          await log.insert(schema.migrationShiftTemplates, { personId, staffId, weekday: sh.weekday, startTime: sh.startTime, endTime: sh.endTime });
          out.shifts++;
        }
      });
    } catch (e) {
      out.problems.push(`PMI ${c.pmi}: could not be saved (${e instanceof Error ? e.message.slice(0, 120) : "unknown error"}).`);
    }
  }
  out.caregiversMissing = [...missing];
  return out;
}

/** Records today's date as the orientation date on each pairing that has none. Returns how many changed. */
export async function attestOrientations(db: Executor, actor: Actor, assignmentIds: string[], today: string): Promise<number> {
  if (!assignmentIds.length) return 0;
  const open = await db.select({ id: schema.assignments.id }).from(schema.assignments)
    .where(and(inArray(schema.assignments.id, assignmentIds), isNull(schema.assignments.orientedOn), eq(schema.assignments.active, true)));
  const log = audited(db, actor);
  for (const a of open) await log.update(schema.assignments, a.id, { orientedOn: today });
  return open.length;
}

export interface ActivationResult { activated: string[]; shifts: number; skippedShifts: number }

/**
 * Safe partial cutover: moves every ready client from intake to active and puts their weekly visits
 * on the schedule for the first `weeks` weeks from `startOn`. Readiness is recomputed here, never
 * taken from the browser, so a client missing anything stays in intake.
 */
export async function activateReadyClients(db: Db, actor: Actor, opts: { today: string; startOn: string; weeks?: number; texting?: boolean }): Promise<ActivationResult> {
  const clients = await loadMigrationClients(db, { today: opts.today, texting: Boolean(opts.texting) });
  const ids = planActivation(clients);
  const result: ActivationResult = { activated: [], shifts: 0, skippedShifts: 0 };
  const weeks = opts.weeks ?? 4;

  for (const id of ids) {
    await db.transaction(async (tx) => {
      const log = audited(tx, actor);
      const [p] = await tx.select({ status: schema.people.status, serviceStartDate: schema.people.serviceStartDate }).from(schema.people).where(eq(schema.people.id, id)).limit(1);
      if (!p || p.status !== "intake") return;
      await log.update(schema.people, id, { status: "active", serviceStartDate: p.serviceStartDate ?? opts.startOn });
      result.activated.push(id);

      const agreements = await tx.select().from(schema.serviceAgreements)
        .where(and(eq(schema.serviceAgreements.personId, id), eq(schema.serviceAgreements.status, "active"), isNull(schema.serviceAgreements.archivedAt)))
        .orderBy(schema.serviceAgreements.startDate);
      const templates = await tx.select().from(schema.migrationShiftTemplates)
        .where(and(eq(schema.migrationShiftTemplates.personId, id), isNull(schema.migrationShiftTemplates.stagedAt)));
      for (const t of templates) {
        const seriesId = randomUUID();
        for (const date of weeklyDates(opts.startOn, t.weekday, weeks)) {
          const agreement = agreements.find((a) => a.startDate <= date && a.endDate >= date);
          const startAt = fromLocalInput(`${date}T${t.startTime}`);
          let endAt = fromLocalInput(`${date}T${t.endTime}`);
          if (endAt <= startAt) endAt = new Date(endAt.getTime() + 86_400_000);
          // Never double-book: a caregiver already on the schedule at that time keeps that visit.
          const clash = await tx.select({ id: schema.shifts.id }).from(schema.shifts)
            .where(and(eq(schema.shifts.staffId, t.staffId), ne(schema.shifts.status, "cancelled"), lt(schema.shifts.startAt, endAt), gt(schema.shifts.endAt, startAt))).limit(1);
          if (!agreement || clash.length) { result.skippedShifts++; continue; }
          await log.insert(schema.shifts, { personId: id, staffId: t.staffId, serviceAgreementId: agreement.id, startAt, endAt, status: "scheduled", seriesId, createdBy: actor.userId, note: "Weekly visit carried over from the previous system." });
          result.shifts++;
        }
        await log.update(schema.migrationShiftTemplates, t.id, { stagedAt: new Date(), seriesId });
      }
    });
  }
  return result;
}
