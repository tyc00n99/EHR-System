import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";

/**
 * The words a dictation for one client is likely to contain, passed to the recogniser as spelling
 * hints (Dec 14, 2026): the client's first and preferred name, the first names of the caregivers
 * assigned to them, and the names of their active medications. Nothing else about the client goes:
 * never a last name, PMI, date of birth or address. `cleanVocabulary` in transcribe.ts bounds it.
 */
export interface VocabularyFacts {
  clientNames: (string | null | undefined)[];
  staffFirstNames: (string | null | undefined)[];
  medicationNames: (string | null | undefined)[];
}

/** "Lisinopril 10 mg tablet" → "Lisinopril": the drug name before any strength or form. */
export function drugName(name: string): string {
  const head = name.split(/[0-9(,/]/)[0] ?? "";
  return head.replace(/\b(tab|tabs|tablet|tablets|cap|caps|capsule|capsules|er|xr|sr|hcl)\b\.?/gi, " ").replace(/\s+/g, " ").trim();
}

export function buildVocabulary(f: VocabularyFacts): string[] {
  const names = (xs: (string | null | undefined)[]) => xs.map((x) => (x ?? "").trim().split(/\s+/)[0] ?? "").filter(Boolean);
  return [...names(f.clientNames), ...names(f.staffFirstNames), ...f.medicationNames.map((m) => drugName(m ?? "")).filter(Boolean)];
}

export async function dictationVocabulary(personId: string): Promise<string[]> {
  const db = await getDb();
  const [people, team, meds] = await Promise.all([
    db.select({ firstName: schema.people.firstName, preferredName: schema.people.preferredName }).from(schema.people).where(eq(schema.people.id, personId)).limit(1),
    db
      .select({ firstName: schema.staff.firstName })
      .from(schema.assignments)
      .innerJoin(schema.staff, eq(schema.staff.id, schema.assignments.staffId))
      .where(and(eq(schema.assignments.personId, personId), eq(schema.assignments.active, true))),
    db.select({ name: schema.medications.name }).from(schema.medications).where(and(eq(schema.medications.personId, personId), eq(schema.medications.active, true))),
  ]);
  return buildVocabulary({
    clientNames: [people[0]?.preferredName, people[0]?.firstName],
    staffFirstNames: team.map((t) => t.firstName),
    medicationNames: meds.map((m) => m.name),
  });
}
