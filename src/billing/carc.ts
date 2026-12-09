/**
 * Plain-English meanings of the Claim Adjustment Reason Codes (CARC), Remittance Advice Remark
 * Codes (RARC) and group codes that 245D claims most often come back with, paraphrased from the
 * X12 code lists. A code that is not here is shown as its number with a pointer to x12.org rather
 * than a guess. Client-safe.
 */

export const GROUP: Record<string, string> = {
  CO: "Contractual obligation (the agency cannot bill the client)",
  PR: "Patient responsibility",
  OA: "Other adjustment",
  PI: "Payer initiated reduction",
  CR: "Correction or reversal",
};

export const CARC: Record<string, string> = {
  "1": "Deductible amount",
  "2": "Coinsurance amount",
  "3": "Co-payment amount",
  "4": "The procedure code is inconsistent with the modifier used",
  "5": "The procedure code is inconsistent with the place of service",
  "16": "Claim or service lacks information, or has a submission or billing error",
  "18": "Exact duplicate claim or service",
  "22": "May be covered by another payer (coordination of benefits)",
  "27": "Expenses incurred after coverage ended",
  "29": "The time limit for filing has expired",
  "31": "The patient cannot be identified as the payer's member",
  "45": "Charge exceeds the fee schedule or maximum allowable",
  "50": "Not covered: not deemed a medical necessity",
  "96": "Non-covered charge",
  "97": "Included in the payment for another service already adjudicated",
  "109": "Not covered by this payer",
  "119": "Benefit maximum for this period has been reached",
  "125": "Submission or billing error",
  "151": "The information submitted does not support this many units or this frequency of service",
  "170": "Denied when performed or billed by this type of provider",
  "197": "Authorization absent",
  "198": "Authorization exceeded",
  "204": "Not covered under the member's current benefit plan",
  "252": "An attachment or other documentation is required",
};

export const RARC: Record<string, string> = {
  M51: "Missing, incomplete or invalid procedure code",
  M62: "Missing, incomplete or invalid treatment authorization code",
  M77: "Missing, incomplete or invalid place of service",
  MA130: "The claim is incomplete or invalid and is unprocessable; correct and resubmit rather than appeal",
  N30: "The member is not eligible for this service",
  N54: "Claim information does not match the authorized services",
  N130: "See the plan's benefit documents for restrictions on this service",
  N290: "Missing, incomplete or invalid rendering provider identifier",
  N362: "The units of service exceed the acceptable maximum",
  N386: "Decided under a National Coverage Determination",
};

export const describeCarc = (code: string) => CARC[code] ?? `CARC ${code}: look it up on x12.org`;
export const describeRarc = (code: string) => RARC[code] ?? `RARC ${code}: look it up on x12.org`;

export type DenialVerdict = "correctable" | "appeal" | "no_rebill" | "review";

export interface DenialReading {
  /** Every code with its meaning, as the payer sent it. */
  codes: { code: string; meaning: string }[];
  /** What EVVora reads the denial to mean for this claim, from the codes and the note's own record. */
  cause: string;
  verdict: DenialVerdict;
  /** A DHS visit edit reason to start the workup from, when the denial is about an edited visit. */
  suggestedReason: string | null;
}

/**
 * Reads a denial against the evidence EVVora holds. The codes say what the payer objected to; the
 * evidence (was the visit edited? did the client sign?) says whether a corrected claim can fix it.
 * The reading is a starting point for a person, never an automatic rebill.
 */
export function readDenial(adjustments: { group: string; reason: string }[], remarks: string[], e: { edited: boolean; editReason: string | null; clientSigned: boolean; clockedOut: boolean } | null): DenialReading {
  const codes = [
    ...adjustments.map((a) => ({ code: `${a.group}-${a.reason}`, meaning: `${describeCarc(a.reason)} (${GROUP[a.group] ?? a.group})` })),
    ...remarks.map((r) => ({ code: r, meaning: describeRarc(r) })),
  ];
  const has = (...xs: string[]) => adjustments.some((a) => xs.includes(a.reason)) || remarks.some((r) => xs.includes(r));
  const fromEdit = e?.editReason?.match(/EVV edit (\d{3})/)?.[1] ?? (e?.editReason && /signal|connect|internet|offline|basement/i.test(e.editReason) ? "218" : null);
  if (has("18")) return { codes, cause: "The payer already has this claim. A second copy is not paid.", verdict: "no_rebill", suggestedReason: null };
  if (has("29")) return { codes, cause: "Filed after the payer's time limit. Only an appeal w/ proof of timely filing can reverse it.", verdict: "appeal", suggestedReason: null };
  if (has("31", "N30", "27")) return { codes, cause: "The payer could not match the member's eligibility on the date of service. Check the PMI and coverage dates before rebilling.", verdict: "review", suggestedReason: null };
  if (has("151", "198", "N362")) return { codes, cause: "Units exceed what the service agreement allows. Rebill at the remaining units, or ask the county for an addendum first.", verdict: "review", suggestedReason: null };
  if (has("197", "N54", "M62")) return { codes, cause: "The authorization on the claim does not match the service agreement in MMIS.", verdict: "review", suggestedReason: null };
  if (has("4", "5", "M51", "M77")) return { codes, cause: "The code, modifier or place of service on the line does not match what the payer expects.", verdict: "correctable", suggestedReason: null };
  if (has("16", "125", "MA130") && e?.edited) {
    const ok = e.clientSigned && e.clockedOut;
    return { codes, cause: `Missing or invalid information, and the visit was edited after capture: most likely the EVV edit reason code did not reach the payer.${ok ? " The underlying clock times and client signature are on file." : ""}`, verdict: ok ? "correctable" : "review", suggestedReason: fromEdit ?? "219" };
  }
  if (has("16", "125", "MA130")) return { codes, cause: "Missing or invalid information on the claim. Compare the claim to the note and correct the field the remark names.", verdict: "correctable", suggestedReason: null };
  return { codes, cause: "Read the codes against the note before deciding to rebill or appeal.", verdict: "review", suggestedReason: fromEdit };
}
