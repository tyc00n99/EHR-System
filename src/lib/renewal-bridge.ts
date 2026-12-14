/**
 * Renewal-pending bridge (Dec 14, 2026). County case managers run about two months behind on
 * renewals, and the renewal they send is backdated to cover the gap. So an agency keeps serving a
 * client after the service agreement ends, on the understanding that the paperwork will catch up.
 *
 * An admin marks an agreement "renewal pending" with the date the county was asked. While it is
 * pending:
 * - visits may be scheduled and clocked for `RENEWAL_GRACE_DAYS` past the end date;
 * - booking past the authorized units warns instead of asking for the unbillable override;
 * - EVV goes to the aggregator at clock-out as usual, and caregivers are paid as usual;
 * - notes outside the authorization wait at billing (the readiness rule still holds them), and the
 *   chart lists them, so they are billed once the renewal is entered or written off if it never is;
 * - after `RENEWAL_FOLLOW_UP_DAYS` the review queue asks for a follow-up with the county.
 *
 * Pure and client-safe: no database, no dates from the clock.
 */

export const RENEWAL_GRACE_DAYS = 90;
export const RENEWAL_FOLLOW_UP_DAYS = 30;
/** The bridge's last two weeks are flagged as urgent. */
export const RENEWAL_BRIDGE_WARN_DAYS = 14;

export interface BridgeAgreement {
  startDate: string;
  endDate: string;
  renewalRequestedOn?: string | null;
}

const DAY = 86_400_000;
const ms = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
export const addDays = (iso: string, n: number) => new Date(ms(iso) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((ms(to) - ms(from)) / DAY);

export const renewalPending = (a: Pick<BridgeAgreement, "renewalRequestedOn">) => Boolean(a.renewalRequestedOn);

/** The last day care may be delivered on a pending renewal, or null when nothing is pending. */
export function bridgeEndDate(a: BridgeAgreement): string | null {
  return a.renewalRequestedOn ? addDays(a.endDate, RENEWAL_GRACE_DAYS) : null;
}

/** The last day the agreement can carry a visit: its end date, or the bridge's end while a renewal is pending. */
export const serviceEndDate = (a: BridgeAgreement) => bridgeEndDate(a) ?? a.endDate;

/** True when the agreement can carry a visit on `day`, counting the bridge. */
export const coversDay = (a: BridgeAgreement, day: string) => day >= a.startDate && day <= serviceEndDate(a);

/** True when `day` is past the authorized end and inside the bridge. */
export function onBridge(a: BridgeAgreement, day: string): boolean {
  const end = bridgeEndDate(a);
  return end != null && day > a.endDate && day <= end;
}

export interface RenewalStanding {
  pending: boolean;
  requestedOn: string | null;
  daysWaiting: number;
  bridgeEnd: string | null;
  bridgeDaysLeft: number | null;
  followUpDue: boolean;
  /** "ok" while waiting, "warn" once a follow-up is due, "danger" in the bridge's last two weeks or after it. */
  tone: "ok" | "warn" | "danger";
}

export function renewalStanding(a: BridgeAgreement, today: string): RenewalStanding {
  if (!a.renewalRequestedOn) return { pending: false, requestedOn: null, daysWaiting: 0, bridgeEnd: null, bridgeDaysLeft: null, followUpDue: false, tone: "ok" };
  const bridgeEnd = bridgeEndDate(a)!;
  const daysWaiting = Math.max(0, daysBetween(a.renewalRequestedOn, today));
  const bridgeDaysLeft = daysBetween(today, bridgeEnd);
  const followUpDue = daysWaiting >= RENEWAL_FOLLOW_UP_DAYS;
  const tone = bridgeDaysLeft <= RENEWAL_BRIDGE_WARN_DAYS ? "danger" : followUpDue ? "warn" : "ok";
  return { pending: true, requestedOn: a.renewalRequestedOn, daysWaiting, bridgeEnd, bridgeDaysLeft, followUpDue, tone };
}

export interface CoverageVisit { id: string; date: string; units: number }
export interface UncoveredVisit extends CoverageVisit {
  /** Units of this visit the authorization does not cover. */
  uncoveredUnits: number;
  reason: "before_start" | "after_end" | "over_units";
}

/**
 * The completed visits an authorization does not cover: dated outside it, or past its units once
 * the visits are counted in date order (prior units first). A visit that straddles the units line
 * is listed with only its uncovered part.
 */
export function uncoveredVisits(
  a: { startDate: string; endDate: string; authorizedUnits: number; priorUnitsUsed?: number },
  visits: CoverageVisit[],
): UncoveredVisit[] {
  const out: UncoveredVisit[] = [];
  let used = a.priorUnitsUsed ?? 0;
  const sorted = [...visits].sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.id < y.id ? -1 : 1));
  for (const v of sorted) {
    if (v.date < a.startDate) { out.push({ ...v, uncoveredUnits: v.units, reason: "before_start" }); continue; }
    if (v.date > a.endDate) { out.push({ ...v, uncoveredUnits: v.units, reason: "after_end" }); continue; }
    const before = used;
    used += v.units;
    if (used > a.authorizedUnits) out.push({ ...v, uncoveredUnits: Math.min(v.units, used - Math.max(before, a.authorizedUnits)), reason: "over_units" });
  }
  return out;
}

/** Which uncovered visits a renewal agreement can take over: same client and service, dated inside it. */
export function visitsForRenewal(renewal: { startDate: string; endDate: string }, uncovered: UncoveredVisit[]): UncoveredVisit[] {
  return uncovered.filter((v) => v.reason !== "over_units" && v.date >= renewal.startDate && v.date <= renewal.endDate);
}
