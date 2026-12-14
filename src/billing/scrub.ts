/**
 * The 6-point pre-claim scrubber. It does not invent rules: every point is a view over the rule
 * catalog in `./rules`, which `readiness()` evaluates on the server and `runClaims` evaluates again
 * inside the approval transaction. So the screen, the export and the tests agree by construction.
 * Client-safe and pure.
 */
import { individualRenderingRequired } from "./x12-837p";
import type { RuleId } from "./rules";

export type PointKey = "signature" | "evv" | "authorization" | "coding" | "overlap" | "staff";
export type PointState = "pass" | "warn" | "fail";

export const POINTS: { key: PointKey; label: string }[] = [
  { key: "signature", label: "Client Signature" },
  { key: "evv", label: "21st Century Cures EVV" },
  { key: "authorization", label: "MMIS Service Agreement" },
  { key: "coding", label: "HCPCS, Modifier & POS" },
  { key: "overlap", label: "Staff Overlap / Impossible Day & Travel" },
  { key: "staff", label: "Staff Qualification" },
];

/** Which point a rule belongs to. Claim data the 837P needs (PMI, diagnosis, coverage) sits with the agreement and coding points. */
export const POINT_OF: Partial<Record<RuleId, PointKey>> = {
  client_signature: "signature", caregiver_signature: "signature", note_returned: "signature",
  manual_evidence: "evv", evv_no_record: "evv", evv_not_accepted: "evv", evv_rejected: "evv", evv_noncompliant: "evv", evv_review: "evv", evv_exceptions: "evv",
  authorization_status: "authorization", authorization_dates: "authorization", authorization_units: "authorization", coverage: "authorization", payer: "authorization", payer_ended: "authorization", timely_filing: "authorization", subscriber: "authorization",
  authorization_code: "coding", place_of_service: "coding", ratio_modifier: "coding", units: "coding", pmi: "coding", diagnosis: "coding", client_address: "coding",
  caregiver_overlap: "overlap", duplicate_service: "overlap", impossible_day: "overlap", impossible_travel: "overlap",
  note_similarity: "signature", client_plan_docs: "authorization",
  rendering_id: "staff", staff_background: "staff", staff_training: "staff",
};

export interface ScrubInput {
  checks: { id: RuleId; severity: "block" | "warn"; message: string }[];
  state: "ready" | "hold" | "claimed";
  serviceCode: string;
  modifiers: string[];
  placeOfService: string;
  units: number;
  workedUnits: number;
  authLeft: number | null;
  agreementNumber: string;
  clientSignMethod: string | null;
  clientSignedAt: Date | string | null;
  manualEntry: boolean;
  evv: { required: boolean; recorded: boolean; manual?: boolean; corrected?: boolean; sharedCare?: boolean };
  staffName: string;
  renderingId: string;
  renderingIdType: string;
  qualification: { backgroundClearedOn: string | null; annualTrainingOn: string | null; hireDate: string };
  dayHours: number;
}

export interface PointResult { key: PointKey; label: string; state: PointState; detail: string }

const SIGN_METHOD: Record<string, string> = { pin: "private client PIN", passkey_biometric: "client Face ID", sms_link: "client sign link", unable: "an unable-to-sign reason" };

export function signMethodLabel(m: string | null) { return m ? SIGN_METHOD[m] ?? m : "client signature"; }

/** Passing detail for each point, from the facts on the line. */
function passDetail(k: PointKey, l: ScrubInput): string {
  switch (k) {
    case "signature": return `Signed w/ ${signMethodLabel(l.clientSignMethod)}`;
    case "evv": return !l.evv.required ? "EVV not required for this service" : l.evv.manual || l.evv.corrected || l.manualEntry ? "Confirmed visit, entered or edited by hand" : "Real-time clock-in and clock-out captured";
    case "authorization": return l.authLeft == null ? `SA ${l.agreementNumber} billed` : `SA ${l.agreementNumber} active (${Math.max(0, l.authLeft - l.units).toLocaleString()} u left after this line)`;
    case "coding": return `${[l.serviceCode, ...l.modifiers].join(" ")} matches ${l.evv.sharedCare ? "shared care" : "1:1"} POS ${l.placeOfService}`;
    case "overlap": return `No overlapping visits for ${l.staffName.split(" ")[0]}${l.dayHours ? ` (${l.dayHours.toFixed(1)} h that day)` : ""}`;
    case "staff": return individualRenderingRequired(l.serviceCode) ? `${l.renderingIdType.toUpperCase()} ${l.renderingId}, NetStudy 2.0 & 245D training current` : "NetStudy 2.0 & 245D training current (billed under the agency)";
  }
}

export function scrub(l: ScrubInput): PointResult[] {
  return POINTS.map(({ key, label }) => {
    const mine = l.checks.filter((c) => (POINT_OF[c.id] ?? "coding") === key);
    const fail = mine.filter((c) => c.severity === "block");
    const warn = mine.filter((c) => c.severity === "warn");
    if (fail.length) return { key, label, state: "fail", detail: fail.map((c) => c.message).join(". ") };
    if (warn.length) return { key, label, state: "warn", detail: warn.map((c) => c.message).join(". ") };
    return { key, label, state: "pass", detail: passDetail(key, l) };
  });
}

/** How many of the six points pass (warnings count as passing; they do not hold the claim). */
export const passCount = (r: PointResult[]) => r.filter((p) => p.state !== "fail").length;

/** The blocker family a held line belongs to, for its card on Step 1. */
export type HoldKind = "signature" | "overlap" | "cap" | "other";
export function holdKind(l: Pick<ScrubInput, "checks" | "authLeft" | "units">): HoldKind {
  const blocks = l.checks.filter((c) => c.severity === "block");
  if (!blocks.length) return "other";
  const only = (ids: RuleId[]) => blocks.every((c) => ids.includes(c.id));
  if (only(["authorization_units"]) && (l.authLeft ?? 0) > 0) return "cap";
  if (blocks.some((c) => c.id === "caregiver_overlap")) return "overlap";
  if (only(["client_signature"])) return "signature";
  return "other";
}
