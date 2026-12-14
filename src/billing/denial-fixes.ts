/**
 * "Apply current record" suggestions for a denied or rejected claim: what the live record says now,
 * wherever it differs from what was billed. Pure and client-safe. A suggestion only fills a field;
 * nothing is sent until a biller presses Resend.
 */

export interface SuggestedFixes {
  /** The service agreement number on the client's active agreement, when it differs from the billed REF*G1. */
  currentAgreementNumber?: string;
  /** The active agreement's modifiers, when they differ from the billed line. */
  currentModifiers?: string[];
  /** The caregiver's current NPI or UMPI (same kind as billed), when it differs from the billed rendering ID. */
  currentRenderingId?: string;
  /** Units the authorization still has room for, offered only when the payer denied for units (CARC 151 or 198, RARC N362). */
  maxRemainingUnits?: number;
}

/** Codes that mean "too many units": the only time a unit cap is offered. */
export const UNIT_CODES = ["151", "198", "N362"];

export interface LiveAgreement { id: string; agreementNumber: string; serviceCode: string; modifiers: string[]; startDate: string; endDate: string; status: string; archived: boolean; remainingUnits: number }

/**
 * The agreement a rebill should cite: an active, unarchived agreement for the same person and service
 * code that covers the date of service, preferring the one the claim was billed against.
 */
export function activeAgreementFor(candidates: LiveAgreement[], serviceCode: string, date: string, billedAgreementId: string | null): LiveAgreement | null {
  const fit = candidates.filter((a) => a.status === "active" && !a.archived && a.serviceCode === serviceCode && a.startDate <= date && a.endDate >= date);
  return fit.find((a) => a.id === billedAgreementId) ?? [...fit].sort((a, b) => b.startDate.localeCompare(a.startDate))[0] ?? null;
}

const sameMods = (a: string[], b: string[]) => a.length === b.length && a.every((m, i) => m.toUpperCase() === b[i]?.toUpperCase());

/** Reasons in "CO-198" or bare "198" form, and remarks, as the 835 gave them. */
const codeOf = (c: string) => c.replace(/^[A-Z]{2}-/, "");

export function suggestFixes(input: {
  billed: { agreementNumber: string; modifiers: string[]; renderingId: string; renderingType: "npi" | "umpi" | null };
  agreement: LiveAgreement | null;
  staff: { npi: string | null; umpi: string | null } | null;
  /** CARC reasons and RARC remarks on the denial. */
  codes: string[];
}): SuggestedFixes {
  const out: SuggestedFixes = {};
  const { billed, agreement, staff } = input;
  if (agreement) {
    if (agreement.agreementNumber.trim() && agreement.agreementNumber.trim() !== billed.agreementNumber.trim()) out.currentAgreementNumber = agreement.agreementNumber.trim();
    if (!sameMods(agreement.modifiers, billed.modifiers)) out.currentModifiers = agreement.modifiers.map((m) => m.toUpperCase());
    if (input.codes.some((c) => UNIT_CODES.includes(codeOf(c)))) out.maxRemainingUnits = Math.max(0, agreement.remainingUnits);
  }
  if (staff && billed.renderingType) {
    const now = (billed.renderingType === "npi" ? staff.npi : staff.umpi)?.trim();
    if (now && now !== billed.renderingId.trim()) out.currentRenderingId = now;
  }
  return out;
}
