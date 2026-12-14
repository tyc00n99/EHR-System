/**
 * Minnesota payers a 245D agency's denials can come from, for labels and filter chips only. Client-safe.
 * Nothing here routes a claim: billing profiles live in ./profiles, and a plan without a profile is
 * named, never billed under an assumed payer ID.
 */

/** Chip order on the Denials list. UCare stays only while old UCare denials exist (its MA contracts ended 09/30/2026). */
export const MN_PAYER_ORDER = ["MN-ITS", "BluePlus", "HealthPartners", "Medica", "Medica One", "Molina", "Hennepin Health", "PrimeWest", "South Country", "Itasca", "UCare"];

/** The short name for a Minnesota plan an 835 or payers row names, or null when it is not one of them. */
export function mnPlanShort(name: string): string | null {
  // MOHP is Medica One Health Plan (HHAX payer initials; it took over UCare's MA members on 10/01/2026), not Molina.
  if (/\bmohp\b|medica\s*one/i.test(name)) return "Medica One";
  if (/molina/i.test(name)) return "Molina";
  if (/hennepin\s*health/i.test(name)) return "Hennepin Health";
  if (/prime\s?west/i.test(name)) return "PrimeWest";
  if (/south\s*country/i.test(name)) return "South Country";
  if (/itasca|imcare|\bicmp\b/i.test(name)) return "Itasca";
  return null;
}

/** The payers present in `rows`, in Minnesota order, then any others by name. */
export function payerChips(present: string[]): string[] {
  const set = new Set(present.filter(Boolean));
  const known = MN_PAYER_ORDER.filter((p) => set.has(p));
  const other = [...set].filter((p) => !MN_PAYER_ORDER.includes(p)).sort((a, b) => a.localeCompare(b));
  return [...known, ...other];
}
