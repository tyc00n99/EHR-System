/**
 * Everything the four-tab Billing workspace shows, loaded once on the server and reduced to plain
 * rows: Queue (lines to submit and what holds them), Sent (claims waiting on Waystar or the payer),
 * Denials (835 denials and short pays to fix and resend) and Paid (835 remittances). Read-only.
 * Rows carry ids, never put names or PMIs in a URL; the page passes them to client components.
 */
import "server-only";
import { and, desc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { authorizationUnits, billingExclusions, claimBatches, claimLines, claimStatusEvents, claimVersions, claims, clientFundingSources, denialWorkups, evvSubmissions, payers, people, remittanceClaims, remittances, serviceAgreements, staff, visits } from "@/db/schema";
import { billableLines, shieldChecks, type BillableLine } from "./claims";
import { translateDenial, type FixField, type FixPosture } from "./carc-codes";
import { latestProfile, mcoForName } from "./profiles";
import { scrub } from "./scrub";
import { toCents } from "./money";
import { RULES, type RuleId } from "./rules";
import { labelForCode } from "@/lib/hcpcs";
import { activeAgreementFor, suggestFixes, type LiveAgreement, type SuggestedFixes } from "./denial-fixes";
import { mnPlanShort } from "./mn-payers";

export type Tone = "quiet" | "warn" | "danger";
export interface Mark { label: string; tone: Tone }

/** Short Minnesota service names: "IHS w/ training", "Night supervision", "Homemaker w/ cares". */
export function billingService(code: string, modifiers: string[]): string {
  return labelForCode(code, modifiers)
    .replace(/,\s*1:\d+$/, "")
    .replace(/individuali[sz]ed home supports?/gi, "IHS")
    .replace(/\bwithout\b/gi, "w/o")
    .replace(/\bwith\b/gi, "w/")
    .replace(/\s+services$/i, "")
    .replace(/,\s*assistance w(?:ith|\/) personal cares/i, " w/ cares")
    .replace(/,\s*/g, " ");
}
export const codeLine = (code: string, modifiers: string[]) => [code, ...modifiers].join(" ");

/** "MN-ITS", "UCare"… from a payers row's profile, or from the payer name on an 835. */
export function payerShort(profileKey: string | null, name?: string | null): string {
  if (profileKey) { const p = latestProfile(profileKey); if (p) return p.short; }
  if (name) { const m = mcoForName(name); if (m) return m.short; const plan = mnPlanShort(name); if (plan) return plan; if (/minnesota|dhs|mhcp|human services/i.test(name)) return "MN-ITS"; return name; }
  return "MN-ITS";
}

export interface Check { label: string; value: string; tone: Tone }

export interface QueueRow {
  id: string;
  visitId: string;
  personId: string;
  agreementId: string;
  date: string;
  personName: string;
  pmi: string;
  dob: string;
  waiver: string | null;
  service: string;
  code: string;
  units: number;
  amountCents: number;
  evv: Mark;
  status: Mark;
  /** Held, denied or rejected: pinned to the top and counted as needing attention. */
  attention: boolean;
  ready: boolean;
  excluded: boolean;
  kicker: string;
  alert: string | null;
  staffName: string;
  rendering: string;
  agreement: string;
  placeOfService: string;
  route: string;
  checks: Check[];
  fix: { label: string; href: string } | null;
  /** A denied or rejected claim this line is on; its row opens the denial. */
  claimId: string | null;
  /** Units the authorization still has, when the only hold is running past it (offers Split & bill). */
  splitUnits: number | null;
  /** Audit Shield rules this line trips (held or flagged), for the shield strip's filters. */
  shieldRules: RuleId[];
}

/** The Audit Shield strip: unclaimed lines that pass every record rule, those that do not, and the three shield-only rules. */
export interface ShieldSummary { clean: number; flagged: number; blocked: number; byRule: Partial<Record<RuleId, number>> }
export const SHIELD_RULES: RuleId[] = ["impossible_travel", "note_similarity", "client_plan_docs"];

export interface TrailEvent { at: string; source: string; status: string; message: string | null }

export interface SentRow {
  id: string;
  batchId: string;
  batchTag: string;
  externalId: string | null;
  sentAt: string;
  personName: string;
  pmi: string;
  service: string;
  code: string;
  firstDate: string;
  lastDate: string;
  lines: number;
  totalCents: number;
  pcn: string;
  icn: string | null;
  payer: string;
  frequency: string;
  stage: Mark;
  awaiting277: boolean;
  trail: TrailEvent[];
}

export interface DenialRow {
  id: string;
  remittanceClaimId: string | null;
  date: string;
  personName: string;
  pmi: string;
  dob: string;
  waiver: string | null;
  service: string;
  code: string;
  units: number;
  modifiers: string[];
  icn: string | null;
  billedCents: number;
  paidCents: number;
  deniedCents: number;
  carc: string | null;
  rarc: string | null;
  headline: string;
  posture: FixPosture;
  field: FixField | null;
  payer: string;
  payerName: string;
  era: string | null;
  remitDate: string | null;
  appealCutoff: string | null;
  appealDays: number;
  /** Days from today to the appeal / timely-filing cutoff; negative once it has passed. */
  appealDaysLeft: number | null;
  agreementNumber: string;
  renderingId: string;
  renderingType: "npi" | "umpi" | null;
  /** Every line on the claim, for per-line unit fixes on a multi-line claim. */
  lines: { ref: string; date: string; units: number; amountCents: number }[];
  /** The agreement rate the claim was priced at, to preview a re-priced line. */
  rateCents: number | null;
  /** What the live record says now, where it differs from what was billed. */
  suggestedFixes: SuggestedFixes;
  evv: Mark;
  status: Mark;
  shortPaid: boolean;
  /** False for a true denial (835 CLP02 4) or a pre-adjudication rejection: nothing was paid, so there is nothing to void. */
  voidable: boolean;
  /**
   * The payer denied the claim outright (835 CLP02 4): it can be billed again as a new Freq 1 claim
   * with a new CLM01. Offered first on MHCP fee-for-service (`newClaimFirst`), as DHS recommends.
   */
  trueDenial: boolean;
  newClaimFirst: boolean;
  /** "denied" from an 835, "rejected" by a 999 or 277CA before the payer adjudicated it. */
  kind: "denied" | "rejected";
}

export interface PaidRow {
  id: string;
  paidDate: string | null;
  eft: string | null;
  payer: string;
  claims: { personName: string; pcn: string; billedCents: number; paidCents: number; status: string }[];
  billedCents: number;
  paidCents: number;
}

export interface Pipeline {
  readyCents: number; readyCount: number; heldCents: number; heldCount: number;
  inflightCents: number; latestBatch: string | null; awaiting277: number;
  paid30Cents: number; deniedCount: number;
}

export interface BillingWorkspace { queue: QueueRow[]; sent: SentRow[]; denials: DenialRow[]; paid: PaidRow[]; pipeline: Pipeline; shield: ShieldSummary }

const DAY = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** The EVV column: healthy is quiet text, exceptions are pills. */
function evvMark(l: BillableLine, code: string | null): Mark {
  const e = l.evv;
  if (!e.required && !e.recorded) return { label: "Not required", tone: "quiet" };
  if (!e.recorded) return { label: "Missing", tone: "warn" };
  const sub = e.submission ?? "";
  if (sub === "accepted" || sub === "accepted_with_warning") return { label: "Accepted", tone: "quiet" };
  if (["rejected", "correction_required", "permanently_failed"].includes(sub)) return { label: code ?? "Rejected", tone: "danger" };
  if (!e.required) return { label: "Not required", tone: "quiet" };
  return { label: "Pending", tone: "warn" };
}

/** A short status for a held line, from its first blocking rule. */
const HOLD_LABEL: Partial<Record<RuleId, Mark>> = {
  authorization_units: { label: "Auth Exceeded", tone: "danger" },
  authorization_status: { label: "Auth Inactive", tone: "danger" },
  authorization_dates: { label: "Outside Auth", tone: "danger" },
  authorization_code: { label: "Code Mismatch", tone: "danger" },
  client_signature: { label: "Unsigned", tone: "warn" },
  caregiver_signature: { label: "Unsigned", tone: "warn" },
  note_returned: { label: "Returned", tone: "warn" },
  caregiver_overlap: { label: "Overlap", tone: "danger" },
  duplicate_service: { label: "Duplicate", tone: "danger" },
  impossible_day: { label: "Over 24 h", tone: "danger" },
  impossible_travel: { label: "Impossible travel", tone: "danger" },
  note_similarity: { label: "Similar note", tone: "warn" },
  client_plan_docs: { label: "Plan docs", tone: "warn" },
};

const KICKER: Partial<Record<RuleId, string>> = {
  authorization_units: "Held — Auth exceeded", authorization_status: "Held — Auth inactive", authorization_dates: "Held — Outside auth dates", authorization_code: "Held — Code not authorized",
  client_signature: "Held — Client unsigned", caregiver_signature: "Held — Caregiver unsigned", note_returned: "Held — Note returned",
  caregiver_overlap: "Held — Caregiver overlap", duplicate_service: "Held — Duplicate service", impossible_day: "Held — Implausible day",
  impossible_travel: "Held — Impossible travel", note_similarity: "Held — Note similarity", client_plan_docs: "Held — 245D plan documents",
  staff_background: "Held — NetStudy clearance", staff_training: "Held — Annual training", rendering_id: "Held — Rendering ID",
  coverage: "Held — No coverage", payer: "Held — Payer not linked", payer_ended: "Held — Payer contract ended", diagnosis: "Held — No diagnosis", pmi: "Held — PMI", client_address: "Held — Client address",
  manual_evidence: "Held — Manual entry", evv_no_record: "Held — No EVV record", evv_not_accepted: "Held — EVV not accepted", evv_rejected: "Held — EVV rejected",
};

function fixFor(l: BillableLine, first: RuleId | null): { label: string; href: string } {
  const evvHref = l.evv.evvVisitId ? `/evv?tab=queue&visit=${l.evv.evvVisitId}` : `/evv?tab=queue`;
  if (!first) return { label: "Open Note →", href: `/visits?open=${l.visitId}` };
  const src = RULES[first].source;
  if (src === "evv" || first === "manual_evidence") return { label: "Fix in EVV →", href: evvHref };
  if (src === "authorization") return { label: "Open Auth →", href: `/clients/${l.personId}/agreements/${l.agreementId}` };
  if (src === "coverage" || first === "diagnosis" || first === "pmi" || first === "client_address") return { label: "Open Profile →", href: `/clients/${l.personId}?tab=profile` };
  if (first === "client_plan_docs") return { label: "Open Documents →", href: `/clients/${l.personId}?tab=documents` };
  if (first === "impossible_travel") { const other = l.checks.find((c) => c.id === "impossible_travel")?.fix?.replace("?visit=", ""); return { label: "Open Other Note →", href: `/visits?open=${other ?? l.visitId}` }; }
  if (first === "staff_background" || first === "staff_training" || first === "rendering_id") return { label: "Open Staff →", href: `/staff/${l.staffId}?tab=compliance` };
  return { label: "Open Note →", href: `/visits?open=${l.visitId}` };
}

/** The pre-claim checks the inspector lists, failing ones in colour and passing ones quiet. */
function checksFor(l: BillableLine, evvCode: string | null): Check[] {
  const pts = scrub(l);
  const by = (k: string) => pts.find((p) => p.key === k)!;
  const tone = (s: string): Tone => (s === "fail" ? "danger" : s === "warn" ? "warn" : "quiet");
  const evv = evvMark(l, evvCode);
  const out: Check[] = [
    { label: "HHAeXchange", value: evv.tone === "quiet" ? evv.label : `${evv.tone === "danger" ? "Rejected " : ""}${evv.label}`, tone: evv.tone },
    { label: "Auth Balance", value: by("authorization").state === "pass" ? "Verified" : by("authorization").detail, tone: tone(by("authorization").state) },
    { label: "Staff qualification", value: by("staff").state === "pass" ? "Verified" : by("staff").detail, tone: tone(by("staff").state) },
    { label: "HCPCS & POS", value: by("coding").state === "pass" ? "Verified" : by("coding").detail, tone: tone(by("coding").state) },
    { label: "Caregiver Overlap", value: by("overlap").state === "pass" ? "None" : by("overlap").detail, tone: tone(by("overlap").state) },
    { label: "Client Signature", value: by("signature").state === "pass" ? "Signed" : by("signature").detail, tone: tone(by("signature").state) },
  ];
  const shield = l.checks.filter((c) => SHIELD_RULES.includes(c.id));
  out.push(shield.length
    ? { label: "Audit Shield", value: shield.map((c) => c.message).join(". "), tone: shield.some((c) => c.severity === "block") ? "danger" : "warn" }
    : { label: "Audit Shield", value: "Clean", tone: "quiet" });
  return out;
}

export async function loadBillingWorkspace(db: Db, orgId: string, range: { start: Date; end: Date; from: string; to: string }, today: string): Promise<BillingWorkspace> {
  const [lines, payerRows, excludedRows] = await Promise.all([
    billableLines(db, orgId, range.start, range.end),
    db.select({ id: payers.id, key: payers.key, name: payers.name, profileKey: payers.profileKey, profileVersion: payers.profileVersion }).from(payers).where(eq(payers.organizationId, orgId)),
    db.select({ visitId: billingExclusions.visitId }).from(billingExclusions).where(eq(billingExclusions.organizationId, orgId)),
  ]);
  const payerById = new Map(payerRows.map((p) => [p.id, p]));
  const excluded = new Set(excludedRows.map((e) => e.visitId));

  // The aggregator's rejection code for each rejected EVV visit, for the EVV column.
  const rejectedEvv = lines.filter((l) => l.evv.evvVisitId && ["rejected", "correction_required", "permanently_failed"].includes(l.evv.submission ?? "")).map((l) => l.evv.evvVisitId!);
  const codes = new Map<string, string>();
  if (rejectedEvv.length) {
    const subs = await db.select({ evvVisitId: evvSubmissions.evvVisitId, code: evvSubmissions.vendorRejectionCode }).from(evvSubmissions)
      .where(and(eq(evvSubmissions.organizationId, orgId), inArray(evvSubmissions.evvVisitId, rejectedEvv))).orderBy(desc(evvSubmissions.requestedAt));
    for (const s of subs) if (s.code && !codes.has(s.evvVisitId)) codes.set(s.evvVisitId, s.code);
  }

  // ---------- claims (all live claims of the organisation; tabs pick what they need) ----------
  const claimRows = await db
    .select({ c: claims, b: claimBatches, first: people.firstName, last: people.lastName, pmi: people.pmi, dob: people.dob, agNumber: serviceAgreements.agreementNumber })
    .from(claims).innerJoin(claimBatches, eq(claims.batchId, claimBatches.id)).innerJoin(people, eq(claims.personId, people.id)).innerJoin(serviceAgreements, eq(claims.serviceAgreementId, serviceAgreements.id))
    .where(and(eq(claims.organizationId, orgId), ne(claims.status, "void"), isNull(claimBatches.voidedAt)));
  const claimIds = claimRows.map((r) => r.c.id);
  const none = ["00000000-0000-0000-0000-000000000000"];
  const ids = claimIds.length ? claimIds : none;
  const [lineRows, trailRows, remitRows, workups, versions, waivers] = await Promise.all([
    db.select({ claimId: claimLines.claimId, visitId: claimLines.visitId, date: claimLines.serviceDate, code: claimLines.serviceCode, modifiers: claimLines.modifiers, units: claimLines.units, amount: claimLines.amount }).from(claimLines).where(inArray(claimLines.claimId, ids)),
    db.select().from(claimStatusEvents).where(and(eq(claimStatusEvents.organizationId, orgId), inArray(claimStatusEvents.claimId, ids))).orderBy(claimStatusEvents.at),
    db.select({ rc: remittanceClaims, r: remittances }).from(remittanceClaims).innerJoin(remittances, eq(remittanceClaims.remittanceId, remittances.id))
      .where(eq(remittanceClaims.organizationId, orgId)).orderBy(desc(remittances.createdAt)),
    db.select({ claimId: denialWorkups.claimId, at: denialWorkups.signedOffAt }).from(denialWorkups).where(and(eq(denialWorkups.organizationId, orgId), inArray(denialWorkups.claimId, ids))),
    db.select({ id: claimVersions.id, snapshot: claimVersions.snapshot }).from(claimVersions).where(inArray(claimVersions.claimId, ids)),
    db.select({ personId: clientFundingSources.personId, waiver: clientFundingSources.waiver }).from(clientFundingSources),
  ]);
  const waiverOf = (personId: string) => waivers.find((w) => w.personId === personId && w.waiver)?.waiver ?? null;
  const linesOf = (claimId: string) => lineRows.filter((l) => l.claimId === claimId).sort((a, b) => a.date.localeCompare(b.date));
  const latestRemit = (claimId: string) => remitRows.find((r) => r.rc.claimId === claimId) ?? null;

  // ---------- Queue ----------
  const deniedByVisit = new Map<string, { claimId: string; status: string; label: string }>();
  for (const r of claimRows) {
    if (r.c.status !== "denied" && r.c.status !== "rejected") continue;
    const rem = latestRemit(r.c.id);
    const adj = rem?.rc.adjustments ?? [];
    const label = r.c.status === "rejected" ? (r.c.ackStage === "999_rejected" ? "Rejected 999" : "Rejected 277CA") : adj[0] ? `Denied ${adj[0].group}-${adj[0].reason}` : "Denied";
    for (const l of linesOf(r.c.id)) deniedByVisit.set(l.visitId, { claimId: r.c.id, status: r.c.status, label });
  }
  const queue: QueueRow[] = [];
  for (const l of lines) {
    const denied = deniedByVisit.get(l.visitId);
    if (l.state === "claimed" && !denied) continue;
    const blocks = l.checks.filter((c) => c.severity === "block");
    const first = blocks[0]?.id ?? null;
    const evvCode = l.evv.evvVisitId ? codes.get(l.evv.evvVisitId) ?? null : null;
    const evv = evvMark(l, evvCode);
    const isExcluded = excluded.has(l.visitId);
    let status: Mark;
    let kicker: string;
    if (denied) { status = { label: denied.label, tone: "danger" }; kicker = denied.label.toUpperCase(); }
    else if (first) {
      status = HOLD_LABEL[first] ?? { label: "Held", tone: "danger" };
      kicker = first === "evv_rejected" && evvCode ? `Held — EVV rejected ${evvCode}` : KICKER[first] ?? "Held";
    } else { status = { label: "Ready", tone: "quiet" }; kicker = "Ready to submit"; }
    if (isExcluded) { status = { label: "Excluded", tone: "quiet" }; kicker = "Excluded from billing"; }
    const payer = l.payerId ? payerById.get(l.payerId) : null;
    queue.push({
      id: l.visitId, visitId: l.visitId, personId: l.personId, agreementId: l.agreementId, date: l.date, personName: l.personName, pmi: l.pmi, dob: l.dob, waiver: l.waiver,
      service: billingService(l.serviceCode, l.modifiers), code: codeLine(l.serviceCode, l.modifiers), units: l.units, amountCents: l.amountCents,
      evv, status, attention: !isExcluded && (!!first || !!denied), ready: !isExcluded && !first && !denied && l.state === "ready", excluded: isExcluded,
      kicker, alert: denied ? null : blocks.map((b) => b.message).join(". ") || null,
      staffName: l.staffName, rendering: `${l.staffName} (${l.renderingIdType.toUpperCase()} ${l.renderingId})`,
      agreement: `${l.agreementNumber} (${(l.authorizedUnits - Math.max(0, l.authLeft ?? l.authorizedUnits)).toLocaleString("en-US")} / ${l.authorizedUnits.toLocaleString("en-US")} u)`,
      placeOfService: l.placeOfService === "12" ? "POS 12 (Home)" : l.placeOfService === "99" ? "POS 99 (Community)" : `POS ${l.placeOfService}`,
      route: `Waystar → ${payerShort(payer?.profileKey ?? null, payer?.name)}`,
      checks: checksFor(l, evvCode), fix: denied ? null : fixFor(l, first), claimId: denied?.claimId ?? null,
      splitUnits: !denied && first === "authorization_units" && blocks.length === 1 && (l.authLeft ?? 0) > 0 ? l.authLeft : null,
      shieldRules: [...new Set(shieldChecks(l.checks).map((c) => c.id))],
    });
  }
  queue.sort((a, b) => Number(b.attention) - Number(a.attention) || b.date.localeCompare(a.date));

  // ---------- Sent: claims in flight ----------
  const sent: SentRow[] = claimRows.filter((r) => r.c.status === "sent" || r.c.status === "accepted").map((r) => {
    const ls = linesOf(r.c.id);
    const payer = r.c.payerId ? payerById.get(r.c.payerId) : null;
    const stage: Mark = r.c.ackStage === "277_accepted" || r.c.status === "accepted" ? { label: "Payer Accepted", tone: "quiet" }
      : r.c.ackStage === "999_accepted" ? { label: "Awaiting 277CA", tone: "warn" }
      : r.b.method === "download" ? { label: "Uploaded manually", tone: "quiet" }
      : { label: "Awaiting 999", tone: "warn" };
    return {
      id: r.c.id, batchId: r.b.id, batchTag: `#B-${r.b.controlNumber}`, externalId: r.b.externalId, sentAt: r.b.createdAt.toISOString(),
      personName: `${r.first} ${r.last}`, pmi: r.pmi, service: ls[0] ? billingService(ls[0].code, ls[0].modifiers) : "", code: ls[0] ? codeLine(ls[0].code, ls[0].modifiers) : "",
      firstDate: ls[0]?.date ?? "", lastDate: ls.at(-1)?.date ?? "", lines: ls.length, totalCents: toCents(r.c.total), pcn: r.c.patientControlNumber, icn: r.c.payerClaimNumber,
      payer: payerShort(payer?.profileKey ?? null, payer?.name), frequency: r.c.frequencyCode, stage, awaiting277: stage.label === "Awaiting 277CA" || stage.label === "Awaiting 999",
      trail: trailRows.filter((t) => t.claimId === r.c.id).map((t) => ({ at: t.at.toISOString(), source: t.source, status: t.status, message: t.message })),
    };
  }).sort((a, b) => b.sentAt.localeCompare(a.sentAt));

  // ---------- Denials: denied, rejected, or short-paid ----------
  const live = await liveRecordsForDenials(db, orgId, claimRows, lineRows);
  const denials: DenialRow[] = [];
  for (const r of claimRows) {
    const rem = latestRemit(r.c.id);
    const billed = toCents(r.c.total);
    const paid = r.c.paidAmount ? toCents(r.c.paidAmount) : 0;
    const adj = rem?.rc.adjustments ?? [];
    const shortPaid = r.c.status === "paid" && paid < billed && adj.some((a) => !["45", "1", "2", "3"].includes(a.reason));
    if (r.c.status !== "denied" && r.c.status !== "rejected" && !shortPaid) continue;
    const ls = linesOf(r.c.id);
    const t = translateDenial(adj, rem?.rc.remarks ?? []);
    const rejected = r.c.status === "rejected";
    const payer = r.c.payerId ? payerById.get(r.c.payerId) : null;
    const profile = payer ? latestProfile(payer.profileKey) : null;
    const appealDays = profile?.appealWindowDays ?? 180;
    const remitDate = rem?.r.paidDate ?? (rem ? rem.r.createdAt.toISOString().slice(0, 10) : null);
    const snap = versions.find((v) => v.id === r.c.currentVersionId)?.snapshot as { claim?: { priorAuth?: string; lines?: { rendering?: { id: string; type?: "npi" | "umpi" } }[] }; agreement?: { rateCents?: number } } | undefined;
    const billedAgreement = snap?.claim?.priorAuth ?? r.agNumber;
    const billedRendering = snap?.claim?.lines?.[0]?.rendering;
    const agreement = ls[0] ? activeAgreementFor(live.agreements.get(r.c.personId) ?? [], ls[0].code, ls[0].date, r.c.serviceAgreementId) : null;
    const staffNow = ls[0] ? live.staff.get(ls[0].visitId) ?? null : null;
    const suggestedFixes = suggestFixes({
      billed: { agreementNumber: billedAgreement, modifiers: ls[0]?.modifiers ?? [], renderingId: billedRendering?.id ?? "", renderingType: billedRendering?.type ?? null },
      agreement, staff: staffNow, codes: rejected ? [] : [...adj.map((x) => x.reason), ...(rem?.rc.remarks ?? [])],
    });
    const ln = lines.find((l) => l.visitId === ls[0]?.visitId);
    const lastTrail = trailRows.filter((x) => x.claimId === r.c.id).at(-1);
    const worked = workups.some((w) => w.claimId === r.c.id);
    denials.push({
      id: r.c.id, remittanceClaimId: rem?.rc.id ?? null, date: ls[0]?.date ?? "", personName: `${r.first} ${r.last}`, pmi: r.pmi, dob: r.dob, waiver: waiverOf(r.c.personId),
      service: ls[0] ? billingService(ls[0].code, ls[0].modifiers) : "", code: ls[0] ? codeLine(ls[0].code, ls[0].modifiers) : "", units: ls.reduce((n, l) => n + l.units, 0), modifiers: ls[0]?.modifiers ?? [],
      icn: r.c.payerClaimNumber, billedCents: billed, paidCents: paid, deniedCents: billed - paid,
      carc: rejected ? null : t.carc, rarc: rejected ? null : t.rarc,
      headline: rejected ? `${r.c.ackStage === "999_rejected" ? "999" : "277CA"} rejection — ${lastTrail?.message ?? r.c.statusMessage ?? "Rejected before adjudication"}. Fix the claim and submit it again from the Queue.` : t.headline,
      posture: rejected ? "CORRECT_RESUBMIT" : t.posture, field: rejected ? null : t.field,
      payer: payerShort(payer?.profileKey ?? null, rem?.r.payerName ?? payer?.name), payerName: payer?.profileKey === "mhcp-ffs" ? "MN-ITS (DHS FFS)" : payerShort(payer?.profileKey ?? null, payer?.name),
      era: rem?.r.checkNumber ?? null, remitDate, appealCutoff: remitDate ? addDays(remitDate, appealDays) : null, appealDays,
      appealDaysLeft: remitDate ? Math.round((Date.parse(`${addDays(remitDate, appealDays)}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / DAY) : null,
      agreementNumber: billedAgreement, renderingId: billedRendering?.id ?? "", renderingType: billedRendering?.type ?? null,
      lines: ls.map((l) => ({ ref: l.visitId, date: l.date, units: l.units, amountCents: toCents(l.amount) })), rateCents: snap?.agreement?.rateCents ?? null, suggestedFixes,
      evv: ln ? evvMark(ln, ln.evv.evvVisitId ? codes.get(ln.evv.evvVisitId) ?? null : null) : { label: "Accepted", tone: "quiet" },
      status: worked ? { label: "Appeal drafted", tone: "warn" } : { label: "Action needed", tone: "danger" },
      shortPaid, kind: rejected ? "rejected" : "denied",
      voidable: !rejected && !!rem && rem.rc.statusCode !== "4",
      trueDenial: !rejected && r.c.status === "denied" && rem?.rc.statusCode === "4",
      newClaimFirst: !rejected && r.c.status === "denied" && rem?.rc.statusCode === "4" && payer?.profileKey === "mhcp-ffs",
    });
  }
  denials.sort((a, b) => b.date.localeCompare(a.date));

  // ---------- Paid: remittances in range, grouped by EFT ----------
  const byRemit = new Map<string, PaidRow>();
  for (const { rc, r } of remitRows) {
    const when = r.paidDate ?? r.createdAt.toISOString().slice(0, 10);
    if (when < range.from || when > range.to) continue;
    const claim = claimRows.find((c) => c.c.id === rc.claimId);
    if (!claim || toCents(rc.paid) <= 0) continue;
    const row = byRemit.get(r.id) ?? byRemit.set(r.id, { id: r.id, paidDate: r.paidDate, eft: r.checkNumber, payer: payerShort(null, r.payerName), claims: [], billedCents: 0, paidCents: 0 }).get(r.id)!;
    row.claims.push({ personName: `${claim.first} ${claim.last}`, pcn: rc.patientControlNumber, billedCents: toCents(rc.charged), paidCents: toCents(rc.paid), status: claim.c.status });
    row.billedCents += toCents(rc.charged);
    row.paidCents += toCents(rc.paid);
  }
  const paid = [...byRemit.values()].sort((a, b) => (b.paidDate ?? "").localeCompare(a.paidDate ?? ""));

  // ---------- Pipeline ----------
  const ready = queue.filter((q) => q.ready), held = queue.filter((q) => q.attention && !q.claimId);
  const since = addDays(today, -30);
  const [paid30] = await db.select({ cents: sql<string>`coalesce(sum(${remittanceClaims.paid}), 0)::text` }).from(remittanceClaims).innerJoin(remittances, eq(remittanceClaims.remittanceId, remittances.id))
    .where(and(eq(remittanceClaims.organizationId, orgId), gte(sql`coalesce(${remittances.paidDate}, ${remittances.createdAt}::date)`, since), lte(sql`coalesce(${remittances.paidDate}, ${remittances.createdAt}::date)`, today)));
  const latest = [...sent].sort((a, b) => b.sentAt.localeCompare(a.sentAt))[0];
  const pipeline: Pipeline = {
    readyCents: ready.reduce((n, q) => n + q.amountCents, 0), readyCount: ready.length,
    heldCents: held.reduce((n, q) => n + q.amountCents, 0), heldCount: held.length,
    inflightCents: sent.reduce((n, s) => n + s.totalCents, 0), latestBatch: latest?.batchTag ?? null, awaiting277: sent.filter((s) => s.awaiting277).length,
    paid30Cents: toCents(paid30?.cents ?? "0"), deniedCount: denials.filter((d) => d.status.tone === "danger").length,
  };
  const open = queue.filter((q) => !q.excluded && !q.claimId);
  const shield: ShieldSummary = { clean: 0, flagged: 0, blocked: 0, byRule: {} };
  for (const q of open) {
    if (!q.shieldRules.length) shield.clean++; else shield.flagged++;
    if (q.attention) shield.blocked++;
    for (const id of q.shieldRules) shield.byRule[id] = (shield.byRule[id] ?? 0) + 1;
  }
  return { queue, sent, denials, paid, pipeline, shield };
}


/**
 * The live records a denial is compared against: each denied client's agreements with the units still
 * free on them, and the current NPI/UMPI of the caregiver on each denied line. A fixed number of reads.
 */
async function liveRecordsForDenials(
  db: Db, orgId: string,
  claimRows: { c: { id: string; status: string; personId: string } }[],
  lineRows: { claimId: string; visitId: string }[],
): Promise<{ agreements: Map<string, LiveAgreement[]>; staff: Map<string, { npi: string | null; umpi: string | null }> }> {
  const open = claimRows.filter((r) => ["denied", "rejected", "paid"].includes(r.c.status));
  const personIds = [...new Set(open.map((r) => r.c.personId))];
  const openIds = new Set(open.map((r) => r.c.id));
  const visitIds = [...new Set(lineRows.filter((l) => openIds.has(l.claimId)).map((l) => l.visitId))];
  const agreements = new Map<string, LiveAgreement[]>();
  const staffByVisit = new Map<string, { npi: string | null; umpi: string | null }>();
  if (!personIds.length) return { agreements, staff: staffByVisit };
  const [ags, staffRows] = await Promise.all([
    db.select({ id: serviceAgreements.id, personId: serviceAgreements.personId, agreementNumber: serviceAgreements.agreementNumber, serviceCode: serviceAgreements.serviceCode, modifiers: serviceAgreements.modifiers,
      startDate: serviceAgreements.startDate, endDate: serviceAgreements.endDate, status: serviceAgreements.status, archivedAt: serviceAgreements.archivedAt, authorized: serviceAgreements.authorizedUnits, prior: serviceAgreements.priorUnitsUsed })
      .from(serviceAgreements).where(and(eq(serviceAgreements.organizationId, orgId), inArray(serviceAgreements.personId, personIds))),
    visitIds.length
      ? db.select({ visitId: visits.id, npi: staff.npi, umpi: staff.umpi }).from(visits).innerJoin(staff, eq(visits.staffId, staff.id)).where(and(eq(visits.organizationId, orgId), inArray(visits.id, visitIds)))
      : Promise.resolve([] as { visitId: string; npi: string | null; umpi: string | null }[]),
  ]);
  const used = ags.length
    ? await db.select({ agreementId: authorizationUnits.serviceAgreementId, units: sql<number>`coalesce(sum(${authorizationUnits.units}), 0)::int` }).from(authorizationUnits)
      .where(and(eq(authorizationUnits.organizationId, orgId), inArray(authorizationUnits.serviceAgreementId, ags.map((a) => a.id)), ne(authorizationUnits.state, "released")))
      .groupBy(authorizationUnits.serviceAgreementId)
    : [];
  for (const a of ags) {
    const inUse = Number(used.find((u) => u.agreementId === a.id)?.units ?? 0);
    const list = agreements.get(a.personId) ?? [];
    list.push({ id: a.id, agreementNumber: a.agreementNumber, serviceCode: a.serviceCode, modifiers: a.modifiers, startDate: a.startDate, endDate: a.endDate, status: a.status, archived: !!a.archivedAt, remainingUnits: a.authorized - (a.prior ?? 0) - inUse });
    agreements.set(a.personId, list);
  }
  for (const s of staffRows) staffByVisit.set(s.visitId, { npi: s.npi, umpi: s.umpi });
  return { agreements, staff: staffByVisit };
}
