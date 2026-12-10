/**
 * What to do about a denial, by code: the short name of each common CARC and RARC that Minnesota
 * Medicaid and the MCOs return on 245D claims, paired with the fix posture.
 *
 *  - CORRECT_RESUBMIT: something on the claim was wrong or missing; fix it and send a corrected
 *    claim (837P frequency 7, REF*F8 = the payer's original ICN).
 *  - APPEAL: the claim was right and the payer's decision is disputed; draft an appeal.
 *  - NO_ACTION: nothing to resend (a duplicate, a contractual write-down).
 *
 * Names are paraphrased from the X12 code lists (carc.ts keeps the longer meanings). The posture
 * is EVVora's starting point for a person, never an automatic resubmission. Client-safe.
 */
import { CARC, RARC } from "./carc";

export type FixPosture = "CORRECT_RESUBMIT" | "APPEAL" | "NO_ACTION";

export interface CodeAdvice { name: string; posture: FixPosture; fix: string; field?: FixField }

/** The claim field a correction for this code usually changes; the drawer shows only that input. */
export type FixField = "agreement" | "rendering" | "units" | "modifier" | "evv" | "member";

export const CARC_ADVICE: Record<string, CodeAdvice> = {
  "4": { name: "Modifier inconsistent with procedure", posture: "CORRECT_RESUBMIT", fix: "Correct the modifier to match the service agreement and resend as a corrected claim (Freq 7).", field: "modifier" },
  "5": { name: "Place of service inconsistent", posture: "CORRECT_RESUBMIT", fix: "Correct the place of service and resend as a corrected claim (Freq 7)." },
  "16": { name: "Missing or invalid claim information", posture: "CORRECT_RESUBMIT", fix: "Fix the field named in the remark code and resend as a corrected claim (Freq 7)." },
  "18": { name: "Exact duplicate", posture: "NO_ACTION", fix: "The payer already has this claim. Do not resend." },
  "29": { name: "Timely filing limit expired", posture: "APPEAL", fix: "Appeal with proof the claim was first filed on time." },
  "31": { name: "Not identified as the payer's member", posture: "CORRECT_RESUBMIT", fix: "Check the PMI and eligibility on the date of service, then resend as a corrected claim (Freq 7).", field: "member" },
  "45": { name: "Charge exceeds fee schedule", posture: "NO_ACTION", fix: "Contractual write-down. Nothing to resend." },
  "50": { name: "Not medically necessary", posture: "APPEAL", fix: "Appeal with the support plan and the signed service notes." },
  "96": { name: "Non-covered charge", posture: "APPEAL", fix: "Confirm the service is on the client's waiver plan, then appeal." },
  "97": { name: "Included in another service", posture: "APPEAL", fix: "Appeal only if the services were separate; otherwise no action." },
  "109": { name: "Not covered by this payer", posture: "CORRECT_RESUBMIT", fix: "Bill the payer in force on the date of service.", field: "member" },
  "119": { name: "Benefit maximum reached", posture: "APPEAL", fix: "Ask the county for an addendum to the service agreement, then appeal." },
  "125": { name: "Submission or billing error", posture: "CORRECT_RESUBMIT", fix: "Fix the field named in the remark code and resend as a corrected claim (Freq 7)." },
  "151": { name: "Units exceed what is supported", posture: "CORRECT_RESUBMIT", fix: "Bill the units left on the service agreement and resend as a corrected claim (Freq 7).", field: "units" },
  "170": { name: "Not payable to this provider type", posture: "APPEAL", fix: "Check the rendering provider's enrollment, then appeal." , field: "rendering" },
  "197": { name: "Precertification / authorization absent", posture: "CORRECT_RESUBMIT", fix: "Update Service Agreement # and resend as Corrected Claim (Freq 7).", field: "agreement" },
  "198": { name: "Authorization exceeded", posture: "CORRECT_RESUBMIT", fix: "Bill the units left on the service agreement, or get an addendum, and resend (Freq 7).", field: "units" },
  "204": { name: "Not covered under the member's plan", posture: "APPEAL", fix: "Confirm the waiver plan covers the service, then appeal." },
  "252": { name: "Documentation required", posture: "APPEAL", fix: "Send the signed service note and EVV record with an appeal." },
};

export const RARC_ADVICE: Record<string, CodeAdvice> = {
  N56: { name: "Procedure not covered by the authorization", posture: "CORRECT_RESUBMIT", fix: "Match the HCPCS and modifiers to the service agreement and resend (Freq 7).", field: "agreement" },
  N54: { name: "Claim does not match the authorized services", posture: "CORRECT_RESUBMIT", fix: "Correct the service agreement number on the claim and resend (Freq 7).", field: "agreement" },
  M62: { name: "Authorization number missing or invalid", posture: "CORRECT_RESUBMIT", fix: "Update Service Agreement # and resend as Corrected Claim (Freq 7).", field: "agreement" },
  N290: { name: "Rendering provider ID missing or invalid", posture: "CORRECT_RESUBMIT", fix: "Correct the rendering UMPI or NPI and resend (Freq 7).", field: "rendering" },
  N362: { name: "Units exceed the maximum", posture: "CORRECT_RESUBMIT", fix: "Bill the units left and resend (Freq 7).", field: "units" },
  M51: { name: "Procedure code missing or invalid", posture: "CORRECT_RESUBMIT", fix: "Correct the HCPCS or modifier and resend (Freq 7).", field: "modifier" },
  MA130: { name: "Claim unprocessable", posture: "CORRECT_RESUBMIT", fix: "Correct and resend rather than appeal (Freq 7)." },
  N30: { name: "Member not eligible", posture: "APPEAL", fix: "Verify eligibility on the date of service before acting.", field: "member" },
};

/** "CO-197 (Precertification / authorization absent) — Update Service Agreement # and resend as Corrected Claim (Freq 7)." */
export function translateDenial(adjustments: { group: string; reason: string }[], remarks: string[]): { headline: string; posture: FixPosture; field: FixField | null; carc: string | null; rarc: string | null } {
  const first = adjustments.find((a) => CARC_ADVICE[a.reason] && CARC_ADVICE[a.reason].posture !== "NO_ACTION") ?? adjustments.find((a) => a.reason !== "45") ?? adjustments[0] ?? null;
  const rarc = remarks.find((r) => RARC_ADVICE[r]) ?? remarks[0] ?? null;
  const ca = first ? CARC_ADVICE[first.reason] : undefined;
  const ra = rarc ? RARC_ADVICE[rarc] : undefined;
  const advice = ca ?? ra;
  const code = first ? `${first.group}-${first.reason}` : rarc ?? "Denied";
  const name = ca?.name ?? (first ? CARC[first.reason] : undefined) ?? ra?.name ?? (rarc ? RARC[rarc] : undefined) ?? "Unrecognised code";
  const fix = advice?.fix ?? "Read the code against the note before deciding to resend or appeal.";
  return { headline: `${code} (${name}) — ${fix}`, posture: advice?.posture ?? "APPEAL", field: ca?.field ?? ra?.field ?? null, carc: first ? `${first.group}-${first.reason}` : null, rarc };
}
