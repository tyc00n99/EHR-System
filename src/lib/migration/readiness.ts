/**
 * Which migrated clients are ready to go live (Dec 12, 2026, /clients/migrate). Pure, so the
 * playbook, the triage drawer, the activation action and the tests all count the same way.
 *
 * A client is ready when all four are true: an active service agreement, at least one caregiver
 * and every assigned caregiver oriented to them, a visit signing code, and a support plan on file.
 * Activating moves only ready clients from intake to active; everyone else stays in intake, where
 * nothing can be scheduled or billed for them.
 */

export type CheckKey = "agreement" | "orientation" | "code" | "plan";
export const CHECKS: { key: CheckKey; label: string }[] = [
  { key: "agreement", label: "Active Service Agreement" },
  { key: "orientation", label: "Caregiver Orientation" },
  { key: "code", label: "Visit Signing Code" },
  { key: "plan", label: "Admission & Support Plan PDF" },
];

export interface MigrationAssignment { id: string; staffId: string; staffName: string; oriented: boolean }

export interface MigrationClient {
  id: string;
  firstName: string;
  lastName: string;
  pmi: string;
  status: "intake" | "active" | "discharged";
  waiver: string;
  county: string;
  city: string | null;
  phone: string | null;
  /** Texting is configured, the client has a phone, and has consented. */
  canText: boolean;
  activeAgreements: number;
  assignments: MigrationAssignment[];
  hasCode: boolean;
  hasPlan: boolean;
  /** Weekly visits waiting to be put on the schedule. */
  pendingShifts: number;
  importSource: string | null;
}

export type ClientChecks = Record<CheckKey, boolean>;

export function checksFor(c: MigrationClient): ClientChecks {
  return {
    agreement: c.activeAgreements > 0,
    orientation: c.assignments.length > 0 && c.assignments.every((a) => a.oriented),
    code: c.hasCode,
    plan: c.hasPlan,
  };
}
export const checksLeft = (c: MigrationClient) => Object.values(checksFor(c)).filter((v) => !v).length;
export const isReady = (c: MigrationClient) => checksLeft(c) === 0;

/** The ids to move from intake to active: ready, and still in intake. */
export function planActivation(clients: MigrationClient[]): string[] {
  return clients.filter((c) => c.status === "intake" && isReady(c)).map((c) => c.id);
}

export interface MigrationSummary {
  total: number;
  ready: number;
  /** Whole percent of clients ready. */
  pct: number;
  toActivate: string[];
  /** Ready clients' weekly visits that activation will put on the schedule. */
  shiftsToStage: number;
  needsAction: MigrationClient[];
  pendingOrientations: { assignmentId: string; staffName: string; client: string; personId: string }[];
  missingCodes: MigrationClient[];
}

export function summarize(clients: MigrationClient[]): MigrationSummary {
  const live = clients.filter((c) => c.status !== "discharged");
  const ready = live.filter(isReady);
  const toActivate = planActivation(live);
  const activating = new Set(toActivate);
  return {
    total: live.length,
    ready: ready.length,
    pct: live.length ? Math.round((ready.length / live.length) * 100) : 0,
    toActivate,
    shiftsToStage: live.filter((c) => activating.has(c.id)).reduce((n, c) => n + c.pendingShifts, 0),
    needsAction: live.filter((c) => !isReady(c)).sort((a, b) => checksLeft(b) - checksLeft(a) || a.lastName.localeCompare(b.lastName)),
    pendingOrientations: live.flatMap((c) => c.assignments.filter((a) => !a.oriented).map((a) => ({ assignmentId: a.id, staffName: a.staffName, client: `${c.firstName} ${c.lastName}`, personId: c.id }))),
    missingCodes: live.filter((c) => !c.hasCode),
  };
}

/**
 * The dates a weekly visit falls on in the first `weeks` weeks from `from` (an ISO date), as ISO
 * dates. Used to stage a template onto the schedule when its client goes live.
 */
export function weeklyDates(from: string, weekday: number, weeks: number): string[] {
  const start = new Date(`${from}T12:00:00Z`);
  const first = new Date(start.getTime() + ((weekday - start.getUTCDay() + 7) % 7) * 86_400_000);
  return Array.from({ length: weeks }, (_, i) => new Date(first.getTime() + i * 7 * 86_400_000).toISOString().slice(0, 10));
}
