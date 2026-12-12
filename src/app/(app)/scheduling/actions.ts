"use server";

import { and, eq, gt, gte, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { getAgreement } from "@/db/queries";
import { requireAbility } from "@/lib/auth";
import { checkEligibility, hasClash } from "@/lib/shift-eligibility";
import { serviceTypeId, serviceTypeLabel } from "@/lib/hcpcs";
import { chicagoDate } from "@/lib/pay-period";
import { guardrailFor, suggestReplacement } from "@/lib/shift-guardrail-server";
import type { GuardrailCheck } from "@/lib/shift-guardrail";
import { fromLocalInput } from "@/lib/format";
import { fieldErrors, formToObject, shiftSchema, type ActionState } from "@/lib/validation";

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
  const first = new Date(d.date + "T12:00:00Z");
  const days = d.weekdays.length ? [...new Set(d.weekdays)].sort((a, b) => a - b) : [first.getUTCDay()];
  const dates: string[] = [];
  const weekStart = new Date(first); weekStart.setUTCDate(weekStart.getUTCDate() - first.getUTCDay());
  for (let week = 0; week < d.repeatWeeks; week++) {
    for (const wd of days) {
      const day = new Date(weekStart); day.setUTCDate(weekStart.getUTCDate() + week * 7 + wd);
      const iso = day.toISOString().slice(0, 10);
      if (iso < d.date || iso > agreement.endDate) continue;
      dates.push(iso);
    }
  }
  if (dates.length === 0) return { errors: { date: "That combination lands on no dates before the agreement ends." } };
  // The 245D guardrail runs on every date before anything is written, so a blocked caregiver
  // cannot be published by skipping the drawer.
  for (const iso of dates) {
    const g = await guardrailFor(d.staffId, d.personId, fromLocalInput(`${iso}T${d.start}`), fromLocalInput(`${iso}T${d.end}`));
    const blocker = g?.checks.find((c) => c.state === "blocker");
    if (blocker) return { errors: { staffId: `${blocker.label}: ${blocker.detail}` }, message: `Not eligible on ${iso}. ${blocker.label}: ${blocker.detail}` };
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
  });
  revalidatePath("/scheduling");
  revalidatePath("/");
  if (!created.length) return { message: "No shifts created. The caregiver already has a shift at that time or the agreement has ended." };
  return { ok: true, message: `${created.length} event${created.length === 1 ? "" : "s"} scheduled.${eligibility.warning ? ` ${eligibility.warning}` : ""}` };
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
  const [org] = await db.select().from(schema.organizations).limit(1);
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
export async function checkShiftDraft(input: { staffId: string; personId: string; date: string; start: string; end: string }): Promise<{
  checks: GuardrailCheck[]; blocked: boolean; pending: boolean; staffName: string;
  suggestion: { staffId: string; name: string; hours: number; cap: number } | null;
} | null> {
  await requireAbility("schedule");
  if (!input.staffId || !input.personId || !/^\d{4}-\d{2}-\d{2}$/.test(input.date) || !/^\d{2}:\d{2}$/.test(input.start) || !/^\d{2}:\d{2}$/.test(input.end)) return null;
  const startAt = fromLocalInput(`${input.date}T${input.start}`);
  let endAt = fromLocalInput(`${input.date}T${input.end}`);
  if (endAt <= startAt) endAt = new Date(endAt.getTime() + 86_400_000);
  const g = await guardrailFor(input.staffId, input.personId, startAt, endAt);
  if (!g) return null;
  const suggestion = g.blocked || g.pending ? await suggestReplacement(input.personId, startAt, endAt, input.staffId) : null;
  return { checks: g.checks, blocked: g.blocked, pending: g.pending, staffName: g.staffName, suggestion };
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
  const [org] = await db.select().from(schema.organizations).limit(1);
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
  return Number(r?.used ?? 0);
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
    .filter((a) => a.startDate <= day && a.endDate >= day);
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

export async function swapShiftClient(shiftId: string, targetPersonId: string): Promise<{ ok?: boolean; message: string; undo?: ShiftSnapshot }> {
  const user = await requireAbility("schedule");
  const s = await loadShift(shiftId);
  if (!s) return { message: "That shift is gone." };
  if (await liveVisit(s)) return { message: "A caregiver is clocked in on this visit. Live visits can't be swapped in place." };
  if (s.status !== "scheduled") return { message: "Only a scheduled shift can change client." };
  const p = await planSwap(s, targetPersonId);
  if (p.blocked || !p.agreementId) return { message: p.checks.find((c) => c.state === "block")?.detail ?? "The pre-check did not pass." };
  const db = await getDb();
  await audited(db, { userId: user.id }).update(shifts, s.id, { personId: targetPersonId, serviceAgreementId: p.agreementId });
  revalidatePath("/scheduling");
  return { ok: true, message: `Switched to ${p.toName}${p.switchTo ? `, now ${p.switchTo}` : ""}.`, undo: snap(s) };
}

/** Puts a shift back the way a Point & Ask change found it. Refuses once the visit has started. */
export async function restoreShift(prev: ShiftSnapshot): Promise<{ ok?: boolean; message: string }> {
  const user = await requireAbility("schedule");
  const s = await loadShift(prev.shiftId);
  if (!s) return { message: "That shift is gone." };
  if (s.status !== "scheduled" || (await liveVisit(s))) return { message: "The visit has started, so it can't be undone here." };
  const startAt = new Date(prev.startAt), endAt = new Date(prev.endAt);
  if (await hasClash(prev.staffId, startAt, endAt, s.id)) return { message: "The caregiver has been booked in that slot since. Nothing was changed." };
  const db = await getDb();
  await audited(db, { userId: user.id }).update(shifts, s.id, { personId: prev.personId, staffId: prev.staffId, serviceAgreementId: prev.serviceAgreementId, startAt, endAt });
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

export interface CoverCandidate { staffId: string; name: string; weekHours: number; projected: number; nearOt: boolean }

/**
 * Caregivers who can take this shift: active, on the client's care team and oriented to them, no
 * guardrail blocker, nobody else booked in that window. Lowest weekly hours first.
 */
export async function findDspCover(shiftId: string): Promise<{ error: string } | { client: string; range: string; candidates: CoverCandidate[]; excluded: number }> {
  await requireAbility("schedule");
  const s = await loadShift(shiftId);
  if (!s) return { error: "That shift is gone." };
  if (await liveVisit(s)) return { error: "A caregiver is clocked in on this visit, so cover can't be swapped in." };
  if (s.status !== "scheduled") return { error: "Only a scheduled shift can be covered." };
  const db = await getDb();
  const { staff, assignments, organizations, people } = schema;
  const [[org], [p], active, team] = await Promise.all([
    db.select({ workweekStartDay: organizations.workweekStartDay }).from(organizations).limit(1),
    db.select({ f: people.firstName, l: people.lastName }).from(people).where(eq(people.id, s.personId)).limit(1),
    db.select({ id: staff.id }).from(staff).where(eq(staff.active, true)),
    db.select({ staffId: assignments.staffId, orientedOn: assignments.orientedOn, f: staff.firstName, l: staff.lastName })
      .from(assignments).innerJoin(staff, eq(staff.id, assignments.staffId))
      .where(and(eq(assignments.personId, s.personId), eq(assignments.active, true), eq(staff.active, true))),
  ]);
  const shiftHours = (s.endAt.getTime() - s.startAt.getTime()) / 3_600_000;
  const candidates: CoverCandidate[] = [];
  for (const t of team) {
    if (t.staffId === s.staffId || !t.orientedOn) continue;
    if (await hasClash(t.staffId, s.startAt, s.endAt, s.id)) continue;
    const g = await guardrailFor(t.staffId, s.personId, s.startAt, s.endAt);
    if (!g || g.blocked) continue;
    const weekHours = await scheduledWeekHours(t.staffId, s.startAt, org?.workweekStartDay ?? 0);
    const projected = weekHours + shiftHours;
    candidates.push({ staffId: t.staffId, name: `${t.f} ${t.l}`, weekHours: Math.round(weekHours * 10) / 10, projected: Math.round(projected * 10) / 10, nearOt: projected >= 40 });
  }
  candidates.sort((a, b) => a.weekHours - b.weekHours || a.name.localeCompare(b.name));
  const others = active.filter((a) => a.id !== s.staffId).length;
  return { client: p ? `${p.f} ${p.l}` : "this client", range: chicagoRange(s.startAt, s.endAt), candidates: candidates.slice(0, 5), excluded: Math.max(0, others - candidates.length) };
}

export async function assignDspCover(shiftId: string, staffId: string): Promise<{ ok?: boolean; message: string; undo?: ShiftSnapshot }> {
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
  revalidatePath("/scheduling");
  return { ok: true, message: `${g?.staffName ?? "Caregiver"} is covering ${chicagoRange(s.startAt, s.endAt)}.`, undo: snap(s) };
}

/** Drag-to-reschedule and Quick Edit's times. Rejects a live visit and any overlap for the caregiver. */
export async function rescheduleShift(shiftId: string, startIso: string, endIso: string): Promise<{ ok?: boolean; message: string; undo?: ShiftSnapshot }> {
  const user = await requireAbility("schedule");
  const s = await loadShift(shiftId);
  if (!s) return { message: "That shift is gone." };
  if (await liveVisit(s)) return { message: "A caregiver is clocked in on this visit. Live EVV times can't be moved." };
  if (s.status !== "scheduled") return { message: "Only a scheduled shift can be moved." };
  const startAt = new Date(startIso), endAt = new Date(endIso);
  if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime()) || endAt <= startAt) return { message: "The end has to come after the start." };
  if (endAt.getTime() - startAt.getTime() > 24 * 3_600_000) return { message: "A shift can't run past 24 hours." };
  if (await hasClash(s.staffId, startAt, endAt, s.id)) return { message: "The caregiver already has a shift in that window." };
  const g = await guardrailFor(s.staffId, s.personId, startAt, endAt);
  const block = g?.checks.find((c) => c.state === "blocker");
  if (block) return { message: `${block.label}: ${block.detail}` };
  const db = await getDb();
  await audited(db, { userId: user.id }).update(shifts, s.id, { startAt, endAt });
  revalidatePath("/scheduling");
  return { ok: true, message: `Moved to ${chicagoRange(startAt, endAt)}.`, undo: snap(s) };
}
