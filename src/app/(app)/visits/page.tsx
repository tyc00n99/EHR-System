import { LinkButton } from "@/components/kit";
import { NotesReader, type ReaderRow } from "./notes-reader";
import { MySessions } from "./my-sessions";
import { VisitSheet } from "./record/visit-sheet";
import { getPerson } from "@/db/queries";
import { can, requireUser } from "@/lib/auth";
import { fullName, nowMs } from "@/lib/format";
import { serviceShort } from "@/lib/note-fields";
import { currentPayPeriod, payPeriodContaining, shiftPayPeriod } from "@/lib/pay-period";
import { buildVisitTable } from "@/lib/visit-table";

export const metadata = { title: "Notes" };

const chicago = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...o, timeZone: "America/Chicago" }).format(new Date(iso));
const t = (iso: string) => chicago(iso, { hour: "numeric", minute: "2-digit" }).replace(" AM", "a").replace(" PM", "p");
const isoChicago = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(d);

/**
 * Notes, the office audit reader (Dec 9, 2026). Caregivers without `edit_visits` get My sessions
 * instead: totals and only the notes that still need them, never a browsable archive.
 */
export default async function VisitsPage({ searchParams }: PageProps<"/visits">) {
  const user = await requireUser();
  const sp = await searchParams;
  if (!user.abilities.includes("edit_visits") && user.staffId) {
    return <MySessions staffId={user.staffId} openVisit={typeof sp.visit === "string" ? sp.visit : null} />;
  }
  const personId = typeof sp.person === "string" ? sp.person : undefined;
  const person = personId ? await getPerson(personId) : null;
  const vt = await buildVisitTable({ sp, personId, staffId: user.abilities.includes("edit_visits") ? undefined : (user.staffId ?? undefined) });
  const openVisit = typeof sp.visit === "string" ? sp.visit : null;

  // Newest first, grouped by the pay period each note falls in.
  const sorted = [...vt.rows].sort((a, b) => b.clockInIso.localeCompare(a.clockInIso));
  const cur = currentPayPeriod(vt.rules);
  const rows: ReaderRow[] = sorted.map((r) => {
    const p = payPeriodContaining(new Date(r.clockInIso), vt.rules);
    const end = r.minutes != null ? new Date(new Date(r.clockInIso).getTime() + r.minutes * 60_000).toISOString() : null;
    return {
      id: r.id, client: r.client, personId: r.personId,
      when: `${chicago(r.clockInIso, { weekday: "short", month: "short", day: "numeric" }).replace(",", "")}, ${t(r.clockInIso)}${end ? `–${t(end)}` : ""}`,
      dateLabel: chicago(r.clockInIso, { weekday: "short", month: "short", day: "numeric", year: "numeric" }).replace(/^(\w+),/, "$1"),
      service: serviceShort(r.serviceCode, r.serviceKey.split(" ").slice(1)),
      staff: r.staff, minutes: r.minutes, units: r.units,
      standing: r.returned ? "returned" : r.status === "void" ? "void" : r.status === "in_progress" ? "in_progress" : r.signed ? "signed" : "unsigned",
      evv: r.evv,
      period: p.startDate === cur.startDate ? `Current pay period, ${p.label}` : p.label,
    };
  });

  const last = shiftPayPeriod(cur, -1, vt.rules);
  const today = isoChicago(new Date());
  const ago = isoChicago(new Date(nowMs() - 29 * 86_400_000));
  const presets = [
    { label: "Current pay period", hint: cur.label, param: `period=${cur.startDate}` },
    { label: "Previous pay period", hint: last.label, param: `period=${last.startDate}` },
    { label: "Last 30 days", hint: "", param: `from=${ago}&to=${today}` },
  ];

  const single = (xs: string[]) => (xs.length === 1 ? xs[0] : "");
  const service = single(vt.filters.service), staffId = single(vt.filters.staff);
  const exportQ = new URLSearchParams(vt.range.param);
  if (service) exportQ.set("service", service);
  if (staffId) exportQ.set("staff", staffId);
  if (vt.filters.state) exportQ.set("state", vt.filters.state);
  if (personId) exportQ.set("person", personId);
  const completed = vt.rows.filter((r) => r.status === "completed");

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:-mb-24">
      {openVisit && <VisitSheet id={openVisit} />}
      <header className="mb-4 flex flex-wrap items-center gap-2.5">
        <h1 className="mr-auto text-[28px] leading-none">{person ? `Notes for ${fullName(person)}` : "Notes"}</h1>
        {can(user, "review") && <a href={`/reports/visits.pdf?${exportQ}`} className="inline-flex h-10 items-center rounded-lg bg-[#f8fafc] px-4 text-[14.5px] font-medium text-text-strong hover:bg-hover">Export filtered PDF</a>}
        {can(user, "edit_visits") && (user.role === "admin" || user.role === "supervisor") && <LinkButton href="/visits/new" variant="primary" className="h-10">+ Manual note</LinkButton>}
      </header>
      <NotesReader
        rows={rows}
        filters={{ service, staff: staffId, state: vt.filters.state, rangeParam: vt.range.param, rangeLabel: vt.range.label, from: vt.range.from, to: vt.range.to }}
        counts={vt.scopeCounts}
        services={vt.options.services.map((o) => ({ value: o.value, label: serviceShort(o.value.split(" ")[0], o.value.split(" ").slice(1), { ratio: true }) }))}
        staff={vt.options.staff.map((o) => ({ value: o.value, label: o.label }))}
        presets={presets}
        totals={{ notes: vt.rows.length, minutes: completed.reduce((n, r) => n + (r.minutes ?? 0), 0), units: completed.reduce((n, r) => n + r.units, 0) }}
        canReturn={can(user, "edit_visits")}
      />
    </div>
  );
}
