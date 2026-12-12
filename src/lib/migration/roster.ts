/**
 * Reading another system's client export (Dec 12, 2026, /clients/migrate). Pure: rows in, clients
 * out. The column names differ between CareTap, HHAeXchange and a hand-made sheet, so headers are
 * matched by meaning rather than by one vendor's spelling, and the same rules run for every source.
 * Rows that share a PMI are one client: each row may add an authorization line, a caregiver and a
 * weekly visit.
 */

export type MigrationSource = "caretap" | "hhaexchange" | "csv";
export const MIGRATION_SOURCES: { key: MigrationSource; label: string }[] = [
  { key: "caretap", label: "CareTap" },
  { key: "hhaexchange", label: "HHAeXchange" },
  { key: "csv", label: "CSV / PDFs" },
];
export const sourceLabel = (s: string | null | undefined) => MIGRATION_SOURCES.find((x) => x.key === s)?.label ?? "your old system";

export const WAIVER_KEYS = ["CADI", "BI", "DD", "EW", "CFSS", "CAC"] as const;
export type Waiver = (typeof WAIVER_KEYS)[number];

export interface RosterAgreement {
  agreementNumber: string;
  serviceCode: string;
  modifiers: string[];
  authorizedUnits: number;
  /** Units already used in the old system, so the remaining balance carries over. */
  priorUnitsUsed: number;
  unitRate: number;
  startDate: string;
  endDate: string;
}

export interface RosterShift { caregiver: string; weekday: number; startTime: string; endTime: string }

export interface RosterClient {
  pmi: string;
  firstName: string;
  lastName: string;
  dob: string | null;
  waiver: Waiver | null;
  county: string;
  phone: string | null;
  address1: string | null;
  city: string | null;
  zip: string | null;
  caseManagerName: string | null;
  caseManagerPhone: string | null;
  agreements: RosterAgreement[];
  caregivers: string[];
  shifts: RosterShift[];
}

export interface RosterRead { clients: RosterClient[]; problems: string[]; rows: number }

// ---------- CSV ----------

/** RFC 4180 CSV (quotes, doubled quotes, newlines inside quotes). A tab-separated file is read the same way. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/\t/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? "\t" : ",";
  const out: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += c;
      continue;
    }
    if (c === '"' && cell === "") quoted = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim())) out.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) out.push(row);
  return out;
}

// ---------- values ----------

/**
 * The 8-digit PMI. Spreadsheets drop leading zeros ("06729140" opens as 6729140), so six or seven
 * digits are padded back; anything else is not a PMI.
 */
export function normalizePmi(raw: string | number | null | undefined): string | null {
  const d = String(raw ?? "").replace(/\.0+$/, "").replace(/\D/g, "");
  if (d.length < 6 || d.length > 8) return null;
  return d.padStart(8, "0");
}

const pad = (n: number) => String(n).padStart(2, "0");

/** MM/DD/YYYY, M/D/YY, YYYY-MM-DD, or an Excel day number. Returns an ISO date or null. */
export function parseDate(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
  if (m) {
    let y = +m[3];
    if (m[3].length === 2) y += y > 50 ? 1900 : 2000;
    return valid(y, +m[1], +m[2]);
  }
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    // Excel's serial day: 1900 date system, with its leap-year bug, so day 25569 is 1970-01-01.
    const d = new Date(Math.round((Number(s) - 25569) * 86_400_000));
    return d.toISOString().slice(0, 10);
  }
  return null;
}
function valid(y: number, mo: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

/** "9:00 AM", "09:00", "9a", "1730", or an Excel day fraction. Returns "HH:MM" or null. */
export function parseTime(raw: string): string | null {
  const s = raw.trim().toLowerCase().replace(/\s+/g, "");
  if (!s) return null;
  if (/^0?\.\d+$/.test(s)) { const mins = Math.round(Number(s) * 1440); return `${pad(Math.floor(mins / 60) % 24)}:${pad(mins % 60)}`; }
  if (s === "noon") return "12:00";
  if (s === "midnight") return "00:00";
  const m = s.match(/^(\d{1,2})(?::?(\d{2}))?(a|am|p|pm)?$/);
  if (!m) return null;
  let h = +m[1];
  const min = m[2] ? +m[2] : 0;
  if (m[3]) { if (h < 1 || h > 12) return null; if (m[3].startsWith("p") && h !== 12) h += 12; if (m[3].startsWith("a") && h === 12) h = 0; }
  if (h > 23 || min > 59) return null;
  return `${pad(h)}:${pad(min)}`;
}

const DAYS = ["su", "mo", "tu", "we", "th", "fr", "sa"];
/** "Mon", "Monday", "Tues", "TH", or 0–6 (Sunday first). */
export function parseWeekday(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (/^[0-6]$/.test(s)) return +s;
  const i = DAYS.indexOf(s.slice(0, 2));
  return i >= 0 ? i : null;
}

/** Plain names and the long program names both map to the six waiver keys. */
export function parseWaiver(raw: string): Waiver | null {
  const s = raw.trim().toUpperCase();
  if (!s) return null;
  for (const k of WAIVER_KEYS) if (new RegExp(`\\b${k}\\b`).test(s)) return k;
  if (/BRAIN INJ/.test(s)) return "BI";
  if (/DEVELOPMENTAL/.test(s)) return "DD";
  if (/ELDERLY/.test(s)) return "EW";
  if (/ALTERNATIVE CARE/.test(s)) return "CAC";
  if (/DISABILITY INCLUSION/.test(s)) return "CADI";
  if (/FIRST SERVICES|CFSS/.test(s)) return "CFSS";
  return null;
}

/** "H2014 UC U3", "H2014-UC", "S5135:U3". The first five-character code, then two-character modifiers. */
export function parseCodeMods(raw: string, extra = ""): { code: string; modifiers: string[] } | null {
  const parts = `${raw} ${extra}`.toUpperCase().split(/[\s,;:/-]+/).filter(Boolean);
  const code = parts.find((p) => /^[A-Z]\d{4}$/.test(p));
  if (!code) return null;
  const modifiers = [...new Set(parts.filter((p) => p !== code && /^[A-Z0-9]{2}$/.test(p)))].slice(0, 4);
  return { code, modifiers };
}

const num = (raw: string): number | null => {
  const s = raw.replace(/[$,\s]/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

// ---------- headers ----------

type Field =
  | "pmi" | "firstName" | "lastName" | "fullName" | "dob" | "waiver" | "county" | "phone" | "address1" | "city" | "zip"
  | "caseManagerName" | "caseManagerPhone" | "agreementNumber" | "serviceCode" | "modifiers" | "authorizedUnits"
  | "unitsUsed" | "unitsRemaining" | "unitRate" | "startDate" | "endDate" | "caregiver" | "weekday" | "startTime" | "endTime";

/** Tried in order; the first header that matches a field claims it. */
const ALIASES: [Field, RegExp][] = [
  ["pmi", /^(pmi|pmi ?(#|no|number)|medicaid ?(id|#|no|number)?|ma ?(id|#|number)|mhcp ?(id|#|number)?|recipient ?id|member ?id)$/],
  ["firstName", /^(client |member |recipient |patient )?first ?name$/],
  ["lastName", /^(client |member |recipient |patient )?last ?name$/],
  ["fullName", /^(client|member|recipient|patient|consumer)( full)? ?name$|^name$/],
  ["dob", /^(dob|date of birth|birth ?date|birthday)$/],
  ["waiver", /^(waiver|waiver program|program|funding|waiver type)$/],
  ["county", /^(county|county of service|authorizing county|lead agency)$/],
  ["caseManagerPhone", /^(case manager|cm|care coordinator) ?phone$/],
  ["caseManagerName", /^(case manager|cm|care coordinator)( name)?$/],
  ["phone", /^((client|member|mobile|cell|home) )?phone( number)?$/],
  ["address1", /^(street|address|address ?1|street address)$/],
  ["city", /^city$/],
  ["zip", /^(zip|zip code|postal code)$/],
  ["agreementNumber", /^(sa|service agreement|agreement|authorization|auth)( ?(#|no|number|id))?$/],
  ["serviceCode", /^(service|procedure|hcpcs|billing)( ?code)?$/],
  ["modifiers", /^modifiers?( \d)?$/],
  ["authorizedUnits", /^(authorized|approved|total)( units)?$|^units authorized$/],
  ["unitsUsed", /^(units )?used$|^used units$|^units billed$/],
  ["unitsRemaining", /^(units )?(remaining|left|balance)( units)?$|^remaining balance$/],
  ["unitRate", /^(unit )?rate( per unit)?$|^rate\/unit$/],
  ["startDate", /^(sa |auth |authorization )?(start|begin|effective)( date)?$/],
  ["endDate", /^(sa |auth |authorization )?(end|through|thru|expiration)( date)?$/],
  ["caregiver", /^(caregiver|staff|dsp|employee|aide|assigned (staff|caregiver))( name)?$/],
  ["weekday", /^(day|weekday|visit day|day of week)$/],
  ["startTime", /^(visit |shift |scheduled )?(start|time in)( time)?$/],
  ["endTime", /^(visit |shift |scheduled )?(end|time out)( time)?$/],
];

const clean = (h: string) => h.toLowerCase().replace(/[_.]/g, " ").replace(/\s+/g, " ").trim();

/**
 * Which column holds which field. A start/end column counts as a visit time when the header says
 * time or the values look like times, otherwise as an authorization date.
 */
export function mapHeaders(header: string[], sample: string[][] = []): Partial<Record<Field, number>> {
  const map: Partial<Record<Field, number>> = {};
  header.forEach((raw, i) => {
    const h = clean(raw);
    for (const [field, re] of ALIASES) {
      if (map[field] !== undefined || !re.test(h)) continue;
      if (field === "startDate" || field === "endDate") {
        const looksTime = /time/.test(h) || sample.some((r) => parseTime(r[i] ?? "") && !parseDate(r[i] ?? ""));
        if (looksTime) { const t = field === "startDate" ? "startTime" : "endTime"; if (map[t] === undefined) { map[t] = i; return; } continue; }
      }
      if ((field === "startTime" || field === "endTime") && /date/.test(h)) continue;
      map[field] = i;
      return;
    }
    // A second "Modifier 2" column joins the first.
    if (/^modifiers?( \d)?$/.test(h) && map.modifiers !== undefined) (map as Record<string, number>)[`mod${i}`] = i;
  });
  return map;
}

/** First/last from "Lindstrom, Maya" or "Maya Lindstrom". */
export function splitName(full: string): { firstName: string; lastName: string } {
  const s = full.trim().replace(/\s+/g, " ");
  if (s.includes(",")) { const [last, first] = s.split(",", 2); return { firstName: first.trim(), lastName: last.trim() }; }
  const parts = s.split(" ");
  return { firstName: parts.slice(0, -1).join(" ") || s, lastName: parts.length > 1 ? parts.at(-1)! : "" };
}

/** Rows of a sheet (header first) to clients keyed by PMI. */
export function readRoster(table: string[][]): RosterRead {
  const problems: string[] = [];
  if (table.length < 2) return { clients: [], problems: ["The file has no rows under its header."], rows: 0 };
  const [header, ...rows] = table;
  const map = mapHeaders(header, rows.slice(0, 20));
  if (map.pmi === undefined) return { clients: [], problems: ["No PMI column was found. Add a column named PMI with each client's 8-digit number."], rows: rows.length };
  const extraMods = Object.entries(map).filter(([k]) => /^mod\d+$/.test(k)).map(([, i]) => i as number);
  const get = (r: string[], f: Field) => (map[f] === undefined ? "" : String(r[map[f]!] ?? "").trim());

  const byPmi = new Map<string, RosterClient>();
  rows.forEach((r, idx) => {
    const line = idx + 2;
    const pmi = normalizePmi(get(r, "pmi"));
    if (!pmi) { if (r.some((c) => c.trim())) problems.push(`Row ${line}: no 8-digit PMI, skipped.`); return; }
    const name = get(r, "firstName") || get(r, "lastName") ? { firstName: get(r, "firstName"), lastName: get(r, "lastName") } : splitName(get(r, "fullName"));
    let c = byPmi.get(pmi);
    if (!c) {
      c = {
        pmi, firstName: name.firstName, lastName: name.lastName, dob: parseDate(get(r, "dob")), waiver: parseWaiver(get(r, "waiver")),
        county: get(r, "county").replace(/\s+county$/i, ""), phone: get(r, "phone") || null, address1: get(r, "address1") || null,
        city: get(r, "city") || null, zip: get(r, "zip").match(/^\d{5}/)?.[0] ?? null, caseManagerName: get(r, "caseManagerName") || null,
        caseManagerPhone: get(r, "caseManagerPhone") || null, agreements: [], caregivers: [], shifts: [],
      };
      byPmi.set(pmi, c);
    }

    const cm = parseCodeMods(get(r, "serviceCode"), [get(r, "modifiers"), ...extraMods.map((i) => r[i] ?? "")].join(" "));
    const authorized = num(get(r, "authorizedUnits"));
    if (cm && authorized && authorized > 0) {
      const used = num(get(r, "unitsUsed"));
      const remaining = num(get(r, "unitsRemaining"));
      const prior = used != null ? used : remaining != null ? authorized - remaining : 0;
      const start = parseDate(get(r, "startDate"));
      const end = parseDate(get(r, "endDate"));
      const rate = num(get(r, "unitRate"));
      const number = get(r, "agreementNumber");
      if (!number || !start || !end || rate == null) problems.push(`Row ${line}: ${cm.code} for PMI ${pmi} is missing its ${!number ? "agreement number" : !start || !end ? "dates" : "rate"}. Add the service agreement PDF instead.`);
      else if (end < start) problems.push(`Row ${line}: ${cm.code} for PMI ${pmi} ends before it starts.`);
      else {
        const key = `${number}|${cm.code}|${cm.modifiers.join(" ")}`;
        if (!c.agreements.some((a) => `${a.agreementNumber}|${a.serviceCode}|${a.modifiers.join(" ")}` === key)) {
          c.agreements.push({ agreementNumber: number, serviceCode: cm.code, modifiers: cm.modifiers, authorizedUnits: Math.round(authorized), priorUnitsUsed: Math.max(0, Math.min(Math.round(authorized), Math.round(prior))), unitRate: rate, startDate: start, endDate: end });
        }
      }
    }

    const cg = get(r, "caregiver");
    if (cg) {
      const who = cg.includes(",") ? (({ firstName, lastName }) => `${firstName} ${lastName}`)(splitName(cg)) : cg.replace(/\s+/g, " ");
      if (!c.caregivers.some((x) => x.toLowerCase() === who.toLowerCase())) c.caregivers.push(who);
      const wd = parseWeekday(get(r, "weekday"));
      const st = parseTime(get(r, "startTime"));
      const et = parseTime(get(r, "endTime"));
      if (wd != null && st && et && !c.shifts.some((s) => s.caregiver === who && s.weekday === wd && s.startTime === st)) c.shifts.push({ caregiver: who, weekday: wd, startTime: st, endTime: et });
    }
  });

  for (const c of byPmi.values()) {
    if (!c.firstName || !c.lastName) problems.push(`PMI ${c.pmi}: no client name, skipped.`);
    else if (!c.dob) problems.push(`PMI ${c.pmi}: no date of birth, skipped.`);
  }
  const clients = [...byPmi.values()].filter((c) => c.firstName && c.lastName && c.dob);
  return { clients, problems, rows: rows.length };
}

/** The roster client a service agreement letter belongs to, by the PMI printed on it. */
export function matchByPmi<T extends { pmi: string }>(letterPmi: string | null | undefined, clients: T[]): T | null {
  const pmi = normalizePmi(letterPmi);
  return pmi ? clients.find((c) => c.pmi === pmi) ?? null : null;
}

/** Case-insensitive name match against the team, ignoring middle initials and extra spaces. */
export function matchStaff<T extends { firstName: string; lastName: string }>(name: string, team: T[]): T | null {
  const { firstName, lastName } = splitName(name);
  const f = firstName.toLowerCase().split(" ")[0], l = lastName.toLowerCase();
  return team.find((s) => s.lastName.toLowerCase() === l && s.firstName.toLowerCase().split(" ")[0] === f) ?? null;
}
