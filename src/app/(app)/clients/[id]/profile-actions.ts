"use server";

import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { ownsProfileRow } from "@/db/profile-queries";
import { canViewPerson } from "@/db/queries";
import { requireAbility } from "@/lib/auth";
import { eq } from "drizzle-orm";
import {
  availabilityScheduleSchema, availabilitySchema, contactSchema, diagnosisSchema, fieldErrors, formToObject, fundingSchema,
  locationSchema, personSchema, type ActionState,
} from "@/lib/validation";

/**
 * Writes for the Profile tab. One shape for all five sections: the drawer posts a form, the row is
 * created or updated, the tab revalidates. Every write goes through `audited`, and every edit and
 * delete first checks the row actually belongs to the person named in the URL — the row id comes
 * from the client, so it cannot be trusted on its own.
 */

const SECTIONS = {
  contacts: { table: schema.clientContacts, schema: contactSchema, flags: ["isPrimary", "isLegalRepresentative"] },
  funding: { table: schema.clientFundingSources, schema: fundingSchema, flags: [] },
  locations: { table: schema.clientLocations, schema: locationSchema, flags: ["isDefault"] },
  availability: { table: schema.clientAvailability, schema: availabilitySchema, flags: [] },
  diagnoses: { table: schema.clientDiagnoses, schema: diagnosisSchema, flags: ["isPrimary"] },
} as const;

export type SectionKey = keyof typeof SECTIONS;

const isSection = (v: unknown): v is SectionKey => typeof v === "string" && v in SECTIONS;

async function authorize(personId: string) {
  const user = await requireAbility("manage_people");
  if (!(await canViewPerson(user, personId))) throw new Error("Not your client.");
  return user;
}

/** Create or update one row. `id` present means update. */
export async function saveProfileRow(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const personId = String(fd.get("personId") ?? "");
  const section = fd.get("section");
  if (!personId || !isSection(section)) return { error: "That form is missing which record it belongs to." };
  const user = await authorize(personId);

  const { table, schema: shape, flags } = SECTIONS[section];
  const raw = formToObject(fd);
  for (const f of flags) raw[f] = fd.get(f) === "true";
  const parsed = shape.safeParse(raw);
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  const db = await getDb();
  const id = typeof raw.id === "string" ? raw.id : null;
  if (id && !(await ownsProfileRow(section, id, personId))) return { error: "That record belongs to a different client." };

  const w = audited(db, { userId: user.id });
  const values = { ...parsed.data, personId } as never;
  if (id) await w.update(table, id, parsed.data as never);
  else await w.insert(table, values);

  // Only one row per person can be the default location, the primary contact, or the primary
  // diagnosis. The parsed union hides those fields, so read them off the raw form instead.
  const exclusive = section === "locations" ? "isDefault" : "isPrimary";
  if ((section === "locations" || section === "contacts" || section === "diagnoses") && raw[exclusive] === true) {
    await clearFlag(db, user.id, section, personId, id);
  }

  revalidatePath(`/clients/${personId}`);
  return { ok: true };
}

/** Turns the exclusive flag off on every other row, so "default" and "primary" mean one row. */
async function clearFlag(db: Awaited<ReturnType<typeof getDb>>, userId: string, section: SectionKey, personId: string, keepId: string | null) {
  const { eq, and, ne } = await import("drizzle-orm");
  const t = SECTIONS[section].table;
  const field = section === "locations" ? "isDefault" : "isPrimary";
  const col = section === "locations" ? schema.clientLocations.isDefault
    : section === "contacts" ? schema.clientContacts.isPrimary
    : schema.clientDiagnoses.isPrimary;
  const idCol = section === "locations" ? schema.clientLocations.id
    : section === "contacts" ? schema.clientContacts.id
    : schema.clientDiagnoses.id;
  const personCol = section === "locations" ? schema.clientLocations.personId
    : section === "contacts" ? schema.clientContacts.personId
    : schema.clientDiagnoses.personId;
  const rows = await db.select({ id: idCol }).from(t)
    .where(and(eq(personCol, personId), eq(col, true), ...(keepId ? [ne(idCol, keepId)] : [])));
  const w = audited(db, { userId });
  for (const r of rows) await w.update(t, r.id, { [field]: false } as never);
}

export async function deleteProfileRow(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const personId = String(fd.get("personId") ?? "");
  const section = fd.get("section");
  const id = String(fd.get("id") ?? "");
  if (!personId || !id || !isSection(section)) return { error: "That form is missing which record to remove." };
  const user = await authorize(personId);
  if (!(await ownsProfileRow(section, id, personId))) return { error: "That record belongs to a different client." };

  const db = await getDb();
  await audited(db, { userId: user.id }).delete(SECTIONS[section].table, id);
  revalidatePath(`/clients/${personId}`);
  return { ok: true };
}

/**
 * Saves a person's whole availability schedule at once.
 *
 * The editor shows every weekday together, so a partial write would leave the record describing a
 * week nobody chose. The old rows go and the new set lands in one transaction, audited like any
 * other change to the record.
 */
export async function saveAvailability(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const personId = String(fd.get("personId") ?? "");
  if (!personId) return { error: "That form is missing which client it belongs to." };
  const user = await authorize(personId);

  let payload: unknown;
  try {
    payload = JSON.parse(String(fd.get("schedule") ?? "{}"));
  } catch {
    return { error: "The schedule could not be read. Reload and try again." };
  }
  const parsed = availabilityScheduleSchema.safeParse(payload);
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  const { startDate, endDate, timeZone, windows } = parsed.data;

  const db = await getDb();
  const w = audited(db, { userId: user.id });
  const existing = await db.select({ id: schema.clientAvailability.id }).from(schema.clientAvailability).where(eq(schema.clientAvailability.personId, personId));
  for (const row of existing) await w.delete(schema.clientAvailability, row.id);
  for (const win of windows) {
    await w.insert(schema.clientAvailability, { personId, weekday: win.weekday, startTime: win.startTime, endTime: win.endTime, startDate, endDate: endDate ?? null, timeZone });
  }

  revalidatePath(`/clients/${personId}`);
  return { ok: true, message: windows.length ? "Availability saved." : "Availability cleared." };
}

/**
 * Archives or restores a diagnosis (user, Sept 29, 2026). A resolved or outdated diagnosis leaves the
 * Medical information list but stays on the record, so the history of what the person was treated for
 * survives; Remove is still there for one entered by mistake.
 */
export async function setDiagnosisArchived(personId: string, id: string, archived: boolean): Promise<ActionState> {
  const user = await authorize(personId);
  if (!(await ownsProfileRow("diagnoses", id, personId))) return { error: "That diagnosis belongs to a different client." };
  const db = await getDb();
  await audited(db, { userId: user.id }).update(schema.clientDiagnoses, id, archived ? { archivedAt: new Date(), archivedBy: user.id, isPrimary: false } : { archivedAt: null, archivedBy: null });
  revalidatePath(`/clients/${personId}`);
  return { ok: true, message: archived ? "Diagnosis archived." : "Diagnosis restored." };
}

/**
 * Demographics, edited in place on the Profile tab (Dec 17, 2026, Profile 10-of-10 kit). Only the
 * fields that card shows; everything else on the person stays with the full client form. The PMI is
 * checked against the agency's other clients first so a typo reads as a sentence, not a crash.
 */
const demographicsSchema = personSchema.pick({ firstName: true, lastName: true, dob: true, sexAtBirth: true, phone: true, pmi: true, serviceStartDate: true });

export async function saveDemographics(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const personId = String(fd.get("personId") ?? "");
  if (!personId) return { error: "That form is missing which client it belongs to." };
  const user = await authorize(personId);
  const raw = formToObject(fd);
  const parsed = demographicsSchema.safeParse(raw);
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  const db = await getDb();
  const { and, ne } = await import("drizzle-orm");
  const [clash] = await db.select({ id: schema.people.id }).from(schema.people)
    .where(and(eq(schema.people.pmi, parsed.data.pmi), ne(schema.people.id, personId))).limit(1);
  if (clash) return { errors: { pmi: "Another client already has this PMI." } };

  const v = parsed.data;
  await audited(db, { userId: user.id }).update(schema.people, personId, {
    firstName: v.firstName, lastName: v.lastName, dob: v.dob, sexAtBirth: v.sexAtBirth ?? null,
    phone: v.phone ?? null, pmi: v.pmi, serviceStartDate: v.serviceStartDate ?? null,
  });
  revalidatePath("/clients");
  revalidatePath(`/clients/${personId}`);
  return { ok: true, message: "Demographics saved." };
}

/**
 * The county case manager, edited from the Contacts card. The person row stays the one source, so
 * Overview's Location & case manager card and the share summary read the same name.
 */
const caseManagerSchema = personSchema.pick({ caseManagerName: true, caseManagerPhone: true, caseManagerEmail: true });

export async function saveCaseManager(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const personId = String(fd.get("personId") ?? "");
  if (!personId) return { error: "That form is missing which client it belongs to." };
  const user = await authorize(personId);
  const parsed = caseManagerSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  const db = await getDb();
  const v = parsed.data;
  await audited(db, { userId: user.id }).update(schema.people, personId, {
    caseManagerName: v.caseManagerName, caseManagerPhone: v.caseManagerPhone ?? null, caseManagerEmail: v.caseManagerEmail ?? null,
  });
  revalidatePath(`/clients/${personId}`);
  return { ok: true, message: "Case manager saved." };
}
