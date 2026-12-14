/**
 * The pure half of the missed-punch rescue (Dec 14, 2026): the time windows and the only words a
 * rescue text may carry. Dependency-free so the tests share it with the cron.
 */

export const LATE_CLOCK_IN_CUTOFF_MINUTES = 45;
export const LATE_CLOCK_OUT_CUTOFF_MINUTES = 60;

const MIN = 60_000;

/**
 * Which shift starts and ends are due a rescue at `now`. A shift qualifies for the clock-in ping
 * when it started between `lateClockInMinutes` and 45 minutes ago, and for the clock-out ping when
 * it ended between `lateClockOutMinutes` and 60 minutes ago. Past the cutoff the office handles it.
 */
export function rescueWindows(now: Date, policy: { lateClockInMinutes: number; lateClockOutMinutes: number }) {
  const t = now.getTime();
  return {
    clockIn: { from: new Date(t - LATE_CLOCK_IN_CUTOFF_MINUTES * MIN), to: new Date(t - policy.lateClockInMinutes * MIN) },
    clockOut: { from: new Date(t - LATE_CLOCK_OUT_CUTOFF_MINUTES * MIN), to: new Date(t - policy.lateClockOutMinutes * MIN) },
  };
}

/** True when a shift starting at `startAt` is inside the clock-in rescue window at `now`. */
export function dueForClockInRescue(startAt: Date, now: Date, lateClockInMinutes: number): boolean {
  const w = rescueWindows(now, { lateClockInMinutes, lateClockOutMinutes: 0 }).clockIn;
  return startAt >= w.from && startAt <= w.to;
}

/** True when a shift ending at `endAt` is inside the clock-out rescue window at `now`. */
export function dueForClockOutRescue(endAt: Date, now: Date, lateClockOutMinutes: number): boolean {
  const w = rescueWindows(now, { lateClockInMinutes: 0, lateClockOutMinutes }).clockOut;
  return endAt >= w.from && endAt <= w.to;
}

/** Agency name, trimmed and stripped of anything but plain words, so the text stays one line. */
function cleanOrg(org: string): string {
  const s = org.replace(/[^\p{L}\p{N}&'., -]/gu, "").replace(/\s+/g, " ").trim().slice(0, 60);
  return s || "Your agency";
}

/**
 * A rescue text names the agency and nothing else: no client, address, PMI, service or time. A
 * phone's lock screen is read by whoever holds it.
 */
export function rescueSmsText(org: string, kind: "in" | "out"): string {
  const text = kind === "in"
    ? `${cleanOrg(org)}: you have a scheduled shift without a clock-in. Open EVVora now to clock in live.`
    : `${cleanOrg(org)}: your scheduled shift has ended. Open EVVora now to clock out live.`;
  assertZeroPhiSms(text);
  return text;
}

const PHI_SHAPES: RegExp[] = [
  /\b\d{8}\b/, // PMI
  /\b\d{3}-?\d{2}-?\d{4}\b/, // SSN
  /\b\d{1,5}\s+\w+\s+(st|street|ave|avenue|rd|road|blvd|dr|drive|ln|lane|way|ct|court)\b/i, // street address
  /\b\d{1,2}:\d{2}\b/, // a time of day
  /\b(diagnos|dementia|autism|seizure|medication|insulin|behavior|incident|H2014|H2015|S5135|T2017|T1019)/i,
];

/** Throws when a rescue text looks like it carries PHI or names one of `names`. */
export function assertZeroPhiSms(text: string, names: string[] = []): void {
  if (PHI_SHAPES.some((re) => re.test(text))) throw new Error("Rescue text looks like it carries PHI.");
  for (const n of names) if (n.trim().length >= 2 && text.toLowerCase().includes(n.trim().toLowerCase())) throw new Error("Rescue text names a person.");
}
