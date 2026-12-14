/**
 * Minnesota managed care organisations that administer Medical Assistance and waiver services for
 * their members: UCare, Blue Plus, Medica and HealthPartners. Claims go to each plan through Waystar,
 * which routes them by the plan's Waystar payer ID (env `WAYSTAR_PAYER_ID_<PLAN>`, or the payers
 * row). One submit button sends every plan its own 837P file.
 *
 * Mapping follows the MHCP fee-for-service profile, the Minnesota Uniform Companion Guide being
 * shared by the plans. `verified` stays false: each plan's companion guide, claim filing indicator
 * and corrected-claim window must be confirmed before go-live.
 */
import { MHCP_FFS_V2 } from "./mhcp-ffs";
import type { PayerProfile } from "./types";

const mco = (key: string, short: string, name: string): PayerProfile => ({
  ...MHCP_FFS_V2,
  key,
  version: "2026-12-10.1",
  name,
  short,
  kind: "mco",
  verified: false,
  appealWindowDays: 60,
  waystarPayerIdEnv: `WAYSTAR_PAYER_ID_${key.replace(/^mn-/, "").toUpperCase()}`,
  sources: ["Minnesota Uniform Companion Guide for the 837P (shared by MN health plans)", `${short} provider manual (not yet reconciled)`],
  openQuestions: [
    `Waystar's payer ID for ${short}.`,
    `${short}'s claim filing indicator for MA/waiver members (MC assumed).`,
    `${short}'s window for corrected claims and appeals (60 days assumed).`,
  ],
});

export const UCARE_V1 = mco("mn-ucare", "UCare", "UCare");
export const BLUEPLUS_V1 = mco("mn-blueplus", "BluePlus", "Blue Plus (Blue Cross MN)");
export const MEDICA_V1 = mco("mn-medica", "Medica", "Medica");
export const HEALTHPARTNERS_V1 = mco("mn-healthpartners", "HealthPartners", "HealthPartners");

export const MN_MCOS = [UCARE_V1, BLUEPLUS_V1, MEDICA_V1, HEALTHPARTNERS_V1];

/** Which MCO a funding source names, by its payer text. */
export function mcoForName(name: string): PayerProfile | null {
  if (/u\s?care/i.test(name)) return UCARE_V1;
  if (/blue\s?plus|blue cross/i.test(name)) return BLUEPLUS_V1;
  // "Medica One Health Plan" (MOHP) is a separate plan with no billing profile yet: never Medica's payer ID.
  if (/medica\b/i.test(name) && !/medica\s*one|\bmohp\b/i.test(name)) return MEDICA_V1;
  if (/health\s?partners/i.test(name)) return HEALTHPARTNERS_V1;
  return null;
}
