/**
 * Reads an 835 (health care claim payment/advice) into what billing needs: the payment, and per
 * claim the status, the amounts, the CARC adjustments and the RARC remarks. Pure and client-safe.
 * Delimiters come from the ISA header, so files with `~`, newline or other terminators all parse.
 * Anything the parser does not understand is skipped, never guessed.
 */
import { toCents, type Cents } from "./money";
import { segmentsOf, ymd } from "./x12";

export interface EraAdjustment { group: string; reason: string; amountCents: Cents }

export interface EraClaim {
  patientControlNumber: string;
  /** CLP02: 1 processed as primary, 2 secondary, 3 tertiary, 4 denied, 22 reversal. */
  statusCode: string;
  chargedCents: Cents;
  paidCents: Cents;
  /** CLP07: the payer's claim control number (the ICN a corrected claim cites in REF*F8). */
  payerClaimNumber: string | null;
  adjustments: EraAdjustment[];
  remarks: string[];
  serviceDate: string | null;
}

export interface Era {
  payerName: string | null;
  /** TRN02: the EFT trace number or check number the payment travelled under. */
  checkNumber: string | null;
  paidDate: string | null;
  totalPaidCents: Cents | null;
  claims: EraClaim[];
}

const cents = (s: string | undefined) => { try { return s ? toCents(s) : 0; } catch { return 0; } };

export function parse835(text: string): Era {
  const segments = segmentsOf(text);
  if (!segments.some((s) => s[0] === "ST" && s[1] === "835")) throw new Error("This file is not an 835 remittance.");

  const era: Era = { payerName: null, checkNumber: null, paidDate: null, totalPaidCents: null, claims: [] };
  let current: EraClaim | null = null;
  let inPayer = false;
  for (const s of segments) {
    const [id] = s;
    if (id === "BPR") { era.totalPaidCents = cents(s[2]); era.paidDate = ymd(s[16]) ?? era.paidDate; }
    else if (id === "DTM" && s[1] === "405" && !current) era.paidDate ??= ymd(s[2]);
    else if (id === "TRN") era.checkNumber = s[2] ?? null;
    else if (id === "N1") { inPayer = s[1] === "PR"; if (inPayer) era.payerName = s[2] ?? null; }
    else if (id === "CLP") {
      current = { patientControlNumber: s[1] ?? "", statusCode: s[2] ?? "", chargedCents: cents(s[3]), paidCents: cents(s[4]), payerClaimNumber: s[7] || null, adjustments: [], remarks: [], serviceDate: null };
      era.claims.push(current);
    } else if (!current) continue;
    else if (id === "CAS") {
      // CAS*group*reason*amount*qty*reason*amount*qty… up to six triplets.
      for (let i = 2; i < s.length; i += 3) if (s[i]) current.adjustments.push({ group: s[1], reason: s[i], amountCents: cents(s[i + 1]) });
    } else if (id === "LQ" && s[1] === "HE" && s[2]) { if (!current.remarks.includes(s[2])) current.remarks.push(s[2]); }
    else if (id === "MOA" || id === "MIA") { for (const r of s.slice(3)) if (/^[A-Z]{1,2}\d{1,4}$/.test(r) && !current.remarks.includes(r)) current.remarks.push(r); }
    else if (id === "DTM" && (s[1] === "232" || s[1] === "472" || s[1] === "150")) current.serviceDate ??= ymd(s[2]);
  }
  return era;
}

/** What a CLP02 means for the claim in EVVora. A reversal (22) is handled by `applyRemittance` before this is asked. */
export function claimStatusFor(c: EraClaim): "paid" | "denied" | "accepted" {
  // CLP02 4 is the only true denial. A claim processed at $0 (CLP02 1-3 with adjustments) was
  // adjudicated: it is "paid" at $0, keeps its units and is fixed with Freq 7 or 8, never a new Freq 1.
  if (c.statusCode === "4") return "denied";
  if (c.statusCode === "22") return "accepted";
  return c.paidCents > 0 || c.adjustments.length ? "paid" : "accepted";
}
