/**
 * The compliance-aware scheduling guardrail (Dec 9, 2026). Pure: the scheduler's drawer calls it
 * through a server action as the draft changes, and `createShifts` calls it again before anything
 * is written, so a blocked assignment cannot get past the UI.
 *
 * Three checks, in the order the drawer shows them:
 *   1. NetStudy 2.0 background clearance and 245D annual training, current on the shift date.
 *   2. Medication administration certification, needed only when the client has scheduled
 *      medication times inside the shift window.
 *   3. Orientation to this client. A hard stop when the agency says so (the default), otherwise
 *      Pending, which lets the shift publish.
 * A caregiver not on the client's care team is a blocker of its own.
 */

export type CheckState = "ok" | "blocker" | "pending";

export interface GuardrailCheck {
  key: "background" | "medication" | "orientation" | "care_team";
  label: string;
  state: CheckState;
  /** "Current", "Blocker", "Pending", "Not needed". */
  status: string;
  detail: string;
}

export interface GuardrailFacts {
  staffFirst: string;
  clientFirst: string;
  /** yyyy-mm-dd, Chicago. */
  shiftDate: string;
  /** Minutes past midnight, Chicago. `endMin` may run past 1440 for an overnight shift. */
  startMin: number;
  endMin: number;
  /** Latest NetStudy rows. `resultsOn` = results received from DHS (the clearance). */
  background: { submittedOn: string | null; resultsOn: string | null };
  /** Latest annual training completion, and the hire date it falls back to. */
  annualTrainingOn: string | null;
  hireDate: string;
  /** Latest medication administration certification. */
  medCert: { completedOn: string; expiresOn: string | null } | null;
  /** The client's active medications with their scheduled "HH:MM" times. */
  meds: { name: string; times: string[]; startDate: string; endDate: string | null }[];
  assigned: boolean;
  orientedOn: string | null;
  orientationBlocks: boolean;
}

export interface GuardrailResult { checks: GuardrailCheck[]; blocked: boolean; pending: boolean }

const addYear = (iso: string) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCFullYear(d.getUTCFullYear() + 1); return d.toISOString().slice(0, 10); };
const longDate = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(iso + "T12:00:00Z"));
const minOf = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + (m || 0); };
export const clockLabel = (min: number) => { const m = ((min % 1440) + 1440) % 1440; const h = Math.floor(m / 60); return `${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const list = (xs: string[]) => (xs.length <= 2 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** Scheduled medication times that fall inside the window (start inclusive, end exclusive). */
export function medsInWindow(f: Pick<GuardrailFacts, "meds" | "startMin" | "endMin" | "shiftDate">): { time: string; names: string[] }[] {
  const byTime = new Map<number, string[]>();
  for (const m of f.meds) {
    if (m.startDate > f.shiftDate || (m.endDate && m.endDate < f.shiftDate)) continue;
    for (const t of m.times) {
      let at = minOf(t);
      // An overnight shift covers the early-morning times of the next day too.
      if (at < f.startMin && at + 1440 < f.endMin) at += 1440;
      if (at >= f.startMin && at < f.endMin) byTime.set(at, [...(byTime.get(at) ?? []), m.name]);
    }
  }
  return [...byTime.entries()].sort((a, b) => a[0] - b[0]).map(([at, names]) => ({ time: clockLabel(at), names }));
}

export function evaluateGuardrail(f: GuardrailFacts): GuardrailResult {
  const checks: GuardrailCheck[] = [];

  // 1. Background clearance and annual training.
  const annualDue = addYear(f.annualTrainingOn ?? f.hireDate);
  const cleared = Boolean(f.background.resultsOn);
  const trainingOk = annualDue >= f.shiftDate;
  checks.push(cleared && trainingOk
    ? { key: "background", label: "NetStudy 2.0 & Annual Training", state: "ok", status: "Current", detail: `Valid through ${longDate(annualDue)}` }
    : {
      key: "background", label: "NetStudy 2.0 & Annual Training", state: "blocker", status: "Blocker",
      detail: [
        !cleared && (f.background.submittedOn ? `NetStudy 2.0 study submitted ${longDate(f.background.submittedOn)}, clearance not received.` : "No NetStudy 2.0 clearance on file."),
        !trainingOk && `Annual training expired ${longDate(annualDue)}.`,
      ].filter(Boolean).join(" "),
    });

  // 2. Medication administration, only when the shift covers scheduled doses.
  const due = medsInWindow(f);
  const certOk = Boolean(f.medCert && f.medCert.completedOn <= f.shiftDate && (!f.medCert.expiresOn || f.medCert.expiresOn >= f.shiftDate));
  if (!due.length) checks.push({ key: "medication", label: "Medication Admin Cert", state: "ok", status: "Not needed", detail: `${f.clientFirst} has no scheduled meds during this shift.` });
  else {
    const what = `${f.clientFirst} has ${list(due.map((d) => d.time))} scheduled meds (${[...new Set(due.flatMap((d) => d.names))].join(", ")}).`;
    checks.push(certOk
      ? { key: "medication", label: "Medication Admin Cert", state: "ok", status: "Current", detail: `${what} ${f.staffFirst}'s Med Cert is active${f.medCert!.expiresOn ? ` through ${longDate(f.medCert!.expiresOn)}` : ""}.` }
      : { key: "medication", label: "Medication Admin Cert", state: "blocker", status: "Blocker", detail: `${what} ${f.staffFirst} lacks active Med Cert.` });
  }

  // 3. Care team and orientation to this client.
  if (!f.assigned) checks.push({ key: "care_team", label: "Care team", state: "blocker", status: "Blocker", detail: `${f.staffFirst} is not on ${f.clientFirst}'s care team.` });
  else if (f.orientedOn) checks.push({ key: "orientation", label: "Client Orientation", state: "ok", status: "Current", detail: `Oriented to ${f.clientFirst} ${longDate(f.orientedOn)}` });
  else checks.push({ key: "orientation", label: "Client Orientation", state: f.orientationBlocks ? "blocker" : "pending", status: f.orientationBlocks ? "Blocker" : "Pending", detail: `No orientation on file for ${f.clientFirst}` });

  return { checks, blocked: checks.some((c) => c.state === "blocker"), pending: checks.some((c) => c.state === "pending") };
}
