/**
 * Claim run: which notes are ready to bill, approving them into claims, building the 837P, handing
 * it to the clearinghouse (or to the office as a download for Waystar's portal), and recording what
 * went out. Takes a database so the tests run it against PGlite; every write goes through `audited`.
 *
 * Approval is one transaction (Oct 19, 2026, Phase 1): the authorizations involved are locked, the
 * readiness rules are evaluated against what is already reserved, units are reserved, the notes are
 * frozen and locked, and each claim gets an immutable version holding everything it was built from.
 * Money is integer cents throughout (`./money`). Every query on a billing table is scoped to the
 * organisation; the host's clinical tables are one organisation per database.
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, gte, inArray, isNull, lt, lte, max, ne, notInArray, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { audited, type Actor, type Executor } from "@/db/audited";
import {
  authorizationUnits, billingExclusions, clientDocuments, documentTypes, evvEvents, billingProviders, billingUnitCaps, claimBatches, claimLines, claimStatusEvents, claimVersions, claims, clearinghouseFiles, clientDiagnoses, clientFundingSources, denialWorkups,
  evvExceptions, evvPolicies, evvServiceRules, evvVisits, organizations, payers, people, remittanceClaims, remittances, serviceAgreements, staff, staffCredentials, visits,
} from "@/db/schema";
import { ruleFor } from "@/evv/rules";
import { detectImpossibleTravel, type TravelConflict, type TravelFix, type TravelOptions, type TravelVisit } from "@/evv/travel";
import { decryptField } from "@/lib/crypto";
import { planDocsOn, PLAN_DOC_KEYS, type PlanDoc, type PlanDocsResult, type PlanDocType } from "@/lib/plan-docs";
import { build837P, claimProblems, fileProblems, type BillingProvider, type ClaimInput, type Payer } from "./x12-837p";
import type { ClearinghouseAdapter, ClearinghouseConfig } from "./clearinghouse";
import { centsToDecimal, lineCents, sumCents, toCents, type Cents } from "./money";
import { canonical, LIVE_CLAIM, lockNotes, sha256, unlockNotes } from "./notes";
import { DEFAULT_PROFILE, MN_MCOS, latestProfile, mcoForName, payerProfile, type PayerProfile } from "./profiles";
import { billingEvent } from "./events";
import { claimStatusFor, parse835, type Era } from "./x12-835";
import { parse277CA, parse999 } from "./x12-ack";
import { transactionSetOf } from "./x12";
import { blocking, coverageFor, findOverlaps, readiness, resolvePayer, setupReadiness, unroutedReason, type PayerRouting, warnings, type Check, type Coverage, type EvvFacts, type Overlap, type ShieldPolicy } from "./readiness";

export type LineState = "ready" | "hold" | "claimed";

export interface BillableLine {
  visitId: string;
  personId: string;
  personName: string;
  agreementId: string;
  serviceCode: string;
  modifiers: string[];
  units: number;
  rateCents: Cents;
  amountCents: Cents;
  /** Central date of service, YYYY-MM-DD. */
  date: string;
  staffName: string;
  state: LineState;
  /** Why it is held, when it is, as sentences. */
  holds: string[];
  /** Checks that flag the line without holding it. */
  warnings: Check[];
  /** What the EVV record says, for the billing screen's EVV column. */
  evv: EvvFacts;
  /** The rules behind `holds`, with their source and where to fix them. */
  checks: Check[];
  payerId: string | null;
  locked: boolean;
  /** The live claim holding it, when claimed. */
  claim: { id: string; status: string } | null;
  /** Units the note worked; `units` is what is billed (less, when a unit cap was applied). */
  workedUnits: number;
  /** Units the agreement had left before this note, counted in date order (null once claimed). */
  authLeft: number | null;
  authorizedUnits: number;
  agreementNumber: string;
  agreementEnd: string;
  pmi: string;
  dob: string;
  waiver: string | null;
  staffId: string;
  renderingId: string;
  renderingIdType: "npi" | "umpi";
  placeOfService: string;
  clockInAt: Date;
  clockOutAt: Date | null;
  clientSignMethod: string | null;
  clientSignedAt: Date | null;
  manualEntry: boolean;
  /** Staff facts the scrubber shows on a passing line. */
  qualification: { backgroundClearedOn: string | null; annualTrainingOn: string | null; hireDate: string };
  dayHours: number;
  /** Other notes the same caregiver was on at the same time. */
  overlaps: Overlap[];
  /** Audit Shield facts: the worst implausible hop, the note's similarity score, the plan documents on the date. */
  travel: TravelConflict | null;
  similarityPct: number | null;
  planDocs: PlanDocsResult | null;
}

const centralDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** A refusal raised inside the approval transaction; rolls it back and becomes `{ ok: false }`. */
class Refusal extends Error { constructor(public problems: string[]) { super(problems.join("; ")); } }

interface Row {
  visitId: string; personId: string; personFirst: string; personLast: string; dob: string; sex: string | null; pmi: string;
  address1: string | null; address2: string | null; city: string | null; state: string | null; zip: string | null;
  staffId: string; returnedAt: Date | null; clockOutAt: Date | null;
  agreementId: string; agreementNumber: string; agStatus: string; agStart: string; agEnd: string; agCode: string; agModifiers: string[]; agUnits: number; agArchivedAt: Date | null; agRenewalRequestedOn: string | null; unitRate: string;
  serviceCode: string; modifiers: string[]; units: number;
  placeOfService: string; renderingIdType: "npi" | "umpi"; renderingId: string; staffFirst: string; staffLast: string;
  clockInAt: Date; clientSignedAt: Date | null; staffSignedAt: Date | null; manualEntry: boolean; manualEvidenceAt: Date | null; lockedAt: Date | null;
  clientSignMethod: string | null; hireDate: string; capUnits: number | null; workedUnits: number; maxSimilarityPct: number | null;
}

async function loadRows(db: Executor, where: { orgId: string; from?: Date; to?: Date; visitIds?: string[] }): Promise<Row[]> {
  // Row-level security already keeps a tenant handle inside its agency; the explicit filter keeps a
  // system handle (crons, scripts) from mixing agencies too.
  const conds = [eq(visits.status, "completed"), eq(visits.organizationId, where.orgId)];
  if (where.from) conds.push(gte(visits.clockInAt, where.from));
  if (where.to) conds.push(lte(visits.clockInAt, where.to));
  if (where.visitIds) conds.push(inArray(visits.id, where.visitIds.length ? where.visitIds : [randomUUID()]));
  return db
    .select({
      visitId: visits.id, staffId: visits.staffId, returnedAt: visits.returnedAt, clockOutAt: visits.clockOutAt, personId: people.id, personFirst: people.firstName, personLast: people.lastName, dob: people.dob, sex: people.sexAtBirth, pmi: visits.pmi,
      address1: people.address1, address2: people.address2, city: people.city, state: people.state, zip: people.zip,
      agreementId: serviceAgreements.id, agreementNumber: serviceAgreements.agreementNumber, agStatus: serviceAgreements.status, agStart: serviceAgreements.startDate, agEnd: serviceAgreements.endDate,
      agCode: serviceAgreements.serviceCode, agModifiers: serviceAgreements.modifiers, // Units used before EVVora come off the top, so an imported authorization keeps its real balance.
      agUnits: sql<number>`(${serviceAgreements.authorizedUnits} - ${serviceAgreements.priorUnitsUsed})::int`, agArchivedAt: serviceAgreements.archivedAt, agRenewalRequestedOn: serviceAgreements.renewalRequestedOn, unitRate: serviceAgreements.unitRate,
      serviceCode: visits.serviceCode, modifiers: visits.modifiers, units: visits.units,
      placeOfService: visits.placeOfService, renderingIdType: visits.renderingIdType, renderingId: visits.renderingId, staffFirst: staff.firstName, staffLast: staff.lastName,
      clockInAt: visits.clockInAt, clientSignedAt: visits.clientSignedAt, staffSignedAt: visits.staffSignedAt, manualEntry: visits.manualEntry, manualEvidenceAt: visits.manualEvidenceAt, lockedAt: visits.lockedAt,
      clientSignMethod: visits.clientSignMethod, hireDate: staff.hireDate, capUnits: billingUnitCaps.billedUnits, maxSimilarityPct: visits.maxSimilarityPct,
    })
    .from(visits)
    .innerJoin(people, eq(visits.personId, people.id))
    .innerJoin(staff, eq(visits.staffId, staff.id))
    .innerJoin(serviceAgreements, eq(visits.serviceAgreementId, serviceAgreements.id))
    .leftJoin(billingUnitCaps, eq(billingUnitCaps.visitId, visits.id))
    .where(and(...conds))
    .orderBy(visits.clockInAt)
    // A unit cap bills fewer units than the note worked; everything downstream sees the billed units.
    .then((rows) => rows.map((r) => ({ ...r, workedUnits: r.units, units: r.capUnits != null ? Math.min(r.units, r.capUnits) : r.units })) as Row[]);
}

/**
 * Creates what billing needs to exist for an organisation, once: the billing provider (copied from
 * the organisation's own details) and the Minnesota DHS fee-for-service payer. Idempotent.
 */
export async function ensureBillingDefaults(db: Executor, orgId: string, actor: Actor = { userId: null }) {
  const a = audited(db, actor);
  let [provider] = await db.select().from(billingProviders).where(eq(billingProviders.organizationId, orgId));
  if (!provider) {
    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId));
    if (!org) throw new Error("Organization not found");
    provider = await a.insert(billingProviders, {
      organizationId: orgId, legalName: org.name, taxId: org.taxId, npi: org.npi, umpi: org.umpi,
      address1: org.address1, address2: org.address2, city: org.city, state: org.state, zip: org.zip, phone: org.phone,
    });
  } else {
    // Fill only what the billing provider is missing from the organisation (Settings), so fixing a
    // gap in Settings reaches billing, while nothing billing already holds is overwritten.
    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId));
    const gaps: Record<string, string> = {};
    if (org) for (const [k, v] of [["taxId", org.taxId], ["npi", org.npi], ["umpi", org.umpi], ["address1", org.address1], ["city", org.city], ["state", org.state], ["zip", org.zip], ["phone", org.phone]] as const) {
      if (v && !provider[k]) gaps[k] = v;
    }
    if (Object.keys(gaps).length) provider = await a.update(billingProviders, provider.id, gaps);
  }
  let [payer] = await db.select().from(payers).where(and(eq(payers.organizationId, orgId), eq(payers.key, DEFAULT_PROFILE.key)));
  if (!payer) {
    payer = await a.insert(payers, {
      organizationId: orgId, key: DEFAULT_PROFILE.key, name: DEFAULT_PROFILE.name, kind: DEFAULT_PROFILE.kind,
      profileKey: DEFAULT_PROFILE.key, profileVersion: DEFAULT_PROFILE.version, isDefault: true,
    });
  } else if (payer.profileKey === DEFAULT_PROFILE.key && payer.profileVersion !== DEFAULT_PROFILE.version) {
    // The payer follows the latest reviewed profile; claim versions keep the one they were built with.
    payer = await a.update(payers, payer.id, { profileVersion: DEFAULT_PROFILE.version });
  }
  // The Minnesota MCOs, seeded switched off (Dec 14, 2026). Disability waivers and AC are carved out of
  // managed care and always bill MN-ITS, so a 245D agency bills no MCO; an agency contracted for Elderly
  // Waiver under MSHO or MSC+ turns MCO billing on and enables only its plans in Settings.
  const have = new Set((await db.select({ key: payers.key }).from(payers).where(eq(payers.organizationId, orgId))).map((p) => p.key));
  for (const m of MN_MCOS) {
    if (have.has(m.key)) continue;
    await a.insert(payers, { organizationId: orgId, key: m.key, name: m.name, kind: m.kind, profileKey: m.key, profileVersion: m.version, isDefault: false, active: false });
  }
  return { provider, defaultPayer: payer };
}

interface Context {
  dx: Map<string, string[]>;
  coverage: Map<string, Coverage[]>;
  used: Map<string, number>;
  live: Map<string, { id: string; status: string }>;
  defaultPayerId: string | null;
  /** MCO profile key → payer id, for coverage that names a Minnesota health plan the agency enabled. */
  mcoPayers: Map<string, string>;
  /** Every managed-care payer row, enabled or not. */
  mcoPayerIds: Set<string>;
  /** Managed-care payers the agency enabled (MCO billing on and the plan active). */
  enabledMcoIds: Set<string>;
  /** payer id → the last date of service it covers, for a payer whose Minnesota contract ended. */
  payerEnds: Map<string, { name: string; lastDate: string }>;
  /** Today in Central time, for the timely-filing warning. */
  today: string;
  /** payer id → what a missing or unaccepted EVV record does on that payer. */
  evvAggregator: Map<string, "block" | "warn" | "off">;
  holdNoncompliant: boolean;
  evv: Map<string, EvvFacts>;
  overlaps: Map<string, { caregiver: Overlap[]; service: Overlap[] }>;
  /** staffId → NetStudy clearance and latest annual training. */
  quals: Map<string, { backgroundClearedOn: string | null; annualTrainingOn: string | null }>;
  /** `${staffId}|${date}` → hours of completed notes. */
  dayHours: Map<string, number>;
  /** visitId → the worst implausible hop touching it. */
  travel: Map<string, TravelConflict>;
  /** personId → plan documents and the agency's plan document types. */
  planDocs: Map<string, PlanDoc[]>;
  planTypes: PlanDocType[];
  shield: ShieldOptions;
}

/** How the Audit Shield's policy rules bite, and the travel thresholds. Defaults: warnings, 65/90 mph. */
export interface ShieldOptions { similarity?: ShieldPolicy; planDocs?: ShieldPolicy; travel?: TravelOptions }

const NO_EVV: EvvFacts = { required: false, recorded: false, compliance: null, submission: null, openExceptions: 0, evvVisitId: null };

async function loadContext(db: Executor, orgId: string, rows: Row[], shield: ShieldOptions = {}): Promise<Context> {
  const personIds = [...new Set(rows.map((r) => r.personId))];
  const agreementIds = [...new Set(rows.map((r) => r.agreementId))];
  const visitIds = rows.map((r) => r.visitId);
  const none = [randomUUID()];
  const ids = (xs: string[]) => (xs.length ? xs : none);
  const times = rows.flatMap((r) => [+r.clockInAt, +(r.clockOutAt ?? r.clockInAt)]);
  const lo = new Date(times.length ? Math.min(...times) : 0);
  const hi = new Date(times.length ? Math.max(...times) : 0);
  const staffIds = [...new Set(rows.map((r) => r.staffId))];
  // Travel looks a day either side, so the first and last visit of the window meet their neighbours.
  const tLo = new Date(+lo - 86_400_000), tHi = new Date(+hi + 86_400_000);
  const [dxRows, covRows, usedRows, liveRows, allPayerRows, [policy], ruleRows, evvRows, spanRows, credRows, travelRows, docRows, typeRows] = await Promise.all([
    db.select().from(clientDiagnoses).where(and(inArray(clientDiagnoses.personId, ids(personIds)), isNull(clientDiagnoses.archivedAt))),
    db.select().from(clientFundingSources).where(inArray(clientFundingSources.personId, ids(personIds))),
    db.select({ agreementId: authorizationUnits.serviceAgreementId, units: sql<number>`coalesce(sum(${authorizationUnits.units}), 0)::int` }).from(authorizationUnits)
      .where(and(eq(authorizationUnits.organizationId, orgId), inArray(authorizationUnits.serviceAgreementId, ids(agreementIds)), ne(authorizationUnits.state, "released")))
      .groupBy(authorizationUnits.serviceAgreementId),
    db.select({ visitId: claimLines.visitId, id: claims.id, status: claims.status }).from(claimLines).innerJoin(claims, eq(claimLines.claimId, claims.id))
      .where(and(eq(claims.organizationId, orgId), inArray(claimLines.visitId, ids(visitIds)), inArray(claims.status, [...LIVE_CLAIM]))),
    db.select({ id: payers.id, isDefault: payers.isDefault, profileKey: payers.profileKey, profileVersion: payers.profileVersion, key: payers.key, kind: payers.kind, active: payers.active }).from(payers).where(eq(payers.organizationId, orgId)),
    db.select({ hold: evvPolicies.billingHoldOnNoncompliant, mcoEwBilling: organizations.mcoEwBilling }).from(organizations).leftJoin(evvPolicies, and(eq(evvPolicies.organizationId, organizations.id), eq(evvPolicies.state, "MN"))).where(eq(organizations.id, orgId)),
    db.select().from(evvServiceRules).where(eq(evvServiceRules.organizationId, orgId)),
    db.select({
      id: evvVisits.id, visitId: evvVisits.visitId, evvRequired: evvVisits.evvRequired, compliance: evvVisits.complianceStatus, submission: evvVisits.submissionStatus, sharedCare: evvVisits.sharedCare,
      manual: evvVisits.manualEntry, corrected: evvVisits.corrected,
      open: sql<number>`(select count(*)::int from ${evvExceptions} where ${evvExceptions.evvVisitId} = ${evvVisits.id} and ${evvExceptions.status} = 'open')`,
    }).from(evvVisits).where(and(eq(evvVisits.organizationId, orgId), ne(evvVisits.status, "voided"), inArray(evvVisits.visitId, ids(visitIds)))),
    // Every completed note that shares minutes with the window, to find overlaps across clients.
    db.select({ visitId: visits.id, personId: visits.personId, first: people.firstName, last: people.lastName, staffId: visits.staffId, serviceCode: visits.serviceCode, start: visits.clockInAt, end: visits.clockOutAt,
      sharedCare: sql<boolean>`coalesce((select bool_or(${evvVisits.sharedCare}) from ${evvVisits} where ${evvVisits.visitId} = ${visits.id} and ${evvVisits.status} <> 'voided'), false)` })
      .from(visits).innerJoin(people, eq(visits.personId, people.id))
      .where(and(eq(visits.status, "completed"), lt(visits.clockInAt, hi), gt(visits.clockOutAt, lo))),
    db.select({ staffId: staffCredentials.staffId, type: staffCredentials.type, completedOn: staffCredentials.completedOn }).from(staffCredentials)
      .where(and(inArray(staffCredentials.staffId, ids(staffIds)), inArray(staffCredentials.type, ["background_study_results", "annual_training"]))),
    loadTravelVisits(db, orgId, staffIds, tLo, tHi),
    db.select({ personId: clientDocuments.personId, typeId: clientDocuments.documentTypeId, category: clientDocuments.category, effectiveOn: clientDocuments.effectiveOn, createdAt: clientDocuments.createdAt }).from(clientDocuments)
      .where(and(inArray(clientDocuments.personId, ids(personIds)), isNull(clientDocuments.archivedAt))),
    db.select({ id: documentTypes.id, key: documentTypes.key, label: documentTypes.label, renewMonths: documentTypes.renewMonths, active: documentTypes.active }).from(documentTypes)
      .where(and(eq(documentTypes.organizationId, orgId), inArray(documentTypes.key, [...PLAN_DOC_KEYS]))),
  ]);
  const payerRows = allPayerRows.filter((p) => p.active);
  dxRows.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
  const dx = new Map<string, string[]>();
  for (const r of dxRows) (dx.get(r.personId) ?? dx.set(r.personId, []).get(r.personId)!).push(r.icdCode);
  const coverage = new Map<string, Coverage[]>();
  for (const c of covRows) {
    (coverage.get(c.personId) ?? coverage.set(c.personId, []).get(c.personId)!).push({
      id: c.id, payerId: c.payerId, payerName: c.payer, waiver: c.waiver, memberId: c.memberId, priority: c.priority, startDate: c.startDate, endDate: c.endDate, relationshipToSubscriber: c.relationshipToSubscriber,
    });
  }

  const evvByVisit = new Map(evvRows.filter((e) => e.visitId).map((e) => [e.visitId!, e]));
  const evv = new Map<string, EvvFacts>();
  for (const r of rows) {
    const e = evvByVisit.get(r.visitId);
    // The EVV visit's own flag decides; with no EVV visit, the DHS rule for the code does.
    const required = e ? e.evvRequired : !!ruleFor(ruleRows, r.serviceCode, r.modifiers, centralDate(r.clockInAt))?.requiresEvv;
    evv.set(r.visitId, e
      ? { required, recorded: true, compliance: e.compliance, submission: e.submission, openExceptions: Number(e.open), evvVisitId: e.id, manual: e.manual, corrected: e.corrected, sharedCare: e.sharedCare }
      : { ...NO_EVV, required });
  }
  const overlaps = findOverlaps(spanRows.map((v) => ({ visitId: v.visitId, personId: v.personId, personName: `${v.first} ${v.last}`, staffId: v.staffId, serviceCode: v.serviceCode, start: v.start, end: v.end, sharedCare: Boolean(v.sharedCare) })));

  const quals = new Map<string, { backgroundClearedOn: string | null; annualTrainingOn: string | null }>();
  for (const id of staffIds) {
    const mine = credRows.filter((c) => c.staffId === id);
    const latest = (t: string) => mine.filter((c) => c.type === t).map((c) => c.completedOn).sort().at(-1) ?? null;
    // Clearance counts from the earliest results date: a later renewal does not undo an earlier one.
    const cleared = mine.filter((c) => c.type === "background_study_results").map((c) => c.completedOn).sort()[0] ?? null;
    quals.set(id, { backgroundClearedOn: cleared, annualTrainingOn: latest("annual_training") });
  }
  const dayHours = new Map<string, number>();
  for (const v of spanRows) {
    if (!v.end) continue;
    const k = `${v.staffId}|${centralDate(v.start)}`;
    dayHours.set(k, (dayHours.get(k) ?? 0) + (+v.end - +v.start) / 3_600_000);
  }

  const travel = new Map<string, TravelConflict>();
  const byStaff = new Map<string, TravelVisit[]>();
  for (const t of travelRows) byStaff.set(t.staffId, [...(byStaff.get(t.staffId) ?? []), t]);
  for (const list of byStaff.values()) for (const [k, v] of detectImpossibleTravel(list, shield.travel)) travel.set(k, v);

  const planDocs = new Map<string, PlanDoc[]>();
  for (const d of docRows) {
    // Rows written before document types existed carry only the legacy category.
    const typeId = d.typeId ?? typeRows.find((t) => t.key === d.category)?.id;
    if (!typeId) continue;
    planDocs.set(d.personId, [...(planDocs.get(d.personId) ?? []), { typeId, effectiveOn: d.effectiveOn ?? centralDate(d.createdAt) }]);
  }

  return {
    dx, coverage, evv, overlaps, quals, dayHours, travel, planDocs, planTypes: typeRows, shield,
    used: new Map(usedRows.map((r) => [r.agreementId, Number(r.units)])),
    live: new Map(liveRows.map((r) => [r.visitId, { id: r.id, status: r.status }])),
    defaultPayerId: payerRows.find((p) => p.isDefault)?.id ?? null,
    // Only plans the agency enabled, and only while MCO billing is on (the disability waiver carve-out).
    mcoPayers: new Map(policy?.mcoEwBilling ? payerRows.filter((p) => MN_MCOS.some((m) => m.key === p.key)).map((p) => [p.key, p.id]) : []),
    mcoPayerIds: new Set(allPayerRows.filter(isMcoRow).map((p) => p.id)),
    enabledMcoIds: new Set(policy?.mcoEwBilling ? payerRows.filter(isMcoRow).map((p) => p.id) : []),
    payerEnds: new Map(payerRows.flatMap((p) => { const last = latestProfile(p.profileKey)?.lastDateOfService; return last ? [[p.id, { name: latestProfile(p.profileKey)!.short, lastDate: last }] as const] : []; })),
    today: centralDate(new Date()),
    evvAggregator: new Map(payerRows.map((p) => [p.id, profileOrNull(p.profileKey, p.profileVersion)?.evvAggregatorRecord ?? "warn"])),
    holdNoncompliant: policy?.hold ?? false,
  };
}

const isMcoRow = (p: { kind: string; key: string }) => p.kind === "mco" || MN_MCOS.some((m) => m.key === p.key);

/** The agency's payer routing, read from the loaded context. */
function routingOf(ctx: Context): PayerRouting {
  return {
    defaultPayerId: ctx.defaultPayerId,
    mcoPayerId: (name) => { const m = mcoForName(name); return m ? ctx.mcoPayers.get(m.key) ?? null : null; },
    isMcoPayer: (id) => ctx.mcoPayerIds.has(id),
    mcoEnabled: (id) => ctx.enabledMcoIds.has(id),
  };
}

const profileOrNull = (key: string, version: string) => { try { return payerProfile(key, version); } catch { return null; } };

interface Evaluated { row: Row; date: string; checks: Check[]; coverage: Coverage | null; payerId: string | null; claim: { id: string; status: string } | null; authLeft: number | null }

/**
 * Adds, ahead of `rows`, every earlier note on the same authorizations that holds no units yet, so
 * units are counted in date order whether the screen shows one pay period or a biller approves a
 * handful of notes. The added rows are evaluated but never returned or approved.
 */
async function withEarlier(db: Executor, orgId: string, rows: Row[]): Promise<{ all: Row[]; earlier: Set<string> }> {
  if (!rows.length) return { all: rows, earlier: new Set() };
  const latest = new Date(Math.max(...rows.map((r) => +r.clockInAt)));
  const found = await db.select({ id: visits.id }).from(visits).where(and(
    eq(visits.status, "completed"),
    eq(visits.organizationId, orgId),
    inArray(visits.serviceAgreementId, [...new Set(rows.map((r) => r.agreementId))]),
    notInArray(visits.id, rows.map((r) => r.visitId)),
    lt(visits.clockInAt, latest),
    sql`not exists (select 1 from ${authorizationUnits} au where au.visit_id = ${visits.id} and au.state <> 'released')`,
  ));
  if (!found.length) return { all: rows, earlier: new Set() };
  const extra = await loadRows(db, { orgId, visitIds: found.map((f) => f.id) });
  return { all: [...extra, ...rows].sort((a, b) => +a.clockInAt - +b.clockInAt), earlier: new Set(extra.map((r) => r.visitId)) };
}

/**
 * Runs the readiness rules over rows in date order. Units are counted cumulatively per
 * authorization: billed and reserved units first, then each earlier note that is itself ready.
 * A held note consumes nothing, so of two notes that together overrun it, the later one is held.
 * Rows in `earlier` take part in the count and are dropped from the result.
 */
function evaluate(rows: Row[], ctx: Context, earlier: Set<string> = new Set(), opts: { auditClaimed?: boolean } = {}): Evaluated[] {
  const used = new Map(ctx.used);
  const fromEarlier = new Map<string, number>();
  const out: Evaluated[] = [];
  for (const r of rows) {
    const date = centralDate(r.clockInAt);
    const claim = ctx.live.get(r.visitId) ?? null;
    const coverage = coverageFor(date, ctx.coverage.get(r.personId) ?? []);
    const routing = routingOf(ctx);
    const payerId = resolvePayer(coverage, routing);
    const payerHint = coverage && !payerId ? unroutedReason(coverage, routing) : null;
    if (claim && !opts.auditClaimed) { if (!earlier.has(r.visitId)) out.push({ row: r, date, checks: [], coverage, payerId, claim, authLeft: null }); continue; }
    const authLeft = r.agUnits - (used.get(r.agreementId) ?? 0);
    const evaluated = readiness({
      date, personId: r.personId, visitId: r.visitId, staffId: r.staffId, renderingId: r.renderingId, returnedAt: r.returnedAt,
      payerLastDate: payerId ? ctx.payerEnds.get(payerId) ?? null : null, today: ctx.today, payerHint,
      units: r.units, staffSignedAt: r.staffSignedAt, clientSignedAt: r.clientSignedAt, manualEntry: r.manualEntry, manualEvidenceAt: r.manualEvidenceAt,
      pmi: r.pmi, address: { address1: r.address1, city: r.city, zip: r.zip }, diagnoses: ctx.dx.get(r.personId) ?? [], coverage, payerId,
      serviceCode: r.serviceCode, modifiers: r.modifiers,
      agreement: { status: r.agStatus, startDate: r.agStart, endDate: r.agEnd, serviceCode: r.agCode, modifiers: r.agModifiers, authorizedUnits: r.agUnits, archivedAt: r.agArchivedAt, renewalRequestedOn: r.agRenewalRequestedOn },
      unitsUsed: used.get(r.agreementId) ?? 0, unitsPendingEarlier: fromEarlier.get(r.agreementId) ?? 0,
      evv: ctx.evv.get(r.visitId) ?? NO_EVV,
      evvPolicy: { aggregator: (payerId && ctx.evvAggregator.get(payerId)) || "warn", holdNoncompliant: ctx.holdNoncompliant },
      overlaps: ctx.overlaps.get(r.visitId) ?? { caregiver: [], service: [] },
      placeOfService: r.placeOfService,
      qualification: { ...(ctx.quals.get(r.staffId) ?? { backgroundClearedOn: null, annualTrainingOn: null }), hireDate: r.hireDate },
      dayHours: ctx.dayHours.get(`${r.staffId}|${date}`) ?? 0,
      travelConflict: ctx.travel.get(r.visitId) ?? null,
      noteSimilarityPct: r.maxSimilarityPct, noteSimilarityPolicy: ctx.shield.similarity,
      clientPlanDocs: planDocsOn(date, ctx.planDocs.get(r.personId) ?? [], ctx.planTypes), clientPlanDocsPolicy: ctx.shield.planDocs,
    });
    // An audit of a claimed note asks whether the note holds up, not whether units are left: its own are already reserved.
    const checks = claim ? evaluated.filter((c) => c.id !== "authorization_units" && c.id !== "timely_filing") : evaluated;
    if (claim) { if (!earlier.has(r.visitId)) out.push({ row: r, date, checks, coverage, payerId, claim, authLeft: null }); continue; }
    if (!blocking(checks).length) {
      used.set(r.agreementId, (used.get(r.agreementId) ?? 0) + r.units);
      if (earlier.has(r.visitId)) fromEarlier.set(r.agreementId, (fromEarlier.get(r.agreementId) ?? 0) + r.units);
    }
    if (!earlier.has(r.visitId)) out.push({ row: r, date, checks, coverage, payerId, claim, authLeft });
  }
  return out;
}

/** Every completed note in the range with its billing state. */
export async function billableLines(db: Executor, orgId: string, from: Date, to: Date, opts: { shield?: ShieldOptions; auditClaimed?: boolean } = {}): Promise<BillableLine[]> {
  const { all, earlier } = await withEarlier(db, orgId, await loadRows(db, { orgId, from, to }));
  const ctx = await loadContext(db, orgId, all, opts.shield);
  return evaluate(all, ctx, earlier, { auditClaimed: opts.auditClaimed }).map(({ row: r, date, checks, payerId, claim, authLeft, coverage }) => {
    const rate = toCents(r.unitRate);
    const holds = blocking(checks).map((c) => c.message);
    return {
      visitId: r.visitId, personId: r.personId, personName: `${r.personFirst} ${r.personLast}`, agreementId: r.agreementId,
      serviceCode: r.serviceCode, modifiers: r.modifiers, units: r.units, rateCents: rate, amountCents: lineCents(r.units, rate),
      date, staffName: `${r.staffFirst} ${r.staffLast}`, payerId, locked: !!r.lockedAt,
      state: claim ? "claimed" : holds.length ? "hold" : "ready", holds, warnings: warnings(checks), checks, claim, evv: ctx.evv.get(r.visitId) ?? NO_EVV,
      workedUnits: r.workedUnits, authLeft, authorizedUnits: r.agUnits, agreementNumber: r.agreementNumber, agreementEnd: r.agEnd,
      pmi: r.pmi, dob: r.dob, waiver: coverage?.waiver ?? (ctx.coverage.get(r.personId) ?? []).find((c) => c.waiver)?.waiver ?? null,
      staffId: r.staffId, renderingId: r.renderingId, renderingIdType: r.renderingIdType, placeOfService: r.placeOfService,
      clockInAt: r.clockInAt, clockOutAt: r.clockOutAt, clientSignMethod: r.clientSignMethod, clientSignedAt: r.clientSignedAt, manualEntry: r.manualEntry,
      qualification: { ...(ctx.quals.get(r.staffId) ?? { backgroundClearedOn: null, annualTrainingOn: null }), hireDate: r.hireDate },
      dayHours: ctx.dayHours.get(`${r.staffId}|${date}`) ?? 0,
      overlaps: ctx.overlaps.get(r.visitId)?.caregiver ?? [],
      travel: ctx.travel.get(r.visitId) ?? null,
      similarityPct: r.maxSimilarityPct,
      planDocs: planDocsOn(date, ctx.planDocs.get(r.personId) ?? [], ctx.planTypes),
    };
  });
}

/**
 * Every completed visit for the caregivers, with the fixes travel is measured between. The EVV
 * events are the record (decrypted here, never returned to a page); the note's own coordinates fill
 * in for a visit with no EVV event. One query per table, whatever the number of caregivers.
 */
async function loadTravelVisits(db: Executor, orgId: string, staffIds: string[], from: Date, to: Date): Promise<(TravelVisit & { staffId: string })[]> {
  if (!staffIds.length) return [];
  const rows = await db.select({
    visitId: visits.id, staffId: visits.staffId, personId: visits.personId, first: people.firstName, last: people.lastName, clockInAt: visits.clockInAt, clockOutAt: visits.clockOutAt,
    inLat: visits.clockInLat, inLng: visits.clockInLng, inAcc: visits.clockInAccuracyM, outLat: visits.clockOutLat, outLng: visits.clockOutLng, outAcc: visits.clockOutAccuracyM,
  }).from(visits).innerJoin(people, eq(visits.personId, people.id))
    .where(and(eq(visits.organizationId, orgId), eq(visits.status, "completed"), inArray(visits.staffId, staffIds), gte(visits.clockInAt, from), lte(visits.clockInAt, to)));
  if (!rows.length) return [];
  const events = await db.select({ visitId: evvVisits.visitId, sharedCare: evvVisits.sharedCare, type: evvEvents.type, enc: evvEvents.locationEncrypted, state: evvEvents.locationState, at: evvEvents.serverReceivedAt })
    .from(evvEvents).innerJoin(evvVisits, eq(evvEvents.evvVisitId, evvVisits.id))
    .where(and(eq(evvEvents.organizationId, orgId), ne(evvVisits.status, "voided"), inArray(evvEvents.type, ["clock_in", "clock_out"]), inArray(evvVisits.visitId, rows.map((r) => r.visitId))))
    .orderBy(evvEvents.serverReceivedAt);
  const ev = new Map<string, { in?: { fix: TravelFix | null; state: string }; out?: { fix: TravelFix | null; state: string }; shared: boolean }>();
  for (const e of events) {
    if (!e.visitId) continue;
    const cur = ev.get(e.visitId) ?? { shared: e.sharedCare };
    let fix: TravelFix | null = null;
    if (e.enc) { try { const c = JSON.parse(decryptField(e.enc)) as TravelFix; if (typeof c.lat === "number" && typeof c.lng === "number") fix = { lat: c.lat, lng: c.lng, accuracy: c.accuracy ?? null }; } catch { fix = null; } }
    // The latest event of each kind wins: a re-punch replaces the first one.
    cur[e.type === "clock_in" ? "in" : "out"] = { fix, state: e.state };
    ev.set(e.visitId, cur);
  }
  const plain = (lat: number | null, lng: number | null, acc: number | null): TravelFix | null => (lat != null && lng != null ? { lat, lng, accuracy: acc } : null);
  return rows.map((r) => {
    const e = ev.get(r.visitId);
    return {
      visitId: r.visitId, staffId: r.staffId, personId: r.personId, personName: `${r.first} ${r.last}`, clockInAt: r.clockInAt, clockOutAt: r.clockOutAt,
      clockInCoords: e?.in ? e.in.fix : plain(r.inLat, r.inLng, r.inAcc), clockInLocationState: e?.in?.state ?? null,
      clockOutCoords: e?.out ? e.out.fix : plain(r.outLat, r.outLng, r.outAcc), clockOutLocationState: e?.out?.state ?? null,
      sharedCare: e?.shared ?? false,
    };
  });
}

/** The Audit Shield's verdict over a range: every completed note, claimed ones included, through the same rules billing uses. */
export interface AuditShield {
  lines: BillableLine[];
  summary: { total: number; clean: number; flagged: number; blocked: number; byRule: Partial<Record<Check["id"], number>> };
}

/** Rules the shield counts: everything that says the record itself may not hold up, not setup or 837P plumbing. */
const SHIELD_SOURCES = new Set(["policy", "authorization", "evv", "integrity"]);
export const shieldChecks = (checks: Check[]) => checks.filter((c) => SHIELD_SOURCES.has(c.source));

/**
 * One source of truth for the billing screen's Audit Shield strip and the DHS audit packet: the
 * readiness rules over the range, claimed notes re-audited, optionally narrowed to one client and service.
 */
export async function auditShieldForRange(db: Executor, orgId: string, filter: { from: Date; to: Date; personId?: string; serviceCode?: string; shield?: ShieldOptions }): Promise<AuditShield> {
  const lines = (await billableLines(db, orgId, filter.from, filter.to, { shield: filter.shield, auditClaimed: true }))
    .filter((l) => (!filter.personId || l.personId === filter.personId) && (!filter.serviceCode || l.serviceCode === filter.serviceCode));
  const byRule: AuditShield["summary"]["byRule"] = {};
  let clean = 0, blocked = 0;
  for (const l of lines) {
    const mine = shieldChecks(l.checks);
    if (!mine.length) clean++;
    if (mine.some((c) => c.severity === "block")) blocked++;
    for (const id of new Set(mine.map((c) => c.id))) byRule[id] = (byRule[id] ?? 0) + 1;
  }
  return { lines, summary: { total: lines.length, clean, flagged: lines.length - clean, blocked, byRule } };
}

function providerFrom(p: typeof billingProviders.$inferSelect): BillingProvider {
  return { name: p.legalName, taxId: p.taxId, npi: p.npi, umpi: p.umpi, address1: p.address1, city: p.city, state: p.state, zip: p.zip, phone: p.phone };
}

interface Built { claimId: string; personId: string; agreementId: string; payerId: string; coverage: Coverage; rateCents: Cents; input: ClaimInput; rows: Row[] }

function group(items: Evaluated[], dx: Map<string, string[]>, filingIndicator: string): Built[] {
  const by = new Map<string, Evaluated[]>();
  for (const e of items) {
    const k = `${e.row.personId}|${e.row.agreementId}|${e.payerId}`;
    (by.get(k) ?? by.set(k, []).get(k)!).push(e);
  }
  return [...by.values()].map((es) => {
    const claimId = randomUUID();
    const f = es[0].row;
    const rateCents = toCents(f.unitRate);
    return {
      claimId, personId: f.personId, agreementId: f.agreementId, payerId: es[0].payerId!, coverage: es[0].coverage!, rateCents, rows: es.map((e) => e.row),
      input: {
        patientControlNumber: `EV${claimId.replace(/-/g, "").slice(0, 18).toUpperCase()}`,
        patient: { firstName: f.personFirst, lastName: f.personLast, dob: f.dob, sex: f.sex, pmi: f.pmi, address1: f.address1, address2: f.address2, city: f.city, state: f.state, zip: f.zip },
        priorAuth: f.agreementNumber,
        diagnoses: dx.get(f.personId) ?? [],
        placeOfService: f.placeOfService,
        frequencyCode: "1",
        claimFilingIndicator: filingIndicator,
        lines: es.map(({ row: v, date }) => ({
          ref: v.visitId, serviceCode: v.serviceCode, modifiers: v.modifiers, units: v.units, amountCents: lineCents(v.units, toCents(v.unitRate)), date,
          rendering: { type: v.renderingIdType, id: v.renderingId, firstName: v.staffFirst, lastName: v.staffLast },
        })),
      },
    };
  });
}

/**
 * Waystar's payer ID for a payer: the payers row's own, else the configured one for its profile
 * (CLAIM_PAYER_ID for MN-ITS, WAYSTAR_PAYER_ID_<PLAN> for an MCO). Never guessed: empty blocks.
 */
export function routePayerId(rowId: string | null, profile: PayerProfile, cfg: ClearinghouseConfig): string {
  if (rowId) return rowId;
  if (profile.key === DEFAULT_PROFILE.key) return cfg.payerId;
  return cfg.payerIds?.[profile.waystarPayerIdEnv] ?? "";
}

export type RunResult =
  | { ok: true; batchId: string; claims: number; lines: number; totalCents: Cents; method: "clearinghouse" | "download"; message?: string }
  | { ok: false; problems: string[] };

const uniqueViolation = (e: unknown) => {
  const x = e as { code?: string; cause?: { code?: string } };
  return x?.code === "23505" || x?.cause?.code === "23505";
};

/**
 * Approves the chosen notes into claims and either sends the 837P through the clearinghouse or
 * records it as downloaded for a manual upload. Notes that are held or already on a live claim are
 * skipped. A clearinghouse that is not ready refuses before anything is written; a send that fails
 * after approval is undone (claims voided, units released, notes unlocked) and the attempt is kept.
 */
export async function runClaims(db: Db, opts: { orgId: string; actor: Actor; adapter: ClearinghouseAdapter; visitIds: string[]; method: "clearinghouse" | "download"; now?: Date }): Promise<RunResult> {
  const now = opts.now ?? new Date();
  const cfg = opts.adapter.config;
  if (opts.method === "clearinghouse") {
    const h = opts.adapter.health();
    if (!h.ok) return { ok: false, problems: h.problems };
  }
  await ensureBillingDefaults(db, opts.orgId, opts.actor);

  let approved: { batchId: string; file: string; controlNumber: number; built: Built[] };
  try {
    approved = await db.transaction(async (tx) => {
      const ids = [...new Set(opts.visitIds)];
      let rows = await loadRows(tx, { orgId: opts.orgId, visitIds: ids });
      // Serialise approvals that draw on the same authorizations, then read again under the lock.
      const agreementIds = [...new Set(rows.map((r) => r.agreementId))];
      if (agreementIds.length) await tx.select({ id: serviceAgreements.id }).from(serviceAgreements).where(inArray(serviceAgreements.id, agreementIds)).for("update");
      rows = await loadRows(tx, { orgId: opts.orgId, visitIds: ids });
      const { all, earlier } = await withEarlier(tx, opts.orgId, rows);
      const ctx = await loadContext(tx, opts.orgId, all);
      const excluded = new Set((await tx.select({ visitId: billingExclusions.visitId }).from(billingExclusions).where(and(eq(billingExclusions.organizationId, opts.orgId), inArray(billingExclusions.visitId, ids.length ? ids : [randomUUID()])))).map((x) => x.visitId));
      const eligible = evaluate(all, ctx, earlier).filter((e) => !e.claim && !blocking(e.checks).length && !excluded.has(e.row.visitId));
      if (!eligible.length) throw new Refusal(["None of the chosen notes are ready to bill."]);

      const [providerRow] = await tx.select().from(billingProviders).where(eq(billingProviders.organizationId, opts.orgId));
      const payerIds = [...new Set(eligible.map((e) => e.payerId!))];
      const payerRows = await tx.select().from(payers).where(and(eq(payers.organizationId, opts.orgId), inArray(payers.id, payerIds)));
      if (payerRows.length !== 1) throw new Refusal(payerRows.length ? ["These notes bill different payers. Send one payer at a time."] : ["The payer for these notes is not set up."]);
      const payerRow = payerRows[0];
      const profile = payerProfile(payerRow.profileKey, payerRow.profileVersion);
      const provider = providerFrom(providerRow);
      // The clearinghouse's payer ID is never guessed: the payer row's, else the configured one.
      const payer: Payer = { name: payerRow.name, id: routePayerId(payerRow.clearinghousePayerId, profile, cfg) };
      const problems = fileProblems(provider, payer, { senderId: cfg.submitterId, receiverId: cfg.receiverId });
      const built = group(eligible, ctx.dx, profile.claimFilingIndicator);
      for (const b of built) for (const p of claimProblems(b.input)) problems.push(`${b.input.patient.firstName} ${b.input.patient.lastName}: ${p}`);
      if (problems.length) throw new Refusal(problems);

      const [{ last }] = await tx.select({ last: max(claimBatches.controlNumber) }).from(claimBatches).where(eq(claimBatches.organizationId, opts.orgId));
      const controlNumber = (last ?? 0) + 1;
      const envelope = { senderId: cfg.submitterId, receiverId: cfg.receiverId, receiverName: cfg.receiverName, controlNumber, usage: cfg.usage, now };
      const file = build837P(provider, payer, envelope, built.map((b) => b.input));
      const notes = await lockNotes(tx, opts.actor, eligible.map((e) => e.row.visitId), "Approved for billing", now);

      const a = audited(tx, opts.actor);
      const allLines = built.flatMap((b) => b.input.lines);
      const totalCents = sumCents(allLines.map((l) => l.amountCents));
      const batch = await a.insert(claimBatches, {
        organizationId: opts.orgId, method: opts.method, clearinghouse: opts.adapter.key, controlNumber, usage: cfg.usage, fileText: file,
        claimCount: built.length, lineCount: allLines.length, total: centsToDecimal(totalCents), sentBy: opts.actor.userId,
      });
      for (const b of built) {
        const claimCents = sumCents(b.input.lines.map((l) => l.amountCents));
        await a.insert(claims, { id: b.claimId, organizationId: opts.orgId, batchId: batch.id, personId: b.personId, serviceAgreementId: b.agreementId, payerId: b.payerId, patientControlNumber: b.input.patientControlNumber, total: centsToDecimal(claimCents), status: "sent", statusAt: now, frequencyCode: "1" });
        await a.insert(claimStatusEvents, { organizationId: opts.orgId, claimId: b.claimId, batchId: batch.id, source: "submit", status: opts.method === "download" ? "downloaded" : "submitted", message: `Batch #B-${controlNumber}, ${profile.short}`, at: now });
        const f = b.rows[0];
        const snapshot = {
          profile: { key: profile.key, version: profile.version, verified: profile.verified },
          provider, payer: { id: payerRow.id, name: payerRow.name, clearinghousePayerId: payer.id },
          envelope: { controlNumber, usage: cfg.usage, senderId: cfg.submitterId, receiverId: cfg.receiverId, receiverName: cfg.receiverName, builtAt: now.toISOString() },
          coverage: b.coverage,
          agreement: { id: b.agreementId, number: f.agreementNumber, serviceCode: f.agCode, modifiers: f.agModifiers, authorizedUnits: f.agUnits, rateCents: b.rateCents, startDate: f.agStart, endDate: f.agEnd },
          diagnoses: b.input.diagnoses.slice(0, 12).map((code, i) => ({ code, pointer: i + 1 })),
          claim: b.input,
          notes: b.rows.map((r) => notes.get(r.visitId)!),
        };
        const version = await a.insert(claimVersions, {
          organizationId: opts.orgId, claimId: b.claimId, versionNo: 1, frequencyCode: "1", payerId: b.payerId,
          profileKey: profile.key, profileVersion: profile.version, snapshot, snapshotHash: sha256(canonical(snapshot)), totalCents: claimCents, createdBy: opts.actor.userId,
        });
        await a.update(claims, b.claimId, { currentVersionId: version.id });
        for (const [i, l] of b.input.lines.entries()) {
          await a.insert(claimLines, { claimId: b.claimId, claimVersionId: version.id, visitId: l.ref, lineNumber: i + 1, serviceCode: l.serviceCode, modifiers: l.modifiers, units: l.units, amount: centsToDecimal(l.amountCents), serviceDate: l.date });
          // A download is handed over now; a clearinghouse send moves to billed once it is delivered.
          await a.insert(authorizationUnits, { organizationId: opts.orgId, serviceAgreementId: b.agreementId, visitId: l.ref, claimVersionId: version.id, units: l.units, state: opts.method === "download" ? "billed" : "reserved" });
        }
      }
      return { batchId: batch.id, file, controlNumber, built };
    });
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, problems: e.problems };
    if (uniqueViolation(e)) return { ok: false, problems: ["Some of these notes were approved by someone else a moment ago. Refresh and try again."] };
    throw e;
  }

  const lines = approved.built.reduce((n, b) => n + b.input.lines.length, 0);
  const totalCents = sumCents(approved.built.flatMap((b) => b.input.lines.map((l) => l.amountCents)));
  if (opts.method === "download") return { ok: true, batchId: approved.batchId, claims: approved.built.length, lines, totalCents, method: "download" };

  const outcome = await opts.adapter.submit(approved.file, { controlNumber: approved.controlNumber, claimCount: approved.built.length }).catch((e: unknown) => ({ status: "failed" as const, message: e instanceof Error ? e.message : "Send failed" }));
  if (outcome.status !== "sent") {
    const why = outcome.status === "blocked" ? outcome.problems : [outcome.message];
    await undoApproval(db, opts.orgId, opts.actor, approved.batchId, `Not delivered: ${why.join("; ")}`, now);
    return { ok: false, problems: why };
  }
  await db.transaction(async (tx) => {
    const a = audited(tx, opts.actor);
    await a.update(claimBatches, approved.batchId, { externalId: outcome.externalId, message: outcome.message ?? null });
    const versionIds = (await tx.select({ id: claimVersions.id }).from(claimVersions).innerJoin(claims, eq(claimVersions.claimId, claims.id)).where(eq(claims.batchId, approved.batchId))).map((v) => v.id);
    await setUnits(tx, opts.actor, opts.orgId, versionIds, "billed");
  });
  return { ok: true, batchId: approved.batchId, claims: approved.built.length, lines, totalCents, method: "clearinghouse", message: outcome.message };
}

async function setUnits(tx: Executor, actor: Actor, orgId: string, versionIds: string[], state: "billed" | "released") {
  if (!versionIds.length) return;
  const rows = await tx.select({ id: authorizationUnits.id }).from(authorizationUnits)
    .where(and(eq(authorizationUnits.organizationId, orgId), inArray(authorizationUnits.claimVersionId, versionIds), ne(authorizationUnits.state, "released")));
  const a = audited(tx, actor);
  for (const r of rows) await a.update(authorizationUnits, r.id, { state });
}

/** Voids a batch's claims, releases their units and unlocks their notes. */
async function undoApproval(db: Db, orgId: string, actor: Actor, batchId: string, message: string, now: Date) {
  await db.transaction(async (tx) => {
    const a = audited(tx, actor);
    const rows = await tx.select({ id: claims.id, status: claims.status }).from(claims).where(and(eq(claims.organizationId, orgId), eq(claims.batchId, batchId)));
    const claimIds = rows.map((c) => c.id);
    for (const c of rows) if (c.status !== "void") await a.update(claims, c.id, { status: "void", statusAt: now, statusMessage: message });
    const versionIds = claimIds.length ? (await tx.select({ id: claimVersions.id }).from(claimVersions).where(inArray(claimVersions.claimId, claimIds))).map((v) => v.id) : [];
    await setUnits(tx, actor, orgId, versionIds, "released");
    const visitIds = claimIds.length ? (await tx.select({ visitId: claimLines.visitId }).from(claimLines).where(inArray(claimLines.claimId, claimIds))).map((l) => l.visitId) : [];
    await unlockNotes(tx, actor, visitIds);
    await a.update(claimBatches, batchId, { voidedAt: now, voidedBy: actor.userId, message });
  });
}

/**
 * Takes a batch back: its claims become void, their units are released and their notes return to
 * "Ready to send". For a file that was downloaded but never uploaded, or uploaded and withdrawn.
 * A paid claim cannot be taken back; it needs a void claim to the payer instead.
 */
export async function voidBatch(db: Db, orgId: string, actor: Actor, batchId: string, now = new Date()): Promise<{ ok: boolean; message?: string }> {
  const [batch] = await db.select({ id: claimBatches.id, voidedAt: claimBatches.voidedAt }).from(claimBatches).where(and(eq(claimBatches.id, batchId), eq(claimBatches.organizationId, orgId)));
  if (!batch) return { ok: false, message: "That file was not found." };
  if (batch.voidedAt) return { ok: false, message: "That file was already taken back." };
  const rows = await db.select({ status: claims.status }).from(claims).where(and(eq(claims.organizationId, orgId), eq(claims.batchId, batchId)));
  if (rows.some((c) => c.status === "paid")) return { ok: false, message: "A claim in this file has been paid. Void it with the payer instead." };
  await undoApproval(db, orgId, actor, batchId, "Taken back in EVVora", now);
  return { ok: true };
}

export interface PollResult { updated: number; files: number; problems: string[] }

/**
 * Reads acknowledgments and remittances from the clearinghouse and moves claims along:
 *  - 999: the file passed (or failed) X12 checks. Matched to the batch by its GS06 control number.
 *  - 277CA: each claim accepted or rejected by the payer's front end. Matched by CLM01.
 *  - 835: paid or denied, posted through `applyRemittance`.
 * Each response file is read once (by name, per clearinghouse). Only this organisation's claims are
 * touched. A rejected or denied claim releases its units; its notes stay locked (fixes are addenda).
 */
export async function pollClaimStatus(db: Db, orgId: string, actor: Actor, adapter: ClearinghouseAdapter, now = new Date()): Promise<PollResult> {
  let updated = 0;
  const problems: string[] = [];

  // Synthetic status changes (the mock adapter's), matched by exact patient control number.
  const open = await db.select({ id: claims.id, patientControlNumber: claims.patientControlNumber, status: claims.status, batchId: claims.batchId }).from(claims)
    .innerJoin(claimBatches, eq(claims.batchId, claimBatches.id))
    .where(and(eq(claims.organizationId, orgId), inArray(claims.status, ["sent", "accepted"]), eq(claimBatches.method, "clearinghouse"), eq(claimBatches.clearinghouse, adapter.key)));
  if (open.length) {
    const byPcn = new Map(open.map((c) => [c.patientControlNumber, c]));
    for (const u of await adapter.statusUpdates(open)) {
      const c = byPcn.get(u.patientControlNumber);
      if (!c || c.status === u.status) continue;
      await moveClaim(db, orgId, actor, c, { status: u.status, message: u.message ?? null, payerClaimNumber: u.payerClaimNumber ?? null, paidCents: u.paidCents ?? null, source: u.status === "paid" || u.status === "denied" ? "835" : "277CA" }, now);
      c.status = u.status;
      updated += 1;
    }
  }

  // Response files.
  const seen = new Set((await db.select({ name: clearinghouseFiles.name }).from(clearinghouseFiles).where(and(eq(clearinghouseFiles.organizationId, orgId), eq(clearinghouseFiles.clearinghouse, adapter.key)))).map((f) => f.name));
  let files: { name: string; text: string }[] = [];
  try { files = await adapter.responses(seen); } catch (e) { problems.push(`Could not read Waystar's outbound folder: ${e instanceof Error ? e.message.slice(0, 160) : "connection failed"}`); }
  for (const f of files) {
    const kind = transactionSetOf(f.text) ?? "unknown";
    let matched = 0;
    let message: string | null = null;
    try {
      if (kind === "999") matched = await apply999(db, orgId, actor, adapter.key, f, now);
      else if (kind === "277") matched = await apply277(db, orgId, actor, f, now);
      else if (kind === "835") {
        const r = await applyRemittance(db, { orgId, actor, fileName: f.name, text: f.text, now });
        if (r.ok) matched = r.matched; else message = r.message;
      } else message = "Not a 999, 277CA or 835; skipped";
    } catch (e) {
      message = e instanceof Error ? e.message.slice(0, 200) : "Could not read the file";
      problems.push(`${f.name}: ${message}`);
    }
    updated += matched;
    await audited(db, actor).insert(clearinghouseFiles, { organizationId: orgId, clearinghouse: adapter.key, name: f.name.slice(0, 200), kind, fileHash: sha256(f.text), claimsMatched: matched, message });
  }
  return { updated, files: files.length, problems };
}

type Move = { status: "sent" | "accepted" | "rejected" | "paid" | "denied"; message: string | null; payerClaimNumber?: string | null; paidCents?: number | null; ackStage?: string | null; source: string; fileName?: string | null };

async function moveClaim(db: Db, orgId: string, actor: Actor, c: { id: string; status: string; batchId: string }, m: Move, now: Date) {
  await db.transaction(async (tx) => {
    await audited(tx, actor).update(claims, c.id, {
      status: m.status, statusAt: now, statusMessage: m.message,
      ...(m.payerClaimNumber ? { payerClaimNumber: m.payerClaimNumber } : {}),
      ...(m.paidCents != null ? { paidAmount: centsToDecimal(m.paidCents) } : {}),
      ...(m.ackStage !== undefined ? { ackStage: m.ackStage, ackAt: now } : {}),
    });
    await audited(tx, actor).insert(claimStatusEvents, { organizationId: orgId, claimId: c.id, batchId: c.batchId, source: m.source, status: m.ackStage ?? m.status, message: m.message?.slice(0, 300) ?? null, fileName: m.fileName?.slice(0, 200) ?? null, at: now });
    if ((m.status === "rejected" || m.status === "denied") && c.status !== m.status) {
      const versionIds = (await tx.select({ id: claimVersions.id }).from(claimVersions).where(eq(claimVersions.claimId, c.id))).map((v) => v.id);
      await setUnits(tx, actor, orgId, versionIds, "released");
    }
  });
}

/** A 999 answers one 837P file: every claim in that batch moves together. */
async function apply999(db: Db, orgId: string, actor: Actor, clearinghouse: string, f: { name: string; text: string }, now: Date): Promise<number> {
  const ack = parse999(f.text);
  if (ack.groupControlNumber == null) throw new Error("The 999 names no group control number (AK1)");
  const [batch] = await db.select({ id: claimBatches.id }).from(claimBatches)
    .where(and(eq(claimBatches.organizationId, orgId), eq(claimBatches.controlNumber, ack.groupControlNumber), eq(claimBatches.clearinghouse, clearinghouse)));
  if (!batch) return 0;
  await audited(db, actor).update(claimBatches, batch.id, { ack999: ack.code, ack999At: now });
  const rows = await db.select({ id: claims.id, status: claims.status, batchId: claims.batchId }).from(claims).where(and(eq(claims.organizationId, orgId), eq(claims.batchId, batch.id), eq(claims.status, "sent")));
  for (const c of rows) {
    await moveClaim(db, orgId, actor, c, ack.accepted
      ? { status: "sent", ackStage: "999_accepted", message: `999 ${ack.code}`, source: "999", fileName: f.name }
      : { status: "rejected", ackStage: "999_rejected", message: `999 rejected${ack.errors.length ? `: ${ack.errors.slice(0, 3).join("; ")}` : ""}`, source: "999", fileName: f.name }, now);
  }
  return rows.length;
}

/** A 277CA answers claim by claim, by CLM01. */
async function apply277(db: Db, orgId: string, actor: Actor, f: { name: string; text: string }, now: Date): Promise<number> {
  const acks = parse277CA(f.text);
  if (!acks.length) return 0;
  const rows = await db.select({ id: claims.id, pcn: claims.patientControlNumber, status: claims.status, batchId: claims.batchId }).from(claims)
    .where(and(eq(claims.organizationId, orgId), inArray(claims.patientControlNumber, acks.map((a) => a.patientControlNumber))));
  const byPcn = new Map(rows.map((r) => [r.pcn, r]));
  let n = 0;
  for (const a of acks) {
    const c = byPcn.get(a.patientControlNumber);
    // A claim the payer has already paid or denied is past the 277CA; an old acknowledgment changes nothing.
    if (!c || !["sent", "accepted", "rejected"].includes(c.status)) continue;
    await moveClaim(db, orgId, actor, c, a.accepted
      ? { status: "accepted", ackStage: "277_accepted", message: `277CA ${a.category}${a.statusCode ? `:${a.statusCode}` : ""}`, payerClaimNumber: a.payerClaimNumber, source: "277CA", fileName: f.name }
      : { status: "rejected", ackStage: "277_rejected", message: `277CA ${a.message ?? a.category}`, source: "277CA", fileName: f.name }, now);
    n += 1;
  }
  return n;
}

/**
 * Prepares a replacement (frequency 7) or void (frequency 8) version of an adjudicated claim, linked
 * to the version it replaces and carrying the payer's claim number. It is recorded, not sent:
 * sending corrections arrives with the claim lifecycle (Phase 4).
 */
export async function prepareCorrection(db: Db, opts: { orgId: string; actor: Actor; claimId: string; kind: "replace" | "void" }): Promise<{ ok: true; versionId: string } | { ok: false; message: string }> {
  const [c] = await db.select().from(claims).where(and(eq(claims.id, opts.claimId), eq(claims.organizationId, opts.orgId)));
  if (!c || !c.currentVersionId) return { ok: false, message: "That claim was not found." };
  if (!["accepted", "paid", "denied"].includes(c.status)) return { ok: false, message: "Only a claim the payer has accepted, paid or denied can be replaced or voided." };
  if (!c.payerClaimNumber) return { ok: false, message: "The payer's claim number is not on file yet, and a replacement or void must cite it." };
  const [current] = await db.select().from(claimVersions).where(eq(claimVersions.id, c.currentVersionId));
  const frequency = opts.kind === "replace" ? "7" : "8";
  const profile = payerProfile(current.profileKey, current.profileVersion);
  if (!profile.frequencyCodes.includes(frequency)) return { ok: false, message: `${profile.name} does not take frequency ${frequency} claims.` };
  const prior = current.snapshot as { claim: ClaimInput } & Record<string, unknown>;
  const snapshot = { ...prior, claim: { ...prior.claim, frequencyCode: frequency, originalClaimNumber: c.payerClaimNumber }, replaces: { versionId: current.id, payerClaimNumber: c.payerClaimNumber } };
  const [{ last }] = await db.select({ last: max(claimVersions.versionNo) }).from(claimVersions).where(eq(claimVersions.claimId, c.id));
  const v = await audited(db, opts.actor).insert(claimVersions, {
    organizationId: opts.orgId, claimId: c.id, versionNo: (last ?? 1) + 1, frequencyCode: frequency, replacesVersionId: current.id, payerId: current.payerId,
    profileKey: current.profileKey, profileVersion: current.profileVersion, snapshot, snapshotHash: sha256(canonical(snapshot)), totalCents: current.totalCents, createdBy: opts.actor.userId,
  });
  return { ok: true, versionId: v.id };
}

export interface CorrectionFixes {
  /** REF*G1: the service agreement number. */
  agreementNumber?: string;
  /** Rendering NPI or UMPI on every line. */
  renderingId?: string;
  /** Units on every line (one-line claims; amounts follow the rate). Use `lineUnits` on a multi-line claim. */
  units?: number;
  /** Units per line, keyed by the line's ref (its visit id). Lines not named keep their units. */
  lineUnits?: Record<string, number>;
  /** Modifiers on every line. */
  modifiers?: string[];
}

export type CorrectionResult = { ok: true; batchId: string; versionId: string; totalCents: Cents; message?: string } | { ok: false; problems: string[] };

type PriorSnapshot = { claim: ClaimInput; provider: BillingProvider; payer: { id: string; name: string; clearinghousePayerId: string }; agreement: { rateCents: number } } & Record<string, unknown>;

/**
 * Applies a person's fixes to a claim's lines. Pure. Units change per line (`lineUnits`) or on a
 * one-line claim (`units`); an edited line's amount is re-priced at the agreement's rate, every other
 * line keeps its amount exactly.
 */
export function applyCorrectionFixes(prior: ClaimInput, f: CorrectionFixes, rateCents: number): { ok: true; claim: ClaimInput } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  const whole = (n: number) => Number.isInteger(n) && n > 0;
  if (f.units != null && !whole(f.units)) problems.push("Units must be a whole number above zero.");
  if (f.units != null && prior.lines.length !== 1) problems.push("This claim has more than one line. Change units line by line.");
  const per = f.lineUnits ?? {};
  for (const [ref, n] of Object.entries(per)) {
    if (!prior.lines.some((l) => l.ref === ref)) problems.push("A unit change names a line that is not on this claim.");
    else if (!whole(n)) problems.push("Units must be a whole number above zero.");
  }
  if (problems.length) return { ok: false, problems: [...new Set(problems)] };
  const mods = f.modifiers?.length ? f.modifiers.map((m) => m.trim().toUpperCase()).filter(Boolean).slice(0, 4) : null;
  return {
    ok: true,
    claim: {
      ...prior,
      priorAuth: f.agreementNumber?.trim() || prior.priorAuth,
      lines: prior.lines.map((l) => {
        const next = per[l.ref] ?? f.units;
        const units = next ?? l.units;
        return {
          ...l, units, amountCents: next != null && next !== l.units ? lineCents(units, rateCents) : l.amountCents,
          modifiers: mods ?? l.modifiers,
          rendering: f.renderingId?.trim() ? { ...l.rendering, id: f.renderingId.trim() } : l.rendering,
        };
      }),
    },
  };
}

type RevisionKind = "corrected" | "void" | "resubmit" | "rebill";
const REVISION: Record<RevisionKind, { frequency: "1" | "7" | "8"; action: "denial.rebill" | "denial.void" | "denial.resubmit"; label: string; statuses: string[] }> = {
  // A short-paid claim stays "paid" and shows on Denials; MHCP corrects a paid claim with Freq 7.
  corrected: { frequency: "7", action: "denial.rebill", label: "Corrected claim (Freq 7)", statuses: ["denied", "rejected", "paid"] },
  // "denied" covers a $0-paid claim the payer processed (CLP02 1-3); a true denial (CLP02 4) paid nothing to void.
  void: { frequency: "8", action: "denial.void", label: "Void (Freq 8)", statuses: ["accepted", "paid", "denied"] },
  resubmit: { frequency: "1", action: "denial.resubmit", label: "Corrected claim (Freq 1)", statuses: ["rejected"] },
  // A true denial (835 CLP02 4) paid nothing to replace: DHS asks for a new frequency 1 claim with a new
  // CLM01, and warns a frequency 7 on a denied claim can be held up to 90 days.
  rebill: { frequency: "1", action: "denial.rebill", label: "New claim (Freq 1)", statuses: ["denied"] },
};

/**
 * One path for every claim that goes back out after the first send:
 *  - corrected: 837P frequency 7, REF*F8 = the payer's original ICN, with the fixes applied;
 *  - void: frequency 8, REF*F8 = the ICN, the lines exactly as billed; the claim's units are released;
 *  - resubmit: frequency 1 with the fixes and no REF*F8, for a claim Waystar or the payer's front end
 *    rejected (999 or 277CA) before it was adjudicated, so no ICN exists yet;
 *  - rebill: frequency 1 with the fixes, no REF*F8 and a new CLM01, for a claim the payer denied
 *    outright (835 CLP02 4). The old CLM01 and ICN stay on the claim version that replaced them.
 * Except for a rebill, the claim keeps its CLM01 and moves back to "sent" under a new batch; a new claim version records
 * exactly what went out, with the workup and billing trail, in one audited transaction. If the
 * clearinghouse is not ready nothing is written; if delivery fails the claim returns to its prior
 * state and the attempt stays on the batch.
 */
async function sendRevision(db: Db, kind: RevisionKind, opts: { orgId: string; actor: Actor; adapter: ClearinghouseAdapter; claimId: string; fixes?: CorrectionFixes; note?: string | null; remittanceClaimId?: string | null; now?: Date }): Promise<CorrectionResult> {
  const R = REVISION[kind];
  const now = opts.now ?? new Date();
  const h = opts.adapter.health();
  if (!h.ok) return { ok: false, problems: h.problems };
  const cfg = opts.adapter.config;
  const [c] = await db.select().from(claims).where(and(eq(claims.id, opts.claimId), eq(claims.organizationId, opts.orgId)));
  if (!c || !c.currentVersionId) return { ok: false, problems: ["That claim was not found."] };
  if (!R.statuses.includes(c.status)) {
    return { ok: false, problems: [kind === "void" ? "Only a claim the payer has accepted or paid can be voided." : kind === "resubmit" ? "Only a claim rejected before adjudication can be resubmitted as Freq 1." : kind === "rebill" ? "Only a claim the payer denied can be billed again as a new claim." : "Only a denied, rejected or short-paid claim can be resent as corrected."] };
  }
  if (kind === "rebill") {
    const [last] = await db.select({ statusCode: remittanceClaims.statusCode }).from(remittanceClaims).where(and(eq(remittanceClaims.organizationId, opts.orgId), eq(remittanceClaims.claimId, c.id))).orderBy(desc(remittanceClaims.createdAt)).limit(1);
    if (!last || last.statusCode !== "4") return { ok: false, problems: ["The payer processed this claim, so it is corrected with Freq 7 or voided with Freq 8, not billed again as a new claim."] };
  }
  if (kind === "void" && c.status === "denied") {
    const [last] = await db.select({ statusCode: remittanceClaims.statusCode }).from(remittanceClaims).where(and(eq(remittanceClaims.organizationId, opts.orgId), eq(remittanceClaims.claimId, c.id))).orderBy(desc(remittanceClaims.createdAt)).limit(1);
    if (!last || last.statusCode === "4") return { ok: false, problems: ["The payer denied this claim, so nothing was paid to void. Send a corrected claim instead."] };
  }
  const cites = kind === "corrected" || kind === "void";
  if (cites && !c.payerClaimNumber) return { ok: false, problems: [`The payer's original ICN is not on file, and a ${kind === "void" ? "void" : "corrected claim"} must cite it in REF*F8.`] };
  if (kind === "resubmit" && c.payerClaimNumber) return { ok: false, problems: ["The payer has already assigned an ICN to this claim. Send a corrected claim (Freq 7) instead."] };
  const [current] = await db.select().from(claimVersions).where(eq(claimVersions.id, c.currentVersionId));
  const profile = payerProfile(current.profileKey, current.profileVersion);
  if (!profile.frequencyCodes.includes(R.frequency)) return { ok: false, problems: [`${profile.name} does not take frequency ${R.frequency} claims.`] };
  const prior = current.snapshot as PriorSnapshot;
  const f: CorrectionFixes = kind === "void" ? {} : opts.fixes ?? {};
  const fixed = applyCorrectionFixes(prior.claim, f, prior.agreement?.rateCents ?? 0);
  if (!fixed.ok) return fixed;
  // A rebill is a new claim to the payer: a new CLM01 (the claim row keeps one patient control number at a time).
  const pcn = kind === "rebill" ? `EV${randomUUID().replace(/-/g, "").slice(0, 18).toUpperCase()}` : c.patientControlNumber;
  const claim: ClaimInput = { ...fixed.claim, patientControlNumber: pcn, frequencyCode: R.frequency, originalClaimNumber: cites ? c.payerClaimNumber : null };
  const payer: Payer = { name: prior.payer.name, id: prior.payer.clearinghousePayerId || routePayerId(null, profile, cfg) };
  const problems = [...fileProblems(prior.provider, payer, { senderId: cfg.submitterId, receiverId: cfg.receiverId }), ...claimProblems(claim)];
  if (problems.length) return { ok: false, problems };
  const totalCents = sumCents(claim.lines.map((l) => l.amountCents));
  const fixedKeys = Object.keys(f).filter((k) => f[k as keyof CorrectionFixes] !== undefined);

  const made = await db.transaction(async (tx) => {
    const a = audited(tx, opts.actor);
    const [{ last }] = await tx.select({ last: max(claimBatches.controlNumber) }).from(claimBatches).where(eq(claimBatches.organizationId, opts.orgId));
    const controlNumber = (last ?? 0) + 1;
    const file = build837P(prior.provider, payer, { senderId: cfg.submitterId, receiverId: cfg.receiverId, receiverName: cfg.receiverName, controlNumber, usage: cfg.usage, now }, [claim]);
    const batch = await a.insert(claimBatches, {
      organizationId: opts.orgId, method: "clearinghouse", clearinghouse: opts.adapter.key, controlNumber, usage: cfg.usage, fileText: file,
      claimCount: 1, lineCount: claim.lines.length, total: centsToDecimal(totalCents), sentBy: opts.actor.userId,
    });
    const snapshot = { ...prior, claim, replaces: { versionId: current.id, payerClaimNumber: c.payerClaimNumber, patientControlNumber: c.patientControlNumber }, fixes: f, envelope: { controlNumber, usage: cfg.usage, senderId: cfg.submitterId, receiverId: cfg.receiverId, receiverName: cfg.receiverName, builtAt: now.toISOString() } };
    const [{ lastV }] = await tx.select({ lastV: max(claimVersions.versionNo) }).from(claimVersions).where(eq(claimVersions.claimId, c.id));
    const version = await a.insert(claimVersions, {
      organizationId: opts.orgId, claimId: c.id, versionNo: (lastV ?? 1) + 1, frequencyCode: R.frequency, replacesVersionId: current.id, payerId: current.payerId,
      profileKey: current.profileKey, profileVersion: current.profileVersion, snapshot, snapshotHash: sha256(canonical(snapshot)), totalCents, createdBy: opts.actor.userId,
    });
    const lineRows = await tx.select().from(claimLines).where(eq(claimLines.claimId, c.id));
    // A paid claim being replaced still holds its billed units; the replacement takes those rows over
    // (restored below if delivery fails) rather than reserving a second set for the same visits.
    const live = kind === "void" || !claim.lines.length ? [] : await tx.select().from(authorizationUnits)
      .where(and(eq(authorizationUnits.organizationId, opts.orgId), inArray(authorizationUnits.visitId, claim.lines.map((l) => l.ref)), ne(authorizationUnits.state, "released")));
    const moved: { id: string; claimVersionId: string | null; units: number; state: typeof live[number]["state"] }[] = [];
    for (const l of claim.lines) {
      const row = lineRows.find((r) => r.visitId === l.ref);
      if (row) await a.update(claimLines, row.id, { claimVersionId: version.id, units: l.units, modifiers: l.modifiers, amount: centsToDecimal(l.amountCents) });
      // A void bills nothing: it reserves no units. Every other revision reserves what it bills.
      if (kind === "void") continue;
      const held = live.find((u) => u.visitId === l.ref);
      if (held) {
        moved.push({ id: held.id, claimVersionId: held.claimVersionId, units: held.units, state: held.state });
        await a.update(authorizationUnits, held.id, { claimVersionId: version.id, units: l.units, state: "reserved" });
      } else await a.insert(authorizationUnits, { organizationId: opts.orgId, serviceAgreementId: c.serviceAgreementId, visitId: l.ref, claimVersionId: version.id, units: l.units, state: "reserved" });
    }
    await a.update(claims, c.id, {
      batchId: batch.id, currentVersionId: version.id, status: "sent", statusAt: now, statusMessage: `${R.label} sent`, total: centsToDecimal(totalCents), ackStage: null, ackAt: null, frequencyCode: R.frequency,
      ...(kind === "rebill" ? { patientControlNumber: pcn, payerClaimNumber: null, paidAmount: null } : {}),
    });
    await a.insert(claimStatusEvents, { organizationId: opts.orgId, claimId: c.id, batchId: batch.id, source: kind, status: "submitted", message: `Freq ${R.frequency}${cites ? `, REF*F8 ${c.payerClaimNumber}` : ""}${kind === "rebill" ? `, new CLM01 ${pcn} (was ${c.patientControlNumber})` : ""}, batch #B-${controlNumber}`, at: now });
    await a.insert(denialWorkups, { organizationId: opts.orgId, claimId: c.id, remittanceClaimId: opts.remittanceClaimId ?? null, frequencyCode: R.frequency, claimVersionId: version.id, note: opts.note?.slice(0, 1000) || null, signedOffBy: opts.actor.userId! });
    await billingEvent(tx, opts.actor, {
      orgId: opts.orgId, action: R.action, claimId: c.id, before: { status: c.status, versionId: current.id },
      after: { status: "sent", versionId: version.id, frequencyCode: R.frequency, batchId: batch.id, fixed: fixedKeys },
      reason: opts.note || (kind === "void" ? "Claim voided with the payer" : kind === "resubmit" ? "Rejected claim fixed and resubmitted" : kind === "rebill" ? "Denied claim fixed and billed as a new claim" : "Corrected claim resent after denial"),
    });
    return { batchId: batch.id, versionId: version.id, file, controlNumber, moved };
  });

  const outcome = await opts.adapter.submit(made.file, { controlNumber: made.controlNumber, claimCount: 1 }).catch((e: unknown) => ({ status: "failed" as const, message: e instanceof Error ? e.message : "Send failed" }));
  if (outcome.status !== "sent") {
    const why = outcome.status === "blocked" ? outcome.problems : [outcome.message];
    await db.transaction(async (tx) => {
      const a = audited(tx, opts.actor);
      await a.update(claims, c.id, { batchId: c.batchId, currentVersionId: c.currentVersionId, status: c.status, statusAt: now, statusMessage: `${R.label} not delivered: ${why.join("; ")}`.slice(0, 300), total: c.total, frequencyCode: c.frequencyCode, patientControlNumber: c.patientControlNumber, payerClaimNumber: c.payerClaimNumber, paidAmount: c.paidAmount });
      await setUnits(tx, opts.actor, opts.orgId, [made.versionId], "released");
      for (const m of made.moved) await a.update(authorizationUnits, m.id, { claimVersionId: m.claimVersionId, units: m.units, state: m.state });
      await a.update(claimBatches, made.batchId, { voidedAt: now, voidedBy: opts.actor.userId, message: `Not delivered: ${why.join("; ")}`.slice(0, 300) });
    });
    return { ok: false, problems: why };
  }
  await db.transaction(async (tx) => {
    await audited(tx, opts.actor).update(claimBatches, made.batchId, { externalId: outcome.externalId, message: outcome.message ?? null });
    // A void keeps the claim's units billed until the payer's 835 reverses the payment (CLP02 22):
    // a void the payer refuses must not hand the units back while the payment stands.
    if (kind !== "void") await setUnits(tx, opts.actor, opts.orgId, [made.versionId], "billed");
  });
  return { ok: true, batchId: made.batchId, versionId: made.versionId, totalCents, message: outcome.message };
}

/** Sends a corrected claim (frequency 7, REF*F8 = the payer's ICN) for a denied or rejected claim. */
export function submitCorrected(db: Db, opts: { orgId: string; actor: Actor; adapter: ClearinghouseAdapter; claimId: string; fixes: CorrectionFixes; note?: string | null; remittanceClaimId?: string | null; now?: Date }): Promise<CorrectionResult> {
  return sendRevision(db, "corrected", opts);
}

/** Voids a claim with the payer (frequency 8, REF*F8 = the payer's ICN) and releases its authorization units. */
export function submitVoid(db: Db, opts: { orgId: string; actor: Actor; adapter: ClearinghouseAdapter; claimId: string; note?: string | null; remittanceClaimId?: string | null; now?: Date }): Promise<CorrectionResult> {
  return sendRevision(db, "void", opts);
}

/**
 * Bills a claim the payer denied outright (835 CLP02 4) again as a new frequency 1 claim with the
 * fixes, a new CLM01 and no REF*F8: DHS's recommended path for MHCP fee-for-service denials.
 */
export function rebillDenied(db: Db, opts: { orgId: string; actor: Actor; adapter: ClearinghouseAdapter; claimId: string; fixes: CorrectionFixes; note?: string | null; remittanceClaimId?: string | null; now?: Date }): Promise<CorrectionResult> {
  return sendRevision(db, "rebill", opts);
}

/** Resubmits a claim rejected before adjudication (999 or 277CA) as a fresh frequency 1 claim with the fixes, no REF*F8. */
export function resubmitRejected(db: Db, opts: { orgId: string; actor: Actor; adapter: ClearinghouseAdapter; claimId: string; fixes: CorrectionFixes; note?: string | null; now?: Date }): Promise<CorrectionResult> {
  return sendRevision(db, "resubmit", opts);
}

export interface SentClaim {
  id: string; batchId: string; personId: string; personName: string; totalCents: Cents; status: string; statusMessage: string | null; statusAt: Date | null;
  method: "clearinghouse" | "download"; clearinghouse: string; controlNumber: number; sentAt: Date; lines: number; firstDate: string; lastDate: string;
}

/** This organisation's claims whose service dates fall in the range, newest file first. Void ones are left out. */
export async function sentClaims(db: Executor, orgId: string, fromDate: string, toDate: string): Promise<SentClaim[]> {
  const rows = await db
    .select({
      id: claims.id, batchId: claims.batchId, personId: claims.personId, first: people.firstName, last: people.lastName, total: claims.total, status: claims.status, statusMessage: claims.statusMessage, statusAt: claims.statusAt,
      method: claimBatches.method, clearinghouse: claimBatches.clearinghouse, controlNumber: claimBatches.controlNumber, sentAt: claimBatches.createdAt, serviceDate: claimLines.serviceDate,
    })
    .from(claims)
    .innerJoin(claimBatches, eq(claims.batchId, claimBatches.id))
    .innerJoin(people, eq(claims.personId, people.id))
    .innerJoin(claimLines, eq(claimLines.claimId, claims.id))
    .where(and(eq(claims.organizationId, orgId), notInArray(claims.status, ["void"]), gte(claimLines.serviceDate, fromDate), lte(claimLines.serviceDate, toDate)))
    .orderBy(desc(claimBatches.createdAt));
  const out = new Map<string, SentClaim>();
  for (const r of rows) {
    const c = out.get(r.id);
    if (c) { c.lines += 1; if (r.serviceDate < c.firstDate) c.firstDate = r.serviceDate; if (r.serviceDate > c.lastDate) c.lastDate = r.serviceDate; continue; }
    out.set(r.id, { id: r.id, batchId: r.batchId, personId: r.personId, personName: `${r.first} ${r.last}`, totalCents: toCents(r.total), status: r.status, statusMessage: r.statusMessage, statusAt: r.statusAt, method: r.method, clearinghouse: r.clearinghouse, controlNumber: r.controlNumber, sentAt: r.sentAt, lines: 1, firstDate: r.serviceDate, lastDate: r.serviceDate });
  }
  return [...out.values()];
}

export interface AuthorizationSummary {
  agreementId: string;
  agreementNumber: string;
  personId: string;
  personName: string;
  serviceCode: string;
  modifiers: string[];
  status: string;
  startDate: string;
  endDate: string;
  authorized: number;
  billed: number;
  reserved: number;
  /** Units on notes in view that are ready, and that are held. */
  readyInView: number;
  heldInView: number;
  /** Authorized minus billed and reserved. */
  left: number;
  flags: { tone: "danger" | "warn"; message: string }[];
}

/**
 * Units on each authorization the lines in view draw on: billed, reserved, ready and held, what is
 * left, and whether it is ending or nearly used. `today` is a Central date (YYYY-MM-DD).
 */
export async function authorizationSummaries(db: Executor, orgId: string, lines: BillableLine[], today: string): Promise<AuthorizationSummary[]> {
  const ids = [...new Set(lines.map((l) => l.agreementId))];
  if (!ids.length) return [];
  const [ags, units] = await Promise.all([
    db.select({ ag: serviceAgreements, first: people.firstName, last: people.lastName }).from(serviceAgreements).innerJoin(people, eq(serviceAgreements.personId, people.id)).where(inArray(serviceAgreements.id, ids)),
    db.select({ agreementId: authorizationUnits.serviceAgreementId, state: authorizationUnits.state, units: sql<number>`coalesce(sum(${authorizationUnits.units}), 0)::int` }).from(authorizationUnits)
      .where(and(eq(authorizationUnits.organizationId, orgId), inArray(authorizationUnits.serviceAgreementId, ids), ne(authorizationUnits.state, "released")))
      .groupBy(authorizationUnits.serviceAgreementId, authorizationUnits.state),
  ]);
  const plus30 = new Date(`${today}T12:00:00Z`);
  plus30.setUTCDate(plus30.getUTCDate() + 30);
  const soon = plus30.toISOString().slice(0, 10);
  return ags.map(({ ag, first, last }) => {
    const sumState = (st: string) => units.filter((u) => u.agreementId === ag.id && u.state === st).reduce((n, u) => n + Number(u.units), 0);
    const mine = lines.filter((l) => l.agreementId === ag.id);
    const billed = sumState("billed"), reserved = sumState("reserved");
    const left = ag.authorizedUnits - billed - reserved;
    const readyInView = mine.filter((l) => l.state === "ready").reduce((n, l) => n + l.units, 0);
    const heldInView = mine.filter((l) => l.state === "hold").reduce((n, l) => n + l.units, 0);
    const flags: AuthorizationSummary["flags"] = [];
    if (ag.archivedAt || ag.status !== "active") flags.push({ tone: "danger", message: `Authorization is ${ag.archivedAt ? "archived" : ag.status}` });
    else if (ag.endDate < today) flags.push({ tone: "danger", message: `Ended ${ag.endDate}` });
    else if (ag.endDate <= soon) flags.push({ tone: "warn", message: `Ends ${ag.endDate}` });
    if (left <= 0) flags.push({ tone: "danger", message: "No units left" });
    else if (readyInView > left) flags.push({ tone: "danger", message: `Ready notes need ${readyInView} units; ${left} left` });
    else if ((billed + reserved + readyInView) / ag.authorizedUnits >= 0.75) flags.push({ tone: "warn", message: `${Math.round(((billed + reserved + readyInView) / ag.authorizedUnits) * 100)}% used with the ready notes` });
    return {
      agreementId: ag.id, agreementNumber: ag.agreementNumber, personId: ag.personId, personName: `${first} ${last}`, serviceCode: ag.serviceCode, modifiers: ag.modifiers,
      status: ag.archivedAt ? "archived" : ag.status, startDate: ag.startDate, endDate: ag.endDate, authorized: ag.authorizedUnits, billed, reserved, readyInView, heldInView, left, flags,
    };
  }).sort((a, b) => b.flags.length - a.flags.length || a.endDate.localeCompare(b.endDate));
}

/** Agency-level readiness for the billing screen: provider identifiers and the payer's routing. */
export async function billingSetup(db: Executor, orgId: string): Promise<Check[]> {
  const [[provider], [payer]] = await Promise.all([
    db.select().from(billingProviders).where(eq(billingProviders.organizationId, orgId)),
    db.select().from(payers).where(and(eq(payers.organizationId, orgId), eq(payers.isDefault, true), eq(payers.active, true))),
  ]);
  return setupReadiness({
    provider: provider ?? null,
    payer: payer ? { name: payer.name, clearinghousePayerId: payer.clearinghousePayerId, profileVerified: profileOrNull(payer.profileKey, payer.profileVersion)?.verified ?? false } : null,
  });
}

export interface RemittanceResult { ok: true; remittanceId: string; matched: number; unmatched: number; denied: number; paidCents: Cents }

/**
 * Records an uploaded 835 and moves each matching claim along: paid, denied (its units released,
 * as a payer rejection does) or accepted. Matching is by exact patient control number within the
 * organisation. The same file twice is refused by its hash.
 */
export async function applyRemittance(db: Db, opts: { orgId: string; actor: Actor; fileName: string; text: string; now?: Date }): Promise<RemittanceResult | { ok: false; message: string }> {
  const now = opts.now ?? new Date();
  let era: Era;
  try { era = parse835(opts.text); } catch (e) { return { ok: false, message: (e as Error).message }; }
  if (!era.claims.length) return { ok: false, message: "The 835 holds no claims." };
  const fileHash = sha256(opts.text);
  const [dup] = await db.select({ id: remittances.id }).from(remittances).where(and(eq(remittances.organizationId, opts.orgId), eq(remittances.fileHash, fileHash)));
  if (dup) return { ok: false, message: "This 835 was already uploaded." };
  const pcns = era.claims.map((c) => c.patientControlNumber);
  const known = await db.select({ id: claims.id, pcn: claims.patientControlNumber, status: claims.status, batchId: claims.batchId, frequencyCode: claims.frequencyCode }).from(claims).where(and(eq(claims.organizationId, opts.orgId), inArray(claims.patientControlNumber, pcns)));
  const byPcn = new Map(known.map((k) => [k.pcn, k]));
  let matched = 0, denied = 0;
  const remittanceId = await db.transaction(async (tx) => {
    const a = audited(tx, opts.actor);
    const r = await a.insert(remittances, {
      organizationId: opts.orgId, fileName: opts.fileName.slice(0, 200), fileHash, rawText: opts.text, payerName: era.payerName, checkNumber: era.checkNumber,
      paidDate: era.paidDate, totalPaid: era.totalPaidCents == null ? null : centsToDecimal(era.totalPaidCents), claimCount: era.claims.length, uploadedBy: opts.actor.userId,
    });
    for (const c of era.claims) {
      const claim = byPcn.get(c.patientControlNumber);
      await a.insert(remittanceClaims, {
        organizationId: opts.orgId, remittanceId: r.id, claimId: claim?.id ?? null, patientControlNumber: c.patientControlNumber, payerClaimNumber: c.payerClaimNumber,
        statusCode: c.statusCode, charged: centsToDecimal(c.chargedCents), paid: centsToDecimal(c.paidCents), adjustments: c.adjustments, remarks: c.remarks, serviceDate: c.serviceDate,
      });
      if (!claim || claim.status === "void") continue;
      matched += 1;
      if (c.statusCode === "22") {
        // A reversal takes back an earlier payment. On a claim we voided (Freq 8) it confirms the void:
        // only now do its authorization units go back. Any other reversal is recorded and leaves the
        // claim as it was; the payer's reprocessed claim, if any, follows as its own CLP.
        const voided = claim.frequencyCode === "8";
        const msg = `835 reversal${c.payerClaimNumber ? ` of ${c.payerClaimNumber}` : ""}${voided ? ", void confirmed" : ""}`;
        if (voided) {
          await a.update(claims, claim.id, { status: "void", statusAt: now, statusMessage: msg, paidAmount: centsToDecimal(0) });
          const versionIds = (await tx.select({ id: claimVersions.id }).from(claimVersions).where(eq(claimVersions.claimId, claim.id))).map((v) => v.id);
          await setUnits(tx, opts.actor, opts.orgId, versionIds, "released");
        }
        await billingEvent(tx, opts.actor, { orgId: opts.orgId, action: "remittance.upload", claimId: claim.id, before: { status: claim.status }, after: { status: voided ? "void" : claim.status, reversal: true }, reason: `835 ${opts.fileName.slice(0, 80)}` });
        await a.insert(claimStatusEvents, { organizationId: opts.orgId, claimId: claim.id, source: "835", status: voided ? "void" : claim.status, message: msg, fileName: opts.fileName.slice(0, 200), at: now });
        continue;
      }
      const status = claimStatusFor(c);
      if (status === "denied") denied += 1;
      const codes = c.adjustments.map((x) => `${x.group}-${x.reason}`).concat(c.remarks).join(" / ");
      await a.update(claims, claim.id, {
        status, statusAt: now, statusMessage: codes ? `835: ${codes}` : "835 received",
        ...(c.payerClaimNumber ? { payerClaimNumber: c.payerClaimNumber } : {}),
        paidAmount: centsToDecimal(c.paidCents),
      });
      await billingEvent(tx, opts.actor, { orgId: opts.orgId, action: "remittance.upload", claimId: claim.id, before: { status: claim.status }, after: { status, paidCents: c.paidCents, codes }, reason: `835 ${opts.fileName.slice(0, 80)}` });
      await a.insert(claimStatusEvents, { organizationId: opts.orgId, claimId: claim.id, source: "835", status, message: codes ? `835 ${codes}` : `835 paid ${centsToDecimal(c.paidCents)}`, fileName: opts.fileName.slice(0, 200), at: now });
      if (status === "denied") {
        const versionIds = (await tx.select({ id: claimVersions.id }).from(claimVersions).where(eq(claimVersions.claimId, claim.id))).map((v) => v.id);
        await setUnits(tx, opts.actor, opts.orgId, versionIds, "released");
      }
    }
    await billingEvent(tx, opts.actor, { orgId: opts.orgId, action: "remittance.upload", after: { remittanceId: r.id, claims: era.claims.length, matched, denied }, reason: `835 ${opts.fileName.slice(0, 80)}` });
    return r.id;
  });
  return { ok: true, remittanceId, matched, unmatched: era.claims.length - matched, denied, paidCents: era.claims.reduce((n, c) => n + c.paidCents, 0) };
}
