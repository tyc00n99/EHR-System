/**
 * Reads the two acknowledgments a clearinghouse returns before the payer pays: the 999 (did the
 * 837P file itself pass X12 syntax checks) and the 277CA (did each claim pass the payer's front-end
 * edits). Pure and client-safe. Codes the parser does not know are kept as their code, never guessed.
 */
import { segmentsOf, ymd } from "./x12";

export interface Ack999 {
  /** AK1-02: the GS06 group control number of the 837P this answers, which is our batch control number. */
  groupControlNumber: number | null;
  /** AK9-01: A accepted, E accepted with errors, P partially accepted, R rejected. */
  code: "A" | "E" | "P" | "R" | "M" | "W" | "X" | null;
  accepted: boolean;
  /** IK3/IK4/IK5 problems, as codes, for the trail. */
  errors: string[];
}

export function parse999(text: string): Ack999 {
  const segs = segmentsOf(text);
  if (!segs.some((s) => s[0] === "ST" && s[1] === "999")) throw new Error("This file is not a 999 acknowledgment.");
  const ack: Ack999 = { groupControlNumber: null, code: null, accepted: false, errors: [] };
  for (const s of segs) {
    if (s[0] === "AK1") ack.groupControlNumber = /^\d+$/.test(s[2] ?? "") ? Number(s[2]) : null;
    else if (s[0] === "IK3") ack.errors.push(`Segment ${s[1]} at ${s[2]}${s[4] ? `, error ${s[4]}` : ""}`);
    else if (s[0] === "IK4") ack.errors.push(`Element ${s[1]}${s[3] ? `, error ${s[3]}` : ""}`);
    else if (s[0] === "IK5" && s[1] !== "A") { for (const c of s.slice(2)) if (c) ack.errors.push(`Set error ${c}`); }
    else if (s[0] === "AK9") ack.code = (s[1] as Ack999["code"]) || null;
  }
  ack.accepted = ack.code === "A" || ack.code === "E" || ack.code === "P";
  return ack;
}

export interface Ack277Claim {
  /** TRN02 at the claim level: our CLM01. */
  patientControlNumber: string;
  accepted: boolean;
  /** STC01-1 category code, e.g. A1, A2 (accepted) or A3, A7 (rejected). */
  category: string;
  /** STC01-2 status code. */
  statusCode: string | null;
  /** REF*1K: the payer's claim control number, when the payer assigned one. */
  payerClaimNumber: string | null;
  date: string | null;
  message: string | null;
}

const ACCEPTED_CATEGORIES = new Set(["A0", "A1", "A2", "A5"]);

export function parse277CA(text: string): Ack277Claim[] {
  const segs = segmentsOf(text);
  if (!segs.some((s) => s[0] === "ST" && s[1] === "277")) throw new Error("This file is not a 277CA acknowledgment.");
  const out: Ack277Claim[] = [];
  let current: Ack277Claim | null = null;
  for (const s of segs) {
    if (s[0] === "HL") current = null;
    else if (s[0] === "TRN" && s[1] === "2" && s[2]) {
      current = { patientControlNumber: s[2], accepted: false, category: "", statusCode: null, payerClaimNumber: null, date: null, message: null };
      out.push(current);
    } else if (!current) continue;
    else if (s[0] === "STC") {
      const [category = "", code = null] = (s[1] ?? "").split(":");
      // The first STC on a claim decides; later ones add detail to the message.
      if (!current.category) {
        current.category = category;
        current.statusCode = code;
        current.accepted = ACCEPTED_CATEGORIES.has(category);
        current.date = ymd(s[2]);
      }
      const words = s[12]?.trim();
      const part = `${s[1]}${words ? ` ${words}` : ""}`;
      current.message = current.message ? `${current.message}; ${part}` : part;
    } else if (s[0] === "REF" && s[1] === "1K" && s[2]) current.payerClaimNumber = s[2];
  }
  return out;
}
