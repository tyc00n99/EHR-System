import { z } from "zod";

/**
 * The employee application behind the walk-in QR and personal invite links (Dec 17, 2026, Tycoon's
 * "onboarding QR and portal" spec). English only. Four steps: About you, Your availability,
 * Documents & consent, Review & sign. Client-safe and pure, so the phone page, the server actions
 * and the tests all read the same rules.
 *
 * Every field is required except `umpiOrNpi`, the one optional field in the whole application.
 */

export const APPLICATION_STEPS = ["about", "availability", "documents", "sign"] as const;
export type ApplicationStep = (typeof APPLICATION_STEPS)[number];

export const STEP_TITLE: Record<ApplicationStep, string> = {
  about: "About you",
  availability: "Your availability",
  documents: "Documents & consent",
  sign: "Review & sign",
};

/* ---------------------------------------------------------------- availability */

export const DAYS = [
  { key: "mon", label: "Mon" }, { key: "tue", label: "Tue" }, { key: "wed", label: "Wed" }, { key: "thu", label: "Thu" },
  { key: "fri", label: "Fri" }, { key: "sat", label: "Sat" }, { key: "sun", label: "Sun" },
] as const;
export type DayKey = (typeof DAYS)[number]["key"];

/** One weekday's window. Hours are whole hours; an end at or before the start runs past midnight. */
export interface DayAvailability { day: DayKey; enabled: boolean; startHour: number; endHour: number }

export const TARGET_HOURS = ["Up to 20 hrs/wk", "20–30 hrs/wk", "30–40 hrs/wk", "40+ hrs/wk", "Flexible"] as const;

/** Start times offered: 6 AM to 11 PM. */
export const START_HOURS = Array.from({ length: 18 }, (_, i) => i + 6);

export function defaultWeek(): DayAvailability[] {
  return DAYS.map((d) => ({ day: d.key, enabled: false, startHour: 8, endHour: 16 }));
}

/** Hours in one window. 22 to 6 is eight hours: `end > start ? end - start : 24 - start + end`. */
export function shiftHours(d: { startHour: number; endHour: number }): number {
  return d.endHour > d.startHour ? d.endHour - d.startHour : 24 - d.startHour + d.endHour;
}

/** Whether the end lands on the next calendar day. */
export const endsNextDay = (startHour: number, endHour: number) => endHour <= startHour || endHour === 24;

/** End times offered after a start: every hour for the next 23, labelled "(+1d)" once past midnight. */
export function endOptions(startHour: number): { value: number; label: string }[] {
  const out: { value: number; label: string }[] = [];
  for (let offset = 1; offset <= 23; offset++) {
    const raw = startHour + offset;
    const h = raw > 24 ? raw - 24 : raw;
    out.push({ value: h, label: compactHour(h) + (endsNextDay(startHour, h) ? " (+1d)" : "") });
  }
  return out;
}

export function compactHour(h: number): string {
  if (h === 24 || h === 0) return "12 AM";
  if (h === 12) return "12 PM";
  return h < 12 ? `${h} AM` : `${h - 12} PM`;
}

export function fullHour(h: number): string {
  if (h === 24 || h === 0) return "12:00 AM";
  if (h === 12) return "12:00 PM";
  return h < 12 ? `${h}:00 AM` : `${h - 12}:00 PM`;
}

export type Preset = "weekdays" | "weekends" | "overnights" | "all";
export const PRESETS: { key: Preset; label: string }[] = [
  { key: "weekdays", label: "Mon–Fri" },
  { key: "weekends", label: "Weekends" },
  { key: "overnights", label: "Overnights" },
  { key: "all", label: "All week" },
];

/** Overnights are Sun–Thu, 10 PM to 6 AM: the nights before a weekday. */
export function applyPreset(preset: Preset): DayAvailability[] {
  return DAYS.map((d, i) => {
    const weekend = i >= 5;
    if (preset === "weekdays") return { day: d.key, enabled: !weekend, startHour: 8, endHour: 16 };
    if (preset === "weekends") return { day: d.key, enabled: weekend, startHour: 8, endHour: 18 };
    if (preset === "overnights") return { day: d.key, enabled: i <= 3 || i === 6, startHour: 22, endHour: 6 };
    return { day: d.key, enabled: true, startHour: 8, endHour: 16 };
  });
}

/** Changing a start that would equal the end moves the end eight hours on, as the reference does. */
export function setStart(d: DayAvailability, startHour: number): DayAvailability {
  const endHour = d.endHour === startHour ? ((startHour + 7) % 24) + 1 : d.endHour;
  return { ...d, startHour, endHour };
}

const label = (k: DayKey) => DAYS.find((d) => d.key === k)!.label;

/** "Mon–Fri", "Sun, Tue–Thu". Days are in the week's Mon-first order. */
export function dayRuns(week: DayAvailability[]): string {
  const idx = DAYS.map((d, i) => (week.find((w) => w.day === d.key)?.enabled ? i : -1)).filter((i) => i >= 0);
  if (idx.length === 0) return "No days selected";
  const runs: string[] = [];
  let start = idx[0], prev = idx[0];
  const push = () => runs.push(start === prev ? label(DAYS[start].key) : `${label(DAYS[start].key)}–${label(DAYS[prev].key)}`);
  for (const i of idx.slice(1)) {
    if (i === prev + 1) { prev = i; continue; }
    push();
    start = prev = i;
  }
  push();
  return runs.join(", ");
}

export function availabilitySummary(week: DayAvailability[]): { dayCount: number; totalHours: number; compactLine: string } {
  const on = week.filter((d) => d.enabled);
  if (on.length === 0) return { dayCount: 0, totalHours: 0, compactLine: "No weekly hours selected" };
  const totalHours = on.reduce((s, d) => s + shiftHours(d), 0);
  const ranges = new Set(on.map((d) => `${fullHour(d.startHour)}–${fullHour(d.endHour)}`));
  const runs = dayRuns(week);
  return { dayCount: on.length, totalHours, compactLine: ranges.size === 1 ? `${runs} · ${[...ranges][0]}` : `${runs} · ${totalHours} hrs open` };
}

/* ---------------------------------------------------------------- identity documents */

export const ID_KINDS = [
  { key: "driverLicense", label: "Driver's license", desc: "State-issued driver's license" },
  { key: "passport", label: "U.S. Passport", desc: "Photo information page" },
  { key: "ssn", label: "Social Security card", desc: "Signed card showing SSN" },
] as const;
export type IdKind = (typeof ID_KINDS)[number]["key"];
export const isIdKind = (v: unknown): v is IdKind => typeof v === "string" && ID_KINDS.some((k) => k.key === v);
export const idLabel = (k: IdKind) => ID_KINDS.find((x) => x.key === k)!.label;

/** Metadata only. The bytes sit encrypted in private storage under `path`, never at a public URL. */
export interface IdDocumentMeta { path: string; fileName: string; contentType: string; sizeBytes: number; uploadedAt: string }
export type IdDocuments = Partial<Record<IdKind, IdDocumentMeta>>;

export const ID_MAX_BYTES = 3_800_000;
export const ID_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"] as const;
export const idTypeAllowed = (t: string) => (ID_TYPES as readonly string[]).includes(t);

/** The kinds present, in the fixed order. At least two distinct kinds are needed to submit. */
export const idKindsPresent = (docs: IdDocuments | null | undefined): IdKind[] => ID_KINDS.map((k) => k.key).filter((k) => !!docs?.[k]);

/** A filename safe to store and show: letters, digits, spaces and a few marks, 80 characters at most. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  return base.replace(/[^\w .()-]/g, "").replace(/\s+/g, " ").trim().slice(0, 80) || "upload";
}

/* ---------------------------------------------------------------- formatting */

export const phoneDigits = (v: string) => String(v ?? "").replace(/\D/g, "").slice(0, 10);

/** Live "(612) 555-0194" formatting as the applicant types. */
export function formatUsPhone(v: string): string {
  const d = phoneDigits(v);
  if (!d) return "";
  if (d.length <= 3) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

export function shortDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || "";
  const [y, m, d] = iso.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[m - 1]} ${d}, ${y}`;
}

/* ---------------------------------------------------------------- the application */

export interface PriorResidence { address: string; stateCode: string; fromYear: string; toYear: string }

export interface ApplicationDraft {
  firstName: string; lastName: string; dob: string; phone: string; email: string; address1: string; city: string; zip: string;
  earliestStartDate: string; targetHours: string; weeklyAvailability: DayAvailability[]; hasValidLicenseAndVehicle: boolean; umpiOrNpi: string;
  knownByOtherName: boolean | null; otherNames: string[];
  livedOutOfState5Yrs: boolean | null; priorStateResidences: PriorResidence[];
  bgStudyConsent: boolean;
}

export const emptyResidence = (): PriorResidence => ({ address: "", stateCode: "", fromYear: "", toYear: "" });

export function emptyDraft(): ApplicationDraft {
  return {
    firstName: "", lastName: "", dob: "", phone: "", email: "", address1: "", city: "", zip: "",
    earliestStartDate: "", targetHours: "", weeklyAvailability: defaultWeek(), hasValidLicenseAndVehicle: false, umpiOrNpi: "",
    knownByOtherName: false, otherNames: [""], livedOutOfState5Yrs: false, priorStateResidences: [emptyResidence()], bgStudyConsent: false,
  };
}

export type Check = { ok: true } | { ok: false; message: string; field?: string };
const fail = (message: string, field?: string): Check => ({ ok: false, message, field });
const OK: Check = { ok: true };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

function ageOn(dob: string, today: string): number {
  const [y, m, d] = dob.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}

/** Step 1. `today` is the Chicago calendar date, YYYY-MM-DD. */
export function validateAbout(a: Pick<ApplicationDraft, "firstName" | "lastName" | "dob" | "phone" | "email" | "address1" | "city" | "zip">, today: string): Check {
  if (!a.firstName.trim()) return fail("Enter your first name.", "firstName");
  if (!a.lastName.trim()) return fail("Enter your last name.", "lastName");
  if (!ISO.test(a.dob)) return fail("Enter your date of birth.", "dob");
  const age = ageOn(a.dob, today);
  if (!(age >= 16 && age < 100)) return fail("Check your date of birth.", "dob");
  if (phoneDigits(a.phone).length !== 10) return fail("Enter a valid 10-digit mobile phone number.", "phone");
  if (!EMAIL.test(a.email.trim()) || a.email.trim().length > 120) return fail("Enter a valid email address.", "email");
  if (a.address1.trim().length < 3) return fail("Enter your home address.", "address1");
  if (a.city.trim().length < 2) return fail("Enter your city.", "city");
  if (!/^\d{5}$/.test(a.zip.trim())) return fail("Enter a 5-digit ZIP code.", "zip");
  return OK;
}

/** The optional MN UMPI or NPI: blank, or ten letters and digits. */
export function umpiOrNpiValid(v: string): boolean {
  const s = v.trim().toUpperCase();
  return s === "" || /^[A-Z0-9]{10}$/.test(s);
}

/** Step 2. */
export function validateAvailability(a: Pick<ApplicationDraft, "earliestStartDate" | "targetHours" | "weeklyAvailability" | "umpiOrNpi">): Check {
  if (!ISO.test(a.earliestStartDate)) return fail("Select your earliest start date.", "earliestStartDate");
  if (!(TARGET_HOURS as readonly string[]).includes(a.targetHours)) return fail("Select your target weekly hours.", "targetHours");
  if (a.weeklyAvailability.length !== 7 || !DAYS.every((d) => a.weeklyAvailability.some((w) => w.day === d.key))) return fail("Select at least one available day and time.");
  for (const d of a.weeklyAvailability) {
    if (!Number.isInteger(d.startHour) || !Number.isInteger(d.endHour) || d.startHour < 0 || d.startHour > 23 || d.endHour < 1 || d.endHour > 24 || d.startHour === d.endHour) {
      return fail("Check the hours for each day.");
    }
  }
  if (!a.weeklyAvailability.some((d) => d.enabled)) return fail("Select at least one available day and time.");
  if (!umpiOrNpiValid(a.umpiOrNpi)) return fail("An MN UMPI or NPI is 10 letters and digits. Leave it blank if you do not have one.", "umpiOrNpi");
  return OK;
}

/** Step 3. `today` bounds the residence years. */
export function validateDocuments(a: Pick<ApplicationDraft, "knownByOtherName" | "otherNames" | "livedOutOfState5Yrs" | "priorStateResidences" | "bgStudyConsent">, ids: IdKind[], today: string): Check {
  if (new Set(ids).size < 2) return fail("Upload at least 2 forms of ID to continue.");
  if (a.knownByOtherName === null) return fail("Answer whether you have been known by another name.", "knownByOtherName");
  if (a.knownByOtherName && !a.otherNames.some((n) => n.trim())) return fail("Enter your other name, or choose No.", "otherName-0");
  if (a.livedOutOfState5Yrs === null) return fail("Answer whether you have lived in another state in the last 5 years.", "livedOutOfState5Yrs");
  if (a.livedOutOfState5Yrs) {
    if (a.priorStateResidences.length === 0) return fail("Enter the street address and city for your out-of-state residence.", "prior-addr-0");
    const year = Number(today.slice(0, 4));
    for (const [i, r] of a.priorStateResidences.entries()) {
      if (r.address.trim().length < 3) return fail("Enter the street address and city for your out-of-state residence.", `prior-addr-${i}`);
      if (!/^[A-Za-z]{2}$/.test(r.stateCode.trim())) return fail("Enter the 2-letter state code for your out-of-state residence.", `prior-state-${i}`);
      if (!/^\d{4}$/.test(r.fromYear) || Number(r.fromYear) < 1900 || Number(r.fromYear) > year) return fail("Enter the 4-digit start year you lived out of state.", `prior-from-${i}`);
      if (!/^\d{4}$/.test(r.toYear) || Number(r.toYear) < Number(r.fromYear) || Number(r.toYear) > year) return fail("Enter the 4-digit end year you lived out of state.", `prior-to-${i}`);
    }
  }
  if (!a.bgStudyConsent) return fail("Authorize the background study to continue.");
  return OK;
}

export type SignatureType = "draw" | "type";
export interface Signature { type: SignatureType; data: string }

/** A drawn signature is a PNG data URL of a reasonable size; a typed one is at least two letters. */
export function validateSignature(s: Signature | null | undefined): Check {
  if (!s) return fail("Sign below before submitting.");
  if (s.type === "draw") {
    if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(s.data) || s.data.length < 200 || s.data.length > 400_000) return fail("Draw your electronic signature above before submitting.");
    return OK;
  }
  if (s.data.trim().replace(/[^\p{L}]/gu, "").length < 2 || s.data.length > 120) return fail("Type your full legal name to sign before submitting.", "typedSignature");
  return OK;
}

/** Everything at once, for Submit: the server re-runs this before a packet goes to the office. */
export function validateApplication(a: ApplicationDraft, ids: IdKind[], signature: Signature | null, today: string): Check {
  const about = validateAbout(a, today);
  if (!about.ok) return about;
  const avail = validateAvailability(a);
  if (!avail.ok) return avail;
  const docs = validateDocuments(a, ids, today);
  if (!docs.ok) return docs;
  return validateSignature(signature);
}

/** The first step that is not complete, so Submit can send the applicant back to it. */
export function firstOpenStep(a: ApplicationDraft, ids: IdKind[], today: string): ApplicationStep {
  if (!validateAbout(a, today).ok) return "about";
  if (!validateAvailability(a).ok) return "availability";
  if (!validateDocuments(a, ids, today).ok) return "documents";
  return "sign";
}

/* ---------------------------------------------------------------- server-side parsing */

const str = (max: number) => z.string().max(max).default("");
const day = z.object({
  day: z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]),
  enabled: z.boolean(),
  startHour: z.number().int().min(0).max(23),
  endHour: z.number().int().min(1).max(24),
});
const residence = z.object({ address: str(160), stateCode: str(2), fromYear: str(4), toYear: str(4) });

/**
 * What the phone may send. Shapes and lengths only: a draft may be half filled in. The step and
 * submit checks above decide what is complete.
 */
export const draftSchema = z.object({
  firstName: str(60), lastName: str(60), dob: str(10), phone: str(20), email: str(120), address1: str(120), city: str(60), zip: str(10),
  earliestStartDate: str(10), targetHours: str(30), weeklyAvailability: z.array(day).length(7).default(defaultWeek()),
  hasValidLicenseAndVehicle: z.boolean().default(false), umpiOrNpi: str(20),
  knownByOtherName: z.boolean().nullable().default(false), otherNames: z.array(str(80)).max(6).default([""]),
  livedOutOfState5Yrs: z.boolean().nullable().default(false), priorStateResidences: z.array(residence).max(6).default([emptyResidence()]),
  bgStudyConsent: z.boolean().default(false),
});

export const signatureSchema = z.object({ type: z.enum(["draw", "type"]), data: z.string().max(400_000) });

/** Tidy a parsed draft for storage: trimmed names, digits-only ZIP, uppercase codes. */
export function normalizeDraft(d: ApplicationDraft): ApplicationDraft {
  return {
    ...d,
    firstName: d.firstName.trim(), lastName: d.lastName.trim(), email: d.email.trim(), address1: d.address1.trim(), city: d.city.trim(),
    phone: formatUsPhone(d.phone), zip: d.zip.replace(/\D/g, "").slice(0, 5), umpiOrNpi: d.umpiOrNpi.trim().toUpperCase(),
    otherNames: d.otherNames.map((n) => n.trim()),
    priorStateResidences: d.priorStateResidences.map((r) => ({ address: r.address.trim(), stateCode: r.stateCode.trim().toUpperCase(), fromYear: r.fromYear.replace(/\D/g, ""), toYear: r.toYear.replace(/\D/g, "") })),
  };
}

/** Only what was actually given: blank names and residences are dropped, and a No answer keeps none. */
export function disclosuresForStorage(d: ApplicationDraft): { otherNames: string[]; priorStateResidences: PriorResidence[] } {
  return {
    otherNames: d.knownByOtherName ? d.otherNames.map((n) => n.trim()).filter(Boolean) : [],
    priorStateResidences: d.livedOutOfState5Yrs ? d.priorStateResidences.filter((r) => r.address.trim() || r.stateCode.trim()) : [],
  };
}

/** The review card's documents line: "Driver's license + Social Security card", or what is missing. */
export function documentsLine(ids: IdKind[]): { text: string; ready: boolean } {
  const ready = ids.length >= 2;
  return ready ? { text: ids.map(idLabel).join(" + "), ready } : { text: `${ids.length} of 2 IDs uploaded (need ${2 - ids.length} more)`, ready };
}

/** The review card's disclosures line, amber when a Yes still lacks its details. */
export function disclosureLine(d: Pick<ApplicationDraft, "knownByOtherName" | "otherNames" | "livedOutOfState5Yrs" | "priorStateResidences">): { text: string; warn: boolean } {
  const parts: string[] = [];
  let warn = false;
  if (d.knownByOtherName === null || d.livedOutOfState5Yrs === null) return { text: "Disclosures not answered yet", warn: true };
  if (!d.knownByOtherName && !d.livedOutOfState5Yrs) return { text: "No prior names · MN only (last 5 yrs)", warn: false };
  if (d.knownByOtherName) {
    const names = d.otherNames.map((n) => n.trim()).filter(Boolean);
    if (names.length === 1) parts.push(`Prior name: ${names[0]}`);
    else if (names.length > 1) parts.push(`${names.length} prior names`);
    else { parts.push("Prior name needed"); warn = true; }
  }
  if (d.livedOutOfState5Yrs) {
    const rs = d.priorStateResidences.filter((r) => r.address.trim() || r.stateCode.trim());
    if (rs.length === 1) parts.push(`Out-of-state: ${rs[0].stateCode.trim().toUpperCase() || rs[0].address} (${rs[0].fromYear || "?"}–${rs[0].toYear || "?"})`);
    else if (rs.length > 1) parts.push(`${rs.length} out-of-state addresses`);
    else { parts.push("Out-of-state address needed"); warn = true; }
  }
  return { text: parts.join(" · "), warn };
}

/** "NPI" for ten digits, otherwise "UMPI": how the office's approval form is prefilled. */
export function renderingIdKind(v: string): "npi" | "umpi" {
  return /^\d{10}$/.test(v.trim()) ? "npi" : "umpi";
}
