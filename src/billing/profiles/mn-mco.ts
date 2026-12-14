/**
 * Minnesota managed care organisations that administer Medical Assistance and waiver services for
 * their members: Blue Plus, HealthPartners, Medica, Medica One Health Plan, Hennepin Health,
 * PrimeWest, South Country and Itasca Medical Care, plus UCare for dates of service through
 * 09/30/2026 (its MA contracts ended then; Medica One took over on 10/01/2026). Claims go to each plan through Waystar,
 * which routes them by the plan's Waystar payer ID (env `WAYSTAR_PAYER_ID_<PLAN>`, or the payers
 * row). One submit button sends every plan its own 837P file.
 *
 * Mapping follows the MHCP fee-for-service profile, the Minnesota Uniform Companion Guide being
 * shared by the plans. `verified` stays false: each plan's companion guide, claim filing indicator
 * and corrected-claim window must be confirmed before go-live.
 */
import { MHCP_FFS_V2 } from "./mhcp-ffs";
import type { PayerProfile } from "./types";

const mco = (key: string, short: string, name: string, extra: Partial<PayerProfile> = {}): PayerProfile => ({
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
  ...extra,
});

/** The first UCare profile (no end date). Kept: claim versions built with it point at it. */
export const UCARE_V0 = mco("mn-ucare", "UCare", "UCare");
/** UCare's MA and waiver contracts ended 09/30/2026: kept so older dates of service and old denials still bill and read. */
export const UCARE_V1 = mco("mn-ucare", "UCare", "UCare", { version: "2026-12-14.1", lastDateOfService: "2026-09-30" });
export const BLUEPLUS_V1 = mco("mn-blueplus", "BluePlus", "Blue Plus (Blue Cross MN)");
export const MEDICA_V1 = mco("mn-medica", "Medica", "Medica");
export const HEALTHPARTNERS_V1 = mco("mn-healthpartners", "HealthPartners", "HealthPartners");
// Added Dec 14, 2026. Waystar payer IDs come only from WAYSTAR_PAYER_ID_<initials>; without one the
// file is refused (`fileProblems`), so nothing is sent under a guessed ID.
export const MEDICA_ONE_V1 = mco("mn-mohp", "Medica One", "Medica One Health Plan");
export const HENNEPIN_HEALTH_V1 = mco("mn-hhmp", "Hennepin Health", "Hennepin Health");
export const PRIMEWEST_V1 = mco("mn-pwmp", "PrimeWest", "PrimeWest Health");
export const SOUTH_COUNTRY_V1 = mco("mn-scmp", "South Country", "South Country Health Alliance");
export const ITASCA_V1 = mco("mn-icmp", "Itasca", "Itasca Medical Care (IMCare)");

export const MN_MCOS = [UCARE_V1, BLUEPLUS_V1, MEDICA_V1, HEALTHPARTNERS_V1, MEDICA_ONE_V1, HENNEPIN_HEALTH_V1, PRIMEWEST_V1, SOUTH_COUNTRY_V1, ITASCA_V1];

/** Which MCO a funding source names, by its payer text. */
export function mcoForName(name: string): PayerProfile | null {
  if (/u\s?care/i.test(name)) return UCARE_V1;
  if (/blue\s?plus|blue cross|\bbcmp\b/i.test(name)) return BLUEPLUS_V1;
  // Medica One Health Plan (MOHP) is its own plan with its own payer ID, never Medica's.
  if (/\bmohp\b|medica\s*one/i.test(name)) return MEDICA_ONE_V1;
  if (/medica\b|\bmdmp\b/i.test(name)) return MEDICA_V1;
  if (/health\s?partners|\bhpmp\b/i.test(name)) return HEALTHPARTNERS_V1;
  if (/hennepin\s*health|\bhhmp\b/i.test(name)) return HENNEPIN_HEALTH_V1;
  if (/prime\s?west|\bpwmp\b/i.test(name)) return PRIMEWEST_V1;
  if (/south\s*country|\bscmp\b/i.test(name)) return SOUTH_COUNTRY_V1;
  if (/itasca|imcare|\bicmp\b/i.test(name)) return ITASCA_V1;
  return null;
}
