"use server";

import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { getPerson, getOrganization } from "@/db/queries";
import { aiConfigured, explainAiError, extractAgreementFromPdf, type ExtractedAgreement } from "@/lib/ai/extract-agreement";
import { readIntakeDocument, readable, type IntakeRead } from "@/lib/ai/read-document";
import { requireAbility } from "@/lib/auth";
import { issueClientCode } from "@/lib/client-code";
import { decryptField } from "@/lib/crypto";
import { getFile, putFile } from "@/lib/storage";
import { textLayerFrom } from "@/lib/document-text";
import { parseMedication } from "@/lib/intake-bundle";
import { z } from "zod";
import { ensureClientChannels } from "@/db/message-queries";
import { agreementSchema, fieldErrors, formToObject, personSchema, type ActionState, activityLibrarySchema } from "@/lib/validation";

const intakeBundleSchema = z.object({
  diagnoses: z.array(z.object({ code: z.string().max(20).nullable(), description: z.string().min(1).max(300) })).max(30),
  medications: z.array(z.string().min(1).max(300)).max(40),
});

export async function createPerson(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("manage_people");
  const parsed = personSchema.safeParse({ ...formToObject(fd), medicationSupport: fd.get("medicationSupport") === "true", smsConsent: fd.get("smsConsent") === "true" });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  // What the referral reader found, saved with the client when its box is ticked (Dec 12, 2026).
  const bundle = intakeBundleSchema.safeParse(JSON.parse(String(fd.get("intakeBundle") ?? "") || '{"diagnoses":[],"medications":[]}'));
  if (!bundle.success) return { message: "The extracted records could not be read. Read the packet again." };
  const saveDx = fd.get("saveDiagnoses") === "true" ? bundle.data.diagnoses : [];
  const saveMeds = fd.get("saveMedications") === "true" ? bundle.data.medications : [];
  const packetPath = fd.get("savePacket") === "true" ? String(fd.get("intakePacket") ?? "") : "";
  if (packetPath && !packetPath.startsWith(pendingPrefix(user.id))) return { message: "That packet belongs to another upload. Read it again." };
  const packetName = String(fd.get("intakePacketName") ?? "Referral packet").slice(0, 200);
  const layer = textLayerFrom(String(fd.get("intakeText") ?? "").slice(0, 60_000), String(fd.get("intakeSummary") ?? ""));

  const db = await getDb();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
  let id: string;
  try {
    // One transaction: the client, their diagnoses, their medications and the packet are saved together or not at all.
    id = await db.transaction(async (tx) => {
      const log = audited(tx, { userId: user.id });
      const person = await log.insert(schema.people, { ...parsed.data, medicationSupport: parsed.data.medicationSupport || saveMeds.length > 0 });
      for (const [i, d] of saveDx.entries()) {
        await log.insert(schema.clientDiagnoses, { personId: person.id, icdCode: d.code?.trim() ?? "", description: d.description.trim(), isPrimary: i === 0 });
      }
      for (const m of saveMeds) {
        const med = parseMedication(m);
        await log.insert(schema.medications, { personId: person.id, ...med, times: [], startDate: today, instructions: "From the referral packet. Confirm against the prescriber's order and set the times." });
      }
      if (packetPath) {
        const [type] = await tx.select({ id: schema.documentTypes.id }).from(schema.documentTypes).where(eq(schema.documentTypes.key, "other")).limit(1);
        const ext = packetPath.match(/\.[a-z]+$/i)?.[0] ?? "";
        const rel = `clients/${person.id}/${randomUUID()}${ext}`;
        const [moved] = await tx.update(schema.storedFiles).set({ path: rel }).where(eq(schema.storedFiles.path, packetPath)).returning({ size: schema.storedFiles.sizeBytes, type: schema.storedFiles.contentType });
        if (!moved) throw new IntakeError("The packet is no longer waiting to be filed. Untick it, or read the packet again.");
        await log.insert(schema.clientDocuments, {
          ...(layer ?? {}),
          personId: person.id, documentTypeId: type?.id ?? null, category: "other", title: "Referral packet",
          fileName: packetName, filePath: rel, mimeType: moved.type, sizeBytes: moved.size, effectiveOn: today,
          note: "Filed from the referral intake.", uploadedBy: user.id,
        });
      }
      return person.id;
    });
  } catch (e) {
    if (e instanceof IntakeError) return { message: e.message };
    if (String(e).includes("people_pmi_idx")) return { errors: { pmi: "A client with this PMI number already exists" } };
    throw e;
  }
  // Every client gets their own channel in Messages; its members are whoever is assigned to them.
  await ensureClientChannels(user.id);
  const org = await getOrganization();
  const issued = await issueClientCode(db, user.id, { id, firstName: parsed.data.firstName, phone: parsed.data.phone ?? null, smsConsent: parsed.data.smsConsent }, org.name);
  revalidatePath("/clients");
  redirect(`/clients/${id}?code=${issued.texted ? "texted" : issued.code}`);
}

class IntakeError extends Error {}

export async function updatePerson(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("manage_people");
  const parsed = personSchema.safeParse({ ...formToObject(fd), medicationSupport: fd.get("medicationSupport") === "true", smsConsent: fd.get("smsConsent") === "true" });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  const db = await getDb();
  const values = Object.fromEntries(Object.keys(personSchema.shape).map((k) => [k, (parsed.data as Record<string, unknown>)[k] ?? null]));
  await audited(db, { userId: user.id }).update(schema.people, id, values);
  revalidatePath("/clients");
  revalidatePath(`/clients/${id}`);
  redirect(`/clients/${id}`);
}

/** Generates a new six-digit signing code for the person. The hash verifies it; an encrypted copy lets an admin read it back. */
export async function setClientCode(personId: string): Promise<{ code?: string; texted?: boolean; message?: string; referenceError?: string }> {
  const user = await requireAbility("manage_people");
  const person = await getPerson(personId);
  if (!person) return { message: "Client not found." };
  const db = await getDb();
  const org = await getOrganization();
  const issued = await issueClientCode(db, user.id, { id: personId, firstName: person.firstName, phone: person.phone, smsConsent: person.smsConsent }, org.name);
  revalidatePath(`/clients/${personId}`);
  return { code: issued.code, texted: issued.texted, message: issued.texted ? undefined : issued.reason, referenceError: issued.referenceError };
}

/**
 * Reads back a client's current signing code.
 *
 * The code is a control against a caregiver signing on the client's behalf, so looking at one is a
 * deliberate act: admins and supervisors only, and every reveal lands in the audit log against the
 * client's record. Same treatment as a staff SSN.
 */
export async function revealClientCode(personId: string): Promise<{ code?: string; message?: string }> {
  const user = await requireAbility("manage_people");
  const db = await getDb();
  const [row] = await db
    .select({ enc: schema.people.signatureCodeEncrypted, hash: schema.people.signatureCodeHash })
    .from(schema.people)
    .where(eq(schema.people.id, personId))
    .limit(1);
  if (!row) return { message: "Client not found." };
  if (!row.hash) return { message: "No signing code has been issued yet." };
  if (!row.enc) return { message: "This code was issued before codes were kept readable. Generate a new one to get a reference copy." };
  await audited(db, { userId: user.id }).event("reveal", personId, "people", { field: "signatureCode" });
  try {
    return { code: decryptField(row.enc) };
  } catch {
    return { message: "The stored code could not be read. Generate a new one." };
  }
}

export async function createAgreement(personId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("manage_people");
  const parsed = agreementSchema.safeParse({ ...formToObject(fd), personId, modifiers: fd.getAll("modifiers[]").map(String) });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  const db = await getDb();
  const { unitRate, ...rest } = parsed.data;
  await audited(db, { userId: user.id }).insert(schema.serviceAgreements, { ...rest, unitRate: unitRate.toFixed(2), unitMinutes: 15 });
  revalidatePath(`/clients/${personId}`);
  if (fd.get("stay")) return { ok: true };
  redirect(`/clients/${personId}`);
}

export async function setAgreementStatus(id: string, personId: string, status: "active" | "cancelled" | "exhausted" | "expired") {
  const user = await requireAbility("manage_people");
  const db = await getDb();
  await audited(db, { userId: user.id }).update(schema.serviceAgreements, id, { status });
  revalidatePath(`/clients/${personId}`);
}

/** Archives (or restores) an agreement. Only non-active ones can be archived; the row and its visits stay. */
export async function setAgreementArchived(id: string, personId: string, archived: boolean): Promise<ActionState> {
  const user = await requireAbility("manage_people");
  const db = await getDb();
  const [a] = await db.select().from(schema.serviceAgreements).where(eq(schema.serviceAgreements.id, id)).limit(1);
  if (!a || a.personId !== personId) return { message: "Agreement not found." };
  if (archived && a.status === "active") return { message: "Cancel or expire the agreement before archiving it." };
  await audited(db, { userId: user.id }).update(schema.serviceAgreements, id, archived ? { archivedAt: new Date(), archivedBy: user.id } : { archivedAt: null, archivedBy: null });
  revalidatePath(`/clients/${personId}`);
  revalidatePath("/agreements");
  return { ok: true };
}

export interface ExtractState extends ActionState {
  extracted?: ExtractedAgreement;
  documentPath?: string;
  documentName?: string;
  pmiMismatch?: boolean;
  /** The record the letter is being checked against, for the review's name and PMI cards. */
  client?: { firstName: string; lastName: string; pmi: string; caseManagerName: string | null };
  /** Bumps on every read, so the review knows a Re-extract landed even when the result is identical. */
  readId?: number;
}

/** Stores the uploaded service agreement PDF and asks Claude to read the billing details out of it. */
export async function extractAgreement(personId: string, _prev: ExtractState, fd: FormData): Promise<ExtractState> {
  await requireAbility("manage_people");
  if (!aiConfigured()) return { message: "AI extraction is off. An admin can turn it on by adding ANTHROPIC_API_KEY to the app's environment settings and redeploying. You can still type the authorization in by hand." };
  const file = fd.get("document");
  if (!(file instanceof File) || file.size === 0) return { message: "Choose a PDF first." };
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) return { message: "Only PDF files are supported." };
  if (file.size > 20 * 1024 * 1024) return { message: "The PDF is larger than 20 MB." };

  const person = await getPerson(personId);
  if (!person) return { message: "Client not found." };

  const client = { firstName: person.firstName, lastName: person.lastName, pmi: person.pmi, caseManagerName: person.caseManagerName };
  const buffer = Buffer.from(await file.arrayBuffer());
  const relPath = `agreements/${randomUUID()}.pdf`;
  await putFile(relPath, new Uint8Array(buffer), "application/pdf");

  try {
    const extracted = await extractAgreementFromPdf(buffer);
    const pmiMismatch = Boolean(extracted.pmi && extracted.pmi.replace(/\D/g, "") !== person.pmi);
    return { extracted, documentPath: relPath, documentName: file.name, pmiMismatch, client, readId: Date.now() };
  } catch (e) {
    return { message: explainAiError(e), documentPath: relPath, documentName: file.name, client, readId: Date.now() };
  }
}

const reviewedAgreementSchema = z.object({
  documentPath: z.string().regex(/^agreements\/[0-9a-f-]+\.pdf$/),
  documentName: z.string().max(200),
  agreementNumber: z.string().trim().min(1, "Enter the agreement number"),
  county: z.string().trim().min(1, "Enter the county"),
  startDate: z.string(),
  endDate: z.string(),
  caseManagerName: z.string().trim().max(200),
  caseManagerPhone: z.string().trim().max(40),
  lines: z.array(z.object({ serviceCode: z.string(), modifiers: z.array(z.string()), authorizedUnits: z.union([z.number(), z.string()]), unitRate: z.union([z.number(), z.string()]), startDate: z.string().nullable(), endDate: z.string().nullable() })).max(20),
});

/**
 * Saves a reviewed DHS service agreement from the split-pane review (Dec 12, 2026): one agreement per
 * service line the reviewer kept, the letter filed under the client's Documents, and the case manager
 * updated when the letter names a different one. All of it in one transaction, all of it audited.
 * Errors come back keyed by the review's field ids (`agreementNumber`, `line:1`) so the right card
 * turns amber.
 */
export async function saveReviewedAgreement(personId: string, payload: string): Promise<ActionState> {
  const user = await requireAbility("manage_people");
  let raw: unknown;
  try { raw = JSON.parse(payload); } catch { return { message: "The review could not be read. Try again." }; }
  const parsed = reviewedAgreementSchema.safeParse(raw);
  if (!parsed.success) return { errors: fieldErrors(parsed.error), message: "Check the highlighted fields." };
  const r = parsed.data;
  if (!r.lines.length) return { message: "Keep at least one service line to save." };
  const person = await getPerson(personId);
  if (!person) return { message: "Client not found." };

  const errors: Record<string, string> = {};
  const rows = r.lines.map((l, i) => {
    const one = agreementSchema.safeParse({
      personId, agreementNumber: r.agreementNumber, serviceCode: l.serviceCode, modifiers: l.modifiers.map((m) => m.toUpperCase()),
      authorizedUnits: l.authorizedUnits, unitRate: l.unitRate, startDate: l.startDate || r.startDate, endDate: l.endDate || r.endDate,
      authorizingCounty: r.county, documentPath: r.documentPath, documentName: r.documentName,
    });
    if (!one.success) {
      const issue = one.error.issues[0];
      const key = String(issue.path[0] ?? "");
      if (key === "startDate" || key === "endDate") errors.period = issue.message;
      else if (key === "agreementNumber" || key === "authorizingCounty") errors[key === "authorizingCounty" ? "county" : key] = issue.message;
      else errors[`line:${i}`] = issue.message;
      return null;
    }
    return one.data;
  });
  if (Object.keys(errors).length) return { errors, message: "Check the highlighted fields." };

  const db = await getDb();
  const existing = await db.select({ code: schema.serviceAgreements.serviceCode, mods: schema.serviceAgreements.modifiers })
    .from(schema.serviceAgreements)
    .where(and(eq(schema.serviceAgreements.personId, personId), eq(schema.serviceAgreements.agreementNumber, r.agreementNumber)));
  rows.forEach((row, i) => {
    if (row && existing.some((e) => e.code === row.serviceCode && e.mods.join(" ") === row.modifiers.join(" "))) errors[`line:${i}`] = "Already on file for this client";
  });
  if (Object.keys(errors).length) return { errors, message: "Part of this agreement is already on file. Untick those lines or close the review." };

  const file = await getFile(r.documentPath);
  if (!file) return { message: "The uploaded letter is no longer available. Upload it again." };
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());

  await db.transaction(async (tx) => {
    const log = audited(tx, { userId: user.id });
    for (const row of rows) {
      const { unitRate, ...rest } = row!;
      await log.insert(schema.serviceAgreements, { ...rest, unitRate: unitRate.toFixed(2), unitMinutes: 15 });
    }
    // The letter itself, filed on the record so nobody uploads it twice.
    const [type] = await tx.select({ id: schema.documentTypes.id }).from(schema.documentTypes).where(eq(schema.documentTypes.key, "other")).limit(1);
    const rel = `clients/${personId}/${randomUUID()}.pdf`;
    await putFile(rel, file.bytes, "application/pdf", tx);
    await log.insert(schema.clientDocuments, {
      personId, documentTypeId: type?.id ?? null, category: "other", title: `Service agreement ${r.agreementNumber}`.slice(0, 200),
      fileName: r.documentName || "service-agreement.pdf", filePath: rel, mimeType: "application/pdf", sizeBytes: file.sizeBytes,
      effectiveOn: rows[0]!.startDate || today, note: "Filed from the service agreement review.", uploadedBy: user.id,
    });
    const cm = r.caseManagerName;
    if (cm && cm !== person.caseManagerName) {
      await log.update(schema.people, personId, { caseManagerName: cm, ...(r.caseManagerPhone ? { caseManagerPhone: r.caseManagerPhone } : {}) });
    }
  });
  revalidatePath(`/clients/${personId}`);
  revalidatePath("/agreements");
  return { ok: true, message: `${rows.length} authorization${rows.length === 1 ? "" : "s"} saved and the letter filed under Documents.` };
}

/** One-click status change from the record header. Discharge records the date. */
export async function setPersonStatus(personId: string, status: "intake" | "active" | "discharged"): Promise<ActionState> {
  const user = await requireAbility("manage_people");
  const db = await getDb();
  await audited(db, { userId: user.id }).update(schema.people, personId, { status, dischargedOn: status === "discharged" ? new Date().toISOString().slice(0, 10) : null });
  revalidatePath(`/clients/${personId}`);
  revalidatePath("/clients");
  return { message: status === "discharged" ? "Client discharged." : status === "active" ? "Client is active." : "Client moved to intake." };
}

export async function setMedicationSupport(personId: string, on: boolean): Promise<ActionState> {
  const user = await requireAbility("manage_people");
  const db = await getDb();
  await audited(db, { userId: user.id }).update(schema.people, personId, { medicationSupport: on });
  revalidatePath(`/clients/${personId}`);
  return { message: on ? "Medication support turned on. The Medical tab is now visible." : "Medication support turned off." };
}

/** Replace a person's daily-activity library (one statement per line; {name} is filled with the first name). */
export async function setActivityLibrary(personId: string, text: string): Promise<ActionState> {
  const user = await requireAbility("manage_people");
  const activities = text.split("\n").map((l) => l.replace(/^[-•\s]+/, "").trim()).filter(Boolean);
  const parsed = activityLibrarySchema.safeParse({ personId, activities });
  if (!parsed.success) return { message: "Each activity needs 3 to 240 characters, at most 60 lines." };
  const db = await getDb();
  await audited(db, { userId: user.id }).update(schema.people, personId, { activityLibrary: parsed.data.activities });
  revalidatePath(`/clients/${personId}`);
  return { message: parsed.data.activities.length ? `${parsed.data.activities.length} activities saved.` : "Library cleared. The default list is back." };
}

const agreementEditSchema = agreementSchema;

/** Edit an existing agreement. Units, dates, and rate change when the county amends the SA. */
export async function updateAgreement(agreementId: string, personId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("manage_people");
  const parsed = agreementEditSchema.safeParse({ ...formToObject(fd), personId, modifiers: fd.getAll("modifiers[]").map(String) });
  if (!parsed.success) return { errors: fieldErrors(parsed.error), message: "Check the highlighted fields." };
  const status = String(fd.get("status") ?? "active");
  if (!["active", "exhausted", "expired", "cancelled"].includes(status)) return { errors: { status: "Choose a status" } };
  const db = await getDb();
  const { unitRate, personId: _p, documentPath: _d, documentName: _n, ...rest } = parsed.data;
  void _p; void _d; void _n;
  // Entering the county's renewal on this agreement (a later end date) closes the renewal bridge.
  const [before] = await db.select({ endDate: schema.serviceAgreements.endDate, renewalRequestedOn: schema.serviceAgreements.renewalRequestedOn }).from(schema.serviceAgreements).where(eq(schema.serviceAgreements.id, agreementId)).limit(1);
  const renewed = Boolean(before?.renewalRequestedOn) && rest.endDate > before!.endDate;
  await audited(db, { userId: user.id }).update(schema.serviceAgreements, agreementId, {
    ...rest, unitRate: unitRate.toFixed(2), status: status as "active" | "exhausted" | "expired" | "cancelled",
    ...(renewed ? { renewalRequestedOn: null, renewalMarkedBy: null, renewalNote: null } : {}),
  });
  revalidatePath(`/clients/${personId}`);
  if (fd.get("stay")) return { ok: true };
  redirect(`/clients/${personId}?tab=overview#authorizations`);
}

export interface IntakeReadState {
  read?: IntakeRead; fileName?: string; message?: string; readId?: number;
  /** Where the packet waits until the client is created, so it can be filed without a second upload. */
  pendingPath?: string;
}

/** Packets read before a client exists wait here, under the reader's own user id. */
const pendingPrefix = (userId: string) => `intake/pending/${userId}/`;

/**
 * Reads a referral packet, CSSP or prior record before a client exists, so the new-client form
 * fills in from it. The person reviews the draft and saves; the packet waits under a pending path
 * and is filed under Documents with the client when "File the packet" is ticked.
 */
export async function readIntakeFile(_prev: IntakeReadState, fd: FormData): Promise<IntakeReadState> {
  const user = await requireAbility("manage_people");
  const readId = Date.now();
  if (!aiConfigured()) return { readId, message: "Document reading is off. An admin can turn it on by adding ANTHROPIC_API_KEY to the app's environment settings and redeploying. You can still type the client in by hand." };
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { readId, message: "Choose a file first." };
  if (file.size > 25 * 1024 * 1024) return { readId, message: "Files must be under 25 MB" };
  if (!readable(file.type, file.name)) return { readId, message: "Use a PDF or a photo. Word documents and HEIC images cannot be read." };
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const read = await readIntakeDocument(bytes, file.type || "application/pdf", file.name);
    // Keep the packet so "File it under Documents" can move it onto the record when it is created.
    const ext = file.name.toLowerCase().match(/\.(pdf|png|jpe?g|webp|gif)$/)?.[0] ?? (file.type === "application/pdf" ? ".pdf" : "");
    const pendingPath = `${pendingPrefix(user.id)}${randomUUID()}${ext}`;
    await putFile(pendingPath, bytes, file.type || "application/pdf");
    return { readId, read, fileName: file.name, pendingPath };
  } catch (e) {
    return { readId, fileName: file.name, message: explainAiError(e) };
  }
}

/**
 * Records that a caregiver was oriented to this client today (Chicago date), from the chart's Needs
 * attention list. The assignment must belong to the client named, because the id comes from the page.
 */
export async function markClientOriented(assignmentId: string, personId: string): Promise<ActionState> {
  const user = await requireAbility("manage_people");
  const db = await getDb();
  const [a] = await db.select({ id: schema.assignments.id, personId: schema.assignments.personId, staffId: schema.assignments.staffId, orientedOn: schema.assignments.orientedOn, active: schema.assignments.active }).from(schema.assignments).where(eq(schema.assignments.id, assignmentId)).limit(1);
  if (!a || a.personId !== personId || !a.active) return { message: "That assignment was not found." };
  if (a.orientedOn) return { ok: true, message: "Already oriented." };
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
  await audited(db, { userId: user.id }).update(schema.assignments, assignmentId, { orientedOn: today });
  revalidatePath(`/clients/${personId}`);
  revalidatePath(`/staff/${a.staffId}`);
  revalidatePath("/clients");
  revalidatePath("/clock");
  return { ok: true, message: "Orientation recorded for today." };
}
