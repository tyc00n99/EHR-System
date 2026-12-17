/**
 * Main HCPCS procedure codes and modifiers for 245D services.
 * Source: DHS-3945 "Long-Term Services and Supports Service Rate Limits",
 * effective April 1, 2026 (CADI, DD, and EW sections). 15-minute codes only;
 * units in this system are always 15 minutes.
 */

export interface ServiceCode {
  code: string;
  /** Modifiers DHS lists with this code by default (in DHS order). */
  modifiers: string[];
  label: string;
  /** Key into src/lib/services.ts. */
  serviceTypeId: string;
}

export const SERVICE_CODES: ServiceCode[] = [
  { code: "H2014", modifiers: ["UC", "U3"], label: "IHS with training, 1:1", serviceTypeId: "ihs-with-training" },
  { code: "H2014", modifiers: ["UC", "UN", "U3"], label: "IHS with training, 1:2", serviceTypeId: "ihs-with-training" },
  { code: "S5135", modifiers: ["UC"], label: "IHS without training, 1:1", serviceTypeId: "ihs-without-training" },
  { code: "S5135", modifiers: ["UC", "UN"], label: "IHS without training, 1:2", serviceTypeId: "ihs-without-training" },
  { code: "S5125", modifiers: ["UC"], label: "IHS with family training, 1:1", serviceTypeId: "ihs-family-training" },
  { code: "S5125", modifiers: ["UC", "UN"], label: "IHS with family training, 1:2", serviceTypeId: "ihs-family-training" },
  { code: "S5150", modifiers: [], label: "Respite care, in home", serviceTypeId: "respite-in-home" },
  { code: "S5150", modifiers: ["UB"], label: "Respite care, out of home", serviceTypeId: "respite-out-of-home" },
  { code: "T1005", modifiers: [], label: "Crisis respite", serviceTypeId: "crisis-respite" },
  { code: "T1005", modifiers: ["TG"], label: "Crisis respite, specialized staff", serviceTypeId: "crisis-respite" },
  { code: "S5130", modifiers: [], label: "Homemaker, cleaning", serviceTypeId: "homemaker" },
  { code: "S5130", modifiers: ["TF"], label: "Homemaker, home management", serviceTypeId: "homemaker" },
  { code: "S5130", modifiers: ["TG"], label: "Homemaker, assistance with personal cares", serviceTypeId: "homemaker" },
  { code: "S5135", modifiers: [], label: "Adult companion services", serviceTypeId: "adult-companion" },
  { code: "S5135", modifiers: ["UA"], label: "Night supervision services", serviceTypeId: "night-supervision" },
  { code: "S5135", modifiers: ["UA", "U1"], label: "Night supervision, 1:1 awake", serviceTypeId: "night-supervision" },
  { code: "S5135", modifiers: ["UA", "U2"], label: "Night supervision, 1:1 asleep", serviceTypeId: "night-supervision" },
  { code: "S5135", modifiers: ["UA", "UN", "U1"], label: "Night supervision, 1:2 awake", serviceTypeId: "night-supervision" },
  { code: "S5135", modifiers: ["UA", "UN", "U2"], label: "Night supervision, 1:2 asleep", serviceTypeId: "night-supervision" },
  { code: "H2011", modifiers: [], label: "24-hour emergency assistance", serviceTypeId: "emergency-assistance" },
  { code: "H2015", modifiers: ["U3"], label: "Individual community living support (ICLS)", serviceTypeId: "icls" },
  { code: "H2019", modifiers: [], label: "Positive support by analyst", serviceTypeId: "positive-support" },
  { code: "H2019", modifiers: ["TF"], label: "Positive support by specialist", serviceTypeId: "positive-support" },
  { code: "H2019", modifiers: ["TG"], label: "Positive support by professional", serviceTypeId: "positive-support" },
  { code: "T2021", modifiers: ["UC"], label: "Day support services", serviceTypeId: "day-support" },
  { code: "T2047", modifiers: [], label: "Prevocational services", serviceTypeId: "prevocational" },
  { code: "T2019", modifiers: ["U2"], label: "Employment exploration", serviceTypeId: "employment-exploration" },
  { code: "T2019", modifiers: ["U1"], label: "Employment development, plan", serviceTypeId: "employment-development" },
  { code: "T2019", modifiers: ["U8"], label: "Employment development, find", serviceTypeId: "employment-development" },
  { code: "T2019", modifiers: ["U3"], label: "Employment development", serviceTypeId: "employment-development" },
  { code: "T2019", modifiers: ["U9"], label: "Employment support, individual", serviceTypeId: "employment-support" },
  { code: "T2019", modifiers: ["HQ"], label: "Employment support, group", serviceTypeId: "employment-support" },
  { code: "H2032", modifiers: ["TG"], label: "Independent living skills, individual", serviceTypeId: "sils" },
  { code: "H2032", modifiers: ["HQ"], label: "Independent living skills, group", serviceTypeId: "sils" },
];

/** Value used in the service-code select: code plus its default modifiers. */
export function serviceCodeKey(s: ServiceCode) {
  return [s.code, ...s.modifiers].join(" ");
}

export interface Modifier {
  code: string;
  meaning: string;
}

/** Modifiers that appear on 245D service lines in DHS-3945, with the meaning DHS uses them for. */
export const MODIFIERS: Modifier[] = [
  { code: "UC", meaning: "Waiver service (DHS-defined)" },
  { code: "U1", meaning: "Night supervision awake (S5135 UA) / employment development, plan phase / CDCS" },
  { code: "U2", meaning: "Night supervision asleep (S5135 UA) / employment exploration / life sharing" },
  { code: "U3", meaning: "With training / ICLS / employment development" },
  { code: "U4", meaning: "Delivered remotely" },
  { code: "U5", meaning: "Adult companion, remote" },
  { code: "U8", meaning: "Employment development, find phase" },
  { code: "U9", meaning: "Individual (1:1) employment support / CRS" },
  { code: "UA", meaning: "Night supervision" },
  { code: "UB", meaning: "Out of home" },
  { code: "UN", meaning: "Staff ratio 1:2" },
  { code: "UP", meaning: "Staff ratio 1:3" },
  { code: "UQ", meaning: "Staff ratio 1:4" },
  { code: "UR", meaning: "Staff ratio 1:5" },
  { code: "US", meaning: "Staff ratio 1:6 or more" },
  { code: "HQ", meaning: "Group setting" },
  { code: "TF", meaning: "Intermediate level (specialist / home management)" },
  { code: "TG", meaning: "Complex or high level (professional / personal cares / specialized staff)" },
];

export const MODIFIER_CODES = MODIFIERS.map((m) => m.code);

/** Human label for a code + modifier combination, falling back to the raw claim line. */
export function labelForCode(code: string, modifiers: string[]): string {
  const key = [code, ...modifiers].join(" ");
  const exact = SERVICE_CODES.find((s) => serviceCodeKey(s) === key);
  if (exact) return exact.label;
  const byCode = SERVICE_CODES.find((s) => s.code === code);
  return byCode ? byCode.label.replace(/,\s*1:\d$/, "") : key;
}

/** Short tags for dense tables, keyed by service type: a code alone means little at a glance. */
const ABBREVIATIONS: Record<string, string> = {
  "ihs-with-training": "IHS", "ihs-without-training": "IHS", "ihs-family-training": "IHS",
  "respite-in-home": "Respite", "respite-out-of-home": "Respite", "crisis-respite": "Crisis",
  homemaker: "HM", "adult-companion": "AC", "night-supervision": "NS", "emergency-assistance": "EA",
  icls: "ICLS", "positive-support": "PS", "day-support": "DS", prevocational: "Prevoc",
  "employment-exploration": "EE", "employment-development": "ED", "employment-support": "ES", sils: "ILS",
};

/** "IHS", "NS", "HM"… for a code + modifier combination; empty when the catalogue does not know it. */
export function abbreviationForCode(code: string, modifiers: string[]): string {
  const key = [code, ...modifiers].join(" ");
  const match = SERVICE_CODES.find((s) => serviceCodeKey(s) === key) ?? SERVICE_CODES.find((s) => s.code === code);
  return match ? ABBREVIATIONS[match.serviceTypeId] ?? "" : "";
}

/**
 * The schedule's plain service names (Dec 12, 2026): what a coordinator calls the service out loud,
 * never the claim line. The code and modifiers stay on the shift for billing and compliance.
 * IHS says which kind because one client can hold both (Dec 17, 2026), in the full names Tycoon
 * set for the schedule and the Notes filters: IHS w/o training, IHS w/ training, IHS w/ Family Training.
 */
const TYPE_LABELS: Record<string, string> = {
  "ihs-with-training": "IHS w/ training", "ihs-without-training": "IHS w/o training", "ihs-family-training": "IHS w/ Family Training",
  "respite-in-home": "Respite", "respite-out-of-home": "Respite", "crisis-respite": "Crisis respite",
  homemaker: "Homemaker", "adult-companion": "Companion", "night-supervision": "Night supervision",
  "emergency-assistance": "Emergency assistance", icls: "ICLS", "positive-support": "Positive support",
  "day-support": "Day support", prevocational: "Prevocational", "employment-exploration": "Employment",
  "employment-development": "Employment", "employment-support": "Employment", sils: "ILS",
};

/** Colour family on the schedule: lavender IHS, sage homemaker and companion, amber respite and ICLS, slate for the rest. */
export type ServiceCategory = "ihs" | "hm" | "respite" | "other";
const TYPE_CATEGORY: Record<string, ServiceCategory> = {
  "ihs-with-training": "ihs", "ihs-without-training": "ihs", "ihs-family-training": "ihs",
  homemaker: "hm", "adult-companion": "hm",
  "respite-in-home": "respite", "respite-out-of-home": "respite", "crisis-respite": "respite", icls: "respite",
};

function catalogueEntry(code: string, modifiers: string[]) {
  const key = [code, ...modifiers].join(" ");
  return SERVICE_CODES.find((s) => serviceCodeKey(s) === key) ?? SERVICE_CODES.find((s) => s.code === code && s.modifiers.every((m) => modifiers.includes(m))) ?? SERVICE_CODES.find((s) => s.code === code);
}

/** "IHS", "Homemaker", "Respite", "ICLS"… for a code + modifiers; the bare code when the catalogue does not know it. */
export function serviceTypeLabel(code: string, modifiers: string[]): string {
  const m = catalogueEntry(code, modifiers);
  return m ? TYPE_LABELS[m.serviceTypeId] ?? m.label : code;
}

export function serviceTypeId(code: string, modifiers: string[]): string {
  return catalogueEntry(code, modifiers)?.serviceTypeId ?? code;
}

export function serviceCategory(code: string, modifiers: string[]): ServiceCategory {
  const m = catalogueEntry(code, modifiers);
  return (m && TYPE_CATEGORY[m.serviceTypeId]) || "other";
}

/**
 * The services the schedule's Services filter always lists, in this order (Dec 17, 2026). Each
 * carries the service type it filters on and the catalogue's own default claim line for its code
 * badge, so no code is typed here. Other service types join the list when a shift uses one.
 */
export const SCHEDULE_SERVICE_TYPES = ["ihs-without-training", "ihs-with-training", "ihs-family-training", "homemaker", "night-supervision"] as const;

/** The plain label for a service type ("IHS w/o training", "Homemaker"). */
export function labelForServiceType(typeId: string): string {
  return TYPE_LABELS[typeId] ?? SERVICE_CODES.find((s) => s.serviceTypeId === typeId)?.label ?? typeId;
}

/** The first catalogue claim line for a service type: "S5135 UC", "H2014 UC U3", "S5130". */
export function codeForServiceType(typeId: string): string {
  const m = SERVICE_CODES.find((s) => s.serviceTypeId === typeId);
  return m ? serviceCodeKey(m) : "";
}

/**
 * The card tint for a service type: lavender IHS w/o training, sky IHS w/ training, sand IHS w/
 * Family Training, sage homemaker and companion, stone night supervision, amber respite and ICLS,
 * slate for the rest. A missed shift overrides any of these with the danger surface.
 */
export type ServiceTone = "lavender" | "sky" | "sand" | "sage" | "stone" | "amber" | "slate";
const TYPE_TONE: Record<string, ServiceTone> = {
  "ihs-without-training": "lavender", "ihs-with-training": "sky", "ihs-family-training": "sand",
  homemaker: "sage", "adult-companion": "sage", "night-supervision": "stone",
  "respite-in-home": "amber", "respite-out-of-home": "amber", "crisis-respite": "amber", icls: "amber",
};
export function serviceTone(typeId: string): ServiceTone {
  return TYPE_TONE[typeId] ?? "slate";
}
