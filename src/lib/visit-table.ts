import "server-only";
import { listVisits } from "@/db/queries";
import type { VisitFilters, VisitRow } from "@/app/(app)/visits/visits-table";
import type { PillOption } from "@/components/filter-pill";
import { fmtDate, fmtDateTime } from "./format";
import { serviceTypeLabel } from "./hcpcs";
import { chicagoDate } from "./pay-period";
import { readNotesFilters } from "./notes-filter";
import { currentPayPeriod, shiftPayPeriod } from "./pay-period";
import { getPayRules } from "@/db/pay-queries";
import { minutesBetween } from "./units";
import { clampVisitRange, rangeParamFor, resolveVisitRange, type VisitRange } from "./visit-range";

const fmtTime = (d: Date) => new Intl.DateTimeFormat("en-US", { timeStyle: "short", timeZone: "America/Chicago" }).format(d);
const serviceKey = (v: { serviceCode: string; modifiers: string[] }) => `${v.serviceCode}${v.modifiers.length ? " " + v.modifiers.join(" ") : ""}`;
type Params = Record<string, string | string[] | undefined>;

/**
 * Everything the notes table needs, for any scope: the whole agency, one client, or one caregiver.
 * The range comes from the URL (pay period by default, or `defaultParam` for pages that prefer
 * another window); client, caregiver, service and status filters narrow the rows in that range;
 * the pill options carry counts from the whole range so a filter never hides its own choices.
 */
/** What the client Sessions tab's inspection sheet reads for one note, beyond the table row. */
export interface VisitDetail {
  staffTitle: string | null; note: string | null; submittedIso: string | null; clockInIso: string; clockOutIso: string | null;
  inPoint: { lat: number; lng: number; accuracy: number | null } | null; outPoint: { lat: number; lng: number; accuracy: number | null } | null;
  clientSignedIso: string | null; unsignedReason: string | null; returnReason: string | null; locked: boolean;
}

export async function buildVisitTable({ sp, personId, staffId, defaultParam, detail, limit = 1000 }: { sp: Params; personId?: string; staffId?: string; defaultParam?: string; detail?: boolean; limit?: number }) {
  const hasRange = ["period", "week", "month", "from"].some((k) => typeof sp[k] === "string");
  const rules = await getPayRules();
  const today = chicagoDate(new Date());
  // Notes never reach past today (Dec 17, 2026): a hand-edited `to` in the future is cut back here.
  const range: VisitRange = clampVisitRange(resolveVisitRange(hasRange || !defaultParam ? sp : Object.fromEntries(new URLSearchParams(defaultParam)), rules, today), rules, today);
  const nf = readNotesFilters(sp);
  const fClient = personId ? [] : nf.clients, fStaff = staffId ? [] : nf.caregivers, fService = nf.services;
  // One status for callers that still read `filters.state`; the flags below are what filter.
  const state = nf.attention ? "attention" : nf.unsigned ? "unsigned" : nf.state;
  const inRange = await listVisits({ personId, staffId, from: range.start, to: range.end, limit });
  type Row = (typeof inRange)[number];
  // A note needs attention when it carries an orange or red flag: unsigned, returned, entered by
  // hand, rejected by the aggregator, or missing its clock-out GPS (Dec 10, 2026, exception-first Notes).
  const needsAttention = (v: Row["visit"]) => v.status !== "void" && (Boolean(v.returnedAt) || v.manualEntry || v.evvStatus === "rejected" || (v.status === "completed" && (!v.clientSignedAt || v.clockOutLat == null)));
  const matchesState = (v: Row["visit"]) =>
    (!nf.attention || needsAttention(v)) && (!nf.unsigned || (v.status === "completed" && !v.clientSignedAt)) &&
    (nf.state === "returned" ? Boolean(v.returnedAt) : nf.state === "manual" ? v.manualEntry : nf.state === "open" ? v.status === "in_progress" : true);
  const passes = (v: Row["visit"], skip?: "client" | "staff" | "service") =>
    (skip === "client" || !fClient.length || fClient.includes(v.personId)) && (skip === "staff" || !fStaff.length || fStaff.includes(v.staffId)) && (skip === "service" || !fService.length || fService.includes(serviceKey(v))) && matchesState(v);
  const all = inRange.filter(({ visit: v }) => passes(v));
  // Unsigned notes under every filter except Status, so a one-click "Unsigned (N)" can say how many it will show.
  const scoped = inRange.filter(({ visit: v }) => (!fClient.length || fClient.includes(v.personId)) && (!fStaff.length || fStaff.includes(v.staffId)) && (!fService.length || fService.includes(serviceKey(v))));
  const unsignedAny = scoped.filter(({ visit: v }) => v.status === "completed" && !v.clientSignedAt).length;
  // The Notes reader's status segment (Dec 9, 2026): All / Unsigned / Returned, counted in the same scope.
  const scopeCounts = { all: scoped.length, unsigned: unsignedAny, returned: scoped.filter(({ visit: v }) => Boolean(v.returnedAt)).length, attention: scoped.filter(({ visit: v }) => needsAttention(v)).length };

  const count = <K,>(skip: "client" | "staff" | "service", pick: (r: Row) => { k: K; label: string; hint?: string }): PillOption[] => {
    const m = new Map<K, { label: string; hint?: string; n: number }>();
    for (const r of inRange) { if (!passes(r.visit, skip)) continue; const { k, label, hint } = pick(r); const cur = m.get(k); if (cur) cur.n++; else m.set(k, { label, hint, n: 1 }); }
    // A chosen value stays listed even if the other filters leave it at zero, so it can be unticked.
    const chosen = skip === "client" ? fClient : skip === "staff" ? fStaff : fService;
    for (const r of inRange) { const { k, label, hint } = pick(r); if (chosen.includes(String(k)) && !m.has(k)) m.set(k, { label, hint, n: 0 }); }
    return [...m.entries()].map(([k, v]) => ({ value: String(k), label: v.label, hint: v.hint, count: v.n })).sort((x, y) => x.label.localeCompare(y.label));
  };
  const options = {
    clients: personId ? [] : count("client", (r) => ({ k: r.visit.personId, label: `${r.personFirst} ${r.personLast}`, hint: r.visit.pmi ?? undefined })),
    staff: staffId ? [] : count("staff", (r) => ({ k: r.visit.staffId, label: `${r.staffFirst} ${r.staffLast}` })),
    services: count("service", (r) => ({ k: serviceKey(r.visit), label: serviceTypeLabel(r.visit.serviceCode, r.visit.modifiers), hint: serviceKey(r.visit) })),
  };
  const cur = currentPayPeriod(rules), last = shiftPayPeriod(cur, -1, rules);
  const at = (day: string) => ({ ...range, from: day, to: day });
  const lastMonthDay = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 0)).toISOString().slice(0, 10);
  const span = (r: VisitRange) => clampVisitRange(r, rules, today).label;
  // The picker's rail (Sept 21, 2026, "A"): pay periods first, because that is how notes are
  // reviewed and billed; each preset carries its dates as a hint so the rail reads at a glance.
  // No headings and no "billing" windows (user, same day) — six entries, nothing to scan past.
  const presets = [
    { label: "This pay period", short: "Pay period", hint: span(resolveVisitRange({ period: cur.startDate }, rules, today)), param: `period=${cur.startDate}` },
    { label: "Last pay period", short: "Last period", hint: last.label, param: `period=${last.startDate}` },
    { label: "This month", short: "This month", hint: span(resolveVisitRange({ month: today.slice(0, 7) }, rules)), param: rangeParamFor("month", at(today)) },
    { label: "Last month", short: "Last month", hint: span(resolveVisitRange({ month: lastMonthDay.slice(0, 7) }, rules)), param: rangeParamFor("month", at(lastMonthDay)) },
  ];
  const preview = (t: string | null) => { const x = (t ?? "").replace(/\s+/g, " ").trim(); return x.length > 220 ? `${x.slice(0, 220)}…` : x; };
  const rows: VisitRow[] = all.map(({ visit: v, personFirst, personLast, staffFirst, staffLast, editCount }) => ({
    id: v.id, clockIn: fmtDateTime(v.clockInAt), day: fmtDate(v.clockInAt), time: `${fmtTime(v.clockInAt)}${v.clockOutAt ? ` – ${fmtTime(v.clockOutAt)}` : ""}`, clockInIso: v.clockInAt.toISOString(),
    minutes: v.clockOutAt ? minutesBetween(v.clockInAt, v.clockOutAt) : null, client: `${personFirst} ${personLast}`, personId: v.personId, staff: `${staffFirst} ${staffLast}`, staffId: v.staffId,
    serviceLabel: serviceTypeLabel(v.serviceCode, v.modifiers), serviceKey: serviceKey(v), serviceCode: v.serviceCode, units: v.units, status: v.status, manual: v.manualEntry, returned: Boolean(v.returnedAt), edits: editCount, signed: Boolean(v.clientSignedAt), evv: v.evvStatus,
    pmi: v.pmi, clockOutIso: v.clockOutAt?.toISOString() ?? null, preview: preview(v.shiftNote), manualReason: v.manualEntry ? v.manualEntryReason : null, gps: ((v.clockOutAt && v.clockOutLat == null) || v.clockInLat == null) && !v.manualEntry ? "missing" : "ok",
  }));
  const filters: VisitFilters = { client: fClient, staff: fStaff, service: fService, state, rangeParam: range.param, rangeLabel: range.label, from: range.from, to: range.to };
  const completed = all.filter((r) => r.visit.status === "completed");
  const totals = { visits: all.length, units: completed.reduce((n, r) => n + r.visit.units, 0), minutes: completed.reduce((n, r) => n + (r.visit.clockOutAt ? minutesBetween(r.visit.clockInAt, r.visit.clockOutAt) : 0), 0), unsigned: completed.filter((r) => !r.visit.clientSignedAt).length };
  const details: Record<string, VisitDetail> = {};
  if (detail) for (const { visit: v, staffTitle } of all) details[v.id] = {
    staffTitle: staffTitle ?? null, note: v.shiftNote, submittedIso: (v.noteSavedAt ?? v.staffSignedAt)?.toISOString() ?? null, clockInIso: v.clockInAt.toISOString(), clockOutIso: v.clockOutAt?.toISOString() ?? null,
    inPoint: v.clockInLat != null && v.clockInLng != null ? { lat: v.clockInLat, lng: v.clockInLng, accuracy: v.clockInAccuracyM } : null, outPoint: v.clockOutLat != null && v.clockOutLng != null ? { lat: v.clockOutLat, lng: v.clockOutLng, accuracy: v.clockOutAccuracyM } : null,
    clientSignedIso: v.clientSignedAt?.toISOString() ?? null, unsignedReason: v.clientUnsignedReason, returnReason: v.returnedAt ? v.returnReason : null, locked: Boolean(v.lockedAt),
  };
  return { visits: all, q: nf.q, rows, filters, options, presets, range, totals, details, rules, unsignedAny, scopeCounts, single: { staff: fStaff.length === 1 ? fStaff[0] : staffId ?? null, service: fService.length === 1 ? all[0]?.visit.serviceCode ?? null : null } };
}
