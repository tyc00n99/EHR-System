import { cookies } from "next/headers";
import { agreementUnitsLeft, getOrganization, listActiveAssignmentPairs, openShiftOffers, listAgreementsWithUsage, listPeople, listShifts, listStaff, getShift } from "@/db/queries";
import { requireUser } from "@/lib/auth";
import { fromLocalInput } from "@/lib/format";
import { serviceCategory, serviceTypeLabel } from "@/lib/hcpcs";
import { codeWithModifiers, serviceShort } from "@/lib/note-fields";
import { chicagoDate } from "@/lib/pay-period";
import { ScheduleBoard } from "./schedule-board";
import { ScheduleHeader, type HeaderState } from "./schedule-toolbar";
import { ShiftSheet } from "./shift-sheet";
import { ShiftComposer } from "./shift-composer";
import { travelPoints } from "@/lib/travel-points";
import { driveBetween } from "@/lib/travel";
import { initials, LOW_UNITS, type SchedRow, type SchedShift, type Suggestion } from "./schedule-types";

export const metadata = { title: "Schedule" };

/**
 * The schedule (Dec 12, 2026 redesign, Tycoon's Point & Ask references). Two views: Day, a 7 AM to
 * 7 PM swimlane per caregiver or client with weekly hour meters, and Week, seven columns of time
 * with busy bands stacked behind "+N more". Clicking a shift opens Point & Ask beside it. Open
 * shifts (the booked caregiver can no longer work it) stay out of sight until "Open" is chosen.
 */

const addDays = (iso: string, n: number) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dow = (iso: string) => new Date(iso + "T12:00:00Z").getUTCDay();
const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...o, timeZone: "UTC" }).format(new Date(iso + "T12:00:00Z"));
const minutesOfDay = (d: Date) => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  return Number(parts.find((p) => p.type === "hour")?.value ?? 0) * 60 + Number(parts.find((p) => p.type === "minute")?.value ?? 0);
};
const hoursOf = (s: SchedShift) => (s.endMin - s.startMin) / 60;

export default async function SchedulingPage({ searchParams }: PageProps<"/scheduling">) {
  const user = await requireUser();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const manage = user.abilities.includes("schedule");

  const now = new Date();
  const today = chicagoDate(now);
  const saved = (await cookies()).get("ehr.schedule.view")?.value ?? "";
  const view: "daily" | "weekly" = (one("view") || saved) === "weekly" ? "weekly" : "daily";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(one("date")) ? one("date") : today;
  const group: "staff" | "client" = one("group") === "client" ? "client" : "staff";
  const filter: "all" | "open" | "live" = one("filter") === "open" ? "open" : one("filter") === "live" ? "live" : "all";
  const qRaw = one("q").trim();
  const q = qRaw.toLowerCase();

  const org = await getOrganization();
  const weekStartDay = org?.workweekStartDay ?? 0;
  // Week view reads Monday to Sunday, as the reference does; the hour meters follow the payroll workweek.
  const monday = addDays(date, -((dow(date) + 6) % 7));
  const workStart = addDays(date, -((dow(date) - weekStartDay + 7) % 7));
  const shown = org?.scheduleDays?.length ? org.scheduleDays : [0, 1, 2, 3, 4, 5, 6];
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(monday, i)).filter((d) => shown.includes(dow(d)));
  const fetchFrom = workStart < monday ? workStart : monday;
  const fetchTo = addDays(fetchFrom, 14);

  const [rows, people, allStaff, agreements, pairs, openShift] = await Promise.all([
    listShifts(fromLocalInput(`${fetchFrom}T00:00`), fromLocalInput(`${fetchTo}T00:00`), manage ? {} : { staffId: user.staffId ?? "00000000-0000-0000-0000-000000000000" }),
    listPeople(),
    listStaff(false),
    manage && one("compose") === "1" ? listAgreementsWithUsage() : Promise.resolve([]),
    listActiveAssignmentPairs(),
    one("shift") ? getShift(one("shift")) : null,
  ]);

  const [unitsLeft, offers] = await Promise.all([
    agreementUnitsLeft(rows.map((r) => r.shift.serviceAgreementId)),
    manage ? openShiftOffers(rows.filter((r) => r.shift.status === "scheduled").map((r) => r.shift.id)) : Promise.resolve(new Map<string, number>()),
  ]);
  const activeStaff = new Set(allStaff.filter((s) => s.active).map((s) => s.id));
  const pairKey = new Set(pairs.map((p) => `${p.staffId}|${p.personId}`));

  const shifts: SchedShift[] = rows.map((r) => {
    const d = chicagoDate(r.shift.startAt);
    const startMin = minutesOfDay(r.shift.startAt);
    const live = r.shift.status === "in_progress";
    return {
      id: r.shift.id, date: d, startMin, endMin: startMin + Math.round((r.shift.endAt.getTime() - r.shift.startAt.getTime()) / 60000),
      startIso: r.shift.startAt.toISOString(), endIso: r.shift.endAt.toISOString(),
      personId: r.shift.personId, personName: `${r.personFirst} ${r.personLast}`,
      staffId: r.shift.staffId, staffName: `${r.staffFirst} ${r.staffLast}`,
      service: serviceTypeLabel(r.serviceCode, r.modifiers), category: serviceCategory(r.serviceCode, r.modifiers),
      code: codeWithModifiers(r.serviceCode, r.modifiers), agreementId: r.shift.serviceAgreementId,
      status: r.shift.status, visitId: r.visitId, live,
      open: r.shift.status === "scheduled" && (!activeStaff.has(r.shift.staffId) || !pairKey.has(`${r.shift.staffId}|${r.shift.personId}`)),
      seriesId: r.shift.seriesId,
      unitsLeft: (() => { const n = unitsLeft.get(r.shift.serviceAgreementId); return n != null && n < LOW_UNITS && r.shift.status === "scheduled" ? Math.max(0, n) : null; })(),
      offered: offers.get(r.shift.id) ?? null,
      driveIn: null,
    };
  });

  // Drive-time gaps (Dec 12, 2026): on the day shown, any caregiver whose gap between two visits is
  // shorter than the estimated drive gets a "~N min drive" pill in the gap. Points are local estimates.
  if (manage && view === "daily") {
    const todays = shifts.filter((s) => s.date === date && s.status !== "cancelled").sort((a, b) => a.startMin - b.startMin);
    const pts = await travelPoints({ personIds: todays.map((s) => s.personId), staffIds: [] }, user.id);
    const byStaff = new Map<string, SchedShift[]>();
    for (const s of todays) (byStaff.get(s.staffId) ?? byStaff.set(s.staffId, []).get(s.staffId)!).push(s);
    for (const list of byStaff.values()) {
      for (let i = 1; i < list.length; i++) {
        const prev = list[i - 1], cur = list[i];
        if (prev.personId === cur.personId) continue;
        const gapMins = cur.startMin - prev.endMin;
        if (gapMins < 0) continue;
        const mins = driveBetween(pts.people.get(prev.personId), pts.people.get(cur.personId));
        if (mins != null && mins > gapMins) cur.driveIn = { mins, gapMins };
      }
    }
  }

  // The range on screen, counted before the search so the pills say what the filters would show.
  const inRange = (s: SchedShift) => (view === "daily" ? s.date === date : weekDays.includes(s.date));
  const ranged = shifts.filter(inRange);
  const openCount = ranged.filter((s) => s.open).length;
  const liveCount = ranged.filter((s) => s.live).length;
  const matches = (s: SchedShift) => !q || `${s.personName} ${s.staffName} ${s.service}`.toLowerCase().includes(q);
  const visible = ranged.filter((s) => (filter === "open" ? s.open : filter === "live" ? s.live : !s.open)).filter(matches);

  // Hours: what is on the books, cancelled left out; today and the workweek holding the date.
  const workDays = new Set(Array.from({ length: 7 }, (_, i) => addDays(workStart, i)));
  const booked = shifts.filter((s) => s.status !== "cancelled");
  const sum = (key: "staffId" | "personId", id: string, pred: (s: SchedShift) => boolean) => booked.filter((s) => s[key] === id && pred(s)).reduce((n, s) => n + hoursOf(s), 0);
  const key = group === "staff" ? "staffId" : "personId";
  const rowIds = [...new Set(visible.filter((s) => s.date === date).map((s) => s[key]))];
  const nameOf = new Map<string, string>([...allStaff.map((s) => [s.id, `${s.firstName} ${s.lastName}`] as const), ...people.map((p) => [p.id, `${p.firstName} ${p.lastName}`] as const)]);
  const dayRows: SchedRow[] = rowIds
    .map((id) => {
      const name = nameOf.get(id) ?? "Unknown";
      return { id, name, initials: initials(name), href: group === "staff" ? `/staff/${id}` : `/clients/${id}`, todayHours: sum(key, id, (s) => s.date === date), weekHours: sum(key, id, (s) => workDays.has(s.date)) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  // The timeline window: 7 AM to 7 PM unless the agency set its own hours, widened to fit any shift.
  const custom = org && !(org.scheduleStartHour === 6 && org.scheduleEndHour === 21);
  let startHour = custom ? org!.scheduleStartHour : 7, endHour = custom ? org!.scheduleEndHour : 19;
  for (const s of visible) { startHour = Math.min(startHour, Math.floor(s.startMin / 60)); endHour = Math.max(endHour, Math.min(24, Math.ceil(s.endMin / 60))); }

  // Point & Ask: the other clients each caregiver is oriented to, and every active client for typed asks.
  const activePeople = people.filter((p) => p.status !== "discharged");
  const suggestions: Record<string, Suggestion[]> = {};
  for (const p of pairs) {
    if (!p.orientedOn) continue;
    const person = activePeople.find((x) => x.id === p.personId);
    if (!person) continue;
    (suggestions[p.staffId] ??= []).push({ personId: person.id, name: `${person.firstName} ${person.lastName}` });
  }
  const clients: Suggestion[] = activePeople.map((p) => ({ personId: p.id, name: `${p.firstName} ${p.lastName}` }));

  const href = (patch: Record<string, string>) => {
    const p = new URLSearchParams({ view, date, group, filter, q: qRaw, ...patch });
    if (p.get("filter") === "all") p.delete("filter");
    if (p.get("group") === "staff") p.delete("group");
    for (const [k, v] of [...p.entries()]) if (!v) p.delete(k);
    return `/scheduling?${p}`;
  };
  const step = view === "daily" ? 1 : 7;
  const state: HeaderState = {
    view, group, filter, q: qRaw,
    title: view === "daily" ? fmt(date, { weekday: "long", month: "short", day: "numeric" }) : fmt(monday, { month: "long", year: "numeric" }),
    prev: href({ date: addDays(date, -step) }),
    next: href({ date: addDays(date, step) }),
    today: href({ date: today }),
    links: {
      daily: href({ view: "daily" }), weekly: href({ view: "weekly" }),
      staff: href({ group: "staff" }), client: href({ group: "client" }),
      all: href({ filter: "all" }), open: href({ filter: "open" }), live: href({ filter: "live" }),
    },
    compose: href({ compose: "1" }),
    openCount, liveCount,
  };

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

      <ScheduleHeader state={state} canManage={manage} />

      <div className="flex min-h-0 flex-1">
        <ScheduleBoard
          view={view}
          group={group}
          filter={filter}
          date={date}
          today={today}
          nowMin={minutesOfDay(now)}
          startHour={startHour}
          endHour={endHour}
          rows={dayRows}
          weekDays={weekDays.map((d) => ({ date: d, weekday: fmt(d, { weekday: "short" }), day: Number(d.slice(8)), today: d === today, dayHref: href({ view: "daily", date: d }) }))}
          shifts={visible}
          suggestions={suggestions}
          clients={clients}
          canManage={manage}
        />
        {manage && one("compose") === "1" && (
          <ShiftComposer
            key={`${one("row")}|${date}|${one("start")}`}
            clients={activePeople.map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}`, meta: p.waiverProgram ?? "" }))}
            staff={allStaff.filter((s) => s.active).map((s) => ({ id: s.id, name: `${s.firstName} ${s.lastName}`, title: s.title }))}
            agreements={agreements.filter((a) => a.agreement.status === "active").map((a) => ({ id: a.agreement.id, personId: a.agreement.personId, label: serviceShort(a.agreement.serviceCode, a.agreement.modifiers), short: a.agreement.serviceCode }))}
            defaultDate={date}
            defaultPerson={one("row") && group === "client" ? one("row") : one("person")}
            defaultStaff={one("row") && group === "staff" ? one("row") : one("with")}
            defaultStart={/^\d{2}:\d{2}$/.test(one("start")) ? one("start") : undefined}
            defaultEnd={/^\d{2}:\d{2}$/.test(one("end")) ? one("end") : undefined}
            today={today}
          />
        )}
      </div>
    </div>
  );
}
