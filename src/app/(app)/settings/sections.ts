/**
 * The Settings sections, their rail groups, and the field-level search index (Dec 14, 2026).
 * Client-safe: the rail, the ribbon and the search all read it. `anchor` is the id of the split row
 * a result scrolls to.
 */

export type SectionKey = "organization" | "roles" | "documents" | "sites" | "services" | "pay" | "evv" | "waystar" | "quickbooks" | "sms" | "audit";
export type ServiceKey = "waystar" | "evv" | "quickbooks" | "sms";
export type Health = "ok" | "warn" | "off";

export const SECTIONS: { key: SectionKey; label: string; group: string; description: string; icon: "building" | "shield" | "file" | "clock" | "pulse" | "receipt" | "wallet" | "message" | "sites" | "services" | "history"; /** Who may open it: Settings itself, or Sites & programs (supervisors keep this one). */ gate: "settings" | "manage_sites" }[] = [
  { key: "organization", label: "Organization", group: "Agency", description: "License holder details, identifiers, and security", icon: "building", gate: "settings" },
  { key: "sites", label: "Sites & programs", group: "Agency", description: "Licensed physical settings, residential locations, and the 245D programs run at each.", icon: "sites", gate: "manage_sites" },
  { key: "services", label: "245D services", group: "Agency", description: "Every service type the 245D license governs, with its waivers and planning track across Minnesota waiver programs.", icon: "services", gate: "manage_sites" },
  { key: "roles", label: "Roles & Permissions", group: "Agency", description: "Supervisor and direct support capabilities", icon: "shield", gate: "settings" },
  { key: "documents", label: "Client Documents", group: "Agency", description: "245D required checklist and renewal cadences", icon: "file", gate: "settings" },
  { key: "audit", label: "Audit log", group: "Agency", description: "Every client, staff, credential, EVV and SSN access event, with who did it and when. Newest first.", icon: "history", gate: "settings" },
  { key: "pay", label: "Pay & Overtime", group: "Payroll & Time", description: "Pay periods and overtime rules", icon: "clock", gate: "settings" },
  { key: "evv", label: "EVV & HHAeXchange", group: "Compliance & Billing", description: "MN aggregator, geofence, and HCPCS rules", icon: "pulse", gate: "settings" },
  { key: "waystar", label: "Waystar Billing", group: "Compliance & Billing", description: "837P SFTP clearinghouse and payer routes", icon: "receipt", gate: "settings" },
  { key: "quickbooks", label: "QuickBooks Payroll", group: "Connected Services", description: "Payroll export, mapping, and connected accounts", icon: "wallet", gate: "settings" },
  { key: "sms", label: "SMS Notifications", group: "Connected Services", description: "Twilio signing-code texts and client consent", icon: "message", gate: "settings" },
];

export const GROUPS = ["Agency", "Payroll & Time", "Compliance & Billing", "Connected Services"] as const;

/** The sections this login may open: everything with Settings, Sites & programs and 245D services with manage_sites. */
export function allowedSections(abilities: readonly string[]): SectionKey[] {
  return SECTIONS.filter((s) => abilities.includes(s.gate) || (s.key === "services" && abilities.includes("settings"))).map((s) => s.key);
}

export const SECTION_KEYS = SECTIONS.map((s) => s.key);
export const sectionOf = (key: string) => SECTIONS.find((s) => s.key === key) ?? SECTIONS[0];

/** The rail's live dot for a section backed by a connected service. */
export const SERVICE_OF: Partial<Record<SectionKey, ServiceKey>> = { evv: "evv", waystar: "waystar", quickbooks: "quickbooks", sms: "sms" };

export const SERVICES: { key: ServiceKey; label: string; long: string; section: SectionKey }[] = [
  { key: "waystar", label: "Waystar", long: "Waystar Billing", section: "waystar" },
  { key: "evv", label: "HHAeXchange", long: "HHAeXchange EVV", section: "evv" },
  { key: "quickbooks", label: "QuickBooks", long: "QuickBooks Payroll", section: "quickbooks" },
  { key: "sms", label: "Twilio SMS", long: "SMS Notifications", section: "sms" },
];

export interface SearchEntry { title: string; section: SectionKey; anchor: string; keywords: string }

export const SEARCH_INDEX: SearchEntry[] = [
  { title: "Organization name", section: "organization", anchor: "org-identity", keywords: "agency legal name license holder" },
  { title: "Tax ID (EIN)", section: "organization", anchor: "org-identity", keywords: "ein federal tax id employer identification" },
  { title: "NPI, Luhn verified", section: "organization", anchor: "org-identity", keywords: "npi national provider identifier luhn" },
  { title: "UMPI", section: "organization", anchor: "org-identity", keywords: "umpi mhcp minnesota provider id atypical" },
  { title: "245D license number", section: "organization", anchor: "org-identity", keywords: "245d license dhs licensing" },
  { title: "Agency phone", section: "organization", anchor: "org-identity", keywords: "phone telephone number" },
  { title: "Office address", section: "organization", anchor: "org-location", keywords: "office address street suite city zip location" },
  { title: "AES-256-GCM SSN encryption", section: "organization", anchor: "org-security", keywords: "ssn encryption aes data protection hipaa security audit trail session" },
  { title: "Role abilities matrix", section: "roles", anchor: "roles-matrix", keywords: "roles permissions abilities supervisor direct support administrator access" },
  { title: "245D client documents", section: "documents", anchor: "docs-list", keywords: "documents checklist required renewal cadence support plan cssp iapp rights release" },
  { title: "Pay schedule", section: "pay", anchor: "pay-schedule", keywords: "pay period schedule biweekly weekly monthly cadence" },
  { title: "Overtime 48 h or 40 h rules", section: "pay", anchor: "pay-overtime", keywords: "overtime 48 40 flsa multiplier workweek daily weekly" },
  { title: "HHAeXchange connection", section: "evv", anchor: "evv-connection", keywords: "hhaexchange hhax aggregator oauth queue reconcile" },
  { title: "EVV provider enrollment", section: "evv", anchor: "evv-enrollment", keywords: "enrollment provider medicaid mhcp office identifier production" },
  { title: "Home geofence (500 m) and GPS accuracy", section: "evv", anchor: "evv-tolerances", keywords: "geofence gps accuracy real time window clock skew deadline tolerance" },
  { title: "Identifiers and payers", section: "evv", anchor: "evv-identifiers", keywords: "npi umpi payer miws ucare blueplus" },
  { title: "HCPCS service rules and live-in", section: "evv", anchor: "evv-rules", keywords: "hcpcs service rules modifiers live-in exemption h2014 s5135" },
  { title: "Waystar SFTP host and folders", section: "waystar", anchor: "waystar-connection", keywords: "waystar sftp host folder inbound outbound 837p clearinghouse" },
  { title: "Billing provider and pay-to address", section: "waystar", anchor: "waystar-provider", keywords: "taxonomy pay-to address submitter billing provider" },
  { title: "Payer routing table", section: "waystar", anchor: "waystar-payers", keywords: "payer routing waystar payer id ucare blueplus medica mn-its" },
  { title: "QuickBooks mapping and CSV export", section: "quickbooks", anchor: "qb-mapping", keywords: "quickbooks payroll csv export adp gusto mapping overtime" },
  { title: "QuickBooks connected accounts", section: "quickbooks", anchor: "qb-accounts", keywords: "quickbooks gusto oauth connect roster sync" },
  { title: "Twilio SMS template", section: "sms", anchor: "sms-policy", keywords: "twilio sms text template signing code rotation" },
  { title: "Sites and licensed locations", section: "sites", anchor: "sites-list", keywords: "site sites location office residential day services in-home license address new site" },
  { title: "Programs at each site", section: "sites", anchor: "sites-list", keywords: "program programs service type site active" },
  { title: "245D services catalog", section: "services", anchor: "services-basic", keywords: "245d services service types catalog basic respite in-home supervision" },
  { title: "Intensive services and outcome-based planning", section: "services", anchor: "services-intensive", keywords: "245d services intensive outcome planning residential day employment intervention waiver" },
  { title: "Audit log", section: "audit", anchor: "audit-log", keywords: "audit log history trail who changed insert update delete" },
  { title: "SSN reveal and record views", section: "audit", anchor: "audit-log", keywords: "ssn reveal signing code view export sign-in login phi access" },
  { title: "Client SMS consent roster", section: "sms", anchor: "sms-consent", keywords: "consent roster clients phone text" },
];

export function searchSettings(q: string, allowed?: readonly SectionKey[]): SearchEntry[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return SEARCH_INDEX.filter((e) => {
    if (allowed && !allowed.includes(e.section)) return false;
    const hay = `${e.title} ${e.keywords} ${sectionOf(e.section).label}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  }).slice(0, 8);
}
