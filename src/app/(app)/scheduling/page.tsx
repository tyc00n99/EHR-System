import { listAllAvailability } from "@/db/profile-queries";
import { getOrganization, listAgreementsWithUsage, listAllStaffAvailability, listPeople, listShifts, listStaff, getShift } from "@/db/queries";
import { cookies } from "next/headers";
import { requireUser } from "@/lib/auth";
import { fmtDayTime, fromLocalInput } from "@/lib/format";
import { codeWithModifiers, serviceShort } from "@/lib/note-fields";
import { scheduleColors } from "@/lib/schedule-colors";
import { chicagoDate } from "@/lib/pay-period";
import type { ActionGroup } from "./action-items";
import { MonthGrid } from "./month-grid";
import { ScheduleGrid, type GridDay, type GridEvent, type GridRow } from "./schedule-grid";
import { ScheduleToolbar, type ToolbarState } from "./schedule-toolbar";
import { ShiftSheet } from "./shift-sheet";
import { ShiftComposer } from "./shift-composer";

export const metadata = { title: "Schedule" };

/** Calendar arithmetic on yyyy-mm-dd, in Chicago, without pulling a date library in. */
const addDays = (iso: string, n: number) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekStart = (iso: string) => addDays(iso, -new Date(iso + "T12:00:00Z").getUTCDay());
const monthStart = (iso: string) => iso.slice(0, 8) + "01";
const dayOfWeek = (iso: string) => new Date(iso + "T12:00:00Z").getUTCDay();
const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...o, timeZone: "UTC" }).format(new Date(iso + "T12:00:00Z"));
const shortTime = (d: Date) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }).format(d).replace(":00", "").replace(" AM", "a").replace(" PM", "p");
/** "8a–12p", "1:30–3p": the first meridiem goes when both ends share it. */
const timeRange = (a: Date, b: Date) => { const x = shortTime(a), y = shortTime(b); return x.slice(-1) === y.slice(-1) ? `${x.slice(0, -1)}–${y}` : `${x}–${y}`; };

export default async function SchedulingPage({ searchParams }: PageProps<"/scheduling">) {
  const user = await requireUser();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");

  const today = chicagoDate(new Date());
  const mode = one("mode") === "team" ? "team" : "clients";
  const saved = (await cookies()).get("ehr.schedule.view")?.value ?? "";
  const wanted = one("view") || saved;
  const view = wanted === "daily" ? "daily" : wanted === "monthly" ? "monthly" : "weekly";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(one("date")) ? one("date") : today;
  const dept = one("dept");
  const qRaw = one("q").trim();
  const q = qRaw.toLowerCase();
  const codeF = one("code");
  const statusF = one("status");
  const staffF = one("staff");

  // The window the whole screen works from: one day, a Sunday week, or a whole month.
  const from = view === "daily" ? date : view === "weekly" ? weekStart(date) : monthStart(date);
  const to = view === "daily" ? date : view === "weekly" ? addDays(from, 6) : addDays(addDays(from, 32).slice(0, 8) + "01", -1);
  const step = view === "daily" ? 1 : view === "weekly" ? 7 : 30;

  const [rows, people, staffRows, agreements, availability, staffAvail, org, openShift] = await Promise.all([
    listShifts(fromLocalInput(`${from}T00:00`), fromLocalInput(`${addDays(to, 1)}T00:00`), !user.abilities.includes("schedule") ? { staffId: user.staffId ?? undefined } : {}),
    listPeople(),
    listStaff(true),
    listAgreementsWithUsage(),
    listAllAvailability(),
    listAllStaffAvailability(),
    getOrganization(),
    one("shift") ? getShift(one("shift")) : null,
  ]);

  const manage = user.abilities.includes("schedule");

  // Days along the top. Monthly hands its own grid the same range.
  const span = view === "daily" ? 1 : view === "weekly" ? 7 : 0;
  const shown = org?.scheduleDays?.length ? org.scheduleDays : [0, 1, 2, 3, 4, 5, 6];
  const days: GridDay[] = Array.from({ length: span }, (_, i) => {
    const d = addDays(from, i);
    // The reference writes the weekday first — "Sun 6", not "6 Sun".
    return { date: d, label: `${fmt(d, { weekday: "short" })} ${Number(d.slice(8))}`, today: d === today };
  }).filter((d) => view === "daily" || shown.includes(dayOfWeek(d.date)));

  const visible = rows.filter((r) =>
    (!codeF || r.serviceCode === codeF) && (!statusF || r.shift.status === statusF) && (!staffF || r.shift.staffId === staffF),
  );
  const colors = scheduleColors(agreements.filter((a) => a.agreement.status === "active").map((a) => ({ key: codeWithModifiers(a.agreement.serviceCode, a.agreement.modifiers), label: serviceShort(a.agreement.serviceCode, a.agreement.modifiers, { ratio: true }) })));
  const events: GridEvent[] = visible.map((r) => ({
    id: r.shift.id,
    date: chicagoDate(r.shift.startAt),
    rowId: mode === "team" ? r.shift.staffId : r.shift.personId,
    time: timeRange(r.shift.startAt, r.shift.endAt),
    title: mode === "team" ? `${r.personFirst} ${r.personLast}` : `${r.staffFirst} ${r.staffLast}`,
    service: serviceShort(r.serviceCode, r.modifiers),
    // Colour by code and modifiers, so S5135 UC and S5135 UA read as two services, as in Schedule settings.
    code: codeWithModifiers(r.serviceCode, r.modifiers),
    color: colors.get(codeWithModifiers(r.serviceCode, r.modifiers)),
    status: r.shift.status,
    visitId: r.visitId,
  }));

  // Days a client has no availability window at all, drawn as the reference's grey "Unavailable".
  const covered = new Map<string, Set<number>>();
  for (const a of availability) {
    if (!covered.has(a.personId)) covered.set(a.personId, new Set());
    covered.get(a.personId)!.add(a.weekday);
  }
  for (const a of staffAvail) {
    if (!covered.has(a.staffId)) covered.set(a.staffId, new Set());
    covered.get(a.staffId)!.add(a.weekday);
  }
  // Keyed by person or staff id: both sides of the visit keep a week, and the grid asks by row.
  const offDays = (rowId: string) => {
    const set = covered.get(rowId);
    if (!set) return [];
    return days.filter((d) => !set.has(dayOfWeek(d.date))).map((d) => d.date);
  };

  const activeServices = new Map<string, Set<string>>();
  for (const a of agreements) if (a.agreement.status === "active") {
    if (!activeServices.has(a.agreement.personId)) activeServices.set(a.agreement.personId, new Set());
    activeServices.get(a.agreement.personId)!.add(a.agreement.serviceCode + a.agreement.modifiers.join(""));
  }
  const matches = (name: string) => !q || name.toLowerCase().includes(q);
  const gridRows: GridRow[] = mode === "team"
    ? staffRows
        .filter((s) => matches(`${s.firstName} ${s.lastName}`))
        .map((s) => ({ id: s.id, name: `${s.firstName} ${s.lastName}`, meta: s.title ?? undefined, href: `/staff/${s.id}`, unavailable: offDays(s.id) }))
    : people
        .filter((p) => p.status !== "discharged")
        .filter((p) => matches(`${p.firstName} ${p.lastName}`))
        .map((p) => {
          const n = activeServices.get(p.id)?.size ?? 0;
          return { id: p.id, name: `${p.firstName} ${p.lastName}`, meta: `${p.waiverProgram}, ${n} service${n === 1 ? "" : "s"}`, href: `/clients/${p.id}`, unavailable: offDays(p.id) };
        });

  // Action items. Four fixed categories, as in the reference, filled from what we actually hold.
  const cancelled = rows.filter((r) => r.shift.status === "cancelled");
  const notEligible = rows.filter((r) => r.shift.status === "scheduled" && !staffRows.some((s) => s.id === r.shift.staffId));
  const agreementById = new Map(agreements.map((a) => [a.agreement.id, a]));
  const authTrouble = rows.filter((r) => {
    const a = agreementById.get(r.shift.serviceAgreementId);
    if (!a) return true;
    const d = chicagoDate(r.shift.startAt);
    return a.agreement.status !== "active" || d < a.agreement.startDate || d > a.agreement.endDate;
  });
  const heavy = agreements.filter((a) => a.agreement.status === "active" && a.agreement.authorizedUnits > 0 && a.unitsUsed / a.agreement.authorizedUnits >= 0.75);

  const groups: ActionGroup[] = [
    {
      key: "cancellations",
      label: "Cancellations",
      empty: "There are no cancellations in the current timeframe and filters",
      items: cancelled.map((r) => ({ id: r.shift.id, title: `${r.personFirst} ${r.personLast}`, detail: `${fmtDayTime(r.shift.startAt)}, ${r.staffFirst} ${r.staffLast}`, href: `/scheduling?shift=${r.shift.id}` })),
    },
    {
      key: "unassigned",
      label: "Unassigned",
      empty: "There are no unassigned events in the current timeframe and filters",
      items: notEligible.map((r) => ({ id: r.shift.id, title: `${r.personFirst} ${r.personLast}`, detail: `${fmtDayTime(r.shift.startAt)}, the caregiver is no longer active`, href: `/scheduling?shift=${r.shift.id}` })),
    },
    {
      key: "authIssues",
      label: "Authorization issues",
      empty: "There are no authorization issues in the current timeframe and filters",
      items: authTrouble.map((r) => ({ id: r.shift.id, title: `${r.personFirst} ${r.personLast}`, detail: `${fmtDayTime(r.shift.startAt)}, outside the authorization dates`, href: `/clients/${r.shift.personId}?tab=overview` })),
    },
    {
      key: "authUtilisation",
      label: "Authorization utilization",
      empty: "There are no authorizations near their limit in the current timeframe and filters",
      items: heavy.map((a) => ({ id: a.agreement.id, title: `${a.personFirst} ${a.personLast}`, detail: `${Math.round((a.unitsUsed / a.agreement.authorizedUnits) * 100)}% of ${a.agreement.serviceCode} units used`, href: `/clients/${a.agreement.personId}?tab=overview` })),
    },
  ];

  const href = (patch: Record<string, string>) => {
    const p = new URLSearchParams({ mode, view, date, dept, q, code: codeF, status: statusF, staff: staffF, ...patch });
    for (const [k, v] of [...p.entries()]) if (!v) p.delete(k);
    return `/scheduling?${p}`;
  };
  const rangeLabel = view === "daily"
    ? fmt(from, { weekday: "short", month: "short", day: "numeric" })
    : view === "monthly"
      ? fmt(from, { month: "long", year: "numeric" })
      : `${fmt(from, { month: "short", day: "numeric" })} – ${fmt(to, { month: "short", day: "numeric" })}`;

  const state: ToolbarState = {
    mode, view, date,
    rangeLabel, from, to,
    prev: href({ date: addDays(from, -step) }),
    next: href({ date: addDays(from, step) }),
    today: href({ date: today }),
    dept, q: qRaw, code: codeF, status: statusF, staff: staffF,
  };
  const seen = new Set<string>();
  const services = rows
    .map((r) => ({ code: r.serviceCode, label: serviceShort(r.serviceCode, r.modifiers) }))
    .filter((x) => !seen.has(x.code) && seen.add(x.code))
    .sort((a, b) => a.label.localeCompare(b.label));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {openShift && (
        <ShiftSheet
          shift={{
            id: openShift.shift.id, status: openShift.shift.status,
            start: openShift.shift.startAt.toISOString(), end: openShift.shift.endAt.toISOString(),
            note: openShift.shift.note, seriesId: openShift.shift.seriesId,
            client: `${openShift.person.firstName} ${openShift.person.lastName}`, personId: openShift.person.id,
            staff: `${openShift.staff.firstName} ${openShift.staff.lastName}`, staffId: openShift.staff.id,
            service: serviceShort(openShift.agreement.serviceCode, openShift.agreement.modifiers, { ratio: true }),
            agreementNumber: openShift.agreement.agreementNumber, visitId: openShift.visit?.id ?? null,
          }}
          office={manage}
        />
      )}

      <ScheduleToolbar state={state} services={services} canManage={manage} groups={groups} periodLabel={rangeLabel} />

      <div className="flex min-h-0 flex-1">
        {view === "monthly" ? (
          <MonthGrid from={from} today={today} events={events} baseHref={href({})} />
        ) : (
          <ScheduleGrid
            rows={gridRows}
            days={days}
            events={events}
            emptyLabel={mode === "team" ? "No caregivers match these filters." : "No clients match these filters."}
            canCreate={manage}
          />
        )}
        {manage && one("compose") === "1" && (
          <ShiftComposer
            key={`${one("row")}|${date}`}
            clients={people.filter((p) => p.status !== "discharged").map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}`, meta: p.waiverProgram ?? "" }))}
            staff={staffRows.filter((s) => s.active).map((s) => ({ id: s.id, name: `${s.firstName} ${s.lastName}`, title: s.title }))}
            agreements={agreements.filter((a) => a.agreement.status === "active").map((a) => ({ id: a.agreement.id, personId: a.agreement.personId, label: serviceShort(a.agreement.serviceCode, a.agreement.modifiers), short: a.agreement.serviceCode }))}
            defaultDate={date}
            defaultPerson={mode === "clients" ? one("row") : ""}
            defaultStaff={mode === "team" ? one("row") : ""}
            today={today}
          />
        )}
      </div>
    </div>
  );
}
