import "./compliance.css";
import { withTenantRead } from "@/db";
import { Crumbs, PageTopBar } from "@/components/page-top-bar";
import { listAllCredentials, listAllStaffDocuments, listDocumentTypes, listLiveClientDocumentsByPerson, listPeople, listStaff, userIdsForStaff } from "@/db/queries";
import { listAdminTasks, similarityTaskDetail, type AdminTask } from "@/db/task-queries";
import { requireAbility } from "@/lib/auth";
import { buildDocumentChecklist } from "@/lib/client-documents";
import { clientCell, cprCell, docsFraction, fileFraction, hubCounts, personnelCell, STAFF_COLUMNS, type HubFilter } from "@/lib/compliance-hub";
import { isoDay } from "@/lib/format";
import { serviceShort } from "@/lib/note-fields";
import { HIT_PCT, overlapRanges, RULE_HITS, WINDOW } from "@/lib/note-similarity";
import { buildPersonnelFile } from "@/lib/personnel-file";
import { ComplianceHub, type FlagDetail, type FlagRow, type View } from "./hub";

export const metadata = { title: "Compliance" };

const tz = "America/Chicago";
const shortDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: tz });
const wdDay = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: tz });
const at = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
const monthYear = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const longDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "2-digit", year: "numeric", timeZone: "UTC" });
const RULE = `Rule: ${RULE_HITS} of ${WINDOW} ≥ ${HIT_PCT}%`;

function stamp(t: AdminTask) {
  const created = `Auto-created ${wdDay.format(t.createdAt)} at ${at.format(t.createdAt)}`;
  const updated = t.updatedAt.getTime() - t.createdAt.getTime() > 60_000 && t.status === "open" ? `, updated ${shortDay.format(t.updatedAt)}` : "";
  return `${created}${updated}, ${RULE}`;
}

const VIEWS: View[] = ["staff", "clients", "notes", "export"];
const FILTERS: HubFilter[] = ["all", "late", "undocumented", "due30"];

/**
 * Compliance (Dec 14, 2026, Option 3): one audit matrix over the licensor's 13-item personnel files,
 * every active client's required 245D documents, and the note audit flags that used to live under
 * Admin tasks. Every rule comes from `buildPersonnelFile`, `buildDocumentChecklist` and the audit
 * protection tasks; this page only lays them side by side. Nothing here writes: each fix opens the
 * audited form where the item is actually recorded.
 */
export default async function CompliancePage({ searchParams }: { searchParams: Promise<{ view?: string; filter?: string; q?: string; tab?: string; task?: string }> }) {
  const user = await requireAbility("review");
  const sp = await searchParams;
  const today = isoDay(0);
  // One scoped transaction for the matrix (Dec 16, 2026); the logins come in the same round.
  const [staffRows, creds, staffDocs, peopleRows, types, clientDocs, tasks, logins] = await withTenantRead(user.organizationId, async () => {
    const all = await Promise.all([listStaff(true), listAllCredentials(), listAllStaffDocuments(), listPeople(), listDocumentTypes(), listLiveClientDocumentsByPerson(), listAdminTasks()] as const);
    return [...all, await userIdsForStaff(all[0].map((s) => s.id))] as const;
  });

  const staff = staffRows.map((s) => {
    const rows = creds.get(s.id) ?? [];
    const docs = staffDocs.get(s.id) ?? [];
    const items = buildPersonnelFile(s.hireDate, rows, docs, today);
    const byKey = new Map(items.map((i) => [i.key, i]));
    const cells = STAFF_COLUMNS.map((c) => (c.key === "cpr" ? cprCell(rows, docs, today) : personnelCell(byKey.get(c.key)!, today)));
    const verified = items.flatMap((i) => i.records.map((r) => r.completedOn)).sort().at(-1) ?? null;
    return {
      id: s.id, name: `${s.lastName}, ${s.firstName}`, fullName: `${s.firstName} ${s.lastName}`, title: s.title ?? "",
      hired: s.hireDate ? monthYear.format(new Date(`${s.hireDate}T12:00:00Z`)) : "",
      verified: verified ? longDay.format(new Date(`${verified}T12:00:00Z`)) : null,
      fraction: fileFraction(items), cells,
      file: items.filter((i) => i.required).map((i) => personnelCell(i, today)),
      items,
    };
  });

  const required = types.filter((t) => t.active && t.required).sort((a, b) => a.sortOrder - b.sortOrder);
  const clients = peopleRows.filter((p) => p.status === "active").map((p) => {
    const checklist = buildDocumentChecklist(clientDocs.get(p.id) ?? [], types, today);
    return {
      id: p.id, name: `${p.firstName} ${p.lastName}`, pmi: p.pmi, waiver: p.waiverProgram, county: p.county,
      fraction: docsFraction(checklist), cells: checklist.map((i) => clientCell(i, today)), checklist,
    };
  });

  const open = tasks.filter((t) => t.status === "open");
  // Each caregiver's open note audit flags, for the resolution shelf, and their login for "Ask for the PDF".
  const flagsByStaff = new Map<string, { id: string; kind: string }[]>();
  for (const t of open) if (t.staffId) flagsByStaff.set(t.staffId, [...(flagsByStaff.get(t.staffId) ?? []), { id: t.id, kind: t.kind }]);
  const resolved = tasks.filter((t) => t.status === "resolved");
  const counts = hubCounts(staff, clients, open.length);

  const tab = sp.tab === "resolved" ? "resolved" : "open";
  const list = tab === "open" ? open : resolved;
  const current = list.find((t) => t.id === sp.task) ?? list[0] ?? null;
  const raw = current?.kind === "note_similarity" ? await similarityTaskDetail(current) : null;
  const dmUser = raw?.staff ? (await userIdsForStaff([raw.staff.id])).get(raw.staff.id) : undefined;

  let detail: FlagDetail | null = null;
  if (current && raw?.staff) {
    const { staff: s, person, flaggedRow, window, flagged, baseline } = raw;
    const hits = window.filter((w) => (w.pct ?? 0) >= HIT_PCT);
    const flaggedDay = flaggedRow ? shortDay.format(flaggedRow.clockInAt) : "";
    detail = {
      taskId: current.id, resolved: current.status === "resolved", note: current.resolutionNote ?? "",
      staffId: s.id, name: `${s.firstName} ${s.lastName}`,
      client: person ? `${person.firstName} ${person.lastName}` : "Unknown",
      service: flaggedRow ? serviceShort(flaggedRow.serviceCode, flaggedRow.modifiers) : "",
      hits: hits.length,
      hitLine: hits.length ? `Audit protection threshold crossed on ${hits.slice().reverse().map((h) => `${shortDay.format(h.clockInAt)} (${h.pct}% overlap)`).join(" and ").replace(/ and (?=.* and )/g, ", ")}.` : "No note in the current window is at the threshold any more.",
      window: window.map((w) => ({ id: w.id, day: shortDay.format(w.clockInAt), pct: w.pct })),
      baseline: baseline?.text ? { day: shortDay.format(baseline.clockInAt), text: baseline.text, ranges: flagged?.text ? overlapRanges(baseline.text, flagged.text) : [] } : null,
      flagged: flagged?.text ? { day: flaggedDay, pct: flaggedRow?.pct ?? 0, text: flagged.text, ranges: baseline?.text ? overlapRanges(flagged.text, baseline.text) : [] } : null,
      messageHref: dmUser ? `/messages?dm=${dmUser}` : null,
      returnLabel: flaggedRow && !flaggedRow.lockedAt ? (flaggedRow.returnedAt ? `${flaggedDay} note returned` : `Return ${flaggedDay} note for edit`) : null,
      returned: Boolean(flaggedRow?.returnedAt),
    };
  }

  const toRow = (t: AdminTask): FlagRow => ({
    id: t.id, title: t.title, summary: t.summary, status: t.status === "resolved" ? "resolved" : "open",
    severity: t.severity === "blocker" ? "blocker" : "needs_review", stamp: stamp(t), resolvedOn: t.resolvedAt ? shortDay.format(t.resolvedAt) : "",
  });

  const view = VIEWS.includes(sp.view as View) ? (sp.view as View) : "staff";
  const filter = FILTERS.includes(sp.filter as HubFilter) ? (sp.filter as HubFilter) : "all";

  return (
    <>
    <PageTopBar><Crumbs items={[{ label: "Compliance" }]} /></PageTopBar>
    <div className="-mx-4 -mb-24 flex-1 border-t border-[var(--cp-line)] bg-[var(--cp-canvas)] px-4 pt-6 pb-24 md:-mx-8 md:px-8">
      <ComplianceHub
        initialView={view}
        initialFilter={filter}
        initialQuery={(sp.q ?? "").slice(0, 80)}
        counts={counts}
        staffColumns={STAFF_COLUMNS}
        clientColumns={required.map((t) => ({ key: t.id, label: t.label }))}
        staff={staff.map((r) => ({
          id: r.id, name: r.name, fullName: r.fullName, title: r.title, hired: r.hired, verified: r.verified, fraction: r.fraction, cells: r.cells, file: r.file,
          flags: flagsByStaff.get(r.id) ?? [], dmHref: logins.get(r.id) ? `/messages?dm=${logins.get(r.id)}` : null,
        }))}
        clients={clients.map((r) => ({ id: r.id, name: r.name, pmi: r.pmi, waiver: r.waiver, county: r.county, fraction: r.fraction, cells: r.cells }))}
        flags={{ tab, open: open.map(toRow), resolved: resolved.map(toRow), currentId: current?.id ?? null, detail, missingStaff: Boolean(current && !raw?.staff) }}
      />
    </div>
    </>
  );
}
