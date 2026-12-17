/**
 * The Notes list's URL filters and its text search (Dec 17, 2026), shared by the table and the
 * PDF/CSV exports so an export always holds exactly the rows on screen. Client-safe.
 *
 *   clientIds=<uuid,…>  caregiverIds=<uuid,…>  services=S5135_UC,H2014_UC_U3
 *   attention=1  unsigned=1  q=<text>  plus the range (period= | from=&to= | …)
 *
 * The older names (client=, staff=, service= with spaces, state=) still read, for saved links.
 */

import { shortService } from "./short-service";

type Params = Record<string, string | string[] | undefined> | URLSearchParams;
const read = (sp: Params, k: string): string => {
  const v = sp instanceof URLSearchParams ? sp.get(k) ?? undefined : sp[k];
  return typeof v === "string" ? v : "";
};
const csv = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

/** "S5135 UC" ⇄ "S5135_UC": a service key in the URL uses underscores between code and modifiers. */
export const serviceToParam = (key: string) => key.trim().replace(/\s+/g, "_");
export const serviceFromParam = (p: string) => p.trim().replace(/_+/g, " ");

export interface NotesUrlFilters {
  clients: string[];
  caregivers: string[];
  services: string[];
  attention: boolean;
  unsigned: boolean;
  /** A legacy single status (returned, manual, open), still honoured when linked. */
  state: string;
  q: string;
}

export function readNotesFilters(sp: Params): NotesUrlFilters {
  const legacy = read(sp, "state");
  const uuid = (x: string) => /^[0-9a-f-]{36}$/i.test(x);
  return {
    clients: [...new Set([...csv(read(sp, "clientIds")), ...csv(read(sp, "client"))])].filter(uuid),
    caregivers: [...new Set([...csv(read(sp, "caregiverIds")), ...csv(read(sp, "staff"))])].filter(uuid),
    services: [...new Set([...csv(read(sp, "services")).map(serviceFromParam), ...csv(read(sp, "service"))])].filter((x) => /^[A-Z0-9][A-Z0-9 ]{3,40}$/i.test(x)),
    attention: read(sp, "attention") === "1" || legacy === "attention",
    unsigned: read(sp, "unsigned") === "1" || legacy === "unsigned",
    state: ["returned", "manual", "open"].includes(legacy) ? legacy : "",
    q: read(sp, "q").slice(0, 120),
  };
}

/** Writes the filters back onto a query string (range params are left as they are). */
export function writeNotesFilters(p: URLSearchParams, f: Partial<NotesUrlFilters>) {
  for (const k of ["client", "staff", "service"]) p.delete(k);
  const set = (k: string, v: string) => { if (v) p.set(k, v); else p.delete(k); };
  // A legacy state=attention|unsigned becomes the flags; a returned/manual/open state stays unless replaced.
  if (f.state !== undefined) set("state", f.state);
  else if (["attention", "unsigned"].includes(p.get("state") ?? "")) { p.set(p.get("state")!, "1"); p.delete("state"); }
  if (f.clients) set("clientIds", f.clients.join(","));
  if (f.caregivers) set("caregiverIds", f.caregivers.join(","));
  if (f.services) set("services", f.services.map(serviceToParam).join(","));
  if (f.attention !== undefined) set("attention", f.attention ? "1" : "");
  if (f.unsigned !== undefined) set("unsigned", f.unsigned ? "1" : "");
  if (f.q !== undefined) set("q", f.q.trim());
  return p;
}

/** The fields "/" search reads on a row. */
export interface SearchableNote { client: string; pmi?: string; staff: string; serviceLabel: string; serviceKey: string; clockInIso: string; preview?: string }

const shortDay = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "short", month: "short", day: "numeric" });

export function matchesNoteQuery(r: SearchableNote, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return [r.client, r.pmi ?? "", r.staff, r.serviceLabel, shortService(r.serviceLabel), r.serviceKey, shortDay.format(new Date(r.clockInIso)), r.preview ?? ""].join(" ").toLowerCase().includes(needle);
}
