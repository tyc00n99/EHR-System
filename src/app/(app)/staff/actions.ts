"use server";

import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { requireAbility } from "@/lib/auth";
import { hashPassword } from "@/lib/password";
import { decryptField, encryptField, formatSsn } from "@/lib/crypto";
import { availabilityScheduleSchema, credentialSchema, fieldErrors, formToObject, loginSchema, staffSchema, type ActionState } from "@/lib/validation";
import { textLayerFrom } from "@/lib/document-text";
import { categoryForCredential } from "@/lib/staff-documents";
import { storeStaffFile } from "./document-actions";
import { chicagoDate } from "@/lib/pay-period";

function normalize(fd: FormData) {
  const o = formToObject(fd);
  o.active = fd.get("active") === "on" || fd.get("active") === "true";
  o.overtimeExempt = fd.get("overtimeExempt") === "on" || fd.get("overtimeExempt") === "true";
  if (typeof o.umpi === "string") o.umpi = o.umpi.toUpperCase();
  return o;
}

/** Texting consent, only when the form carried the box (the About card does not), so an inline edit never clears it. */
function smsConsentFrom(fd: FormData, before?: boolean | null): { smsConsent?: boolean; smsConsentAt?: Date | null } {
  if (!fd.has("smsConsentField")) return {};
  const on = fd.get("smsConsent") === "on" || fd.get("smsConsent") === "true";
  if (on === Boolean(before)) return { smsConsent: on };
  return { smsConsent: on, smsConsentAt: on ? new Date() : null };
}

function withSsn<T extends { ssn?: string; payRate: number }>(data: T) {
  const { ssn, payRate, ...rest } = data;
  return { ...rest, payRate: payRate.toFixed(2), ...(ssn ? { ssnEncrypted: encryptField(ssn), ssnLast4: ssn.slice(-4) } : {}) };
}

export async function createStaff(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("manage_staff");
  const parsed = staffSchema.safeParse(normalize(fd));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  if (!parsed.data.ssn) return { errors: { ssn: "Required" } };
  const db = await getDb();
  const w = audited(db, { userId: user.id });
  const row = await w.insert(schema.staff, { ...withSsn(parsed.data), ...smsConsentFrom(fd) } as typeof schema.staff.$inferInsert);
  // The starting rate opens the pay history, effective from the hire date.
  await w.insert(schema.staffPayRates, { staffId: row.id, rate: parsed.data.payRate.toFixed(2), effectiveFrom: parsed.data.hireDate, note: "Starting rate", createdBy: user.id });
  revalidatePath("/staff");
  redirect(`/staff/${row.id}`);
}

export async function updateStaff(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("manage_staff");
  const parsed = staffSchema.safeParse(normalize(fd));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  const db = await getDb();
  const values = Object.fromEntries(Object.keys(staffSchema.shape).filter((k) => k !== "ssn" && k !== "payRate").map((k) => [k, (parsed.data as Record<string, unknown>)[k] ?? null]));
  const [before] = await db.select({ payRate: schema.staff.payRate, smsConsent: schema.staff.smsConsent }).from(schema.staff).where(eq(schema.staff.id, id)).limit(1);
  const w = audited(db, { userId: user.id });
  await w.update(schema.staff, id, { ...values, ...withSsn(parsed.data), ...smsConsentFrom(fd, before?.smsConsent) });
  // A rate changed on this form takes effect today; the Pay tab is where a change is back-dated or scheduled.
  if (before && Number(before.payRate) !== parsed.data.payRate) {
    await w.insert(schema.staffPayRates, { staffId: id, rate: parsed.data.payRate.toFixed(2), effectiveFrom: chicagoDate(new Date()), note: "Changed on the staff record", createdBy: user.id });
  }
  revalidatePath("/staff");
  revalidatePath(`/staff/${id}`);
  redirect(`/staff/${id}`);
}

/* ---------- assignments ---------- */

export async function addAssignment(staffId: string, personId: string): Promise<ActionState> {
  const user = await requireAbility("view_team");
  const db = await getDb();
  const [existing] = await db.select().from(schema.assignments).where(and(eq(schema.assignments.staffId, staffId), eq(schema.assignments.personId, personId))).limit(1);
  const w = audited(db, { userId: user.id });
  if (existing) await w.update(schema.assignments, existing.id, { active: true });
  else await w.insert(schema.assignments, { staffId, personId });
  revalidatePath(`/staff/${staffId}`);
  revalidatePath("/clock");
  revalidatePath("/messages");
  return {};
}

export async function endAssignment(id: string, staffId: string): Promise<void> {
  const user = await requireAbility("view_team");
  const db = await getDb();
  await audited(db, { userId: user.id }).update(schema.assignments, id, { active: false });
  revalidatePath(`/staff/${staffId}`);
  revalidatePath("/clock");
  revalidatePath("/messages");
}

/** Records 245D.09, subd. 4a orientation to this person's needs (today unless a date is given). */
export async function markOriented(id: string, staffId: string, date?: string): Promise<void> {
  const user = await requireAbility("view_team");
  const db = await getDb();
  await audited(db, { userId: user.id }).update(schema.assignments, id, { orientedOn: date ?? new Date().toISOString().slice(0, 10) });
  revalidatePath(`/staff/${staffId}`);
  revalidatePath("/clock");
  revalidatePath("/messages");
}

/* ---------- credentials ---------- */

export async function addCredential(staffId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("view_team");
  const parsed = credentialSchema.safeParse({ ...formToObject(fd), staffId });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  // The certificate itself, when one was attached. Checked before the row is written so a bad
  // file does not leave a credential behind with nothing to back it.
  const file = fd.get("file");
  const attached = file instanceof File && file.size > 0 ? file : null;
  // Every personnel-file item except the date of hire has to be backed by a document, so a row
  // cannot be written without one. The licensor reads the paper, not the row.
  // "Meets position requirements" may be shown by a written source instead (a diploma on file,
  // years of experience per the application); everything else needs the paper.
  // Position requirements can rest on a written source; the two first-contact items are dates (Sept 28, 2026). Everything else needs its paper.
  if (!attached && parsed.data.type !== "position_requirements" && !parsed.data.type.startsWith("first_")) return { errors: { file: "Attach the document that shows this" } };
  if (!attached && parsed.data.type === "position_requirements" && !parsed.data.note?.trim()) return { errors: { note: "Say how they meet the requirements, or attach the document" } };
  const db = await getDb();
  const { hours, ...rest } = parsed.data;
  const row = await audited(db, { userId: user.id }).insert(schema.staffCredentials, { ...rest, hours: hours != null ? hours.toFixed(1) : null });
  if (attached) {
    // The form may have read the file already (the fields were filled from it); reuse that text
    // rather than reading the same page twice.
    const read = textLayerFrom(String(fd.get("extractedText") ?? ""), String(fd.get("extractionSummary") ?? ""));
    const stored = await storeStaffFile(user.id, staffId, attached, {
      category: categoryForCredential(rest.type), title: rest.title, credentialId: row.id, read,
    });
    if (stored.error) {
      await audited(db, { userId: user.id }).delete(schema.staffCredentials, row.id);
      return { errors: { file: stored.error } };
    }
  }
  revalidatePath(`/staff/${staffId}`);
  revalidatePath("/staff");
  revalidatePath("/me");
  return { ok: true };
}

export async function deleteCredential(id: string, staffId: string): Promise<void> {
  const user = await requireAbility("view_team");
  const db = await getDb();
  await audited(db, { userId: user.id }).delete(schema.staffCredentials, id);
  revalidatePath(`/staff/${staffId}`);
  revalidatePath("/staff");
}

/* ---------- logins ---------- */

export async function createLogin(staffId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("manage_staff");
  const parsed = loginSchema.safeParse({ ...formToObject(fd), staffId });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  const db = await getDb();
  try {
    await audited(db, { userId: user.id }).insert(schema.users, { email: parsed.data.email.toLowerCase(), role: parsed.data.role, staffId, passwordHash: await hashPassword(parsed.data.password) });
  } catch (e) {
    if (String(e).includes("users_email_idx")) return { errors: { email: "That email already has a login" } };
    throw e;
  }
  revalidatePath(`/staff/${staffId}`);
  return {};
}

export async function updateLogin(userId: string, staffId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("manage_staff");
  const role = String(fd.get("role") ?? "");
  const password = String(fd.get("password") ?? "");
  const active = fd.get("active") === "on";
  if (!["admin", "supervisor", "dsp"].includes(role)) return { errors: { role: "Choose a role" } };
  if (password && password.length < 10) return { errors: { password: "Use at least 10 characters" } };
  if (userId === user.id && (!active || role !== "admin")) return { message: "You cannot deactivate or demote your own login." };
  const db = await getDb();
  await audited(db, { userId: user.id }).update(schema.users, userId, { role: role as "admin" | "supervisor" | "dsp", active, ...(password ? { passwordHash: await hashPassword(password) } : {}) });
  revalidatePath(`/staff/${staffId}`);
  return {};
}

/**
 * Optional sign-in name beside the email (Dec 12, 2026). Lowercase letters, digits, dots, dashes and
 * underscores, 3 to 40 characters, never an "@" so it can never be mistaken for an email. Blank
 * clears it; the email always works.
 */
export async function setLoginUsername(userId: string, staffId: string, raw: string): Promise<{ ok: true; username: string | null } | { ok: false; message: string }> {
  const user = await requireAbility("manage_staff");
  const username = raw.trim().toLowerCase();
  if (username && !/^[a-z0-9][a-z0-9._-]{2,39}$/.test(username)) {
    return { ok: false, message: "Use 3 to 40 letters, numbers, dots, dashes or underscores, starting with a letter or number." };
  }
  const db = await getDb();
  try {
    await audited(db, { userId: user.id }).update(schema.users, userId, { username: username || null });
  } catch (e) {
    if (String(e).includes("users_username_idx")) return { ok: false, message: "Someone else already signs in with that username." };
    throw e;
  }
  revalidatePath(`/staff/${staffId}`);
  return { ok: true, username: username || null };
}

/** Admin-only. Returns the full SSN and records the reveal in the audit log. */
export async function revealSsn(staffId: string): Promise<{ ssn?: string; message?: string }> {
  const user = await requireAbility("manage_staff");
  const db = await getDb();
  const [row] = await db.select({ ssnEncrypted: schema.staff.ssnEncrypted }).from(schema.staff).where(eq(schema.staff.id, staffId)).limit(1);
  if (!row) return { message: "Staff member not found." };
  await audited(db, { userId: user.id }).event("reveal", staffId, "staff", { field: "ssn" });
  await audited(db, { userId: user.id }).phiAccess({ action: "view", resource: "staff", recordId: staffId, meta: { field: "ssn" } });
  return { ssn: formatSsn(decryptField(row.ssnEncrypted)) };
}

/**
 * Replaces a caregiver's whole week in one audited pass, exactly as the client version does — a
 * partial write would leave the schedule describing a week nobody chose.
 */
export async function saveStaffAvailability(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("view_team");
  const staffId = String(fd.get("staffId") ?? "");
  if (!staffId) return { error: "That form is missing which team member it belongs to." };
  let payload: unknown;
  try { payload = JSON.parse(String(fd.get("schedule") ?? "{}")); } catch { return { error: "The schedule could not be read. Reload and try again." }; }
  const parsed = availabilityScheduleSchema.safeParse(payload);
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  const { startDate, endDate, timeZone, windows } = parsed.data;
  const db = await getDb();
  const w = audited(db, { userId: user.id });
  const existing = await db.select({ id: schema.staffAvailability.id }).from(schema.staffAvailability).where(eq(schema.staffAvailability.staffId, staffId));
  for (const row of existing) await w.delete(schema.staffAvailability, row.id);
  for (const win of windows) {
    await w.insert(schema.staffAvailability, { staffId, weekday: win.weekday, startTime: win.startTime, endTime: win.endTime, startDate, endDate: endDate ?? null, timeZone });
  }
  revalidatePath(`/staff/${staffId}`);
  revalidatePath("/scheduling");
  return { ok: true, message: windows.length ? "Availability saved." : "Availability cleared." };
}

/**
 * "Send password reset" on the staff record's Login tab: emails this login the same 30-minute
 * link the Forgot password page sends. Says plainly when email is not set up rather than pretending.
 */
export async function sendLoginReset(staffId: string): Promise<{ ok?: boolean; message: string }> {
  await requireAbility("manage_staff");
  const { emailConfigured, requestPasswordReset } = await import("@/lib/reset");
  if (!emailConfigured()) return { message: "Email is not set up, so no link can be sent. Set a temporary password instead." };
  const db = await getDb();
  const [login] = await db.select({ email: schema.users.email, active: schema.users.active }).from(schema.users).where(eq(schema.users.staffId, staffId)).limit(1);
  if (!login) return { message: "This person has no login yet." };
  if (!login.active) return { message: "This login is turned off. Reactivate it first." };
  const { headers } = await import("next/headers");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  await requestPasswordReset(login.email, `${proto}://${host}`);
  return { ok: true, message: `Reset link sent to ${login.email}. It works for 30 minutes.` };
}
