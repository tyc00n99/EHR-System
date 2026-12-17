import { cookies } from "next/headers";
import { withTenantRead } from "@/db";
import { agreementUnitsLeft, countOpenVisits, getOrganization, listAllStaffAvailability, listActiveAssignmentPairs, openShiftOffers, listAgreementsWithUsage, listPeople, listShifts, listStaff, getShift } from "@/db/queries";
import { requireUser } from "@/lib/auth";
import { fromLocalInput } from "@/lib/format";
import { codeForServiceType, labelForServiceType, SCHEDULE_SERVICE_TYPES, serviceCategory, serviceTone, serviceTypeId, serviceTypeLabel } from "@/lib/hcpcs";
import { codeWithModifiers, serviceShort } from "@/lib/note-fields";
import { chicagoDate } from "@/lib/pay-period";
import { ScheduleBoard } from "./schedule-board";
import styles from "./schedule.module.css";
import { ScheduleHeader, type HeaderState } from "./schedule-toolbar";
import { ShiftSheet } from "./shift-sheet";
import { ShiftComposer } from "./shift-composer";
import { travelPoints } from "@/lib/travel-points";
import { driveBetween } from "@/lib/travel";
import { listAllAvailability } from "@/db/profile-queries";
import { cardState, initials, LOW_UNITS, type OtHeader, type SchedRow, type SchedShift, type Suggestion } from "./schedule-types";
import { getOvertimeRules, payRatesFor } from "@/db/pay-queries";
import { rateOn, workweekStart } from "@/lib/pay";
import { attributeOvertime, summarizeOvertime } from "@/lib/schedule-overtime";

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
  // Two status pills (Dec 17, 2026): Missed and Live. "open" still resolves for old links.
  const filter: "all" | "missed" | "live" | "open" = (["missed", "live", "open"] as const).find((f) => f === one("filter")) ?? "all";
  // Services is a multi-select of service types (hcpcs.ts keys), comma-separated in the URL.
  const services = one("services").split(",").filter((x) => /^[a-z-]+$/.test(x));
  const qRaw = one("q").trim();
  const q = qRaw.toLowerCase();

  const org = await getOrganization();
  const weekStartDay = org?.workweekStartDay ?? 0;
  // Week view starts on the agency's payroll workweek (Sunday unless Settings say otherwise), as the
  // Dec 14 references do, so the hour meters and the columns describe the same seven days.
  const workStart = addDays(date, -((dow(date) - weekStartDay + 7) % 7));
  const monday = workStart;
  const shown = org?.scheduleDays?.length ? org.scheduleDays : [0, 1, 2, 3, 4, 5, 6];
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(monday, i)).filter((d) => shown.includes(dow(d)));
  const fetchFrom = workStart < monday ? workStart : monday;
  const fetchTo = addDays(fetchFrom, 14);

  // Every read here runs in one scoped transaction (Dec 16, 2026), and the two independent rounds
  // are one Promise.all, so the queries pipeline instead of waiting on each other.
  const { rows, people, allStaff, agreements, pairs, openShift, liveVisits, clientAvail, staffAvail, usage, unitsLeft, offers } = await withTenantRead(user.organizationId, async () => {
  const [[rows, people, allStaff, agreements, pairs, openShift], [liveVisits, clientAvail, staffAvail, usage]] = await Promise.all([Promise.all([
    listShifts(fromLocalInput(`${fetchFrom}T00:00`), fromLocalInput(`${fetchTo}T00:00`), manage ? {} : { staffId: user.staffId ?? "00000000-0000-0000-0000-000000000000" }),
    listPeople(),
    listStaff(false),
    manage && one("compose") === "1" ? listAgreementsWithUsage() : Promise.resolve([]),
    listActiveAssignmentPairs(),
    one("shift") ? getShift(one("shift")) : null,
  ]), Promise.all([
    countOpenVisits(),
    view === "weekly" ? listAllAvailability() : Promise.resolve([]),
    view === "weekly" ? listAllStaffAvailability() : Promise.resolve([]),
    manage && view === "weekly" && group === "client" ? listAgreementsWithUsage() : Promise.resolve([]),
  ])]);
  const [unitsLeft, offers] = await Promise.all([
    agreementUnitsLeft(rows.map((r) => r.shift.serviceAgreementId)),
    manage ? openShiftOffers(rows.filter((r) => r.shift.status === "scheduled").map((r) => r.shift.id)) : Promise.resolve(new Map<string, number>()),
  ]);
  return { rows, people, allStaff, agreements, pairs, openShift, liveVisits, clientAvail, staffAvail, usage, unitsLeft, offers };
  });
  const clockIn = new Map(liveVisits.map((v) => [v.visit.id, v.visit.clockInAt]));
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
      typeId: serviceTypeId(r.serviceCode, r.modifiers), tone: serviceTone(serviceTypeId(r.serviceCode, r.modifiers)),
      state: cardState({ status: r.shift.status, visitId: r.visitId, endIso: r.shift.endAt.toISOString() }, now.getTime()),
      code: codeWithModifiers(r.serviceCode, r.modifiers), agreementId: r.shift.serviceAgreementId,
      status: r.shift.status, visitId: r.visitId, live,
      open: r.shift.status === "scheduled" && (!activeStaff.has(r.shift.staffId) || !pairKey.has(`${r.shift.staffId}|${r.shift.personId}`)),
      seriesId: r.shift.seriesId,
      unitsLeft: (() => { const n = unitsLeft.get(r.shift.serviceAgreementId); return n != null && n < LOW_UNITS && r.shift.status === "scheduled" ? Math.max(0, n) : null; })(),
      offered: offers.get(r.shift.id) ?? null,
      driveIn: null,
      authLeft: (() => { const n = unitsLeft.get(r.shift.serviceAgreementId); return n == null ? null : Math.max(0, n); })(),
      liveSinceMin: (() => { const at = live && r.visitId ? clockIn.get(r.visitId) : null; return at ? minutesOfDay(at) : live ? startMin : null; })(),
      overtimeHours: 0,
      preventableOtCost: null,
    };
  });

  // Overtime (Dec 16, 2026): each caregiver's workweek added up in start order against the
  // agency's weekly line; the shift that crosses it carries the overtime. Dollars only for people
  // who may see pay rates. Cancelled shifts never count.
  const otRules = await getOvertimeRules();
  const money = user.abilities.includes("view_pay");
  const rateBook = manage ? await payRatesFor(allStaff) : new Map();
  const dateOf = new Map(shifts.map((sh) => [sh.id, sh.date]));
  const exemptIds = new Set(allStaff.filter((st) => st.overtimeExempt).map((st) => st.id));
  const otShares = attributeOvertime(
    shifts.filter((sh) => sh.status !== "cancelled").map((sh) => ({ id: sh.id, staffId: sh.staffId, week: workweekStart(sh.date, weekStartDay), startMs: Date.parse(sh.startIso), hours: (sh.endMin - sh.startMin) / 60 })),
    otRules,
    (staffId, shiftId) => rateOn(rateBook.get(staffId) ?? [], dateOf.get(shiftId) ?? date),
    (staffId) => exemptIds.has(staffId),
  );
  for (const sh of shifts) {
    const o = otShares.get(sh.id);
    if (!o) continue;
    sh.overtimeHours = o.overtimeHours;
    sh.preventableOtCost = money && o.preventableOtCost > 0 ? o.preventableOtCost : null;
  }

  // Drive-time gaps (Dec 12, 2026; week view Dec 14): between a caregiver's consecutive visits to
  // different clients on one day, the estimated drive. The Day timeline draws only the tight ones
  // (drive longer than the gap); the Team week draws each one. Points are local estimates.
  if (manage) {
    const days = new Set(view === "daily" ? [date] : weekDays);
    const inView = shifts.filter((s) => days.has(s.date) && s.status !== "cancelled").sort((a, b) => a.startMin - b.startMin);
    const pts = await travelPoints({ personIds: inView.map((s) => s.personId), staffIds: [] }, user.id);
    const byStaff = new Map<string, SchedShift[]>();
    for (const s of inView) { const k = `${s.staffId}|${s.date}`; (byStaff.get(k) ?? byStaff.set(k, []).get(k)!).push(s); }
    for (const list of byStaff.values()) {
      for (let i = 1; i < list.length; i++) {
        const prev = list[i - 1], cur = list[i];
        if (prev.personId === cur.personId) continue;
        const gapMins = cur.startMin - prev.endMin;
        if (gapMins < 0) continue;
        const mins = driveBetween(pts.people.get(prev.personId), pts.people.get(cur.personId));
        if (mins != null) cur.driveIn = { mins, gapMins, tight: mins > gapMins };
      }
    }
  }

  // The range on screen, counted before the search so the pills say what the filters would show.
  const inRange = (s: SchedShift) => (view === "daily" ? s.date === date : weekDays.includes(s.date));
  const ranged = shifts.filter(inRange);
  const byService = (s: SchedShift) => !services.length || services.includes(s.typeId);
  const missedCount = ranged.filter((s) => s.state === "missed" && byService(s)).length;
  const liveCount = ranged.filter((s) => s.state === "live" && byService(s)).length;
  const matches = (s: SchedShift) => !q || `${s.personName} ${s.staffName} ${s.service}`.toLowerCase().includes(q);
  // Open shifts (no DSP who can work them) stay on the board as dashed cards rather than hidden.
  const visible = ranged
    .filter((s) => (filter === "open" ? s.open : filter === "live" ? s.state === "live" : filter === "missed" ? s.state === "missed" : true))
    .filter(byService)
    .filter(matches);
  // The Services list: the five core services, then any other service a shift in range uses.
  const typeCounts = new Map<string, number>();
  for (const s of ranged) typeCounts.set(s.typeId, (typeCounts.get(s.typeId) ?? 0) + 1);
  const serviceOptions = [...new Set<string>([...SCHEDULE_SERVICE_TYPES, ...typeCounts.keys(), ...services])]
    .map((id) => ({ value: id, label: labelForServiceType(id), code: codeForServiceType(id), count: typeCounts.get(id) ?? 0 }));

  // Hours: what is on the books, cancelled left out; today and the workweek holding the date.
  const workDays = new Set(Array.from({ length: 7 }, (_, i) => addDays(workStart, i)));
  const booked = shifts.filter((s) => s.status !== "cancelled");
  // The header counts only shifts a swap could still save: scheduled, in the workweek on screen.
  const otInWeek = shifts.filter((sh) => sh.overtimeHours > 0 && sh.status === "scheduled" && workDays.has(sh.date));
  const otSum = summarizeOvertime(otInWeek.map((sh) => ({ overtimeHours: sh.overtimeHours, preventableOtCost: sh.preventableOtCost ?? 0 })));
  const otHeader: OtHeader | null = manage ? { otShiftCount: otSum.otShiftCount, recoverableOtDollars: money ? otSum.recoverableOtDollars : null, otHours: otSum.otHours, weeklyLine: otRules.weeklyHours } : null;
  const sum = (key: "staffId" | "personId", id: string, pred: (s: SchedShift) => boolean) => booked.filter((s) => s[key] === id && pred(s)).reduce((n, s) => n + hoursOf(s), 0);
  const key = group === "staff" ? "staffId" : "personId";
  const rowIds = [...new Set(visible.filter((s) => s.date === date).map((s) => s[key]))];
  const nameOf = new Map<string, string>([...allStaff.map((s) => [s.id, `${s.firstName} ${s.lastName}`] as const), ...people.map((p) => [p.id, `${p.firstName} ${p.lastName}`] as const)]);
  const dayRows: SchedRow[] = (view === "daily" ? rowIds : weekRowIds())
    .map((id) => {
      const name = nameOf.get(id) ?? "Unknown";
      return { id, name, initials: initials(name), href: group === "staff" ? `/staff/${id}` : `/clients/${id}`, todayHours: sum(key, id, (s) => s.date === date), weekHours: sum(key, id, (s) => workDays.has(s.date)) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  // The week grid lists the whole caseload (or the active roster) so an empty week can still be
  // booked from its cells. Once a filter or a search narrows things, only the rows with a match stay.
  function weekRowIds() {
    const withShifts = new Set(visible.map((s) => s[key]));
    const narrowed = filter !== "all" || services.length > 0;
    const pool = group === "staff" ? allStaff.filter((s) => s.active).map((s) => s.id) : people.filter((p) => p.status === "active").map((p) => p.id);
    return [...new Set([...withShifts, ...(narrowed ? [] : pool.filter((id) => !q || (nameOf.get(id) ?? "").toLowerCase().includes(q)))])];
  }
  // Clients: the rail's authorization meter follows the active agreement with the fewest units left.
  const authOf = new Map<string, { left: number; total: number }>();
  for (const a of usage) {
    if (a.agreement.status !== "active" || a.agreement.authorizedUnits <= 0) continue;
    const left = Math.max(0, a.agreement.authorizedUnits - a.unitsUsed);
    const cur = authOf.get(a.agreement.personId);
    if (!cur || left < cur.left) authOf.set(a.agreement.personId, { left, total: a.agreement.authorizedUnits });
  }
  const availOf = new Map<string, Set<number>>();
  for (const a of group === "staff" ? staffAvail.map((x) => [x.staffId, x.weekday] as const) : clientAvail.map((x) => [x.personId, x.weekday] as const)) {
    (availOf.get(a[0]) ?? availOf.set(a[0], new Set()).get(a[0])!).add(a[1]);
  }
  for (const r of dayRows) {
    r.auth = group === "client" ? authOf.get(r.id) ?? null : null;
    const days = availOf.get(r.id);
    r.availDays = days ? [...days] : null;
  }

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
    const p = new URLSearchParams({ view, date, group, filter, services: services.join(","), q: qRaw, ...patch });
    if (p.get("filter") === "all") p.delete("filter");
    if (p.get("group") === "staff") p.delete("group");
    for (const [k, v] of [...p.entries()]) if (!v) p.delete(k);
    return `/scheduling?${p}`;
  };
  const step = view === "daily" ? 1 : 7;
  const state: HeaderState = {
    view, group, filter, services, serviceOptions, q: qRaw,
    title: view === "daily" ? fmt(date, { weekday: "long", month: "short", day: "numeric", year: "numeric" }) : weekDays.length ? `${fmt(weekDays[0]!, { month: "short", day: "numeric" })} – ${fmt(weekDays[weekDays.length - 1]!, { month: "short", day: "numeric", year: "numeric" })}` : fmt(monday, { month: "long", year: "numeric" }),
    prev: href({ date: addDays(date, -step) }),
    next: href({ date: addDays(date, step) }),
    today: href({ date: today }),
    links: {
      daily: href({ view: "daily" }), weekly: href({ view: "weekly" }),
      staff: href({ group: "staff" }), client: href({ group: "client" }),
      all: href({ filter: "all" }), missed: href({ filter: "missed" }), live: href({ filter: "live" }),
    },
    compose: href({ compose: "1" }),
    missedCount, liveCount, ot: otHeader, week: workStart,
  };
  const sheetShift = openShift ? shifts.find((x) => x.id === openShift.shift.id) : undefined;

  return (
    <div className={`${styles.root} flex min-h-0 flex-1 flex-col`}>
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
            code: codeWithModifiers(openShift.agreement.serviceCode, openShift.agreement.modifiers),
            units: Math.floor((openShift.shift.endAt.getTime() - openShift.shift.startAt.getTime()) / 900_000),
            driveMins: sheetShift?.driveIn?.mins ?? null,
            future: openShift.shift.startAt.getTime() > now.getTime(),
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
          weeklyLine={otRules.weeklyHours}
          week={workStart}
          composeBase={href({ compose: "1" })}
          weekDays={weekDays.map((d) => ({ date: d, weekday: fmt(d, { weekday: "short" }), day: Number(d.slice(8)), dow: dow(d), today: d === today, dayHref: href({ view: "daily", date: d }) }))}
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
