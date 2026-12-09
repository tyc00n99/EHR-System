"use server";

import { and, eq, gt, gte, lt, lte, ne, or } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { getAgreement } from "@/db/queries";
import { requireAbility } from "@/lib/auth";
import { checkEligibility } from "@/lib/shift-eligibility";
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
  if (["daily", "weekly", "monthly"].includes(view)) (await cookies()).set("ehr.schedule.view", view, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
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
