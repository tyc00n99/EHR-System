/**
 * Share summary (Dec 16, 2026): the rules and the wording shared by the coordinator's composer, the
 * public PIN-gated page and the tests. Client-safe and pure: no database, no crypto, no network.
 *
 * The Somali wording here is ours and needs a native speaker's review before an agency relies on it.
 * Service names and outcome titles come from the record and stay in English; the Somali document
 * says so in one line.
 */

export type ShareLang = "en" | "so";
export type ShareRole = "case_manager" | "legal_guardian";
export interface ShareScopes { units: boolean; goals: boolean; notes: boolean; signOff: boolean }
export const DEFAULT_SCOPES: ShareScopes = { units: true, goals: true, notes: true, signOff: true };
export const SHARE_DAYS = 7;
export const GOAL_WINDOW_DAYS = 90;
export const NOTE_WINDOW_DAYS = 90;
export const PIN_TRIES = 5;

export const isShareLang = (v: unknown): v is ShareLang => v === "en" || v === "so";
export const isShareRole = (v: unknown): v is ShareRole => v === "case_manager" || v === "legal_guardian";

/** Only the four known switches survive; anything else in the input is dropped. */
export function normalizeScopes(raw: unknown): ShareScopes {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { units: r.units === true, goals: r.goals === true, notes: r.notes === true, signOff: r.signOff === true };
}
export const anyScope = (s: ShareScopes) => s.units || s.goals || s.notes || s.signOff;

export interface ShareRecipient { role: ShareRole; name: string; email: string | null; phone: string | null; /** "Hennepin County" or the contact's relationship. */ detail: string | null; /** The contact's preferred language from their record, when there is one. */ language?: string | null }

/**
 * Languages a summary may be sent in (Dec 16, 2026, Tycoon): Somali only when the record says the
 * client or the chosen recipient reads Somali. Everyone else gets English, and the composer hides the choice.
 */
export function shareLanguages(clientLanguage: string | null | undefined, recipientLanguage: string | null | undefined): ShareLang[] {
  return clientLanguage === "so" || recipientLanguage === "so" ? ["en", "so"] : ["en"];
}

/** Everything the document can show, read from live records. The composer filters it by the switches. */
export interface ShareData {
  agency: string;
  client: { name: string; firstName: string };
  preparedOn: string;
  units: { service: string; code: string; authorized: number; used: number; left: number; endDate: string; runsOutOn: string | null; pctUsed: number }[];
  goals: { title: string; status: "active" | "met" | "discontinued"; yesPct: number | null; answers: number }[];
  notes: { total: number; signed: number; verified: number; from: string; to: string };
}

/** The document as one recipient sees it: only the sections switched on, in one language. This is what gets signed. */
export interface SharePayload {
  lang: ShareLang;
  agency: string;
  client: { name: string };
  recipient: { role: ShareRole; name: string };
  preparedOn: string;
  units?: ShareData["units"];
  goals?: ShareData["goals"];
  notes?: ShareData["notes"];
  signOff: boolean;
}

export function sharePayload(data: ShareData, scopes: ShareScopes, lang: ShareLang, recipient: { role: ShareRole; name: string }): SharePayload {
  return {
    lang, agency: data.agency, client: { name: data.client.name }, recipient: { role: recipient.role, name: recipient.name }, preparedOn: data.preparedOn,
    ...(scopes.units ? { units: data.units } : {}),
    ...(scopes.goals ? { goals: data.goals.filter((g) => g.status === "active" || g.status === "met") } : {}),
    ...(scopes.notes ? { notes: data.notes } : {}),
    signOff: scopes.signOff,
  };
}

/** Stable JSON (keys sorted at every level), so the same document always hashes the same. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}

export type ShareState = "active" | "expired" | "revoked" | "locked";
export function shareState(link: { expiresAt: Date; revokedAt: Date | null; lockedUntil: Date | null }, now: Date): ShareState {
  if (link.revokedAt) return "revoked";
  if (link.expiresAt.getTime() <= now.getTime()) return "expired";
  if (link.lockedUntil && link.lockedUntil.getTime() > now.getTime()) return "locked";
  return "active";
}

/** Tries left before the link locks. Past the fifth miss each further miss locks again, for longer. */
export const triesLeft = (failures: number) => (failures < PIN_TRIES ? PIN_TRIES - failures : 1);

/** "2m ago", "3h ago", "Dec 14". */
export function agoText(at: Date, now: Date): string {
  const m = Math.max(0, Math.round((now.getTime() - at.getTime()) / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" }).format(at);
}

const STR = {
  en: {
    title: "Care summary",
    preparedFor: "Prepared for",
    sharedBy: "Shared by",
    preparedOn: "Prepared on",
    role: { case_manager: "County case manager", legal_guardian: "Legal guardian" },
    units: "Service hours & units",
    goals: "Support plan progress",
    notes: "Signed visit notes",
    signOff: "Support plan sign-off",
    authorized: "Authorized",
    used: "Used",
    left: "Left",
    through: "Through",
    hours: "hours",
    runsOut: "At the current pace, units run out around",
    onPace: "On pace to last through the end date",
    noUnits: "No active service authorizations.",
    yesShare: (n: number) => `Answered yes in the last ${n} days`,
    noAnswers: "No answers recorded yet",
    goalStatus: { active: "In progress", met: "Met", discontinued: "Stopped" },
    noGoals: "No support plan outcomes recorded.",
    notesLine: (n: number, from: string, to: string) => `${n} ${n === 1 ? "visit" : "visits"} completed, ${from} to ${to}`,
    signedByClient: "Signed by the client",
    verified: "Verified by location at clock-in and clock-out",
    signIntro: "By approving, you confirm you reviewed this summary with the agency.",
    yourName: "Your full name",
    approve: "Approve & sign",
    signedBy: (name: string, date: string) => `Signed by ${name} on ${date}`,
    pinHidden: "Verified by SMS PIN. No account needed.",
    pinShown: (pin: string) => `SMS PIN ${pin}`,
    englishNote: null as string | null,
    footer: (agency: string) => `Read-only copy from ${agency}. For questions, contact the agency directly.`,
    secure: "Secure care summary",
    enterPin: "Enter the 4-digit PIN we texted you.",
    pinLabel: "PIN",
    open: "View summary",
    wrongPin: (n: number) => `That PIN is not right. ${n} ${n === 1 ? "try" : "tries"} left.`,
    lockedOut: (wait: string) => `Too many tries. Try again ${wait}.`,
    gone: "This link has expired or was turned off. Ask the agency for a new one.",
    download: "Download signed notes (PDF)",
    thanks: "Thank you. Your approval was recorded.",
  },
  so: {
    title: "Warbixinta daryeelka",
    preparedFor: "Loo diyaariyey",
    sharedBy: "Waxaa wadaagay",
    preparedOn: "La diyaariyey",
    role: { case_manager: "Maamulaha kiiska degmada", legal_guardian: "Masuulka sharciga ah" },
    units: "Saacadaha adeegga iyo cutubyada",
    goals: "Horumarka qorshaha taageerada",
    notes: "Qoraallada booqashada ee la saxiixay",
    signOff: "Ansixinta qorshaha taageerada",
    authorized: "La oggolaaday",
    used: "La isticmaalay",
    left: "Haray",
    through: "Ilaa",
    hours: "saacadood",
    runsOut: "Xawaaraha hadda, cutubyadu waxay dhammaanayaan qiyaastii",
    onPace: "Waxay ku filan yihiin ilaa taariikhda dhammaadka",
    noUnits: "Ma jiraan oggolaansho adeeg oo firfircoon.",
    yesShare: (n: number) => `Haa lagu jawaabay ${n}-kii maalmood ee la soo dhaafay`,
    noAnswers: "Weli jawaabo lama diiwaangelin",
    goalStatus: { active: "Socda", met: "La gaaray", discontinued: "La joojiyey" },
    noGoals: "Lama diiwaangelin natiijooyin qorshaha taageerada.",
    notesLine: (n: number, from: string, to: string) => `${n} booqasho ayaa la dhammeeyey, ${from} ilaa ${to}`,
    signedByClient: "Uu saxiixay macmiilku",
    verified: "Lagu xaqiijiyey goobta bilowga iyo dhammaadka booqashada",
    signIntro: "Markaad ansixiso, waxaad xaqiijinaysaa inaad warbixintan dib ula eegtay hay'adda.",
    yourName: "Magacaaga oo buuxa",
    approve: "Ansixi oo saxiix",
    signedBy: (name: string, date: string) => `Waxaa saxiixay ${name}, ${date}`,
    pinHidden: "Lagu xaqiijiyey PIN-ka fariinta qoraalka. Akoon looma baahna.",
    pinShown: (pin: string) => `PIN-ka fariinta ${pin}`,
    englishNote: "Magacyada adeegyada iyo yoolalka waxay ku qoran yihiin Ingiriis, sida diiwaanka.",
    footer: (agency: string) => `Nuqul akhris-kaliya ah oo ka yimid ${agency}. Su'aalo haddii aad qabtid, si toos ah ula xiriir hay'adda.`,
    secure: "Warbixin daryeel oo sir ah",
    enterPin: "Geli PIN-ka 4-ta lambar ah ee aan fariin kuugu soo dirnay.",
    pinLabel: "PIN",
    open: "Eeg warbixinta",
    wrongPin: (n: number) => `PIN-kaasi sax ma aha. ${n} isku day ayaa kuu haray.`,
    lockedOut: (wait: string) => `Isku dayo aad u badan. Mar kale isku day ${wait}.`,
    gone: "Xiriirkan wuu dhacay ama waa la joojiyey. Hay'adda ka codso mid cusub.",
    download: "Soo dejiso qoraallada la saxiixay (PDF)",
    thanks: "Mahadsanid. Ansixintaada waa la diiwaangeliyey.",
  },
} as const;

export type ShareStrings = (typeof STR)["en"] | (typeof STR)["so"];
export const shareStrings = (lang: ShareLang): ShareStrings => STR[lang];

/** Dates in the document's language; Somali falls back to the browser's own month names when it has them. */
export function shareDate(iso: string, lang: ShareLang): string {
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  return new Intl.DateTimeFormat(lang === "so" ? "so-SO" : "en-US", { month: "short", day: "numeric", year: "numeric", timeZone: iso.length === 10 ? "UTC" : "America/Chicago" }).format(d);
}

/** The text-message PIN. Carries the agency and the PIN only: no client, no care details. */
export const pinSms = (agency: string, pin: string, lang: ShareLang) =>
  lang === "so"
    ? `${agency}: PIN-kaaga lagu furo warbixinta daryeelka waa ${pin}. Cidna ha la wadaagin.`
    : `${agency}: your PIN to open the care summary is ${pin}. Do not share it.`;

/** The link email. Greeting, agency, link, the PIN notice and the expiry: nothing about the client. */
export function linkEmail(input: { agency: string; recipientName: string; url: string; expires: string; pinTexted: boolean }) {
  const first = input.recipientName.trim().split(/\s+/)[0] || "there";
  const subject = `${input.agency} shared a secure care summary with you`;
  const text = [
    `Hello ${first},`,
    "",
    `${input.agency} shared a secure care summary with you. Open it here:`,
    input.url,
    "",
    input.pinTexted ? "We sent the 4-digit PIN to your phone in a separate text message." : "The agency will give you the 4-digit PIN separately.",
    `The link works until ${input.expires}. No account is needed.`,
  ].join("\n");
  return { subject, text };
}

/** What the composer needs to know about a link. Never the token, the PIN or their hashes. */
export interface LinkView {
  id: string; state: ShareState; expiresAt: string; recipientName: string; recipientRole: ShareRole;
  language: ShareLang; scopes: ShareScopes; signedAt: string | null; signedByName: string | null; createdAt: string;
}
export function linkView(l: { id: string; expiresAt: Date; revokedAt: Date | null; lockedUntil: Date | null; recipientName: string; recipientRole: string; language: string; scopes: unknown; signedAt: Date | null; signedByName: string | null; createdAt: Date }, now = new Date()): LinkView {
  return {
    id: l.id, state: shareState(l, now), expiresAt: l.expiresAt.toISOString(), recipientName: l.recipientName,
    recipientRole: l.recipientRole === "legal_guardian" ? "legal_guardian" : "case_manager", language: l.language === "so" ? "so" : "en",
    scopes: normalizeScopes(l.scopes), signedAt: l.signedAt?.toISOString() ?? null, signedByName: l.signedByName, createdAt: l.createdAt.toISOString(),
  };
}
