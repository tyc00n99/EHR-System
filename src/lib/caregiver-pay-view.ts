/**
 * The caregiver's per-shift pay view on My Hub (Dec 14, 2026). Pure: it reshapes `computePay`'s lines
 * into rows a caregiver can act on, and never does its own pay math. Every dollar here is a dollar
 * `computePay` already produced, so My Hub cannot disagree with the Pay tab or payroll.
 *
 * - `action_needed`: the caregiver can unlock pay themselves (sign the note, get the client's signature).
 * - `in_progress`: still clocked in; clocking out is the action.
 * - `awaiting_office`: the client could not sign and a reason is recorded; the office decides, so there is
 *   nothing to nag about.
 * - `ready`: nothing holds it.
 *
 * Held rows sort first (action, then in progress, then awaiting office), each group newest first.
 */
import { labelForCode } from "./hcpcs";
import type { HoldReason, PayLine, PaySummary } from "./pay";
import { shortService } from "./short-service";

export type ShiftPayState = "action_needed" | "in_progress" | "awaiting_office" | "ready";

export interface ShiftPayRow {
  visitId: string;
  date: string;
  clientName: string;
  serviceLabel: string;
  hours: number | null;
  regularHours: number;
  overtimeHours: number;
  pay: number | null;
  state: ShiftPayState;
  /** The hold this row is about, or null when ready. */
  reason: HoldReason | null;
  /** Plain caregiver wording; null when ready. */
  actionLabel: string | null;
  /** Where the one tap goes; null when there is nothing for the caregiver to do. */
  actionHref: string | null;
  /** Manual time not yet verified by the office (from the EVV record). */
  manual: boolean;
}

export interface CaregiverPayView {
  rows: ShiftPayRow[];
  ready: { pay: number; hours: number; count: number };
  held: { pay: number; hours: number; count: number; actionableCount: number; actionablePay: number; awaitingOfficeCount: number; inProgressCount: number };
}

export const ACTION_LABEL: Record<HoldReason, string> = {
  open: "Clock out to complete shift",
  caregiver_unsigned: "Finish note & sign to unlock pay",
  client_unsigned: "Client signature needed",
  client_reason: "Pending office review (unable-to-sign recorded)",
};

export const MANUAL_LABEL = "Manual time, awaiting office verification";

/** Which hold the caregiver should see first when there are several. */
const PRIORITY: HoldReason[] = ["open", "caregiver_unsigned", "client_unsigned", "client_reason"];
const STATE_RANK: Record<ShiftPayState, number> = { action_needed: 0, in_progress: 1, awaiting_office: 2, ready: 3 };
const round2 = (n: number) => Math.round(n * 100) / 100;

function stateOf(reason: HoldReason | null): ShiftPayState {
  if (!reason) return "ready";
  if (reason === "open") return "in_progress";
  if (reason === "client_reason") return "awaiting_office";
  return "action_needed";
}

export interface ViewOptions {
  /** EVV facts per note id, from one bulk read. */
  evvByVisitId?: Map<string, { status: string; manual: boolean }>;
  /** Link that opens the caregiver's own note (default: the service record over My Hub). */
  noteHref?: (visitId: string) => string;
}

export function caregiverShiftPayRows(summary: PaySummary, opts: ViewOptions = {}): CaregiverPayView {
  const noteHref = opts.noteHref ?? ((id: string) => `/me?visit=${id}`);
  const rows = summary.lines.map((l: PayLine): ShiftPayRow => {
    const reason = PRIORITY.find((r) => l.held.includes(r)) ?? null;
    const state = stateOf(reason);
    const evv = opts.evvByVisitId?.get(l.note.id);
    return {
      visitId: l.note.id,
      date: l.date,
      clientName: l.note.clientName,
      serviceLabel: shortService(labelForCode(l.note.serviceCode, l.note.modifiers)),
      hours: l.hours,
      regularHours: l.regularHours,
      overtimeHours: l.overtimeHours,
      pay: l.pay,
      state,
      reason,
      actionLabel: reason ? ACTION_LABEL[reason] : null,
      actionHref: state === "in_progress" ? "/clock" : state === "action_needed" ? noteHref(l.note.id) : null,
      manual: Boolean(evv?.manual),
    };
  });
  // Newest first inside each group; clock-in order breaks same-day ties.
  const order = new Map(summary.lines.map((l, i) => [l.note.id, i]));
  rows.sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || b.date.localeCompare(a.date) || (order.get(b.visitId)! - order.get(a.visitId)!));

  const actionable = rows.filter((r) => r.state === "action_needed");
  return {
    rows,
    // Totals come straight from computePay so the hub never disagrees with payroll.
    ready: { pay: summary.ready.pay, hours: summary.ready.hours, count: summary.ready.count },
    held: {
      pay: summary.held.pay, hours: summary.held.hours, count: summary.held.count,
      actionableCount: actionable.length,
      actionablePay: round2(actionable.reduce((t, r) => t + (r.pay ?? 0), 0)),
      awaitingOfficeCount: rows.filter((r) => r.state === "awaiting_office").length,
      inProgressCount: rows.filter((r) => r.state === "in_progress").length,
    },
  };
}
