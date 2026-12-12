"use server";

import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { getOrganization } from "@/db/queries";
import { aiConfigured, explainAiError, extractAgreementFromPdf } from "@/lib/ai/extract-agreement";
import { requireAbility } from "@/lib/auth";
import { issueClientCode } from "@/lib/client-code";
import { parseCsv, readRoster, normalizePmi, type MigrationSource } from "@/lib/migration/roster";
import { activateReadyClients, attestOrientations, importRoster, loadMigrationClients } from "@/lib/migration/server";
import { readXlsx } from "@/lib/migration/xlsx";
import { smsConfigured } from "@/lib/sms";
import { putFile } from "@/lib/storage";
import type { ExtractState } from "../actions";
import { uploadClientDocument } from "../document-actions";

const SOURCES: MigrationSource[] = ["caretap", "hhaexchange", "csv"];
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const refresh = () => { revalidatePath("/clients/migrate"); revalidatePath("/clients"); };

export interface MigrateResult { ok?: boolean; message?: string; problems?: string[] }

/** The source the agency is moving from, and the day it switches. Labels only. */
export async function setMigrationSettings(source: string, cutover: string | null): Promise<MigrateResult> {
  const user = await requireAbility("manage_people");
  const src = SOURCES.includes(source as MigrationSource) ? source : "csv";
  if (cutover && !/^\d{4}-\d{2}-\d{2}$/.test(cutover)) return { message: "Choose a cutover date." };
  const db = await getDb();
  const org = await getOrganization();
  await audited(db, { userId: user.id }).update(schema.organizations, org.id, { migrationSource: src, migrationCutover: cutover });
  revalidatePath("/clients/migrate");
  return { ok: true };
}

/** One export file (CSV, TSV or Excel) from the old system: clients, authorizations, caregivers, weekly visits. */
export async function importExport(fd: FormData): Promise<MigrateResult> {
  const user = await requireAbility("manage_people");
  const file = fd.get("file");
  const source = SOURCES.includes(String(fd.get("source")) as MigrationSource) ? (String(fd.get("source")) as MigrationSource) : "csv";
  if (!(file instanceof File) || file.size === 0) return { message: "Choose an export file." };
  if (file.size > 15 * 1024 * 1024) return { message: `${file.name} is larger than 15 MB. Export one program at a time.` };
  const name = file.name.toLowerCase();
  let table: string[][];
  try {
    if (name.endsWith(".xlsx")) table = readXlsx(new Uint8Array(await file.arrayBuffer()));
    else if (name.endsWith(".xls")) return { message: `${file.name} is an old Excel file. Save it as .xlsx or .csv and drop it again.` };
    else table = parseCsv(await file.text());
  } catch (e) {
    return { message: `${file.name} could not be read${e instanceof Error ? `: ${e.message}` : "."}` };
  }
  const read = readRoster(table);
  if (!read.clients.length) return { message: `No clients found in ${file.name}.`, problems: read.problems };

  const db = await getDb();
  const r = await importRoster(db, { userId: user.id }, { source, clients: read.clients, today: today(), now: new Date() });
  refresh();
  const parts = [
    r.created ? `${plural(r.created, "client")} added to intake` : null,
    r.matched ? `${plural(r.matched, "client")} already on file` : null,
    r.agreements ? `${plural(r.agreements, "authorization")} with remaining balances` : null,
    r.caregiversLinked ? `${plural(r.caregiversLinked, "caregiver pairing")}` : null,
    r.shifts ? `${plural(r.shifts, "weekly visit")} staged` : null,
  ].filter(Boolean);
  const problems = [...read.problems, ...r.problems];
  if (r.caregiversMissing.length) problems.push(`Not on your team yet, so not paired: ${r.caregiversMissing.slice(0, 8).join(", ")}${r.caregiversMissing.length > 8 ? ` and ${r.caregiversMissing.length - 8} more` : ""}. Add them under Team, then drop the file again.`);
  return { ok: true, message: `${file.name}: ${parts.join(", ") || "nothing new"}.`, problems };
}

export interface AgreementMatch extends ExtractState {
  personId?: string;
  personName?: string;
  fileName?: string;
}

/**
 * Reads one DHS service agreement letter from a bulk drop and finds its client by the PMI printed
 * on it. Nothing is saved to the client yet: the letter opens in the split-pane review, and the
 * reviewer saves it from there.
 */
export async function matchAgreementPdf(fd: FormData): Promise<AgreementMatch> {
  await requireAbility("manage_people");
  const file = fd.get("document");
  if (!(file instanceof File) || file.size === 0) return { message: "Choose a PDF." };
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) return { message: `${file.name} is not a PDF.`, fileName: file.name };
  if (file.size > 20 * 1024 * 1024) return { message: `${file.name} is larger than 20 MB.`, fileName: file.name };
  if (!aiConfigured()) return { message: "Reading PDFs is off for this site, so letters cannot be matched by PMI. Open each client in the triage drawer and use Add manually.", fileName: file.name };

  const buffer = Buffer.from(await file.arrayBuffer());
  const relPath = `agreements/${randomUUID()}.pdf`;
  await putFile(relPath, new Uint8Array(buffer), "application/pdf");
  try {
    const extracted = await extractAgreementFromPdf(buffer);
    const pmi = normalizePmi(extracted.pmi);
    const db = await getDb();
    const [person] = pmi ? await db.select().from(schema.people).where(eq(schema.people.pmi, pmi)).limit(1) : [];
    if (!person) return { message: pmi ? `${file.name}: no client with PMI ${pmi}. Import the export first.` : `${file.name}: no PMI was found on the letter.`, fileName: file.name };
    return {
      extracted, documentPath: relPath, documentName: file.name, pmiMismatch: false, readId: Date.now(), fileName: file.name,
      client: { firstName: person.firstName, lastName: person.lastName, pmi: person.pmi, caseManagerName: person.caseManagerName },
      personId: person.id, personName: `${person.firstName} ${person.lastName}`,
    };
  } catch (e) {
    return { message: `${file.name}: ${explainAiError(e)}`, fileName: file.name };
  }
}

async function scopeAssignments(personId?: string) {
  const db = await getDb();
  const clients = await loadMigrationClients(db, { today: today(), texting: false });
  return clients.filter((c) => !personId || c.id === personId).flatMap((c) => c.assignments.filter((a) => !a.oriented).map((a) => a.id));
}

/**
 * The agency attests that caregivers already working with a client completed that client's
 * orientation in the old system. Each pairing gets today's date as its orientation date; every
 * change is in the audit log under the person who pressed the button.
 */
export async function attestAllOrientations(personId?: string): Promise<MigrateResult> {
  const user = await requireAbility("manage_people");
  const db = await getDb();
  const ids = await scopeAssignments(personId);
  const n = await attestOrientations(db, { userId: user.id }, ids, today());
  refresh();
  if (personId) revalidatePath(`/clients/${personId}`);
  return { ok: true, message: n ? `${plural(n, "orientation")} attested.` : "Every pairing was already oriented." };
}

/**
 * Issues a signing code to each migrated client without one, and texts it where the client has a
 * mobile number, has agreed to texts, and texting is set up. The rest get a code to read out.
 */
export async function textSigningCodes(personId?: string): Promise<MigrateResult> {
  const user = await requireAbility("manage_people");
  const db = await getDb();
  const org = await getOrganization();
  const clients = (await loadMigrationClients(db, { today: today(), texting: smsConfigured() })).filter((c) => !c.hasCode && (!personId || c.id === personId));
  if (!clients.length) return { ok: true, message: "Every client already has a signing code." };
  const rows = await db.select({ id: schema.people.id, firstName: schema.people.firstName, phone: schema.people.phone, smsConsent: schema.people.smsConsent })
    .from(schema.people).where(and(inArray(schema.people.id, clients.map((c) => c.id)), isNull(schema.people.signatureCodeHash)));
  let texted = 0;
  for (const p of rows) {
    const issued = await issueClientCode(db, user.id, p, org.name);
    if (issued.texted) texted++;
  }
  refresh();
  if (personId) revalidatePath(`/clients/${personId}`);
  const set = rows.length - texted;
  return {
    ok: true,
    message: texted && !set ? `${plural(texted, "signing code")} texted.`
      : texted ? `${plural(texted, "signing code")} texted, ${set} set to read out from the client record.`
      : `${plural(set, "signing code")} set. ${smsConfigured() ? "Clients without a mobile number or text consent get theirs read out from the record." : "Texting is not set up, so read each code out from the client record."}`,
  };
}

/** Files a support plan PDF for one client from the triage drawer. */
export async function attachSupportPlan(personId: string, fd: FormData): Promise<MigrateResult> {
  await requireAbility("manage_people");
  const db = await getDb();
  const [type] = await db.select({ id: schema.documentTypes.id, label: schema.documentTypes.label }).from(schema.documentTypes).where(eq(schema.documentTypes.key, "support_plan")).limit(1);
  if (!type) return { message: "The support plan document type is missing. Add it under Settings, Client documents." };
  const file = fd.get("file");
  const form = new FormData();
  if (file instanceof File) form.set("file", file);
  form.set("documentTypeId", type.id);
  form.set("title", file instanceof File ? file.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 200) || type.label : type.label);
  form.set("effectiveOn", today());
  const r = await uploadClientDocument(personId, {}, form);
  refresh();
  if (!r.ok) return { message: Object.values(r.errors ?? {})[0] ?? r.message ?? "The file could not be saved." };
  return { ok: true, message: "Support plan filed." };
}

/**
 * Safe partial cutover. Ready clients go from intake to active and their weekly visits go on the
 * schedule for four weeks from the cutover (or today, if later). Clients still missing anything
 * stay in intake.
 */
export async function activateReady(): Promise<MigrateResult> {
  const user = await requireAbility("manage_people");
  const db = await getDb();
  const org = await getOrganization();
  const t = today();
  const startOn = org.migrationCutover && org.migrationCutover > t ? org.migrationCutover : t;
  const r = await activateReadyClients(db, { userId: user.id }, { today: t, startOn });
  refresh();
  revalidatePath("/scheduling");
  if (!r.activated.length) return { message: "No client is ready yet. Open the triage drawer to see what each one needs." };
  return {
    ok: true,
    message: `${plural(r.activated.length, "client")} active${r.shifts ? `, ${plural(r.shifts, "visit")} on the schedule` : ""}.`,
    problems: r.skippedShifts ? [`${plural(r.skippedShifts, "visit")} left off the schedule: the caregiver was already booked then, or no authorization covers the date.`] : [],
  };
}

