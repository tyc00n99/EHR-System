"use server";

import { and, eq, gt, gte, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { getDb, schema, currentOrganizationId } from "@/db";
import { audited } from "@/db/audited";
import { getAgreement } from "@/db/queries";
import { requireAbility, requireUser } from "@/lib/auth";
import { driveBetween } from "@/lib/travel";
import { travelPoints } from "@/lib/travel-points";
import { sendSms, smsConfigured } from "@/lib/sms";
import { checkEligibility, hasClash } from "@/lib/shift-eligibility";
import { serviceTypeId, serviceTypeLabel } from "@/lib/hcpcs";
import { chicagoDate } from "@/lib/pay-period";
import { guardrailFor, suggestReplacement } from "@/lib/shift-guardrail-server";
import { claimOffer } from "@/lib/shift-claim";
import { pushToStaff } from "@/lib/mobile/push";
import type { GuardrailCheck } from "@/lib/shift-guardrail";
import { fromLocalInput } from "@/lib/format";
import { overrunMessage, seriesDates, shiftUnits, unitsAndHours, type Runway } from "@/lib/auth-runway";
import { agreementRunway } from "@/lib/auth-runway-server";
import { bridgeEndDate, renewalPending, serviceEndDate } from "@/lib/renewal-bridge";
import { fieldErrors, formToObject, shiftSchema, type ActionState } from "@/lib/validation";
import { payRatesFor, getOvertimeRules } from "@/db/pay-queries";
import { rateOn } from "@/lib/pay";
import { addedOvertime, coverCost, rankCover } from "@/lib/schedule-overtime";

const { shifts } = schema;

export async function createShifts(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("schedule");
  const parsed = shiftSchema.safeParse({ ...formToObject(fd), weekdays: fd.getAll("weekdays[]").map(String) });
  if (!parsed.success) return { errors: fieldErrors(parsed.error), message: "Check the fields." };
  const d = parsed.data;
  const agreement = await getAgreement(d.serviceAgreementId);
  if (!agreement || agreement.personId !== d.personId || agreement.status !== "active") return { errors: { serviceAgreementId: "Choose an active agreement for this client" } };
  const eligibility = await checkEligibility(d.staffId, d.personId);
  if (eligibility.problem) return { errors: { staffId: eligibility.problem } };
  const db = await getDb();
  // The chosen weekdays, or just the weekday of the start date when none are ticked.
  // A pending renewal lets the series run into the bridge (src/lib/renewal-bridge.ts).
  const pending = renewalPending(agreement);
  const dates = seriesDates({ date: d.date, weekdays: d.weekdays, repeatWeeks: d.repeatWeeks, endDate: serviceEndDate(agreement) });
  if (dates.length === 0) return { errors: { date: pending ? "That combination lands on no dates before the renewal bridge ends." : "That combination lands on no dates before the agreement ends." } };
  // The 245D guardrail runs on every date before anything is written, so a blocked caregiver
  // cannot be published by skipping the drawer.
  for (const iso of dates) {
    const g = await guardrailFor(d.staffId, d.personId, fromLocalInput(`${iso}T${d.start}`), fromLocalInput(`${iso}T${d.end}`));
    const blocker = g?.checks.find((c) => c.state === "blocker");
    if (blocker) return { errors: { staffId: `${blocker.label}: ${blocker.detail}` }, message: `Not eligible on ${iso}. ${blocker.label}: ${blocker.detail}` };
  }
  // The authorization runway (Dec 14, 2026): booked units plus this series may not run past the
  // authorized units unless the scheduler confirms, on purpose, that the overrun is unbillable care.
  const runway = await agreementRunway(d.serviceAgreementId, dates.map((iso) => ({ startAt: fromLocalInput(`${iso}T${d.start}`), endAt: fromLocalInput(`${iso}T${d.end}`) })));
  // On a pending renewal the county is expected to backdate more units, so an overrun is bridge
  // care, not an unbillable override; it is recorded the same way.
  const bridge = Boolean(runway?.exceedsUnits) && pending;
  const override = Boolean(runway?.exceedsUnits) && (bridge || (fd.get("allowUnitOverrun") === "1" && user.abilities.includes("schedule")));
  if (runway?.exceedsUnits && !override) {
    const msg = overrunMessage(runway, dates.length > 1);
    return { errors: { serviceAgreementId: msg }, message: msg };
  }
  const seriesId = dates.length > 1 ? randomUUID() : null;
  const created: string[] = [];
  await db.transaction(async (tx) => {
    const w = audited(tx, { userId: user.id });
    for (const iso of dates) {
      const startAt = fromLocalInput(`${iso}T${d.start}`), endAt = fromLocalInput(`${iso}T${d.end}`);
      // overlap check for the caregiver
      const clash = await tx.select({ id: shifts.id }).from(shifts).where(and(eq(shifts.staffId, d.staffId), ne(shifts.status, "cancelled"), or(and(lte(shifts.startAt, startAt), gt(shifts.endAt, startAt)), and(lt(shifts.startAt, endAt), gte(shifts.endAt, endAt)), and(gte(shifts.startAt, startAt), lte(shifts.endAt, endAt)))));
      if (clash.length) continue;
      const row = await w.insert(shifts, { personId: d.personId, staffId: d.staffId, serviceAgreementId: d.serviceAgreementId, startAt, endAt, note: d.note ?? null, seriesId, createdBy: user.id });
      created.push(row.id);
    }
    if (override && runway && created.length) {
      await w.event("approve", d.serviceAgreementId, "service_agreements", {
        overrideUnitOverrun: true, renewalBridge: bridge, shiftIds: created, proposedUnits: runway.proposedUnits, shortfallUnits: runway.shortfallUnits, authorizedUnits: runway.authorizedUnits,
      });
    }
  });
  revalidatePath("/scheduling");
  revalidatePath("/");
  if (!created.length) return { message: "No shifts created. The caregiver already has a shift at that time or the agreement has ended." };
  const overrun = override && runway
    ? bridge
      ? ` ${unitsAndHours(runway.shortfallUnits, runway.unitMinutes)} run past the authorized units and wait on the county's renewal before billing.`
      : ` Booked ${unitsAndHours(runway.shortfallUnits, runway.unitMinutes)} past the authorization as unbillable care.`
    : "";
  return { ok: true, message: `${created.length} event${created.length === 1 ? "" : "s"} scheduled.${overrun}${eligibility.warning ? ` ${eligibility.warning}` : ""}` };
}

export async function cancelShift(id: string, scope: "one" | "series"): Promise<ActionState> {
  const user = await requireAbility("schedule");
  const db = await getDb();
  const [s] = await db.select().from(shifts).where(eq(shifts.id, id)).limit(1);
  if (!s) return { message: "Shift not found." };
  const targets = scope === "series" && s.seriesId ? await db.select({ id: shifts.id }).from(shifts).where(and(eq(shifts.seriesId, s.seriesId), gte(shifts.startAt, s.startAt), eq(shifts.status, "scheduled"))) : [{ id }];
  const w = audited(db, { userId: user.id });
  for (const t of targets) await w.update(shifts, t.id, { status: "cancelled" });
  revalidatePath("/scheduling");
  return { message: `${targets.length} shift${targets.length === 1 ? "" : "s"} cancelled.` };
}

export async function markMissed(id: string): Promise<ActionState> {
  const user = await requireAbility("schedule");
  const db = await getDb();
  await audited(db, { userId: user.id }).update(shifts, id, { status: "missed" });
  revalidatePath("/scheduling");
  return { message: "Marked missed." };
}

/** The reasons offered in the bulk-cancel form and in Schedule settings. */
export async function listCancellationReasons() {
  const db = await getDb();
  return db.select().from(schema.cancellationReasons).orderBy(schema.cancellationReasons.label);
}

/**
 * Bulk cancel, the reference's one bulk action. A cancelled event stays on the schedule in red and
 * can be rebooked — deleting it would erase the fact that the visit was meant to happen, which is
 * exactly what a county reviewer asks about.
 */
export async function bulkCancelShifts(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("schedule");
  const ids = fd.getAll("ids[]").map(String).filter(Boolean);
  const cancelledBy = String(fd.get("cancelledBy") ?? "");
  const reasonId = String(fd.get("cancelReasonId") ?? "");
  const note = String(fd.get("cancelNote") ?? "").slice(0, 500);
  if (!ids.length) return { message: "Select at least one event to cancel." };
  if (!cancelledBy) return { errors: { cancelledBy: "Say who cancelled" } };
  if (!reasonId) return { errors: { cancelReasonId: "Choose a reason" } };

  const db = await getDb();
  const w = audited(db, { userId: user.id });
  let done = 0;
  for (const id of ids) {
    const [row] = await db.select().from(shifts).where(eq(shifts.id, id)).limit(1);
    if (!row || row.status === "cancelled" || row.status === "completed") continue;
    await w.update(shifts, id, { status: "cancelled", cancelledBy, cancelReasonId: reasonId, cancelNote: note || null });
    done++;
  }
  revalidatePath("/scheduling");
  return { message: done ? `${done} event${done === 1 ? "" : "s"} cancelled.` : "Nothing was cancelled — those events are already cancelled or completed.", ok: true };
}

/** Schedule settings: the cancellation reason list. */
export async function saveCancellationReason(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("settings");
  const id = String(fd.get("id") ?? "");
  const label = String(fd.get("label") ?? "").trim().slice(0, 80);
  if (!label) return { errors: { label: "Give the reason a name" } };
  const db = await getDb();
  const w = audited(db, { userId: user.id });
  if (id) await w.update(schema.cancellationReasons, id, { label });
  else await w.insert(schema.cancellationReasons, { label });
  revalidatePath("/scheduling/settings");
  return { ok: true, message: id ? "Reason renamed." : "Reason added." };
}

export async function deleteCancellationReason(id: string): Promise<{ message?: string }> {
  const user = await requireAbility("settings");
  const db = await getDb();
  // A reason already written onto a cancelled shift is retired rather than removed, so the history
  // still reads back. Only an unused one is actually deleted.
  const [used] = await db.select({ id: shifts.id }).from(shifts).where(eq(shifts.cancelReasonId, id)).limit(1);
  const w = audited(db, { userId: user.id });
  if (used) await w.update(schema.cancellationReasons, id, { active: false });
  else await w.delete(schema.cancellationReasons, id);
  revalidatePath("/scheduling/settings");
  return { message: used ? "That reason is on past cancellations, so it was retired rather than deleted." : "Reason deleted." };
}

/** Schedule settings: retire a reason or bring it back, without deleting anything (Dec 9, 2026). */
export async function setCancellationReasonActive(id: string, active: boolean): Promise<{ message?: string }> {
  const user = await requireAbility("settings");
  const db = await getDb();
  await audited(db, { userId: user.id }).update(schema.cancellationReasons, id, { active });
  revalidatePath("/scheduling/settings");
  revalidatePath("/scheduling");
  return { message: active ? "Reason turned on." : "Reason turned off. Past cancellations keep it." };
}

/** Schedule settings: which days and hours the calendar draws. */
export async function saveCalendarSettings(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("settings");
  const start = Number(fd.get("scheduleStartHour"));
  const end = Number(fd.get("scheduleEndHour"));
  const days = fd.getAll("days[]").map(Number).filter((n) => n >= 0 && n <= 6);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > 24 || end <= start) {
    return { errors: { scheduleEndHour: "The day has to end after it starts" } };
  }
  if (!days.length) return { errors: { days: "Show at least one day" } };
  const db = await getDb();
  const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, await currentOrganizationId(db))).limit(1);
  if (!org) return { message: "No organisation on file." };
  await audited(db, { userId: user.id }).update(schema.organizations, org.id, {
    scheduleStartHour: start, scheduleEndHour: end, scheduleDays: [...new Set(days)].sort((a, b) => a - b),
  });
  // The default view is a per-device choice (no schema change in this pass): a cookie the schedule
  // reads when the URL names no view.
  const view = String(fd.get("defaultView") ?? "");
  if (["daily", "weekly"].includes(view)) (await cookies()).set("ehr.schedule.view", view, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  revalidatePath("/scheduling");
  revalidatePath("/scheduling/settings");
  return { ok: true, message: "Calendar settings saved." };
}

/**
 * The Schedule drawer's live 245D eligibility check (Dec 9, 2026): the same rule `createShifts`
 * enforces, plus a cleared replacement from the client's care team when this caregiver is blocked.
 */
export async function checkShiftDraft(input: { staffId: string; personId: string; date: string; start: string; end: string; serviceAgreementId?: string; repeatWeeks?: number; weekdays?: number[] }): Promise<{
  checks: GuardrailCheck[]; blocked: boolean; pending: boolean; staffName: string;
  suggestion: { staffId: string; name: string; hours: number; cap: number } | null;
  runway?: Runway | null;
} | null> {
  await requireAbility("schedule");
  if (!input.staffId || !input.personId || !/^\d{4}-\d{2}-\d{2}$/.test(input.date) || !/^\d{2}:\d{2}$/.test(input.start) || !/^\d{2}:\d{2}$/.test(input.end)) return null;
  const startAt = fromLocalInput(`${input.date}T${input.start}`);
  let endAt = fromLocalInput(`${input.date}T${input.end}`);
  if (endAt <= startAt) endAt = new Date(endAt.getTime() + 86_400_000);
  const g = await guardrailFor(input.staffId, input.personId, startAt, endAt);
  if (!g) return null;
  const suggestion = g.blocked || g.pending ? await suggestReplacement(input.personId, startAt, endAt, input.staffId) : null;
  const runway = input.serviceAgreementId ? (await runwayFor({ serviceAgreementId: input.serviceAgreementId, date: input.date, start: input.start, end: input.end, repeatWeeks: input.repeatWeeks, weekdays: input.weekdays }))?.runway ?? null : undefined;
  return { checks: g.checks, blocked: g.blocked, pending: g.pending, staffName: g.staffName, suggestion, ...(runway === undefined ? {} : { runway }) };
}

type RunwayDraft = { serviceAgreementId: string; date: string; start: string; end: string; repeatWeeks?: number; weekdays?: number[] };

export interface RunwayResult { runway: Runway; dates: number; renewal: { requestedOn: string; bridgeEnd: string } | null }

async function runwayFor(input: RunwayDraft): Promise<RunwayResult | null> {
  if (!input.serviceAgreementId || !/^\d{4}-\d{2}-\d{2}$/.test(input.date) || !/^\d{2}:\d{2}$/.test(input.start) || !/^\d{2}:\d{2}$/.test(input.end)) return null;
  const agreement = await getAgreement(input.serviceAgreementId);
  if (!agreement) return null;
  const weeks = Math.min(26, Math.max(1, Math.floor(Number(input.repeatWeeks) || 1)));
  const weekdays = (input.weekdays ?? []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  const dates = seriesDates({ date: input.date, weekdays, repeatWeeks: weeks, endDate: serviceEndDate(agreement) });
  const windows = dates.map((iso) => {
    const a = fromLocalInput(`${iso}T${input.start}`); let b = fromLocalInput(`${iso}T${input.end}`);
    if (b <= a) b = new Date(b.getTime() + 86_400_000);
    return { startAt: a, endAt: b };
  });
  const runway = await agreementRunway(agreement.id, windows);
  const renewal = agreement.renewalRequestedOn ? { requestedOn: agreement.renewalRequestedOn, bridgeEnd: bridgeEndDate(agreement)! } : null;
  return runway ? { runway, dates: dates.length, renewal } : null;
}

/**
 * The Authorization Runway row under the service picker (Dec 14, 2026): the units left on the
 * chosen authorization once everything worked and booked is counted, before and after this shift
 * or series. `createShifts` enforces the same number.
 */
export async function checkAgreementRunway(input: RunwayDraft): Promise<RunwayResult | null> {
  await requireAbility("schedule");
  return runwayFor(input);
}

/** "Record ›" on the orientation row: logs today's (or the given) orientation date for this pair. The audit log keeps who signed it. */
export async function recordOrientation(staffId: string, personId: string, date: string): Promise<{ ok?: boolean; message: string }> {
  const user = await requireAbility("schedule");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { message: "Choose the orientation date." };
  const db = await getDb();
  const [a] = await db.select().from(schema.assignments).where(and(eq(schema.assignments.staffId, staffId), eq(schema.assignments.personId, personId), eq(schema.assignments.active, true))).limit(1);
  if (!a) return { message: "Add this caregiver to the client's care team first." };
  await audited(db, { userId: user.id }).update(schema.assignments, a.id, { orientedOn: date });
  revalidatePath("/scheduling");
  revalidatePath(`/staff/${staffId}`);
  revalidatePath(`/clients/${personId}`);
  revalidatePath("/clock");
  return { ok: true, message: "Orientation recorded." };
}

/** Schedule settings: whether a missing client orientation blocks publishing or shows as Pending. */
export async function setOrientationBlocks(on: boolean): Promise<{ message: string }> {
  const user = await requireAbility("settings");
  const db = await getDb();
  const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, await currentOrganizationId(db))).limit(1);
  if (!org) return { message: "No organisation on file." };
  await audited(db, { userId: user.id }).update(schema.organizations, org.id, { orientationBlocksScheduling: on });
  revalidatePath("/scheduling/settings");
  revalidatePath("/scheduling");
  return { message: on ? "A missing orientation now blocks publishing." : "A missing orientation now shows as Pending and does not block." };
}

/* ------------------------------------------------------------------------------------------------
 * Point & Ask (Dec 12, 2026). The floating bar on a clicked shift: client swap with a three-point
 * pre-check, DSP cover ranked by weekly hours, and drag-to-reschedule. Every write goes through
 * `audited` and hands back the row as it was, so the toast's Undo can put it back.
 * ---------------------------------------------------------------------------------------------- */

/** Undo hands back every row a change touched, so a series move comes back in one step. */
export type Undo = ShiftSnapshot[];
export interface ShiftSnapshot { shiftId: string; personId: string; staffId: string; serviceAgreementId: string; startAt: string; endAt: string }
export interface PrecheckItem { key: "orientation" | "overlap" | "service"; state: "pass" | "switch" | "block"; label: string; detail: string }
export interface LiveInfo { staffName: string; clientName: string; clockIn: string; gps: boolean; visitId: string }

const chicagoClock = (d: Date) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }).format(d);
const chicagoRange = (a: Date, b: Date) => `${chicagoClock(a)}–${chicagoClock(b)}`;
const snap = (s: typeof shifts.$inferSelect): ShiftSnapshot => ({ shiftId: s.id, personId: s.personId, staffId: s.staffId, serviceAgreementId: s.serviceAgreementId, startAt: s.startAt.toISOString(), endAt: s.endAt.toISOString() });

async function loadShift(id: string) {
  const db = await getDb();
  const [s] = await db.select().from(shifts).where(eq(shifts.id, id)).limit(1);
  return s ?? null;
}

/** The visit a caregiver is clocked in on for this shift, if any: linked by shift, or same pair clocked in near the start. */
async function liveVisit(s: typeof shifts.$inferSelect): Promise<LiveInfo | null> {
  const db = await getDb();
  const { visits, people, staff } = schema;
  const lo = new Date(s.startAt.getTime() - 2 * 3_600_000), hi = new Date(s.startAt.getTime() + 2 * 3_600_000);
  const [v] = await db.select({ id: visits.id, clockInAt: visits.clockInAt, lat: visits.clockInLat, pf: people.firstName, pl: people.lastName, sf: staff.firstName, sl: staff.lastName })
    .from(visits).innerJoin(people, eq(people.id, visits.personId)).innerJoin(staff, eq(staff.id, visits.staffId))
    .where(and(eq(visits.status, "in_progress"), isNull(visits.clockOutAt), or(eq(visits.shiftId, s.id), and(eq(visits.personId, s.personId), eq(visits.staffId, s.staffId), gte(visits.clockInAt, lo), lte(visits.clockInAt, hi)))))
    .limit(1);
  if (!v) {
    if (s.status !== "in_progress") return null;
    const [p] = await db.select({ f: people.firstName, l: people.lastName }).from(people).where(eq(people.id, s.personId)).limit(1);
    const [st] = await db.select({ f: staff.firstName, l: staff.lastName }).from(staff).where(eq(staff.id, s.staffId)).limit(1);
    return { staffName: `${st?.f ?? ""} ${st?.l ?? ""}`.trim(), clientName: `${p?.f ?? ""} ${p?.l ?? ""}`.trim(), clockIn: chicagoClock(s.startAt), gps: false, visitId: "" };
  }
  return { staffName: `${v.sf} ${v.sl}`, clientName: `${v.pf} ${v.pl}`, clockIn: chicagoClock(v.clockInAt), gps: v.lat != null, visitId: v.id };
}

/** The Live EVV lock's facts, for a drag on a live card. */
export async function shiftLiveStatus(shiftId: string): Promise<LiveInfo | null> {
  await requireAbility("schedule");
  const s = await loadShift(shiftId);
  return s ? liveVisit(s) : null;
}

/** Units already billed against an agreement (completed visits), as the authorization table counts them. */
async function unitsUsed(agreementId: string) {
  const db = await getDb();
  const [r] = await db.select({ used: sql<number>`coalesce(sum(${schema.visits.units}), 0)::int` }).from(schema.visits)
    .where(and(eq(schema.visits.serviceAgreementId, agreementId), eq(schema.visits.status, "completed")));
  // Units used before EVVora, on an authorization imported mid-year.
  const [a] = await db.select({ prior: schema.serviceAgreements.priorUnitsUsed }).from(schema.serviceAgreements).where(eq(schema.serviceAgreements.id, agreementId)).limit(1);
  return Number(r?.used ?? 0) + (a?.prior ?? 0);
}

type SwapPlan = { checks: PrecheckItem[]; blocked: boolean; agreementId: string | null; switchTo: string | null; canFindCover: boolean };

async function planSwap(s: typeof shifts.$inferSelect, targetPersonId: string): Promise<SwapPlan & { fromName: string; toName: string }> {
  const db = await getDb();
  const { people, staff, serviceAgreements } = schema;
  const [[from], [to], [st], [current]] = await Promise.all([
    db.select({ f: people.firstName, l: people.lastName }).from(people).where(eq(people.id, s.personId)).limit(1),
    db.select({ f: people.firstName, l: people.lastName, status: people.status }).from(people).where(eq(people.id, targetPersonId)).limit(1),
    db.select({ f: staff.firstName, l: staff.lastName }).from(staff).where(eq(staff.id, s.staffId)).limit(1),
    db.select().from(serviceAgreements).where(eq(serviceAgreements.id, s.serviceAgreementId)).limit(1),
  ]);
  const fromName = from ? `${from.f} ${from.l}` : "this client", toName = to ? `${to.f} ${to.l}` : "that client";
  const staffName = st ? `${st.f} ${st.l}` : "The caregiver";
  const checks: PrecheckItem[] = [];

  // 1. Orientation and training, the statutory stops plus the shift guardrail's blockers.
  const elig = await checkEligibility(s.staffId, targetPersonId);
  const guard = elig.problem ? null : await guardrailFor(s.staffId, targetPersonId, s.startAt, s.endAt);
  const guardBlock = guard?.checks.find((c) => c.state === "blocker");
  if (elig.problem || guardBlock) {
    checks.push({ key: "orientation", state: "block", label: "Orientation & training", detail: elig.problem ?? `${guardBlock!.label}: ${guardBlock!.detail}` });
  } else {
    checks.push({ key: "orientation", state: "pass", label: "Orientation & training verified", detail: `${staffName} is oriented to ${toName}${elig.warning ? `. ${elig.warning}` : ""}` });
  }

  // 2. The target client is not already booked in that window.
  const [overlap] = await db.select({ startAt: shifts.startAt, endAt: shifts.endAt, sf: staff.firstName, sl: staff.lastName }).from(shifts).innerJoin(staff, eq(staff.id, shifts.staffId))
    .where(and(eq(shifts.personId, targetPersonId), ne(shifts.status, "cancelled"), ne(shifts.id, s.id), lt(shifts.startAt, s.endAt), gt(shifts.endAt, s.startAt))).limit(1);
  checks.push(overlap
    ? { key: "overlap", state: "block", label: "Client overlap", detail: `${toName} already has ${overlap.sf} ${overlap.sl} ${chicagoRange(overlap.startAt, overlap.endAt)}` }
    : { key: "overlap", state: "pass", label: "No client overlap", detail: `during ${chicagoRange(s.startAt, s.endAt)}` });

  // 3. An active authorization covers the date, preferring the same service; units left for the shift.
  const day = chicagoDate(s.startAt);
  const options = (await db.select().from(serviceAgreements).where(and(eq(serviceAgreements.personId, targetPersonId), eq(serviceAgreements.status, "active"), isNull(serviceAgreements.archivedAt))))
    .filter((a) => a.startDate <= day && serviceEndDate(a) >= day);
  const sameLine = (a: typeof serviceAgreements.$inferSelect) => current && a.serviceCode === current.serviceCode && a.modifiers.join(" ") === current.modifiers.join(" ");
  const sameType = (a: typeof serviceAgreements.$inferSelect) => current && serviceTypeId(a.serviceCode, a.modifiers) === serviceTypeId(current.serviceCode, current.modifiers);
  const withUnits = await Promise.all(options.map(async (a) => ({ a, left: a.authorizedUnits - (await unitsUsed(a.id)) })));
  withUnits.sort((x, y) => Number(sameLine(y.a)) - Number(sameLine(x.a)) || Number(sameType(y.a)) - Number(sameType(x.a)) || y.left - x.left);
  const pick = withUnits[0];
  const need = Math.ceil((s.endAt.getTime() - s.startAt.getTime()) / 900_000);
  let agreementId: string | null = null, switchTo: string | null = null;
  if (!pick) {
    checks.push({ key: "service", state: "block", label: "No active authorization", detail: `${toName} has no authorization covering ${day}` });
  } else if (pick.left < need) {
    checks.push({ key: "service", state: "block", label: "Not enough units", detail: `${pick.left > 0 ? `Only ${pick.left} units left` : "No units left"} on ${serviceTypeLabel(pick.a.serviceCode, pick.a.modifiers)}, this shift needs ${need}` });
  } else {
    agreementId = pick.a.id;
    const newLabel = serviceTypeLabel(pick.a.serviceCode, pick.a.modifiers);
    const oldLabel = current ? serviceTypeLabel(current.serviceCode, current.modifiers) : newLabel;
    const code = [pick.a.serviceCode, ...pick.a.modifiers].join(" ");
    if (current && !sameType(pick.a)) {
      switchTo = newLabel;
      checks.push({ key: "service", state: "switch", label: "Service type change", detail: `${oldLabel} → ${newLabel} (${pick.left} auth units left, ${code})` });
    } else {
      checks.push({ key: "service", state: "pass", label: "Authorization", detail: `${newLabel}, ${pick.left} units left (${code})` });
    }
  }
  if (!to || to.status === "discharged") checks.unshift({ key: "service", state: "block", label: "Client not active", detail: `${toName} is discharged` });
  const blocked = checks.some((c) => c.state === "block");
  return { checks, blocked, agreementId, switchTo, canFindCover: checks.some((c) => c.key === "orientation" && c.state === "block"), fromName, toName };
}

export async function precheckClientSwap(shiftId: string, targetPersonId: string): Promise<
  { error: string } | { live: LiveInfo } | { from: string; to: string; checks: PrecheckItem[]; blocked: boolean; agreementId: string | null; switchTo: string | null; canFindCover: boolean }
> {
  await requireAbility("schedule");
  const s = await loadShift(shiftId);
  if (!s) return { error: "That shift is gone." };
  const live = await liveVisit(s);
  if (live) return { live };
  if (s.status !== "scheduled") return { error: `This shift is ${s.status.replace("_", " ")} and can't change client.` };
  if (targetPersonId === s.personId) return { error: "That is already this shift's client." };
  const p = await planSwap(s, targetPersonId);
  return { from: p.fromName, to: p.toName, checks: p.checks, blocked: p.blocked, agreementId: p.agreementId, switchTo: p.switchTo, canFindCover: p.canFindCover };
}

export async function swapShiftClient(shiftId: string, targetPersonId: string, scope: Scope = "one"): Promise<{ ok?: boolean; message: string; undo?: Undo }> {
  const user = await requireAbility("schedule");
  const s = await loadShift(shiftId);
  if (!s) return { message: "That shift is gone." };
  if (await liveVisit(s)) return { message: "A caregiver is clocked in on this visit. Live visits can't be swapped in place." };
  if (s.status !== "scheduled") return { message: "Only a scheduled shift can change client." };
  const targets = await seriesTargets(s, scope);
  const plans: { row: typeof shifts.$inferSelect; agreementId: string }[] = [];
  let toName = "", switchTo: string | null = null;
  for (const row of targets) {
    const p = await planSwap(row, targetPersonId);
    if (p.blocked || !p.agreementId) {
      const why = p.checks.find((c) => c.state === "block")?.detail ?? "The pre-check did not pass.";
      return { message: row.id === s.id ? why : `${dayName(row.startAt)}: ${why}. Nothing was changed.` };
    }
    if (row.id === s.id) { toName = p.toName; switchTo = p.switchTo; }
    plans.push({ row, agreementId: p.agreementId });
  }
  const db = await getDb();
  await db.transaction(async (tx) => {
    const w = audited(tx, { userId: user.id });
    for (const { row, agreementId } of plans) await w.update(shifts, row.id, { personId: targetPersonId, serviceAgreementId: agreementId });
  });
  await expireOffers(plans.map((p) => p.row.id), user.id);
  revalidatePath("/scheduling");
  const n = plans.length;
  return { ok: true, message: `Switched to ${toName}${switchTo ? `, now ${switchTo}` : ""}${n > 1 ? ` on ${n} visits` : ""}.`, undo: plans.map((p) => snap(p.row)) };
}

/** Puts shifts back the way a Point & Ask change found them. Refuses once a visit has started. */
export async function restoreShift(prev: Undo | ShiftSnapshot): Promise<{ ok?: boolean; message: string }> {
  const user = await requireAbility("schedule");
  const list = Array.isArray(prev) ? prev : [prev];
  const rows: { s: typeof shifts.$inferSelect; p: ShiftSnapshot }[] = [];
  for (const p of list) {
    const s = await loadShift(p.shiftId);
    if (!s) return { message: "That shift is gone." };
    if (s.status !== "scheduled" || (await liveVisit(s))) return { message: "The visit has started, so it can't be undone here." };
    if (await hasClash(p.staffId, new Date(p.startAt), new Date(p.endAt), s.id)) return { message: "The caregiver has been booked in that slot since. Nothing was changed." };
    rows.push({ s, p });
  }
  const db = await getDb();
  await db.transaction(async (tx) => {
    const w = audited(tx, { userId: user.id });
    for (const { s, p } of rows) await w.update(shifts, s.id, { personId: p.personId, staffId: p.staffId, serviceAgreementId: p.serviceAgreementId, startAt: new Date(p.startAt), endAt: new Date(p.endAt) });
  });
  revalidatePath("/scheduling");
  return { ok: true, message: "Undone." };
}

/** Hours already on the books for a caregiver in the workweek holding `startAt`, cancelled shifts left out. */
async function scheduledWeekHours(staffId: string, startAt: Date, weekStartDay: number, except?: string) {
  const day = new Date(chicagoDate(startAt) + "T12:00:00Z");
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() - weekStartDay + 7) % 7));
  const from = fromLocalInput(`${day.toISOString().slice(0, 10)}T00:00`);
  day.setUTCDate(day.getUTCDate() + 7);
  const to = fromLocalInput(`${day.toISOString().slice(0, 10)}T00:00`);
  const db = await getDb();
  const rows = await db.select({ id: shifts.id, startAt: shifts.startAt, endAt: shifts.endAt }).from(shifts)
    .where(and(eq(shifts.staffId, staffId), ne(shifts.status, "cancelled"), lt(shifts.startAt, to), gte(shifts.startAt, from)));
  return rows.filter((r) => r.id !== except).reduce((n, r) => n + (r.endAt.getTime() - r.startAt.getTime()) / 3_600_000, 0);
}

export interface CoverCandidate {
  staffId: string; name: string; weekHours: number; projected: number; nearOt: boolean;
  /**
   * Nothing on file holds this caregiver back: assigned and oriented, no guardrail blocker or
   * pending item, and no overdue compliance item. Ineligible caregivers never reach the list.
   */
  compliant: boolean;
  /** Stays at or under the agency's weekly overtime line with this shift added. */
  straightTime: boolean;
  /**
   * The shift's cost now (with the premium on any overtime it adds) minus its cost with this
   * caregiver. Null when the viewer may not see pay rates, or no rate is on file for either side.
   */
  savingsDollars: number | null;
  /** Estimated drive to this client: from the visit before (same day) or from home. Null when no point is known. */
  away: number | null;
  /** The drive does not fit: "Finishes 10 AM, ~24 min away" / "Next at Noon, ~5 min away". */
  tight: string | null;
}
export interface OpenOffer { id: string; names: string[]; expiresAt: string }

type ShiftRow = typeof shifts.$inferSelect;

/** Oriented, eligible, unclashing care-team members for a shift, ranked: comfortable travel first, then fewest weekly hours. */
async function coverCandidates(s: ShiftRow, actorUserId: string) {
  const db = await getDb();
  const { staff, assignments, organizations, people } = schema;
  const [[org], active, team, rules] = await Promise.all([
    db.select({ workweekStartDay: organizations.workweekStartDay }).from(organizations).where(eq(organizations.id, await currentOrganizationId(db))).limit(1),
    db.select({ id: staff.id }).from(staff).where(eq(staff.active, true)),
    db.select({ staffId: assignments.staffId, orientedOn: assignments.orientedOn, f: staff.firstName, l: staff.lastName })
      .from(assignments).innerJoin(staff, eq(staff.id, assignments.staffId))
      .where(and(eq(assignments.personId, s.personId), eq(assignments.active, true), eq(staff.active, true))),
    getOvertimeRules(),
  ]);
  const shiftHours = (s.endAt.getTime() - s.startAt.getTime()) / 3_600_000;
  const eligible: (typeof team[number] & { compliant: boolean })[] = [];
  // Why each care-team member is left out, in plain words (never a statute number).
  const excludedReasons: ExcludedReason[] = [];
  for (const t of team) {
    if (t.staffId === s.staffId) continue;
    const name = `${t.f} ${t.l}`;
    if (!t.orientedOn) { excludedReasons.push({ staffId: t.staffId, name, reason: "Not oriented" }); continue; }
    if (await hasClash(t.staffId, s.startAt, s.endAt, s.id)) { excludedReasons.push({ staffId: t.staffId, name, reason: "Overlaps another visit" }); continue; }
    const g = await guardrailFor(t.staffId, s.personId, s.startAt, s.endAt);
    if (!g || g.blocked) { excludedReasons.push({ staffId: t.staffId, name, reason: g ? guardrailReason(g.checks) : "Not eligible" }); continue; }
    const elig = await checkEligibility(t.staffId, s.personId);
    if (elig.problem) { excludedReasons.push({ staffId: t.staffId, name, reason: "Not eligible" }); continue; }
    eligible.push({ ...t, compliant: !g.pending && !elig.warning });
  }
  // Pay: the booked caregiver's cost against each candidate's, at the rates in effect that day.
  const day = chicagoDate(s.startAt);
  const payRows = await db.select({ id: staff.id, payRate: staff.payRate, exempt: staff.overtimeExempt }).from(staff)
    .where(inArray(staff.id, [s.staffId, ...eligible.map((e) => e.staffId)]));
  const rateBook = await payRatesFor(payRows);
  const rateOf = (id: string) => rateOn(rateBook.get(id) ?? [], day);
  const exemptOf = (id: string) => payRows.find((r) => r.id === id)?.exempt ?? false;
  const sourceWeek = await scheduledWeekHours(s.staffId, s.startAt, org?.workweekStartDay ?? 0, s.id);
  const sourceOt = exemptOf(s.staffId) ? 0 : addedOvertime(sourceWeek, shiftHours, rules.weeklyHours);
  // The same Chicago day's visits for everyone eligible, for the drive before and after.
  const dayStart = fromLocalInput(`${chicagoDate(s.startAt)}T00:00`), dayEnd = new Date(dayStart.getTime() + 36 * 3_600_000);
  const sameDay = eligible.length
    ? await db.select({ staffId: shifts.staffId, personId: shifts.personId, startAt: shifts.startAt, endAt: shifts.endAt }).from(shifts)
      .where(and(inArray(shifts.staffId, eligible.map((e) => e.staffId)), ne(shifts.status, "cancelled"), ne(shifts.id, s.id), gte(shifts.startAt, dayStart), lt(shifts.startAt, dayEnd)))
    : [];
  const pts = await travelPoints({ personIds: [s.personId, ...sameDay.map((x) => x.personId)], staffIds: eligible.map((e) => e.staffId) }, actorUserId);
  const here = pts.people.get(s.personId);
  const candidates: CoverCandidate[] = [];
  for (const t of eligible) {
    const mine = sameDay.filter((x) => x.staffId === t.staffId && chicagoDate(x.startAt) === chicagoDate(s.startAt));
    const prev = mine.filter((x) => x.endAt <= s.startAt).sort((a, b) => b.endAt.getTime() - a.endAt.getTime())[0];
    const next = mine.filter((x) => x.startAt >= s.endAt).sort((a, b) => a.startAt.getTime() - b.startAt.getTime())[0];
    const inMins = driveBetween(prev ? pts.people.get(prev.personId) : pts.staff.get(t.staffId), here);
    const outMins = next ? driveBetween(here, pts.people.get(next.personId)) : null;
    let tight: string | null = null;
    if (prev && inMins != null && inMins > (s.startAt.getTime() - prev.endAt.getTime()) / 60000) tight = `Finishes ${chicagoClock(prev.endAt)}, ~${inMins} min away`;
    else if (next && outMins != null && outMins > (next.startAt.getTime() - s.endAt.getTime()) / 60000) tight = `Next at ${chicagoClock(next.startAt)}, ~${outMins} min away`;
    const weekHours = await scheduledWeekHours(t.staffId, s.startAt, org?.workweekStartDay ?? 0);
    const projected = weekHours + shiftHours;
    const cost = coverCost({
      hours: shiftHours, rules,
      source: { rate: rateOf(s.staffId), weekHoursBefore: sourceWeek, exempt: exemptOf(s.staffId) },
      candidate: { rate: rateOf(t.staffId), weekHoursBefore: weekHours, exempt: exemptOf(t.staffId) },
    });
    const priced = rateOf(s.staffId) > 0 && rateOf(t.staffId) > 0;
    candidates.push({
      staffId: t.staffId, name: `${t.f} ${t.l}`, weekHours: Math.round(weekHours * 10) / 10, projected: Math.round(projected * 10) / 10,
      nearOt: projected >= rules.weeklyHours - 2, away: inMins, tight,
      compliant: t.compliant, straightTime: cost.straightTime, savingsDollars: priced ? cost.savingsDollars : null,
    });
  }
  const ranked = rankCover(candidates.map((c) => ({ ...c, savingsDollars: c.savingsDollars ?? 0, orig: c })), sourceOt > 0).map((c) => c.orig);
  const others = active.filter((a) => a.id !== s.staffId).length;
  const notOnTeam = Math.max(0, others - candidates.length - excludedReasons.length);
  const [p] = await db.select({ f: people.firstName, l: people.lastName }).from(people).where(eq(people.id, s.personId)).limit(1);
  return {
    client: p ? `${p.f} ${p.l}` : "this client", candidates: ranked, excluded: Math.max(0, others - candidates.length),
    excludedReasons, notOnTeam, weeklyLine: rules.weeklyHours, sourceOtHours: sourceOt,
  };
}

export interface ExcludedReason { staffId: string; name: string; reason: string }

/** The first guardrail blocker, in a few plain words. */
function guardrailReason(checks: GuardrailCheck[]): string {
  const b = checks.find((c) => c.state === "blocker");
  switch (b?.key) {
    case "background": return "Expired credential";
    case "medication": return "No medication certificate";
    case "care_team": return "Not on the care team";
    case "orientation": return "Not oriented";
    default: return "Not eligible";
  }
}

/** The shift's open, unexpired offer, with the names it went to. */
async function openOffer(shiftId: string): Promise<OpenOffer | null> {
  const db = await getDb();
  const [o] = await db.select().from(schema.shiftOffers)
    .where(and(eq(schema.shiftOffers.shiftId, shiftId), eq(schema.shiftOffers.status, "open"), gt(schema.shiftOffers.expiresAt, new Date()))).limit(1);
  if (!o) return null;
  const names = await db.select({ f: schema.staff.firstName, l: schema.staff.lastName }).from(schema.staff).where(inArray(schema.staff.id, o.offeredStaffIds));
  return { id: o.id, names: names.map((n) => `${n.f} ${n.l}`), expiresAt: o.expiresAt.toISOString() };
}

/** Closes any open offer on these shifts: they were assigned or changed another way. */
async function expireOffers(shiftIds: string[], userId: string, except?: string) {
  if (!shiftIds.length) return;
  const db = await getDb();
  const open = await db.select({ id: schema.shiftOffers.id }).from(schema.shiftOffers)
    .where(and(inArray(schema.shiftOffers.shiftId, shiftIds), eq(schema.shiftOffers.status, "open")));
  const w = audited(db, { userId });
  for (const o of open) if (o.id !== except) await w.update(schema.shiftOffers, o.id, { status: "expired" });
}

/**
 * Caregivers who can take this shift: active, on the client's care team and oriented to them, no
 * guardrail blocker, nobody else booked in that window. Comfortable travel first, then lowest weekly hours.
 */
export interface CoverResult {
  client: string; range: string; candidates: CoverCandidate[]; eligible: number; excluded: number; offer: OpenOffer | null;
  /** Care-team members left out and why (not oriented, overlapping visit, expired credential). */
  excludedReasons: ExcludedReason[];
  /** Active caregivers not on this client's care team, counted but not listed. */
  notOnTeam: number;
  /** Overtime hours this shift adds for the caregiver booked on it now. */
  sourceOtHours: number;
  /** The agency's weekly overtime line, in hours. */
  weeklyLine: number;
  /** The viewer may see dollars (pay rates). */
  money: boolean;
}

export async function findDspCover(shiftId: string): Promise<{ error: string } | CoverResult> {
  const user = await requireAbility("schedule");
  const s = await loadShift(shiftId);
  if (!s) return { error: "That shift is gone." };
  if (await liveVisit(s)) return { error: "A caregiver is clocked in on this visit, so cover can't be swapped in." };
  if (s.status !== "scheduled") return { error: "Only a scheduled shift can be covered." };
  const c = await coverCandidates(s, user.id);
  // Savings are pay rates seen sideways, so only people who may see pay get the dollars.
  const money = user.abilities.includes("view_pay");
  const candidates = c.candidates.slice(0, 5).map((x) => (money ? x : { ...x, savingsDollars: null }));
  return {
    client: c.client, range: chicagoRange(s.startAt, s.endAt), candidates, eligible: c.candidates.length, excluded: c.excluded, offer: await openOffer(s.id),
    excludedReasons: c.excludedReasons.slice(0, 8), notOnTeam: c.notOnTeam, sourceOtHours: c.sourceOtHours, weeklyLine: c.weeklyLine, money,
  };
}

export async function assignDspCover(shiftId: string, staffId: string): Promise<{ ok?: boolean; message: string; undo?: Undo }> {
  const user = await requireAbility("schedule");
  const s = await loadShift(shiftId);
  if (!s) return { message: "That shift is gone." };
  if (await liveVisit(s)) return { message: "A caregiver is clocked in on this visit. Live visits can't be reassigned in place." };
  if (s.status !== "scheduled") return { message: "Only a scheduled shift can be reassigned." };
  const db = await getDb();
  const [a] = await db.select({ orientedOn: schema.assignments.orientedOn }).from(schema.assignments)
    .where(and(eq(schema.assignments.staffId, staffId), eq(schema.assignments.personId, s.personId), eq(schema.assignments.active, true))).limit(1);
  if (!a?.orientedOn) return { message: "That caregiver is not oriented to this client." };
  const elig = await checkEligibility(staffId, s.personId);
  if (elig.problem) return { message: elig.problem };
  const g = await guardrailFor(staffId, s.personId, s.startAt, s.endAt);
  const block = g?.checks.find((c) => c.state === "blocker");
  if (block) return { message: `${block.label}: ${block.detail}` };
  if (await hasClash(staffId, s.startAt, s.endAt, s.id)) return { message: "That caregiver is already booked in this window." };
  await audited(db, { userId: user.id }).update(shifts, s.id, { staffId });
  await expireOffers([s.id], user.id);
  revalidatePath("/scheduling");
  return { ok: true, message: `${g?.staffName ?? "Caregiver"} is covering ${chicagoRange(s.startAt, s.endAt)}.`, undo: [snap(s)] };
}

export type Scope = "one" | "following";

const dayName = (d: Date) => new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Chicago" }).format(d);

/** The shift itself, or it and every later scheduled shift in its weekly series. */
async function seriesTargets(s: ShiftRow, scope: Scope): Promise<ShiftRow[]> {
  if (scope === "one" || !s.seriesId) return [s];
  const db = await getDb();
  const rows = await db.select().from(shifts)
    .where(and(eq(shifts.seriesId, s.seriesId), gte(shifts.startAt, s.startAt), eq(shifts.status, "scheduled")))
    .orderBy(shifts.startAt);
  return rows.some((r) => r.id === s.id) ? rows : [s, ...rows];
}

export interface MoveCheck { state: "pass" | "switch" | "block"; label: string; detail: string }

/** Overlap, guardrail and drive time for one caregiver in a new window. Travel never blocks; it warns. */
async function windowChecks(s: ShiftRow, startAt: Date, endAt: Date, actorUserId: string): Promise<MoveCheck[]> {
  const checks: MoveCheck[] = [];
  if (await hasClash(s.staffId, startAt, endAt, s.id)) checks.push({ state: "block", label: "Overlap", detail: "The caregiver already has a shift in that window." });
  const g = await guardrailFor(s.staffId, s.personId, startAt, endAt);
  const block = g?.checks.find((c) => c.state === "blocker");
  if (block) checks.push({ state: "block", label: block.label, detail: block.detail });
  // Drive from the visit before and to the visit after, the same Chicago day.
  const db = await getDb();
  const dayStart = fromLocalInput(`${chicagoDate(startAt)}T00:00`), dayEnd = new Date(dayStart.getTime() + 36 * 3_600_000);
  const day = (await db.select({ personId: shifts.personId, startAt: shifts.startAt, endAt: shifts.endAt, pf: schema.people.firstName, pl: schema.people.lastName })
    .from(shifts).innerJoin(schema.people, eq(schema.people.id, shifts.personId))
    .where(and(eq(shifts.staffId, s.staffId), ne(shifts.status, "cancelled"), ne(shifts.id, s.id), gte(shifts.startAt, dayStart), lt(shifts.startAt, dayEnd))))
    .filter((x) => chicagoDate(x.startAt) === chicagoDate(startAt) && x.personId !== s.personId);
  const prev = day.filter((x) => x.endAt <= startAt).sort((a, b) => b.endAt.getTime() - a.endAt.getTime())[0];
  const next = day.filter((x) => x.startAt >= endAt).sort((a, b) => a.startAt.getTime() - b.startAt.getTime())[0];
  if (prev || next) {
    const pts = await travelPoints({ personIds: [s.personId, prev?.personId, next?.personId].filter(Boolean) as string[], staffIds: [] }, actorUserId);
    const here = pts.people.get(s.personId);
    const tight: string[] = [];
    if (prev) { const m = driveBetween(pts.people.get(prev.personId), here); const gap = (startAt.getTime() - prev.endAt.getTime()) / 60000; if (m != null && m > gap) tight.push(`~${m} min from ${prev.pf} ${prev.pl}, ${Math.round(gap)} min after their visit ends`); }
    if (next) { const m = driveBetween(here, pts.people.get(next.personId)); const gap = (next.startAt.getTime() - endAt.getTime()) / 60000; if (m != null && m > gap) tight.push(`~${m} min to ${next.pf} ${next.pl}, who starts ${Math.round(gap)} min later`); }
    if (tight.length) checks.push({ state: "switch", label: "Tight drive", detail: tight.join("; ") });
  }
  if (!checks.length) checks.push({ state: "pass", label: "No overlap or travel conflict", detail: "in the new window" });
  return checks;
}

/**
 * A longer shift uses more of the authorization. Moving time without adding units never warns;
 * adding units that run past the authorized total returns the warning line. Warns, never blocks:
 * the visit itself is already booked and the office decides.
 */
async function rescheduleRunwayWarning(moves: { row: ShiftRow; startAt: Date; endAt: Date }[]): Promise<string | null> {
  if (!moves.length) return null;
  const agreementId = moves[0].row.serviceAgreementId;
  const agreement = await getAgreement(agreementId);
  if (!agreement) return null;
  const before = moves.reduce((n, m) => n + shiftUnits(m.row.startAt, m.row.endAt, agreement.unitMinutes), 0);
  const after = moves.reduce((n, m) => n + shiftUnits(m.startAt, m.endAt, agreement.unitMinutes), 0);
  if (after <= before) return null;
  const runway = await agreementRunway(agreementId, moves.map((m) => ({ startAt: m.startAt, endAt: m.endAt })), { exclude: moves.map((m) => m.row.id) });
  if (!runway?.exceedsUnits) return null;
  return `The longer time runs ${unitsAndHours(runway.shortfallUnits, runway.unitMinutes)} past this authorization. Those units cannot be billed.`;
}

/** What a move would run into, before it is made: the recurring-series prompt shows this. */
export async function precheckReschedule(shiftId: string, startIso: string, endIso: string): Promise<{ error: string } | { live: LiveInfo } | { series: boolean; followingCount: number; from: string; to: string; client: string; caregiver: string; checks: MoveCheck[] }> {
  const user = await requireAbility("schedule");
  const s = await loadShift(shiftId);
  if (!s) return { error: "That shift is gone." };
  const live = await liveVisit(s);
  if (live) return { live };
  if (s.status !== "scheduled") return { error: "Only a scheduled shift can be moved." };
  const startAt = new Date(startIso), endAt = new Date(endIso);
  if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime()) || endAt <= startAt) return { error: "The end has to come after the start." };
  const db = await getDb();
  const [[p], [st]] = await Promise.all([
    db.select({ f: schema.people.firstName, l: schema.people.lastName }).from(schema.people).where(eq(schema.people.id, s.personId)).limit(1),
    db.select({ f: schema.staff.firstName, l: schema.staff.lastName }).from(schema.staff).where(eq(schema.staff.id, s.staffId)).limit(1),
  ]);
  const following = s.seriesId ? (await seriesTargets(s, "following")).length : 1;
  const checks = await windowChecks(s, startAt, endAt, user.id);
  const overrun = await rescheduleRunwayWarning([{ row: s, startAt, endAt }]);
  if (overrun) checks.push({ state: "switch", label: "Over authorization", detail: overrun });
  return {
    series: Boolean(s.seriesId) && following > 1, followingCount: following,
    from: chicagoRange(s.startAt, s.endAt), to: chicagoRange(startAt, endAt),
    client: p ? `${p.f} ${p.l}` : "this client", caregiver: st ? `${st.f} ${st.l}` : "the caregiver",
    checks,
  };
}

/**
 * Drag-to-reschedule and Quick Edit's times. Rejects a live visit, any overlap and guardrail blocker.
 * With scope "following", every later shift in the weekly series moves by the same amount and takes
 * the same length; if any one of them would clash, nothing moves.
 */
export async function rescheduleShift(shiftId: string, startIso: string, endIso: string, scope: Scope = "one"): Promise<{ ok?: boolean; message: string; undo?: Undo; warning?: string }> {
  const user = await requireAbility("schedule");
  const s = await loadShift(shiftId);
  if (!s) return { message: "That shift is gone." };
  if (await liveVisit(s)) return { message: "A caregiver is clocked in on this visit. Live EVV times can't be moved." };
  // A missed shift can be moved to a new time (Dec 17, 2026, the inspector's Reschedule); it becomes scheduled again.
  const wasMissed = s.status === "missed";
  if (s.status !== "scheduled" && !wasMissed) return { message: "Only a scheduled or missed shift can be moved." };
  if (wasMissed) scope = "one";
  const startAt = new Date(startIso), endAt = new Date(endIso);
  if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime()) || endAt <= startAt) return { message: "The end has to come after the start." };
  if (endAt.getTime() - startAt.getTime() > 24 * 3_600_000) return { message: "A shift can't run past 24 hours." };
  const delta = startAt.getTime() - s.startAt.getTime(), length = endAt.getTime() - startAt.getTime();
  const targets = await seriesTargets(s, scope);
  const plan: { row: ShiftRow; startAt: Date; endAt: Date }[] = [];
  let warning: string | undefined;
  for (const row of targets) {
    const a = row.id === s.id ? startAt : new Date(row.startAt.getTime() + delta);
    const b = new Date(a.getTime() + length);
    const checks = await windowChecks(row, a, b, user.id);
    const block = checks.find((c) => c.state === "block");
    if (block) return { message: row.id === s.id ? `${block.label}: ${block.detail}` : `${dayName(a)}: ${block.detail} Nothing was moved.` };
    if (row.id === s.id) warning = checks.find((c) => c.state === "switch")?.detail;
    plan.push({ row, startAt: a, endAt: b });
  }
  const overrun = await rescheduleRunwayWarning(plan);
  if (overrun) warning = warning ? `${warning}. ${overrun}` : overrun;
  const db = await getDb();
  await db.transaction(async (tx) => {
    const w = audited(tx, { userId: user.id });
    for (const m of plan) await w.update(shifts, m.row.id, { startAt: m.startAt, endAt: m.endAt, ...(wasMissed && m.row.id === s.id ? { status: "scheduled" as const } : {}) });
  });
  revalidatePath("/scheduling");
  const n = plan.length;
  return { ok: true, message: `Moved to ${chicagoRange(startAt, endAt)}${n > 1 ? ` on ${n} visits` : ""}.`, undo: plan.map((m) => snap(m.row)), warning };
}

/* ------------------------------------------------------------------------------------------------
 * First-to-claim offers (Dec 12, 2026). One click offers an open shift to every eligible caregiver:
 * an in-app message, and a text when texting is on (the text names no client, only the time). The
 * first caregiver to claim it gets the shift, inside one transaction that re-runs every check.
 * ---------------------------------------------------------------------------------------------- */

export async function broadcastOpenShift(shiftId: string): Promise<{ ok?: boolean; message: string; offer?: OpenOffer; texted?: number }> {
  const user = await requireAbility("schedule");
  const s = await loadShift(shiftId);
  if (!s) return { message: "That shift is gone." };
  if (await liveVisit(s)) return { message: "A caregiver is clocked in on this visit." };
  if (s.status !== "scheduled") return { message: "Only a scheduled shift can be offered." };
  if (s.startAt <= new Date()) return { message: "This shift has already started." };
  if (await openOffer(s.id)) return { message: "This shift is already on offer. Withdraw it first to send a new one." };
  const c = await coverCandidates(s, user.id);
  if (!c.candidates.length) return { message: "Nobody is eligible to take this shift." };
  const ids = c.candidates.map((x) => x.staffId);
  const db = await getDb();
  const w = audited(db, { userId: user.id });
  const offer = await w.insert(schema.shiftOffers, { shiftId: s.id, offeredStaffIds: ids, status: "open", expiresAt: s.startAt, createdBy: user.id });

  // Notify: an in-app message to each caregiver's login, and a text when texting is configured.
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host") ?? "evvorahealth.com"}`;
  const link = `${origin}/offers/${offer.id}`;
  const when = `${dayName(s.startAt)}, ${chicagoRange(s.startAt, s.endAt)}`;
  const [org] = await db.select({ name: schema.organizations.name }).from(schema.organizations).where(eq(schema.organizations.id, await currentOrganizationId(db))).limit(1);
  const logins = await db.select({ id: schema.users.id, staffId: schema.users.staffId }).from(schema.users)
    .where(and(inArray(schema.users.staffId, ids), eq(schema.users.active, true)));
  const phones = await db.select({ id: schema.staff.id, phone: schema.staff.phone }).from(schema.staff).where(inArray(schema.staff.id, ids));
  for (const l of logins) {
    await w.insert(schema.messages, { senderId: user.id, recipientId: l.id, body: `Open shift for you to claim: ${c.client}, ${when}. First to claim gets it: ${link}`, kind: "text" });
  }
  let texted = 0;
  if (smsConfigured()) {
    for (const p of phones) {
      if (!p.phone) continue;
      const r = await sendSms(p.phone, `${org?.name ?? "EVVora"}: an open shift ${when} is offered to you. First to claim it gets it: ${link}`);
      if (r.sent) texted++;
    }
  }
  // A push to the caregiver app: the fixed sentence "New open shift available", nothing else.
  await pushToStaff(db, "open_shift", ids);
  revalidatePath("/scheduling");
  revalidatePath("/messages");
  return {
    ok: true,
    message: `Offered to ${ids.length} eligible DSP${ids.length === 1 ? "" : "s"}${texted ? `, ${texted} by text` : ""}.`,
    offer: { id: offer.id, names: c.candidates.map((x) => x.name), expiresAt: offer.expiresAt.toISOString() },
    texted,
  };
}

export async function withdrawBroadcastOffer(offerId: string): Promise<{ ok?: boolean; message: string }> {
  const user = await requireAbility("schedule");
  const db = await getDb();
  const [o] = await db.select().from(schema.shiftOffers).where(eq(schema.shiftOffers.id, offerId)).limit(1);
  if (!o) return { message: "That offer is gone." };
  if (o.status !== "open") return { message: `This offer was already ${o.status}.` };
  await audited(db, { userId: user.id }).update(schema.shiftOffers, o.id, { status: "withdrawn" });
  revalidatePath("/scheduling");
  return { ok: true, message: "Offer withdrawn." };
}

/**
 * A caregiver claims an offered shift. First claim wins. Eligibility and the guardrail are checked
 * first; then one transaction locks the offer and the shift, re-checks that both are still open and
 * that the caregiver is free, and writes the claim.
 */
export async function claimBroadcastOffer(offerId: string): Promise<{ ok?: boolean; message: string }> {
  const user = await requireUser();
  if (!user.staffId) return { message: "Only a caregiver can claim a shift." };
  try {
    const r = await claimOffer({ userId: user.id, staffId: user.staffId }, offerId);
    return r.ok ? { ok: true, message: r.message } : { message: r.message };
  } finally {
    revalidatePath("/scheduling");
    revalidatePath(`/offers/${offerId}`);
  }
}


/* ------------------------------------------------------------------------------------------------
 * The schedule's inspector (Dec 17, 2026, the four-state mockup): the facts behind one card, read
 * when it opens. Scheduled against actual times, the EVV status, and whether this login may log a
 * manual EVV note for it (an administrator or supervisor who is not the caregiver on it).
 * ---------------------------------------------------------------------------------------------- */

export interface InspectorFacts {
  scheduled: string;
  actual: string | null;
  visitId: string | null;
  evv: "accepted" | "pending" | "exported" | "rejected" | null;
  manual: boolean;
  gps: boolean;
  canLogManual: boolean;
  /** Why the manual note is not offered, when it is not. */
  manualBlocked: string | null;
  locations: { id: string; label: string; address: string; posCode: string | null; isDefault: boolean }[];
}

export async function shiftInspector(shiftId: string): Promise<InspectorFacts | null> {
  const user = await requireAbility("schedule");
  const s = await loadShift(shiftId);
  if (!s) return null;
  const db = await getDb();
  const { visits, clientLocations } = schema;
  const lo = new Date(s.startAt.getTime() - 2 * 3_600_000), hi = new Date(s.startAt.getTime() + 2 * 3_600_000);
  const [v] = await db.select({ id: visits.id, in: visits.clockInAt, out: visits.clockOutAt, evv: visits.evvStatus, manual: visits.manualEntry, lat: visits.clockInLat })
    .from(visits)
    .where(and(ne(visits.status, "void"), or(eq(visits.shiftId, s.id), and(eq(visits.personId, s.personId), eq(visits.staffId, s.staffId), gte(visits.clockInAt, lo), lte(visits.clockInAt, hi)))))
    .limit(1);
  const author = user.role === "admin" || user.role === "supervisor";
  const own = Boolean(user.staffId) && user.staffId === s.staffId;
  const manualBlocked = !author ? "Only an administrator or a supervisor can enter a note manually." : own ? "You cannot log a manual note for a visit you worked." : null;
  const locs = !v && !manualBlocked ? await db.select().from(clientLocations).where(eq(clientLocations.personId, s.personId)) : [];
  const address = (l: typeof clientLocations.$inferSelect) => [l.address1, l.address2, [l.city, l.state, l.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return {
    scheduled: chicagoRange(s.startAt, s.endAt),
    actual: v ? (v.out ? chicagoRange(v.in, v.out) : `${chicagoClock(v.in)}, still clocked in`) : null,
    visitId: v?.id ?? null,
    evv: v ? v.evv : null,
    manual: Boolean(v?.manual),
    gps: v?.lat != null,
    canLogManual: !v && !manualBlocked,
    manualBlocked: v ? null : manualBlocked,
    locations: locs.filter((l) => address(l)).sort((a, b) => Number(b.isDefault) - Number(a.isDefault)).map((l) => ({ id: l.id, label: l.label || l.type, address: address(l), posCode: l.posCode, isDefault: l.isDefault })),
  };
}
