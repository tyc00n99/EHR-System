/**
 * Seeds the beta demo into the configured database (local PGlite, or DATABASE_URL). Run with
 * `npm run db:seed`, or `npm run db:reset` to wipe first.
 *
 * One command builds a whole agency that looks lived in:
 * - Sonder Homecare, its billing provider, a biweekly pay schedule and three payers
 *   (MN DHS fee-for-service, UCare, BluePlus).
 * - The admin login (Mustafa Ali) and three caregivers with logins, pay history, personnel files
 *   with real PDFs, availability and assignments. Sam is fully compliant, Amara's CPR runs out in
 *   12 days and she has no medication certificate, Elena's annual training lapsed a week ago.
 * - Three clients, each complete in every profile section: contacts, funding, geocoded homes,
 *   availability, diagnoses, service agreements, outcomes with questions and reviews, medications
 *   and the required documents (one renewing soon, one overdue).
 * - About 90 days of individual notes with outcome answers, a MAR for every scheduled dose, EVV
 *   records built through the real EVV services, and billing history built through the real claim
 *   run and 835 upload: paid cycles, one denial, one batch in flight, and the current pay period
 *   left in the queue with three held notes.
 * - The next 14 days of shifts, including one that breaks the medication guardrail.
 *
 * Everything is relative to today's date in Chicago and generated from a fixed pseudo-random seed,
 * so two runs on the same day produce the same agency. Sample data only: synthetic names, PMIs,
 * SSNs, UMPIs and @example.com addresses. No real client information belongs in this file.
 *
 * Every login's password is `changeme-245d` unless SEED_ADMIN_PASSWORD is set.
 *
 * SEED_REUSE=1 seeds into a database that already holds an organisation, the admin login and the
 * EVV configuration (after a targeted wipe of everything else): the organisation row, the EVV
 * provider profile/identifiers/policy/rules and the admin@example.com user and staff rows are kept
 * and everything else is created around them.
 */
import { existsSync, readFileSync } from "node:fs";
if (existsSync(".env.local")) {
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, "");
  }
}
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "../src/db/index";
import { audited } from "../src/db/audited";
import { ensureOrganizationDefaults } from "../src/db/org-defaults";
import { applyRemittance, ensureBillingDefaults, runClaims } from "../src/billing/claims";
import { MockClearinghouse } from "../src/billing/clearinghouse";
import { DEFAULT_PROFILE } from "../src/billing/profiles";
import { MockAggregatorAdapter, outcomes } from "../src/evv/adapters/mock";
import { ensureEvvDefaults, makeCtx } from "../src/evv/context";
import { clockIn, clockOut } from "../src/evv/ingest";
import { derivedEventId } from "../src/evv/shared-care";
import { processQueue } from "../src/evv/submission";
import { utcOffsetMinutes } from "../src/evv/time";
import { createVisit } from "../src/evv/visits";
import { encryptField } from "../src/lib/crypto";
import { hashPassword } from "../src/lib/password";
import { payPeriodContaining, type PayRule } from "../src/lib/pay-period";
import { putFile } from "../src/lib/storage";
import { activitiesFor, skillsFor } from "../src/lib/templates";

const {
  organizations, staff, users, people, sites, programs, serviceAgreements, assignments, staffCredentials, staffDocuments, staffAvailability, staffPayRates,
  visits, goals, goalQuestions, goalResponses, goalReviews, goalEntries, shifts, medications, medicationAdministrations,
  clientContacts, clientFundingSources, clientLocations, clientAvailability, clientDiagnoses, clientDocuments, documentTypes,
  payers, billingProviders, paySchedules, claimBatches, claims, remittances,
} = schema;

const PASSWORD = process.env.SEED_ADMIN_PASSWORD?.trim() || "changeme-245d";

/* ---------------------------------------------------------------- helpers */

/** A small valid PDF so every filed document opens in the viewer. */
const samplePdf = (title: string, lines: string[] = []) => {
  const esc = (s: string) => s.replace(/[()\\]/g, "").replace(/[^\x20-\x7e]/g, "-");
  const body = [`BT /F1 16 Tf 72 720 Td (${esc(title)}) Tj ET`, `BT /F1 10 Tf 72 700 Td (Sample document - synthetic data) Tj ET`, ...lines.slice(0, 30).map((l, i) => `BT /F1 10 Tf 72 ${676 - i * 14} Td (${esc(l).slice(0, 95)}) Tj ET`)].join("\n");
  return new TextEncoder().encode(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length ${body.length}>>stream\n${body}\nendstream\nendobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n`);
};

const offsetFor = (iso: string) => (utcOffsetMinutes(new Date(iso + "T12:00:00Z")) === -300 ? "-05:00" : "-06:00");
/** A wall-clock time in Chicago on a date, as an instant. `hour` may be fractional (13.5 = 1:30 pm). */
const chicago = (iso: string, hour: number) => {
  const h = Math.floor(hour), m = Math.round((hour - h) * 60);
  return new Date(`${iso}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00${offsetFor(iso)}`);
};
const days = (iso: string, n: number) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const addMonths = (iso: string, n: number) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
const centralDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const todayIso = () => centralDate(new Date());
const dow = (iso: string) => new Date(iso + "T12:00:00Z").getUTCDay();
const unitsFor = (minutes: number) => Math.floor(minutes / 15) + (minutes % 15 >= 8 ? 1 : 0);

/** Deterministic pseudo-random numbers (mulberry32), so a reseed on the same day is the same agency. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const rand = prng(245_2026);
const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
const jitter = () => (rand() - 0.5) * 0.0005; // about ±25 m

/** The pay schedule this seed writes, also used to place billing cycles. Anchored on the app's historic biweekly Sunday. */
const PAY_RULES: PayRule[] = [{ effectiveFrom: "2025-12-28", frequency: "biweekly", anchorDate: "2025-12-28" }];

async function main() {
  const db = await getDb();
  const reuse = process.env.SEED_REUSE === "1";
  const [existingOrg] = await db.select().from(organizations).limit(1);
  if (existingOrg && !reuse) { console.log("Database already seeded. Run `npm run db:reset` to start over, or SEED_REUSE=1 after a targeted wipe."); return; }
  if (reuse && (await db.select().from(people).limit(1)).length) { console.log("SEED_REUSE=1 needs an empty client table. Wipe first."); process.exit(1); }
  const w = audited(db, { userId: null });
  const today = todayIso();
  const T = (n: number) => days(today, n);

  /* ================================================================ 1. organisation, billing, pay */
  const org = existingOrg ?? (await w.insert(organizations, {
    name: "Sonder Homecare",
    taxId: "41-0000000",          // sample EIN
    npi: "1234567893",            // sample NPI (passes the Luhn check)
    umpi: "A100000000",           // sample UMPI
    licenseNumber: "1234567",
    address1: "100 Washington Ave S", address2: "Suite 400", city: "Minneapolis", zip: "55401", phone: "612-555-0100",
  }));
  await ensureOrganizationDefaults(db, org.id);
  await ensureEvvDefaults(db, org.id);
  if (!existingOrg) {
    const [profile] = await db.select().from(schema.evvProviderProfiles).where(eq(schema.evvProviderProfiles.organizationId, org.id));
    await w.update(schema.evvProviderProfiles, profile.id, { medicaidProviderId: org.umpi, legalName: "Sonder Homecare LLC" });
  }
  const { provider, defaultPayer } = await ensureBillingDefaults(db, org.id);
  if (!existingOrg) {
    await w.update(billingProviders, provider.id, { legalName: "Sonder Homecare LLC", taxonomy: "251E00000X", payToAddress1: "PO Box 24510", payToCity: "Minneapolis", payToState: "MN", payToZip: "55424" });
  }
  // Three payers, one per funding pattern. All three bill on the reviewed MHCP profile, the only one in src/billing/profiles.
  const payerRow = async (key: string, name: string, kind: string, clearinghousePayerId: string, existing?: typeof defaultPayer) => {
    if (existing) return w.update(payers, existing.id, { name, clearinghousePayerId: existing.clearinghousePayerId ?? clearinghousePayerId });
    const [found] = await db.select().from(payers).where(and(eq(payers.organizationId, org.id), eq(payers.key, key)));
    if (found) return found;
    return w.insert(payers, { organizationId: org.id, key, name, kind, profileKey: DEFAULT_PROFILE.key, profileVersion: DEFAULT_PROFILE.version, clearinghousePayerId, isDefault: false });
  };
  const payerDhs = await payerRow(DEFAULT_PROFILE.key, "MN DHS (MN–ITS FFS)", "medicaid_ffs", "SAMPLEMNDHS", defaultPayer);
  const payerUcare = await payerRow("ucare", "UCare (PMAP / SNBC MCO)", "mco", "SAMPLEUCARE");
  const payerBlue = await payerRow("blueplus", "BluePlus (MSC+ / MSHO MCO)", "mco", "SAMPLEBLUEPLUS");
  if (!(await db.select().from(paySchedules).limit(1)).length) {
    await w.insert(paySchedules, { effectiveFrom: PAY_RULES[0].effectiveFrom, frequency: "biweekly", anchorDate: PAY_RULES[0].anchorDate });
  }

  /* ================================================================ 2. staff */
  const ssn = (digits: string) => ({ ssnEncrypted: encryptField(digits), ssnLast4: digits.slice(-4) });
  const [keptAdminUser] = reuse ? await db.select().from(users).where(eq(users.email, "admin@example.com")) : [];
  const [keptAdmin] = keptAdminUser?.staffId ? await db.select().from(staff).where(eq(staff.id, keptAdminUser.staffId)) : [];
  const admin = keptAdmin ?? (await w.insert(staff, {
    firstName: "Mustafa", lastName: "Ali", dob: "1988-05-14", gender: "male", ...ssn("900112201"), payRate: "38.00",
    address1: "100 Washington Ave S", city: "Minneapolis", zip: "55401", umpi: "A100000001", hireDate: "2024-01-15",
    title: "Program director, Designated coordinator and Designated manager", email: "admin@example.com", phone: "612-555-0101",
  }));
  const sam = await w.insert(staff, {
    firstName: "Sam", lastName: "Nguyen", dob: "1999-03-22", gender: "nonbinary", ...ssn("900112203"), payRate: "20.50",
    address1: "2600 Nicollet Ave", address2: "Apt 3", city: "Minneapolis", zip: "55408", umpi: "A100000003", hireDate: "2025-06-10",
    title: "Senior Direct Support Professional", email: "dsp@example.com", phone: "612-555-0103",
  });
  const amara = await w.insert(staff, {
    firstName: "Amara", lastName: "Okafor", dob: "1994-11-30", gender: "female", ...ssn("900112204"), payRate: "21.00",
    address1: "77 Snelling Ave N", city: "St. Paul", zip: "55104", umpi: "A100000004", hireDate: "2025-09-01",
    title: "Overnight Direct Support Professional", email: "amara@example.com", phone: "651-555-0104",
  });
  const elena = await w.insert(staff, {
    firstName: "Elena", lastName: "Morales", dob: "1990-07-08", gender: "female", ...ssn("900112205"), payRate: "23.25",
    address1: "4120 Lyndale Ave S", city: "Minneapolis", zip: "55409", umpi: "A100000005", hireDate: "2024-11-04",
    title: "Bilingual IHS Training Specialist", email: "elena@example.com", phone: "612-555-0105",
  });
  const hash = await hashPassword(PASSWORD);
  const adminUser = keptAdminUser ?? (await w.insert(users, { email: "admin@example.com", passwordHash: hash, role: "admin", staffId: admin.id, isPlatformAdmin: true }));
  const samUser = await w.insert(users, { email: "dsp@example.com", passwordHash: hash, role: "dsp", staffId: sam.id });
  const amaraUser = await w.insert(users, { email: "amara@example.com", passwordHash: hash, role: "dsp", staffId: amara.id });
  const elenaUser = await w.insert(users, { email: "elena@example.com", passwordHash: hash, role: "dsp", staffId: elena.id });
  const userOf = new Map([[sam.id, samUser.id], [amara.id, amaraUser.id], [elena.id, elenaUser.id], [admin.id, adminUser.id]]);

  // Pay history: Sam and Elena each have a raise, Amara one overnight rate.
  if (!(await db.select().from(staffPayRates).where(eq(staffPayRates.staffId, admin.id)).limit(1)).length) await w.insert(staffPayRates, { staffId: admin.id, rate: "38.00", effectiveFrom: admin.hireDate, note: "Starting rate" });
  await w.insert(staffPayRates, { staffId: sam.id, rate: "18.50", effectiveFrom: sam.hireDate, note: "Starting rate" });
  await w.insert(staffPayRates, { staffId: sam.id, rate: "20.50", effectiveFrom: T(-45), note: "Promoted to senior DSP" });
  await w.insert(staffPayRates, { staffId: amara.id, rate: "21.00", effectiveFrom: amara.hireDate, note: "Starting rate, includes the overnight differential" });
  await w.insert(staffPayRates, { staffId: elena.id, rate: "21.50", effectiveFrom: elena.hireDate, note: "Starting rate" });
  await w.insert(staffPayRates, { staffId: elena.id, rate: "23.25", effectiveFrom: "2025-11-03", note: "Annual review; bilingual training specialist" });

  // Availability. Overnights cross midnight, so they are two windows: to 23:59, then from 00:00 the next day.
  for (const d of [1, 2, 3, 4, 5]) await w.insert(staffAvailability, { staffId: sam.id, weekday: d, startTime: "07:30", endTime: "16:30", startDate: "2026-01-01" });
  for (const d of [0, 1, 2, 3, 4]) await w.insert(staffAvailability, { staffId: amara.id, weekday: d, startTime: "21:30", endTime: "23:59", startDate: "2026-01-01", notes: "Overnights" });
  for (const d of [1, 2, 3, 4, 5]) await w.insert(staffAvailability, { staffId: amara.id, weekday: d, startTime: "00:00", endTime: "07:00", startDate: "2026-01-01", notes: "End of the overnight" });
  for (const d of [2, 3, 4, 5, 6]) await w.insert(staffAvailability, { staffId: elena.id, weekday: d, startTime: "09:00", endTime: "18:00", startDate: "2026-01-01", notes: "Spanish and English" });

  /* ---------------- personnel files: the licensor's items, each with its document ---------------- */
  type CredType = (typeof staffCredentials.$inferInsert)["type"];
  type DocCat = (typeof staffDocuments.$inferInsert)["category"];
  interface Item { type: CredType; title: string; category: DocCat; completedOn: string; expiresOn?: string | null; instructor?: string; hours?: string; renewMonths?: number; note?: string }
  const fileFor = async (row: typeof sam, items: Item[]) => {
    for (const it of items) {
      const cred = await w.insert(staffCredentials, { staffId: row.id, type: it.type, title: it.title, completedOn: it.completedOn, expiresOn: it.expiresOn ?? null, hours: it.hours ?? null, instructor: it.instructor ?? null, renewMonths: it.renewMonths ?? null, note: it.note ?? null });
      const path = `staff/${row.id}/${cred.id}.pdf`;
      const lines = [`${row.firstName} ${row.lastName}`, `Completed ${it.completedOn}`, ...(it.expiresOn ? [`Expires ${it.expiresOn}`] : []), ...(it.instructor ? [`Instructor: ${it.instructor}`] : []), ...(it.hours ? [`Hours: ${it.hours}`] : []), ...(it.note ? [it.note] : [])];
      const bytes = samplePdf(it.title, lines);
      await putFile(path, bytes, "application/pdf");
      await w.insert(staffDocuments, { staffId: row.id, category: it.category, title: it.title, fileName: `${it.type}.pdf`, filePath: path, mimeType: "application/pdf", sizeBytes: bytes.byteLength, credentialId: cred.id, uploadedBy: adminUser.id, extractedText: `${it.title}. ${lines.join(". ")}.`, extractedAt: new Date(), extractionSummary: `${it.title} for ${row.firstName} ${row.lastName}, ${it.completedOn}.`, extractionModel: "seed" });
    }
  };
  /** The licensor's thirteen items for one person. `annual` and `firstClient` vary per person. */
  const coreFile = (row: typeof sam, o: { annualOn: string; annualHours: string; annualTopic: string; maltOn: string; evalOn: string; firstClient: string }): Item[] => [
    { type: "application", title: "Completed employment application", category: "employment_form", completedOn: addMonths(row.hireDate, -1) },
    { type: "duties_acknowledgment", title: "Job description and duties acknowledgment", category: "policy_acknowledgment", completedOn: row.hireDate },
    { type: "position_requirements", title: "Meets position requirements", category: "employment_form", completedOn: row.hireDate, note: "High school diploma and two years' direct care experience verified" },
    { type: "qualifications", title: "Staff qualifications documentation", category: "employment_form", completedOn: row.hireDate },
    { type: "orientation", title: "245D orientation to program requirements", category: "orientation", completedOn: row.hireDate, instructor: "Mustafa Ali", hours: "8.0" },
    { type: "maltreatment_reporting", title: "Vulnerable adults and maltreatment reporting", category: "training_certificate", completedOn: o.maltOn, instructor: "Mustafa Ali", hours: "1.5", renewMonths: 12 },
    { type: "annual_training", title: o.annualTopic, category: "training_certificate", completedOn: o.annualOn, instructor: "North Star Training Cooperative", hours: o.annualHours, renewMonths: 12 },
    { type: "evaluation", title: "Performance evaluation", category: "evaluation", completedOn: o.evalOn, renewMonths: 12 },
    { type: "background_study", title: "DHS NETStudy 2.0 submission", category: "background_study", completedOn: addMonths(row.hireDate, -1) },
    { type: "background_study_results", title: "DHS NETStudy 2.0 determination: cleared", category: "background_study", completedOn: days(row.hireDate, -10) },
    { type: "first_supervised_contact", title: "First supervised direct contact", category: "orientation", completedOn: days(row.hireDate, 2), note: `${o.firstClient}, supervised by Mustafa Ali` },
    { type: "first_unsupervised_contact", title: "First unsupervised direct contact", category: "orientation", completedOn: days(row.hireDate, 16), note: o.firstClient },
  ];
  // Sam: everything current.
  await fileFor(sam, [
    ...coreFile(sam, { annualOn: T(-40), annualHours: "20.0", annualTopic: "245D annual training: dementia care, positive supports, person-centered planning", maltOn: T(-40), evalOn: T(-120), firstClient: "Harold Lindqvist" }),
    { type: "medication_admin", title: "Medication administration certificate", category: "training_certificate", completedOn: T(-150), expiresOn: days(T(-150), 730), instructor: "Registered nurse, North Star Training Cooperative", hours: "6.0" },
    { type: "drivers_license", title: "MN Class D driver's license", category: "license", completedOn: "2024-04-02", expiresOn: "2028-03-22" },
    { type: "other", title: "CPR / First Aid (Heartsaver)", category: "training_certificate", completedOn: T(-200), expiresOn: days(T(-200), 730), instructor: "American Heart Association instructor", hours: "4.0" },
    { type: "other", title: "Auto insurance card", category: "license", completedOn: T(-60), expiresOn: days(T(-60), 182) },
  ]);
  // Amara: current except CPR / First Aid, which runs out in 12 days. No medication certificate.
  await fileFor(amara, [
    ...coreFile(amara, { annualOn: T(-75), annualHours: "12.0", annualTopic: "245D annual training: overnight safety, fall prevention, positive supports", maltOn: T(-75), evalOn: T(-100), firstClient: "Harold Lindqvist" }),
    { type: "other", title: "CPR / First Aid (Heartsaver)", category: "training_certificate", completedOn: days(T(12), -730), expiresOn: T(12), instructor: "American Heart Association instructor", hours: "4.0", note: "Renewal class booked; expires soon" },
  ]);
  // Elena: annual refresher lapsed seven days ago.
  await fileFor(elena, [
    ...coreFile(elena, { annualOn: addMonths(T(-7), -12), annualHours: "16.0", annualTopic: "245D annual refresher: skill teaching, brain injury supports, rights", maltOn: T(-30), evalOn: T(-35), firstClient: "Maren Solberg" }),
    { type: "medication_admin", title: "Medication administration certificate", category: "training_certificate", completedOn: T(-300), expiresOn: days(T(-300), 730), instructor: "Registered nurse, North Star Training Cooperative", hours: "6.0" },
    { type: "drivers_license", title: "MN Class D driver's license", category: "license", completedOn: "2023-08-15", expiresOn: "2027-07-08" },
  ]);
  if (!(await db.select().from(staffCredentials).where(eq(staffCredentials.staffId, admin.id)).limit(1)).length) await fileFor(admin, coreFile(admin, { annualOn: T(-90), annualHours: "24.0", annualTopic: "245D annual training: designated coordinator and manager responsibilities", maltOn: T(-90), evalOn: T(-60), firstClient: "Harold Lindqvist" }));

  /* ================================================================ 3. sites and programs */
  await w.insert(sites, { name: "Main office", type: "office", address1: "100 Washington Ave S", city: "Minneapolis", zip: "55401" });
  const home = await w.insert(sites, { name: "In-home services", type: "in_home", licenseNumber: "1234567" });
  const prog = {
    ihsWo: await w.insert(programs, { siteId: home.id, serviceTypeId: "ihs-without-training", name: "IHS w/o training" }),
    ihsW: await w.insert(programs, { siteId: home.id, serviceTypeId: "ihs-with-training", name: "IHS w/ training" }),
    night: await w.insert(programs, { siteId: home.id, serviceTypeId: "night-supervision", name: "Night supervision" }),
    homemaker: await w.insert(programs, { siteId: home.id, serviceTypeId: "homemaker", name: "Homemaker w/ cares" }),
    respite: await w.insert(programs, { siteId: home.id, serviceTypeId: "respite-in-home", name: "Respite care" }),
  };

  /* ================================================================ 4. clients */
  const docTypes = new Map((await db.select().from(documentTypes)).map((t) => [t.key, t]));
  type Person = typeof people.$inferSelect;
  interface ClientSpec {
    person: Omit<typeof people.$inferInsert, "signatureCodeHash" | "signatureCodeEncrypted" | "signatureCodeSetAt">;
    pin: string;
    home: { lat: number; lng: number };
  }
  const makeClient = async (c: ClientSpec): Promise<Person & { home: { lat: number; lng: number }; pin: string }> => {
    const p = await w.insert(people, { ...c.person, signatureCodeHash: await hashPassword(c.pin), signatureCodeEncrypted: encryptField(c.pin), signatureCodeSetAt: new Date(T(-3) + "T15:00:00Z") });
    return { ...p, home: c.home, pin: c.pin };
  };
  const fileClientDoc = async (personId: string, typeKey: string, title: string, effectiveOn: string, text: string) => {
    const t = docTypes.get(typeKey);
    const category = (["support_plan", "iapp", "treatment_goals", "rights", "release", "medical"].includes(typeKey) ? typeKey : "other") as (typeof clientDocuments.$inferInsert)["category"];
    const path = `clients/${personId}/${typeKey}-${effectiveOn}.pdf`;
    const bytes = samplePdf(title, [`Effective ${effectiveOn}`, ...text.match(/.{1,90}(\s|$)/g)!.map((s) => s.trim())]);
    await putFile(path, bytes, "application/pdf");
    await w.insert(clientDocuments, { personId, category, documentTypeId: t?.id ?? null, title, fileName: `${typeKey}.pdf`, filePath: path, mimeType: "application/pdf", sizeBytes: bytes.byteLength, effectiveOn, uploadedBy: adminUser.id, extractedText: text, extractedAt: new Date(), extractionSummary: title, extractionModel: "seed" });
  };
  const termStart = T(-95), termEnd = T(85);

  /* ---------------- Harold "Hal" Lindqvist: CADI, MN DHS fee-for-service ---------------- */
  const hal = await makeClient({
    pin: "482113", home: { lat: 44.9934, lng: -93.2953 },
    person: {
      firstName: "Harold", lastName: "Lindqvist", preferredName: "Hal", dob: "1961-02-08", sexAtBirth: "male", pmi: "12345678",
      waiverProgram: "CADI", county: "Hennepin", status: "active", serviceStartDate: "2025-07-01", medicationSupport: true,
      caseManagerName: "Dana Whitfield", caseManagerPhone: "612-555-0142", caseManagerEmail: "dana.whitfield@example.com",
      guardianName: "Astrid Lindqvist", guardianRelationship: "Daughter, legal guardian", guardianPhone: "612-555-0177", guardianEmail: "astrid.lindqvist@example.com",
      emergencyContactName: "Astrid Lindqvist", emergencyContactRelationship: "Daughter", emergencyContactPhone: "612-555-0177", emergencyContactEmail: "astrid.lindqvist@example.com",
      address1: "1420 Girard Ave N", city: "Minneapolis", state: "MN", zip: "55411", phone: "612-555-0150", email: "astrid.lindqvist@example.com",
      smsConsent: true, smsConsentAt: new Date("2025-07-01T15:00:00Z"),
      activityLibrary: [
        "Cued {name} through the morning routine with the picture schedule: wash, dress, breakfast",
        "Set out the weekly pill organizer with {name} and checked each dose against the MAR",
        "Walked with {name} to the corner and back, naming landmarks along the route",
        "Prepared a meal with {name}, offering a choice between two options on plates",
        "Reoriented {name} to the day with the whiteboard calendar and family photos",
        "Folded laundry and put it away with {name}",
        "Checked the door alarm and stove knob covers",
      ],
    },
  });
  await w.insert(clientContacts, { personId: hal.id, name: "Astrid Lindqvist", relationship: "Daughter, legal guardian", phone: "(612) 555-0177", email: "astrid.lindqvist@example.com", isPrimary: true, isLegalRepresentative: true, notes: "Call first about any refused dose, fall or change in routine" });
  await w.insert(clientContacts, { personId: hal.id, name: "Gunnar Holm", relationship: "Neighbor, emergency contact", phone: "(612) 555-0168", email: "gunnar.holm@example.com", isPrimary: false, isLegalRepresentative: false, notes: "Has a key; lives two doors north" });
  await w.insert(clientContacts, { personId: hal.id, name: "Dana Whitfield", relationship: "County case manager, Hennepin County", phone: "(612) 555-0142", email: "dana.whitfield@example.com", isPrimary: false, isLegalRepresentative: false, notes: "CADI waiver case manager" });
  await w.insert(clientFundingSources, { personId: hal.id, payer: "MN DHS (MN–ITS FFS)", payerId: payerDhs.id, waiver: "CADI", memberId: hal.pmi, priority: "primary", startDate: "2025-07-01", notes: "CADI waiver, fee-for-service through MN–ITS" });
  await w.insert(clientLocations, { personId: hal.id, type: "home", posCode: "12", label: "Home", address1: "1420 Girard Ave N", city: "Minneapolis", state: "MN", zip: "55411", isDefault: true, lat: hal.home.lat, lng: hal.home.lng, ivrPhone: "612-555-0150" });
  await w.insert(clientLocations, { personId: hal.id, type: "community", posCode: "99", label: "North Commons Park", address1: "1801 James Ave N", city: "Minneapolis", state: "MN", zip: "55411", isDefault: false, lat: 44.9989, lng: -93.3005 });
  for (const d of [1, 2, 3, 4, 5]) await w.insert(clientAvailability, { personId: hal.id, weekday: d, startTime: "08:00", endTime: "16:00", startDate: "2025-07-01", notes: "Daytime supports" });
  for (const d of [0, 1, 2, 3, 4, 5, 6]) await w.insert(clientAvailability, { personId: hal.id, weekday: d, startTime: "21:30", endTime: "23:59", startDate: "2025-07-01", notes: "Overnight supervision" });
  await w.insert(clientDiagnoses, { personId: hal.id, icdCode: "G30.0", description: "Alzheimer's disease with early onset", diagnosedOn: "2023-09-18", isPrimary: true });
  await w.insert(clientDiagnoses, { personId: hal.id, icdCode: "I10", description: "Essential (primary) hypertension", diagnosedOn: "2015-03-02", isPrimary: false });

  /* ---------------- Maren Solberg: BI waiver, UCare ---------------- */
  const maren = await makeClient({
    pin: "739420", home: { lat: 44.9401, lng: -93.1460 },
    person: {
      firstName: "Maren", lastName: "Solberg", dob: "1987-10-14", sexAtBirth: "female", pmi: "88412093",
      waiverProgram: "BI", county: "Ramsey", status: "active", serviceStartDate: "2025-03-01", medicationSupport: true,
      caseManagerName: "Renee Vang (UCare care coordinator)", caseManagerPhone: "612-555-0131", caseManagerEmail: "renee.vang@example.com",
      guardianName: null, guardianRelationship: null,
      emergencyContactName: "Erik Solberg", emergencyContactRelationship: "Brother, supported decision maker", emergencyContactPhone: "651-555-0188", emergencyContactEmail: "erik.solberg@example.com",
      address1: "1065 Grand Ave", address2: "Unit 2", city: "St. Paul", state: "MN", zip: "55105", phone: "651-555-0160", email: "maren.solberg@example.com",
      smsConsent: true, smsConsentAt: new Date("2025-03-01T15:00:00Z"),
      activityLibrary: [
        "Reviewed the day's plan on the wall calendar and phone reminders with {name}",
        "Planned a grocery list within the weekly budget with {name}",
        "Rode the Route 63 bus with {name} to the grocery store",
        "Cooked a meal with {name} using the step-by-step recipe card and stove timer",
        "Practiced memory cues with {name}: notebook check-ins at each transition",
        "Took a sensory break with {name} after a busy outing",
      ],
    },
  });
  await w.insert(clientContacts, { personId: maren.id, name: "Erik Solberg", relationship: "Brother, supported decision maker", phone: "(651) 555-0188", email: "erik.solberg@example.com", isPrimary: true, isLegalRepresentative: false, notes: "Maren makes her own decisions; Erik supports her with paperwork and appointments" });
  await w.insert(clientContacts, { personId: maren.id, name: "Renee Vang", relationship: "Care coordinator, UCare", phone: "(612) 555-0131", email: "renee.vang@example.com", isPrimary: false, isLegalRepresentative: false, notes: "Authorizations and the annual assessment" });
  await w.insert(clientContacts, { personId: maren.id, name: "Dr. Lauren Petrakis", relationship: "Primary care physician", phone: "(651) 555-0122", email: "lpetrakis.clinic@example.com", isPrimary: false, isLegalRepresentative: false, notes: "Prescribes levetiracetam and sertraline" });
  await w.insert(clientFundingSources, { personId: maren.id, payer: "UCare (PMAP / SNBC MCO)", payerId: payerUcare.id, waiver: "BI", memberId: "UC4418820931", priority: "primary", startDate: "2025-03-01", notes: "BI waiver services authorized by the UCare care coordinator" });
  await w.insert(clientLocations, { personId: maren.id, type: "home", posCode: "12", label: "Home", address1: "1065 Grand Ave", address2: "Unit 2", city: "St. Paul", state: "MN", zip: "55105", isDefault: true, lat: maren.home.lat, lng: maren.home.lng, ivrPhone: "651-555-0160" });
  await w.insert(clientLocations, { personId: maren.id, type: "community", posCode: "99", label: "Grocery store, Snelling Ave", address1: "1566 Selby Ave", city: "St. Paul", state: "MN", zip: "55104", isDefault: false, lat: 44.9466, lng: -93.1667 });
  for (const d of [1, 2, 3, 4, 5, 6]) await w.insert(clientAvailability, { personId: maren.id, weekday: d, startTime: "09:00", endTime: "17:00", startDate: "2025-03-01", notes: "Rests after 5 pm; fatigue with TBI" });
  await w.insert(clientDiagnoses, { personId: maren.id, icdCode: "S06.2X9S", description: "Diffuse traumatic brain injury with loss of consciousness, sequela", diagnosedOn: "2019-06-11", isPrimary: true });
  await w.insert(clientDiagnoses, { personId: maren.id, icdCode: "G47.00", description: "Insomnia, unspecified", diagnosedOn: "2021-02-19", isPrimary: false });

  /* ---------------- Devon Brooks: DD waiver, BluePlus ---------------- */
  const devon = await makeClient({
    pin: "615804", home: { lat: 44.8270, lng: -93.2884 },
    person: {
      firstName: "Devon", lastName: "Brooks", dob: "2001-05-03", sexAtBirth: "male", pmi: "44109218",
      waiverProgram: "DD", county: "Hennepin", status: "active", serviceStartDate: "2025-03-15", medicationSupport: true,
      caseManagerName: "Marcus Lindgren", caseManagerPhone: "612-555-0144", caseManagerEmail: "marcus.lindgren@example.com",
      guardianName: "Denise Brooks", guardianRelationship: "Mother, legal guardian", guardianPhone: "952-555-0171", guardianEmail: "denise.brooks@example.com",
      emergencyContactName: "Denise Brooks", emergencyContactRelationship: "Mother", emergencyContactPhone: "952-555-0171", emergencyContactEmail: "denise.brooks@example.com",
      address1: "9800 Lyndale Ave S", address2: "Apt 214", city: "Bloomington", state: "MN", zip: "55420", phone: "952-555-0150", email: "denise.brooks@example.com",
      smsConsent: true, smsConsentAt: new Date("2025-03-15T15:00:00Z"),
      activityLibrary: [
        "Went through the visual hygiene checklist with {name}",
        "Practiced ordering at the counter with {name}",
        "Attended the Thursday social group with {name}",
        "Completed the chore chart with {name}: dishes, trash, laundry",
        "Used the noise-reducing headphones during a crowded outing with {name}",
        "Practiced saying what he wants at the self-advocacy group with {name}",
      ],
    },
  });
  await w.insert(clientContacts, { personId: devon.id, name: "Denise Brooks", relationship: "Mother, legal guardian", phone: "(952) 555-0171", email: "denise.brooks@example.com", isPrimary: true, isLegalRepresentative: true, notes: "Signs the support plan; prefers text after 5 pm" });
  await w.insert(clientContacts, { personId: devon.id, name: "Marcus Lindgren", relationship: "County case manager, Hennepin County", phone: "(612) 555-0144", email: "marcus.lindgren@example.com", isPrimary: false, isLegalRepresentative: false, notes: "DD waiver case manager" });
  await w.insert(clientContacts, { personId: devon.id, name: "Mobile crisis team", relationship: "Crisis contact", phone: "(612) 555-0199", email: null, isPrimary: false, isLegalRepresentative: false, notes: "Per the positive support transition plan, after the guardian" });
  await w.insert(clientFundingSources, { personId: devon.id, payer: "BluePlus (MSC+ / MSHO MCO)", payerId: payerBlue.id, waiver: "DD", memberId: "BPX77120044", priority: "primary", startDate: "2025-03-15", notes: "Authorizations through the BluePlus care coordinator" });
  await w.insert(clientLocations, { personId: devon.id, type: "home", posCode: "12", label: "Home", address1: "9800 Lyndale Ave S", address2: "Apt 214", city: "Bloomington", state: "MN", zip: "55420", isDefault: true, lat: devon.home.lat, lng: devon.home.lng, ivrPhone: "952-555-0150" });
  await w.insert(clientLocations, { personId: devon.id, type: "community", posCode: "99", label: "Bloomington Civic Plaza", address1: "1800 W Old Shakopee Rd", city: "Bloomington", state: "MN", zip: "55431", isDefault: false, lat: 44.8206, lng: -93.3029 });
  for (const d of [0, 1, 2, 3, 4, 5, 6]) await w.insert(clientAvailability, { personId: devon.id, weekday: d, startTime: "06:00", endTime: "21:00", startDate: "2025-03-15" });
  await w.insert(clientDiagnoses, { personId: devon.id, icdCode: "F70", description: "Mild intellectual disabilities", diagnosedOn: "2008-04-22", isPrimary: true });
  await w.insert(clientDiagnoses, { personId: devon.id, icdCode: "F84.0", description: "Autistic disorder (autism spectrum disorder)", diagnosedOn: "2005-11-30", isPrimary: false });

  /* ---------------- service agreements ---------------- */
  const sa = (person: Person, programId: string, agreementNumber: string, serviceCode: string, modifiers: string[], authorizedUnits: number, unitRate: string, county: string, start = termStart, end = termEnd, status: "active" | "expired" = "active") =>
    w.insert(serviceAgreements, { personId: person.id, programId, agreementNumber, serviceCode, modifiers, authorizedUnits, unitRate, unitMinutes: 15, startDate: start, endDate: end, authorizingCounty: county, status });
  const ag = {
    halIhs: await sa(hal, prog.ihsWo.id, "SA-88104-A", "S5135", ["UC"], 640, "5.95", "Hennepin"),
    halNight: await sa(hal, prog.night.id, "SA-88104-B", "S5135", ["UA"], 960, "2.10", "Hennepin"),
    halHome: await sa(hal, prog.homemaker.id, "SA-88104-C", "S5130", ["TG"], 160, "4.95", "Hennepin"),
    marenIhs: await sa(maren, prog.ihsW.id, "SA-49201-A", "H2014", ["UC", "U3"], 480, "9.73", "Ramsey"),
    marenRespite: await sa(maren, prog.respite.id, "SA-49201-B", "S5150", [], 120, "5.10", "Ramsey"),
    devonIhs: await sa(devon, prog.ihsWo.id, "SA-77210-A", "S5135", ["UC"], 192, "18.00", "Hennepin"),
    devonTrain: await sa(devon, prog.ihsW.id, "SA-77210-B", "H2014", ["UC", "U3"], 360, "9.73", "Hennepin"),
  };
  await sa(devon, prog.ihsWo.id, "SA-60115-OLD", "S5135", ["UC"], 600, "5.95", "Hennepin", T(-275), T(-96), "expired");

  /* ---------------- care team ---------------- */
  for (const [s, p, on] of [[sam, hal, "2025-07-01"], [amara, hal, "2025-09-08"], [sam, maren, "2025-07-01"], [elena, maren, "2025-03-01"], [amara, devon, "2025-09-15"], [elena, devon, "2025-03-15"], [admin, hal, "2025-07-01"], [admin, maren, "2025-03-01"], [admin, devon, "2025-03-15"]] as const) {
    await w.insert(assignments, { staffId: s.id, personId: p.id, orientedOn: on });
  }

  /* ---------------- documents: the required five plus extras ---------------- */
  // Hal: the support plan renews in 20 days (amber); everything else current.
  await fileClientDoc(hal.id, "support_plan", "CSSP 2025–2026", addMonths(T(20), -12), "Coordinated services and support plan for Harold Lindqvist. Early-onset Alzheimer's disease. Services: IHS w/o training, night supervision, homemaker w/ cares. Case manager Dana Whitfield, Hennepin County.");
  await fileClientDoc(hal.id, "iapp", "IAPP, annual review", T(-60), "Individual abuse prevention plan. Vulnerabilities: memory loss, wandering after dark, may refuse or double-take medications. Supports: door alarm, stove knob covers, locked medication box, staff present overnight.");
  await fileClientDoc(hal.id, "treatment_goals", "Support plan outcomes, current quarter", T(-40), "Morning routine independence, nutrition and meal prep, community walk.");
  await fileClientDoc(hal.id, "rights", "Rights acknowledgment, signed", "2025-07-01", "Service recipient rights reviewed with Harold and Astrid; both signed.");
  await fileClientDoc(hal.id, "release", "Release of information, Hennepin Healthcare", "2025-07-01", "Authorization to share information with Hennepin Healthcare Memory Clinic and the county case manager.");
  await fileClientDoc(hal.id, "medical", "SMA medication authorization", T(-60), "Signed medication authorization: donepezil, lisinopril, metformin. Staff administer from the locked box.");
  await fileClientDoc(hal.id, "other", "Emergency plan", T(-60), "Emergency and evacuation plan. Wandering response: check the yard and the route to North Commons Park, then call 911 and Astrid.");
  // Maren: the IAPP renewal is five days overdue (red).
  await fileClientDoc(maren.id, "support_plan", "Support plan addendum 2026", T(-95), "Support plan addendum for Maren Solberg. BI waiver. IHS w/ training and respite. Care coordinator Renee Vang, UCare.");
  await fileClientDoc(maren.id, "iapp", "IAPP", addMonths(T(-5), -12), "Individual abuse prevention plan. Vulnerabilities: memory gaps after TBI, seizure risk, may be taken advantage of financially. Supports: memory notebook, seizure protocol, budget check-ins.");
  await fileClientDoc(maren.id, "treatment_goals", "Outcomes, current quarter", T(-50), "Calendar and memory cues, transit and grocery budgeting, independent cooking safety.");
  await fileClientDoc(maren.id, "rights", "Rights acknowledgment, signed", "2025-03-01", "Service recipient rights reviewed with Maren; signed.");
  await fileClientDoc(maren.id, "release", "Release of information, UCare and PCP", "2025-03-01", "Authorization to share information with UCare and Dr. Petrakis.");
  // Devon: everything current (green).
  await fileClientDoc(devon.id, "support_plan", "CSSP addendum 2026", T(-95), "Coordinated services and support plan addendum for Devon Brooks. DD waiver. IHS w/ and w/o training. Guardian Denise Brooks.");
  await fileClientDoc(devon.id, "iapp", "IAPP", T(-95), "Individual abuse prevention plan. Vulnerabilities: may leave with strangers who are friendly, sensory overload in crowds. Supports: headphones, check-in plan, guardian contact.");
  await fileClientDoc(devon.id, "treatment_goals", "Outcomes, current quarter", T(-30), "Social group attendance, hygiene checklist independence, household chores routine.");
  await fileClientDoc(devon.id, "rights", "Rights acknowledgment, signed", "2025-03-15", "Service recipient rights reviewed with Devon and Denise; both signed.");
  await fileClientDoc(devon.id, "release", "Release of information, BluePlus and school district", "2025-03-15", "Authorization to share information with BluePlus and the transition program.");

  /* ---------------- outcomes: three per client, two yes/no questions each ---------------- */
  interface GoalRow { id: string; title: string; qs: { id: string; prompt: string }[]; lines: string[] }
  const mkGoal = async (person: Person, title: string, category: string, outcome: string, supports: string, prompts: [string, string], lines: string[]): Promise<GoalRow> => {
    const g = await w.insert(goals, { personId: person.id, title, category, outcome, supports, measurement: "Measured from the yes/no answers on each note and the caregiver's line under this outcome. Reviewed by the designated coordinator every 90 days.", status: "active", startDate: T(-95), targetDate: T(180), createdBy: adminUser.id });
    const qs = [];
    for (const [i, prompt] of prompts.entries()) qs.push({ id: (await w.insert(goalQuestions, { goalId: g.id, prompt, sortOrder: i })).id, prompt });
    return { id: g.id, title, qs, lines };
  };
  const halGoals = [
    await mkGoal(hal, "Morning routine independence", "daily_living", "Hal completes washing, dressing and breakfast with verbal prompts only, five mornings a week.", "Picture schedule on the bathroom mirror; one prompt per step; wait ten seconds before the next prompt.", ["Did Hal finish the morning routine with verbal prompts only?", "Did Hal start a step without being prompted?"], ["Finished the routine with verbal prompts only", "Needed a gestural cue for buttons", "Started brushing his teeth on his own"]),
    await mkGoal(hal, "Nutrition and meal prep", "health", "Hal eats a full breakfast and lunch and drinks six glasses of water a day, keeping his weight stable.", "Offer two choices on plates; keep a glass within reach; Hal helps with one step of each meal.", ["Did Hal eat a full meal during the visit?", "Did Hal help prepare part of the meal?"], ["Ate all of breakfast and buttered his own toast", "Ate about half; offered a snack later", "Helped wash vegetables for lunch"]),
    await mkGoal(hal, "Community walk", "social", "Hal walks the route to North Commons Park and back with staff three times a week, naming landmarks.", "Same route each time; staff walk a step behind; turn back at the park gate.", ["Did Hal walk the route to the park?", "Did Hal name the landmarks along the way?"], ["Walked to the park gate and named the church and the bus stop", "Short walk to the corner because of ice", "Named the mailbox and the blue house without prompting"]),
  ];
  const marenGoals = [
    await mkGoal(maren, "Calendar and memory cues", "daily_living", "Maren checks her calendar and notebook at each transition and keeps every appointment for the month.", "Wall calendar, phone reminders and a pocket notebook; staff prompt only after a missed check.", ["Did Maren check her notebook at each transition?", "Did Maren keep today's appointments on her own?"], ["Checked the notebook at every transition", "Needed one reminder after lunch", "Added a dentist appointment to her phone herself"]),
    await mkGoal(maren, "Transit and grocery budgeting", "social", "Maren plans a grocery list within $60 and rides Route 63 to the store with staff, then on her own by spring.", "Budget sheet, list template, bus app; staff ride along and fade support.", ["Did Maren stay within the grocery budget?", "Did Maren plan the bus trip herself?"], ["Stayed $4 under budget and paid with her card", "Planned the bus trip and read the arrival board", "Went over budget by $6; talked through swaps"]),
    await mkGoal(maren, "Independent cooking safety", "health", "Maren cooks a simple meal using the stove timer and checklist with no safety prompts.", "Recipe cards with photos, stove timer, a checklist taped by the stove.", ["Did Maren use the stove timer without a prompt?", "Did Maren finish the safety checklist?"], ["Set the timer on her own and turned the burner off", "Needed one prompt for the oven mitt", "Followed the recipe card start to finish"]),
  ];
  const devonGoals = [
    await mkGoal(devon, "Social group attendance", "social", "Devon attends the Thursday social group and stays for the full hour, three weeks in four.", "Preview the group on the visual schedule; headphones available; staff stay nearby, not beside him.", ["Did Devon attend a group or community activity?", "Did Devon stay for the whole activity?"], ["Stayed the full hour and shared a drawing", "Left after 30 minutes when it got loud; used headphones", "Greeted two peers by name"]),
    await mkGoal(devon, "Hygiene checklist independence", "daily_living", "Devon completes his shower and grooming checklist with no more than one verbal prompt.", "Laminated checklist; timer; praise at the end, not each step.", ["Did Devon complete the hygiene checklist?", "Did Devon need more than one prompt?"], ["Completed the checklist with one verbal prompt", "Skipped deodorant until prompted", "Finished on his own and checked each box"]),
    await mkGoal(devon, "Household chores routine", "daily_living", "Devon finishes the dishes, trash and laundry on his chore chart each week.", "Chore chart on the fridge; first-then board; staff model once then step back.", ["Did Devon complete a chore on the chart?", "Did Devon start the chore without a prompt?"], ["Ran the dishwasher and emptied it", "Took the trash and recycling to the chute", "Folded laundry with a gestural cue"]),
  ];
  for (const [g, note] of [
    [halGoals[0], "Baseline: hands-on help with dressing most mornings. Picture schedule started."],
    [halGoals[1], "Ate full meals about half the time; weight 168 lb."],
    [halGoals[2], "Walks to the corner only; route practice starting."],
    [marenGoals[0], "Missed two appointments last month; notebook introduced."],
    [marenGoals[1], "Has not ridden the bus since the injury; budget sheet started."],
    [marenGoals[2], "Needs prompts for the burner and timer most times."],
    [devonGoals[0], "Attends about half the groups; leaves early when it is loud."],
    [devonGoals[1], "Needs three or four prompts per shower."],
    [devonGoals[2], "Starts chores only with a first-then board."],
  ] as const) await w.insert(goalReviews, { goalId: g.id, reviewedBy: adminUser.id, reviewedAt: chicago(T(-88), 15), assessment: "on_track", note: `Quarterly review. ${note}` });
  await w.insert(goalReviews, { goalId: halGoals[0].id, reviewedBy: adminUser.id, reviewedAt: chicago(T(-6), 15), assessment: "on_track", note: "Verbal prompts only on four of five mornings in the last two weeks." });
  await w.insert(goalReviews, { goalId: marenGoals[1].id, reviewedBy: adminUser.id, reviewedAt: chicago(T(-9), 15), assessment: "needs_attention", note: "Over budget twice; adding a price check step to the list template." });
  await w.insert(goalReviews, { goalId: devonGoals[0].id, reviewedBy: adminUser.id, reviewedAt: chicago(T(-12), 15), assessment: "on_track", note: "Stayed the full hour three of the last four Thursdays." });

  /* ---------------- medications ---------------- */
  type Med = typeof medications.$inferSelect;
  const med = (person: Person, name: string, dose: string, frequency: string, times: string[], instructions: string, prescriber: string) =>
    w.insert(medications, { personId: person.id, name, dose, route: "oral", frequency, times, instructions, prescriber, startDate: T(-120) });
  const halMeds = [
    await med(hal, "Donepezil", "10 mg", "Once daily in the morning", ["08:00"], "Moved to mornings by the memory clinic. Two refusals in a row: call the prescriber.", "Dr. Okonkwo, Hennepin Healthcare Memory Clinic"),
    await med(hal, "Lisinopril", "10 mg", "Once daily in the morning", ["08:00"], "Check blood pressure weekly; hold and call if under 100 systolic.", "Dr. Okonkwo, Hennepin Healthcare Memory Clinic"),
    await med(hal, "Metformin", "500 mg", "Twice daily with meals", ["08:00", "17:30"], "Give with food. Hold and call Astrid if Hal has not eaten.", "Dr. Okonkwo, Hennepin Healthcare Memory Clinic"),
  ];
  const marenMeds = [
    await med(maren, "Levetiracetam", "500 mg", "Twice daily", ["08:00", "20:00"], "Seizure medication. Never skip; report any missed dose to Erik and the PCP.", "Dr. Lauren Petrakis"),
    await med(maren, "Sertraline", "50 mg", "Once daily in the morning", ["08:00"], "May cause nausea; give with breakfast.", "Dr. Lauren Petrakis"),
  ];
  await w.insert(medications, { personId: maren.id, name: "Ibuprofen", dose: "400 mg", route: "oral", frequency: "As needed for headache, up to every 6 hours", times: [], instructions: "PRN. Give with food. Not more than three doses in 24 hours.", prescriber: "Dr. Lauren Petrakis", startDate: T(-120) });
  const devonMeds = [
    await med(devon, "Risperidone", "1 mg", "Once daily at bedtime", ["20:30"], "Give at bedtime with water. Report drowsiness during the day.", "Dr. Amir Haddad, psychiatry"),
    await med(devon, "Melatonin", "3 mg", "Once daily at bedtime", ["20:30"], "Over the counter; on the MAR at the guardian's request.", "Dr. Amir Haddad, psychiatry"),
  ];

  /* ================================================================ 5. notes */
  type Ag = typeof ag.halIhs;
  type StaffRow = typeof sam;
  type Client = typeof hal;
  interface Spec { client: Client; ag: Ag; serviceTypeId: string; who: StaffRow; date: string; hour: number; minutes: number; kind: "ihs" | "night" | "home" | "train" | "respite"; flag?: "unsigned" | "returned" | "rejected" | "pending" | "manual" | "offline" | "denied" | "newest" }
  const specs: Spec[] = [];
  const add = (s: Spec) => specs.push(s);
  const START = -90;
  for (let d = START; d <= -1; d++) {
    const date = T(d), wd = dow(date), week = Math.floor((d - START) / 7);
    // Hal
    if (wd === 1 || wd === 4) add({ client: hal, ag: ag.halIhs, serviceTypeId: "ihs-without-training", who: sam, date, hour: 8, minutes: 210, kind: "ihs" });
    if (wd === 0) add({ client: hal, ag: ag.halNight, serviceTypeId: "night-supervision", who: amara, date, hour: 22, minutes: 480, kind: "night" });
    if (wd === 2 && week % 2 === 0) add({ client: hal, ag: ag.halHome, serviceTypeId: "homemaker", who: sam, date, hour: 13.5, minutes: 120, kind: "home" });
    // Maren
    if (wd === 3) add({ client: maren, ag: ag.marenIhs, serviceTypeId: "ihs-with-training", who: sam, date, hour: 12, minutes: 210, kind: "train" });
    if (wd === 6 && d <= -8) add({ client: maren, ag: ag.marenIhs, serviceTypeId: "ihs-with-training", who: elena, date, hour: 10, minutes: 210, kind: "train" });
    // Devon
    if (wd === 2 && d <= -8) add({ client: devon, ag: ag.devonIhs, serviceTypeId: "ihs-without-training", who: elena, date, hour: 15, minutes: 180, kind: "ihs" });
    if (wd === 6 && week % 2 === 1) add({ client: devon, ag: ag.devonIhs, serviceTypeId: "ihs-without-training", who: amara, date, hour: 5.75, minutes: 75, kind: "ihs" });
    if (wd === 4 && d <= -8) add({ client: devon, ag: ag.devonTrain, serviceTypeId: "ihs-with-training", who: elena, date, hour: 10, minutes: 210, kind: "train" });
  }
  for (const d of [-80, -52, -31]) add({ client: maren, ag: ag.marenRespite, serviceTypeId: "respite-in-home", who: elena, date: T(d), hour: 14.5, minutes: 120, kind: "respite" });
  // Older notes captured offline (phone without signal); they bring the real-time score under 100%.
  for (const s of specs) if ((s === specs[9] || s === specs[37] || s === specs[61]) && !s.flag) s.flag = "offline";

  // Pinned exceptions. Each replaces any pattern note of the same caregiver that would overlap it.
  const pinned: Spec[] = [
    { client: hal, ag: ag.halHome, serviceTypeId: "homemaker", who: sam, date: T(-1), hour: 13.5, minutes: 120, kind: "home", flag: "unsigned" },
    { client: devon, ag: ag.devonIhs, serviceTypeId: "ihs-without-training", who: elena, date: T(-2), hour: 15, minutes: 180, kind: "ihs", flag: "returned" },
    { client: hal, ag: ag.halNight, serviceTypeId: "night-supervision", who: amara, date: T(-5), hour: 22, minutes: 480, kind: "night", flag: "pending" },
    { client: maren, ag: ag.marenIhs, serviceTypeId: "ihs-with-training", who: sam, date: T(-7), hour: 13, minutes: 150, kind: "train", flag: "rejected" },
    { client: hal, ag: ag.halIhs, serviceTypeId: "ihs-without-training", who: sam, date: T(-18), hour: 8, minutes: 210, kind: "ihs", flag: "manual" },
    { client: devon, ag: ag.devonIhs, serviceTypeId: "ihs-without-training", who: elena, date: T(-22), hour: 15, minutes: 180, kind: "ihs", flag: "denied" },
  ];
  const span = (s: Spec) => { const a = chicago(s.date, s.hour); return [a, new Date(+a + s.minutes * 60000)] as const; };
  const clash = (a: Spec, b: Spec) => { const [a0, a1] = span(a), [b0, b1] = span(b); return a.who.id === b.who.id && a0 < b1 && b0 < a1; };
  const sameSlot = (a: Spec, b: Spec) => a.client.id === b.client.id && a.ag.id === b.ag.id && a.date === b.date;
  for (const p of pinned) {
    for (let i = specs.length - 1; i >= 0; i--) if (clash(specs[i], p) || sameSlot(specs[i], p)) specs.splice(i, 1);
    specs.push(p);
  }
  // Any remaining caregiver overlap (a pattern collision on some weekday) drops the later note.
  specs.sort((a, b) => +span(a)[0] - +span(b)[0]);
  for (let i = specs.length - 1; i > 0; i--) if (specs.slice(0, i).some((s) => clash(s, specs[i]))) specs.splice(i, 1);

  // Devon's IHS w/o training authorization (192 units) runs out on its newest note: earlier notes fill
  // it to within a few units, then the current period's note asks for more than is left.
  const currentPeriod = payPeriodContaining(today, PAY_RULES);
  {
    const devonUc = specs.filter((s) => s.ag.id === ag.devonIhs.id && !s.flag?.match(/returned/));
    const newest = devonUc.filter((s) => s.date >= currentPeriod.startDate && s.date < today).at(-1)
      ?? (() => { const s: Spec = { client: devon, ag: ag.devonIhs, serviceTypeId: "ihs-without-training", who: amara, date: [-5, -4, -3, -6].map(T).find((x) => x >= currentPeriod.startDate) ?? T(-1), hour: 5.75, minutes: 75, kind: "ihs" }; specs.push(s); return s; })();
    newest.flag = "newest";
    const older = devonUc.filter((s) => s !== newest);
    const cap = ag.devonIhs.authorizedUnits;
    let used = older.reduce((n, s) => n + unitsFor(s.minutes), 0);
    for (const s of [...older]) { if (used <= cap - 2) break; if (s.flag) continue; used -= unitsFor(s.minutes); specs.splice(specs.indexOf(s), 1); }
    // The newest note needs more units than are left.
    newest.minutes = Math.max(60, (cap - used + 4) * 15);
  }
  specs.sort((a, b) => +span(a)[0] - +span(b)[0]);

  /* ---------------- narratives: built per client from varied parts, never copied ---------------- */
  const weather = (date: string) => {
    const m = Number(date.slice(5, 7));
    return m === 9 ? pick(["warm and sunny", "humid", "breezy, near 70°"]) : m === 10 ? pick(["cool and bright", "windy with leaves down", "rainy"]) : m === 11 ? pick(["cold, near freezing", "gray and damp", "the first light snow"]) : pick(["below 20° with packed snow", "snowing lightly", "icy on the sidewalks"]);
  };
  const LOA = ["Verbal prompts", "Gestural cues", "Standby supervision", "Independent w/ check-in"] as const;
  const NARR: Record<string, { open: string[]; body: string[]; obs: string[]; close: string[] }> = {
    [hal.id]: {
      open: ["Arrived at 8:00; Hal was at the kitchen table and greeted me by name.", "Hal was still in bed on arrival and took a few minutes to orient.", "Astrid had left a note about a restless night; Hal was quiet but cooperative.", "Hal answered the door himself and was dressed in yesterday's shirt.", "Hal was watching the bird feeder when I arrived and pointed out a cardinal."],
      body: ["We followed the picture schedule step by step; he washed and shaved with prompts and chose his own sweater.", "Breakfast was oatmeal and toast; he buttered his toast and finished the plate.", "Gave morning medications from the locked box and watched him swallow each one.", "We walked toward North Commons Park; he named the church and the bus shelter.", "We sorted the pill organizer together and he read the days of the week aloud.", "Folded towels together and he matched the washcloths without help.", "Reviewed the whiteboard calendar; he found today's date after one cue."],
      obs: ["He asked twice where Astrid was and settled when shown her note.", "Mood was bright; he hummed along to the radio.", "He became frustrated with buttons and accepted help after a short break.", "Gait was steady; no signs of pain.", "He mentioned his late wife and talked about the lake cabin for a while."],
      close: ["Door alarm checked and stove covers on before I left.", "Handed off to Astrid by phone; no concerns reported.", "Left lunch portioned in the fridge with a picture label.", "Updated the whiteboard for tomorrow and locked the medication box."],
    },
    [maren.id]: {
      open: ["Maren was ready at the door with her notebook.", "Maren had a headache on arrival and wanted a slow start.", "Maren texted a reminder about the visit herself this morning.", "Maren had already written the grocery list but forgot the budget sheet.", "Maren was tired after poor sleep and asked to review the plan first."],
      body: ["We checked the calendar and notebook; she added two appointments to her phone.", "Planned the grocery list against the $60 budget and compared unit prices.", "Rode the Route 63 bus; she read the arrival board and pulled the cord herself.", "Cooked a stir fry with the recipe card; she set the stove timer and checked it.", "Practiced the memory cue routine at each transition: notebook, then phone.", "Paid at the self-checkout and kept the receipt for her budget sheet.", "Reviewed the seizure protocol card she keeps in her wallet."],
      obs: ["She needed a sensory break after the store, about ten minutes.", "Fatigue was mild; she finished every step.", "She noticed she had skipped the timer and corrected it on her own.", "She talked about wanting to visit her brother in Duluth.", "Mild headache later in the visit; declined ibuprofen."],
      close: ["Groceries put away and the budget sheet updated.", "She wrote tomorrow's plan in her notebook before I left.", "Stove off and checked together before leaving.", "Sent Erik the agreed weekly check-in text with her permission."],
    },
    [devon.id]: {
      open: ["Devon was playing a video game and finished his round before starting.", "Devon greeted me with a fist bump and showed me a new drawing.", "Devon was anxious about a fire drill in the building and wore his headphones.", "Denise had dropped off groceries; Devon wanted to put them away first.", "Devon was up early and had already eaten breakfast."],
      body: ["Went through the hygiene checklist; he showered and checked each box.", "Completed the chore chart: dishes, trash to the chute and a load of laundry.", "Practiced ordering at the coffee counter; he said his order clearly.", "Attended the Thursday social group at the civic plaza and stayed the hour.", "Used the first-then board to move from the game to chores.", "Practiced what to say at the self-advocacy group with a short script.", "Walked to the bus stop and back to practice the route to group."],
      obs: ["The room got loud and he used his headphones without a prompt.", "He needed one verbal prompt to start the dishes.", "He was proud of finishing the checklist and wanted to show Denise.", "He paced briefly when plans changed and settled with the visual schedule.", "He greeted two peers by name at group."],
      close: ["Updated the chore chart and he chose tomorrow's sticker.", "Texted Denise a summary with Devon's agreement.", "Visual schedule set for the evening.", "He walked me to the door and said goodbye."],
    },
  };
  const NIGHT = ["Arrived 10:00 pm. Door alarm armed, stove covers on, medication box locked.", "Hal got up once around 1:30 am looking for the bathroom; guided there and back to bed.", "Slept through until 5:45 with no attempts to leave the house.", "Up at 3:10 am and dressed, heading for the front door; redirected with a warm drink and music, back in bed by 3:40.", "Quiet night; checked on him every hour.", "Restless before midnight, asking for Astrid; reassured with her note on the whiteboard."];
  const RESPITE = ["Respite while Erik was out of town.", "Watched a cooking show together and planned a meal for next week.", "Short walk on Grand Avenue; she chose the route.", "She rested for an hour; I stayed nearby.", "Tidied the kitchen together and reviewed her week."];
  const used = new Set<string>();
  const narrativeFor = (s: Spec, loa: string) => {
    for (let tries = 0; tries < 20; tries++) {
      let text: string;
      if (s.kind === "night") {
        const ps = [...NIGHT.slice(0, 1), ...[pick(NIGHT.slice(1)), pick(NIGHT.slice(1))].filter((v, i, a) => a.indexOf(v) === i)];
        text = `${ps.join(" ")} Outside it was ${weather(s.date)}. Level of assistance overnight: ${loa.toLowerCase()}. Handed off to the morning at 6:00.`;
      } else if (s.kind === "respite") {
        text = `${pick(RESPITE.slice(0, 1))} ${pick(RESPITE.slice(1))} ${pick(NARR[maren.id].obs)} Weather was ${weather(s.date)}. Level of assistance: ${loa.toLowerCase()}. ${pick(NARR[maren.id].close)}`;
      } else {
        const n = NARR[s.client.id];
        const b1 = pick(n.body); let b2 = pick(n.body); if (b2 === b1) b2 = n.body[(n.body.indexOf(b1) + 1) % n.body.length];
        text = `${pick(n.open)} ${b1} ${b2} It was ${weather(s.date)}. ${pick(n.obs)} Level of assistance: ${loa.toLowerCase()}. ${pick(n.close)}`;
      }
      if (!used.has(text)) { used.add(text); return text; }
    }
    return `${s.client.preferredName ?? s.client.firstName}'s visit on ${s.date}. Supports provided per the plan; no concerns.`;
  };

  /* ---------------- write the notes, outcomes and EVV ---------------- */
  interface Seeded { id: string; spec: Spec; start: Date; end: Date }
  const seeded: Seeded[] = [];
  const goalsFor = (c: Client) => (c.id === hal.id ? halGoals : c.id === maren.id ? marenGoals : devonGoals);
  let n = 0;
  for (const s of specs) {
    const [start, end] = span(s);
    const userId = userOf.get(s.who.id)!;
    const isNight = s.kind === "night";
    const loa = isNight ? "Standby supervision" : LOA[Math.min(3, Math.floor(((Number(s.date.slice(5, 7)) + 3) % 12) / 4 + rand() * 2))];
    const library = activitiesFor(s.client.preferredName ?? s.client.firstName, s.client.activityLibrary);
    const pool = skillsFor(s.serviceTypeId);
    const missingOutGps = s.flag === "rejected";
    const manual = s.flag === "manual";
    const clientSigned = s.flag !== "unsigned";
    const progress = (s.date > T(-45) ? 0.75 : 0.55) + rand() * 0.15;
    const v = await w.insert(visits, {
      personId: s.client.id, staffId: s.who.id, serviceAgreementId: s.ag.id, programId: s.ag.programId,
      providerTaxId: org.taxId, pmi: s.client.pmi, serviceCode: s.ag.serviceCode, modifiers: s.ag.modifiers, renderingIdType: "umpi", renderingId: s.who.umpi!,
      placeOfService: "12", units: unitsFor(s.minutes), clockInAt: start, clockOutAt: end,
      clockInLat: s.client.home.lat + jitter(), clockInLng: s.client.home.lng + jitter(), clockInAccuracyM: 8 + Math.round(rand() * 8),
      clockOutLat: missingOutGps ? null : s.client.home.lat + jitter(), clockOutLng: missingOutGps ? null : s.client.home.lng + jitter(), clockOutAccuracyM: missingOutGps ? null : 10 + Math.round(rand() * 10),
      manualEntry: manual, manualEntryReason: manual ? "Phone could not connect at the home; times confirmed with Astrid and approved by the supervisor" : null,
      manualEvidenceAt: manual ? new Date(+end + 20 * 3_600_000) : null, manualEvidenceBy: manual ? adminUser.id : null,
      tasks: isNight ? [{ code: "safety", label: "Door alarm and stove secured", completed: true }, { code: "checks", label: "Hourly checks", completed: true }] : [{ code: "adl", label: "Personal care / ADLs", completed: true }, { code: "goals", label: "Outcome teaching", completed: true }],
      shiftNote: narrativeFor(s, loa), interactionLevel: isNight ? "low" : loa === "Verbal prompts" || loa === "Gestural cues" ? "high" : "medium",
      skills: pool.length ? [pool[n % pool.length], pool[(n + 3) % pool.length]].filter((x, i, a) => a.indexOf(x) === i) : [],
      activities: [library[n % library.length], library[(n * 3 + 2) % library.length]].filter((x, i, a) => a.indexOf(x) === i),
      incidentNote: "None",
      staffSignedAt: new Date(+end + 120000), noteSavedAt: new Date(+end + 120000), noteSavedBy: manual ? adminUser.id : userId, noteSavedLat: s.client.home.lat, noteSavedLng: s.client.home.lng,
      approvedAt: new Date(+end + 120000),
      clientSignedAt: clientSigned ? new Date(+end + 60000) : null, clientSignMethod: clientSigned ? "pin" : null,
      returnedAt: s.flag === "returned" ? new Date(+end + 18 * 3_600_000) : null, returnedBy: s.flag === "returned" ? adminUser.id : null,
      returnReason: s.flag === "returned" ? "The narrative does not say which hygiene checklist steps Devon did on his own. Add that and have Devon co-sign before resubmitting." : null,
      status: "completed", createdBy: manual ? adminUser.id : userId, updatedBy: manual ? adminUser.id : userId,
    });
    seeded.push({ id: v.id, spec: s, start, end });
    // Outcomes this visit worked on: one or two of the client's three, with yes/no answers that improve over time.
    if (!isNight) {
      const gs = goalsFor(s.client);
      const chosen = s.kind === "respite" ? [gs[0]] : [gs[n % 3], ...(rand() < 0.5 ? [gs[(n + 1) % 3]] : [])];
      for (const g of chosen) {
        for (const q of g.qs) await w.insert(goalResponses, { visitId: v.id, questionId: q.id, response: rand() < progress ? "yes" : "no" });
        await w.insert(goalEntries, { goalId: g.id, visitId: v.id, body: pick(g.lines), recordedBy: userId, recordedAt: new Date(+end + 120000) });
      }
    }
    n++;
  }

  /* ---------------- MAR: every scheduled dose for 90 days ---------------- */
  const primaryFor = new Map([[hal.id, sam], [maren.id, sam], [devon.id, elena]]);
  const exceptions = new Map<string, { status: "refused" | "held" | "missed"; note: string }>([
    [`${halMeds[0].id}|${T(-61)}|08:00`, { status: "refused", note: "Said he had already taken it; offered again after 15 minutes, still refused. Astrid notified at 8:40 AM." }],
    [`${halMeds[2].id}|${T(-33)}|17:30`, { status: "refused", note: "Refused with dinner; spat it out. Astrid notified at 5:50 PM." }],
    [`${halMeds[2].id}|${T(-12)}|08:00`, { status: "held", note: "Held: Hal ate two bites of breakfast. Astrid notified at 8:20 AM; given with a late lunch per plan." }],
    [`${halMeds[1].id}|${T(-26)}|08:00`, { status: "missed", note: "Tablet found under the placemat after the visit. Astrid and the memory clinic notified at 11:15 AM." }],
    [`${marenMeds[1].id}|${T(-44)}|08:00`, { status: "refused", note: "Nauseated; declined. PCP office notified at 9:05 AM." }],
    [`${devonMeds[1].id}|${T(-20)}|20:30`, { status: "refused", note: "Declined melatonin; Denise notified at 8:45 PM." }],
  ]);
  for (const [client, meds] of [[hal, halMeds], [maren, marenMeds], [devon, devonMeds]] as const) {
    for (let d = START; d <= -1; d++) {
      const date = T(d);
      for (const m of meds as Med[]) for (const t of m.times) {
        const at = chicago(date, Number(t.slice(0, 2)) + Number(t.slice(3)) / 60);
        const covering = seeded.find((x) => x.spec.client.id === client.id && x.start <= at && x.end >= at);
        const who = covering?.spec.who ?? primaryFor.get(client.id)!;
        const ex = exceptions.get(`${m.id}|${date}|${t}`);
        await w.insert(medicationAdministrations, { medicationId: m.id, personId: client.id, scheduledDate: date, scheduledTime: t, status: ex?.status ?? "given", givenAt: ex ? null : new Date(+at + Math.round(rand() * 15) * 60000), recordedBy: userOf.get(who.id)!, staffId: who.id, visitId: covering?.id ?? null, note: ex?.note ?? null });
      }
    }
  }

  /* ---------------- EVV: every note through the real services, submitted as the days go by ---------------- */
  const script = (payload: { visitId: string }) => {
    const v = seeded.find((x) => x.id === payload.visitId);
    if (v?.spec.flag === "rejected") return outcomes.validation("101057", "Missing clock-out GPS coordinates");
    if (v?.spec.flag === "pending") return { kind: "pending" as const, externalReferenceId: "TX-419", transport: "mock 202" };
    return outcomes.accept();
  };
  const aggregator = new MockAggregatorAdapter((p) => script(p));
  const ev = (v: Seeded, kind: "clock_in" | "clock_out", at: Date) => {
    const noGps = kind === "clock_out" && v.spec.flag === "rejected";
    const manual = v.spec.flag === "manual";
    return {
      eventId: derivedEventId(v.id, kind), idempotencyKey: `web:${v.id}:${kind}`, deviceCapturedAt: at.toISOString(), deviceUtcOffsetMinutes: utcOffsetMinutes(at),
      ...(noGps ? { locationSource: "none" as const } : { latitude: v.spec.client.home.lat + jitter(), longitude: v.spec.client.home.lng + jitter(), accuracyMeters: kind === "clock_in" ? 9 : 12, locationSource: "gps" as const }),
      locationType: "home" as const, verificationMethod: manual ? ("manual" as const) : ("mobile" as const),
      offline: v.spec.flag === "offline", deviceId: `${v.spec.who.firstName.toLowerCase()}-phone`, metadata: { channel: "seed" },
      ...(manual ? { manualReason: "Phone could not connect at the home; times confirmed with Astrid and approved by the supervisor", dhsReasonCode: "218" as const, dhsActionCode: "123" as const } : {}),
    };
  };
  for (const v of seeded) {
    const s = v.spec;
    const caregiver = userOf.get(s.who.id)!;
    const manual = s.flag === "manual";
    const actor = manual ? { userId: adminUser.id, staffId: s.who.id, role: "admin" as const } : { userId: caregiver, staffId: s.who.id, role: "dsp" as const };
    const late = s.flag === "offline" || manual;
    const receiveIn = late ? new Date(+v.start + 5 * 3_600_000) : new Date(+v.start + 20_000);
    const receiveOut = late ? new Date(+v.end + 4 * 3_600_000) : new Date(+v.end + 15_000);
    await createVisit(makeCtx(db, org.id, actor.userId, () => v.start), { id: v.id, personId: s.client.id, staffId: s.who.id, serviceAgreementId: s.ag.id, visitId: v.id, manualEntry: manual });
    await clockIn(makeCtx(db, org.id, actor.userId, () => receiveIn), v.id, ev(v, "clock_in", v.start), actor);
    await clockOut(makeCtx(db, org.id, actor.userId, () => receiveOut), v.id, ev(v, "clock_out", v.end), actor);
    await processQueue(makeCtx(db, org.id, null, () => new Date(+receiveOut + 3_600_000)), aggregator, 20);
  }

  /* ================================================================ 6. billing history */
  const clearinghouse = new MockClearinghouse({ submitterId: "EVVORATEST", receiverId: "MOCKCH", receiverName: "WAYSTAR", usage: "T", payerId: "MOCKPAYER", payerName: "MINNESOTA DEPARTMENT OF HUMAN SERVICES" });
  const payerOf = new Map([[hal.id, payerDhs], [maren.id, payerUcare], [devon.id, payerBlue]]);
  const periodOf = (v: Seeded) => payPeriodContaining(centralDate(v.start), PAY_RULES);
  const pinnedOut = (v: Seeded) => ["unsigned", "returned", "rejected", "newest", "denied"].includes(v.spec.flag ?? "");
  const older = seeded.filter((v) => periodOf(v).startDate < currentPeriod.startDate && !pinnedOut(v));
  const periodStarts = [...new Set(older.map((v) => periodOf(v).startDate))].sort().reverse(); // newest first
  const batchIds: string[] = [];
  const backdate = async (batchId: string, at: Date) => {
    await db.update(claimBatches).set({ createdAt: at, updatedAt: at }).where(eq(claimBatches.id, batchId));
    await db.update(claims).set({ createdAt: at, updatedAt: at, statusAt: at }).where(eq(claims.batchId, batchId));
  };
  /** Bills the given notes, one batch per payer, as if sent on `at`. Returns the new batch ids. */
  const bill = async (vs: Seeded[], at: Date) => {
    const ids: string[] = [];
    for (const p of [payerDhs, payerUcare, payerBlue]) {
      const mine = vs.filter((v) => payerOf.get(v.spec.client.id)!.id === p.id).map((v) => v.id);
      if (!mine.length) continue;
      const r = await runClaims(db, { orgId: org.id, actor: { userId: adminUser.id }, adapter: clearinghouse, visitIds: mine, method: "clearinghouse", now: at });
      if (!r.ok) { console.warn(`Billing ${p.name} on ${centralDate(at)} held back: ${r.problems.join("; ")}`); continue; }
      await backdate(r.batchId, at);
      ids.push(r.batchId);
    }
    batchIds.push(...ids);
    return ids;
  };
  /** An 835 for the claims in these batches, paying each in full (or denying one), applied through the real upload. */
  let eft = 7120041;
  const remit = async (batches: string[], paidOn: string, deny?: { pcnClaimId: string; icn: string }) => {
    const rows = await db.select().from(claims).where(inArray(claims.batchId, batches.length ? batches : ["00000000-0000-0000-0000-000000000000"]));
    for (const p of [payerDhs, payerUcare, payerBlue]) {
      const mine = rows.filter((c) => c.payerId === p.id);
      if (!mine.length) continue;
      const ymd = paidOn.replace(/-/g, "");
      const ctl = String(eft).padStart(9, "0");
      const total = mine.filter((c) => c.id !== deny?.pcnClaimId).reduce((s, c) => s + Number(c.total), 0);
      const segs = [
        `ISA*00*          *00*          *ZZ*WAYSTAR        *ZZ*EVVORATEST     *${ymd.slice(2)}*1200*^*00501*${ctl}*0*T*:~`,
        `GS*HP*WAYSTAR*EVVORATEST*${ymd}*1200*1*X*005010X221A1~`, "ST*835*0001~",
        total > 0 ? `BPR*I*${total.toFixed(2)}*C*ACH*CCP*01*999999999*DA*123456*1234567890**01*999999999*DA*654321*${ymd}~` : `BPR*H*0*C*NON************${ymd}~`,
        `TRN*1*EFT${eft}*1234567890~`, `N1*PR*${p.name.toUpperCase().replace(/[^A-Z0-9 ()/]/g, " ")}~`,
      ];
      for (const [i, c] of mine.entries()) {
        const [line] = await db.select({ date: schema.claimLines.serviceDate }).from(schema.claimLines).where(eq(schema.claimLines.claimId, c.id)).orderBy(schema.claimLines.serviceDate).limit(1);
        if (c.id === deny?.pcnClaimId) {
          segs.push(`CLP*${c.patientControlNumber}*4*${Number(c.total).toFixed(2)}*0**MC*${deny.icn}~`, `CAS*CO*197*${Number(c.total).toFixed(2)}~`, "LQ*HE*N56~");
        } else {
          segs.push(`CLP*${c.patientControlNumber}*1*${Number(c.total).toFixed(2)}*${Number(c.total).toFixed(2)}**MC*2632${ymd.slice(2)}${String(eft % 1000).padStart(3, "0")}${String(i + 1).padStart(2, "0")}~`);
        }
        if (line) segs.push(`DTM*232*${line.date.replace(/-/g, "")}~`);
      }
      segs.push(`SE*${segs.length - 1}*0001~`, "GE*1*1~", `IEA*1*${ctl}~`);
      const r = await applyRemittance(db, { orgId: org.id, actor: { userId: adminUser.id }, fileName: `835_${p.key}_${ymd}.txt`, text: segs.join(""), now: chicago(paidOn, 10) });
      if (!r.ok) console.warn(`835 for ${p.name} on ${paidOn} not applied: ${r.message}`);
      else await db.update(remittances).set({ createdAt: chicago(paidOn, 10), updatedAt: chicago(paidOn, 10) }).where(eq(remittances.id, r.remittanceId));
      eft += 17;
    }
  };

  // Four settled cycles: the older pay periods, oldest first, the last cycle taking any leftovers.
  const settled = periodStarts.slice(1); // everything before the previous period
  const cycles: string[][] = [];
  for (const [i, ps] of [...settled].reverse().entries()) {
    const slot = Math.max(0, Math.min(3, i - Math.max(0, settled.length - 4)));
    (cycles[slot] ??= []).push(ps);
  }
  for (const group of cycles.filter(Boolean)) {
    const vs = older.filter((v) => group.includes(periodOf(v).startDate));
    const endOf = group.map((g) => payPeriodContaining(g, PAY_RULES).endDate).sort().at(-1)!;
    const ids = await bill(vs, chicago(days(endOf, 3), 11));
    await remit(ids, [days(endOf, 17), T(-15)].sort()[0]);
  }
  // The denial: Devon's note from 22 days ago, billed alone, denied for missing authorization.
  const deniedVisit = seeded.find((v) => v.spec.flag === "denied");
  let deniedClaimId: string | null = null;
  if (deniedVisit) {
    const [id] = await bill([deniedVisit], chicago(T(-20), 11));
    if (id) {
      const [c] = await db.select().from(claims).where(eq(claims.batchId, id));
      deniedClaimId = c.id;
      await remit([id], T(-12), { pcnClaimId: c.id, icn: "2632400891420" });
      await w.update(claims, c.id, { statusMessage: "CO-197 / RARC N56 — Precertification / authorization absent", payerClaimNumber: "2632400891420" });
    }
  }
  // The previous pay period, in flight: sent three days ago, waiting on the 277CA.
  const inFlight = older.filter((v) => periodOf(v).startDate === periodStarts[0]);
  const sentIds = await bill(inFlight, chicago(T(-3), 11));
  for (const [i, id] of sentIds.entries()) await w.update(claimBatches, id, { externalId: `B-${209 + i}`, message: "Accepted by Waystar for forwarding; waiting on the 277CA." });

  /* ================================================================ 7. shifts */
  // Completed shifts behind the last two weeks of notes, so the schedule shows them.
  for (const v of seeded.filter((x) => x.start >= chicago(T(-14), 0))) {
    await w.insert(shifts, { personId: v.spec.client.id, staffId: v.spec.who.id, serviceAgreementId: v.spec.ag.id, startAt: v.start, endAt: v.end, status: "completed", createdBy: adminUser.id });
  }
  let upcoming = 0;
  const shift = async (client: Client, who: StaffRow, a: Ag, date: string, hour: number, minutes: number, note?: string) => {
    const startAt = chicago(date, hour);
    await w.insert(shifts, { personId: client.id, staffId: who.id, serviceAgreementId: a.id, startAt, endAt: new Date(+startAt + minutes * 60000), status: "scheduled", note: note ?? null, createdBy: adminUser.id });
    upcoming++;
  };
  for (let d = 1; d <= 14; d++) {
    const date = T(d), wd = dow(date), week = Math.floor((d + 6) / 7);
    if (wd === 1 || wd === 4) await shift(hal, sam, ag.halIhs, date, 8, 210);
    if (wd === 0 || wd === 3) await shift(hal, amara, ag.halNight, date, 22, 480);
    if (wd === 2 && week % 2 === 0) await shift(hal, sam, ag.halHome, date, 13.5, 120);
    if (wd === 3) await shift(maren, sam, ag.marenIhs, date, 12, 210);
    if (wd === 6) await shift(maren, elena, ag.marenIhs, date, 10, 210);
    if (wd === 4) await shift(devon, elena, ag.devonTrain, date, 10, 210);
    if (wd === 2) await shift(devon, elena, ag.devonTrain, date, 15, 180);
  }
  // The intentional conflict: Amara, who has no medication certificate, booked over Devon's 8:30 pm medications.
  await shift(devon, amara, ag.devonTrain, T(3), 19.5, 120, "Evening cover while Denise is away. Bedtime medications at 8:30.");

  /* ================================================================ 8. summary */
  const count = async (t: Parameters<ReturnType<typeof db.select>["from"]>[0]) => Number((await db.select({ n: sql<number>`count(*)::int` }).from(t))[0].n);
  const claimRows = await db.select({ status: claims.status, n: sql<number>`count(*)::int` }).from(claims).groupBy(claims.status);
  const evvRows = await db.select({ s: schema.evvVisits.submissionStatus, n: sql<number>`count(*)::int` }).from(schema.evvVisits).groupBy(schema.evvVisits.submissionStatus);
  const compliance = await db.select({ s: schema.evvVisits.complianceStatus, n: sql<number>`count(*)::int` }).from(schema.evvVisits).groupBy(schema.evvVisits.complianceStatus);
  const compliant = compliance.find((c) => c.s === "COMPLIANT")?.n ?? 0;
  const totalEvv = compliance.reduce((s, c) => s + Number(c.n), 0);
  console.log(`\nSeeded "${org.name}" (today ${today}, current pay period ${currentPeriod.startDate} to ${currentPeriod.endDate})`);
  console.table({
    staff: await count(staff), clients: await count(people), agreements: await count(serviceAgreements), visits: await count(visits),
    goalResponses: await count(goalResponses), goalReviews: await count(goalReviews), medAdministrations: await count(medicationAdministrations),
    evvVisits: totalEvv, claimBatches: batchIds.length, remittances: await count(remittances), upcomingShifts: upcoming,
  });
  console.table(Object.fromEntries(claimRows.map((r) => [`claims ${r.status}`, Number(r.n)])));
  console.table(Object.fromEntries(evvRows.map((r) => [`evv ${r.s}`, Number(r.n)])));
  console.log(`EVV compliant: ${compliant} of ${totalEvv} (${totalEvv ? Math.round((compliant / totalEvv) * 100) : 0}%)${deniedClaimId ? "; one denied claim on Devon Brooks" : ""}`);
  console.table([
    { login: "admin@example.com", role: "admin", who: "Mustafa Ali" },
    { login: "dsp@example.com", role: "dsp", who: "Sam Nguyen" },
    { login: "amara@example.com", role: "dsp", who: "Amara Okafor" },
    { login: "elena@example.com", role: "dsp", who: "Elena Morales" },
  ]);
  console.log(keptAdminUser ? `Kept the existing admin login and organisation. Caregiver password: ${PASSWORD}` : `Password for every login: ${PASSWORD === "changeme-245d" ? PASSWORD : "(from SEED_ADMIN_PASSWORD)"}`);
  console.log(`Client signing codes: Hal ${hal.pin}, Maren ${maren.pin}, Devon ${devon.pin}`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
