/**
 * Turns a medication line read off a referral packet ("Levetiracetam 500mg BID") into the MAR's
 * fields. Pure, so it is tested without a database. Nothing is invented: a line with no dose keeps
 * the whole line as the name and says the dose is to be confirmed, and no clock times are set,
 * because a referral packet does not say when doses are given.
 */

const FREQ: [RegExp, string][] = [
  [/\b(qd|daily|once daily|q\.?d\.?)\b/i, "Once daily"],
  [/\b(bid|b\.i\.d\.?|twice daily)\b/i, "Twice daily"],
  [/\b(tid|t\.i\.d\.?|three times daily)\b/i, "Three times daily"],
  [/\b(qid|q\.i\.d\.?|four times daily)\b/i, "Four times daily"],
  [/\b(qhs|hs|at bedtime|nightly)\b/i, "At bedtime"],
  [/\b(qam|every morning)\b/i, "Every morning"],
  [/\b(prn|as needed)\b/i, "As needed"],
  [/\b(weekly|once a week)\b/i, "Weekly"],
];

const DOSE = /(\d[\d.,/]*\s*(?:mg|mcg|µg|g|ml|mL|units?|IU|%|tabs?|tablets?|caps?|capsules?|puffs?|drops?)\b)/i;

export function parseMedication(line: string): { name: string; dose: string; route: string; frequency: string } {
  const text = line.replace(/\s+/g, " ").trim();
  const freq = FREQ.find(([re]) => re.test(text));
  const frequency = freq ? freq[1] : "As directed";
  const route = /\b(topical|cream|ointment)\b/i.test(text) ? "topical" : /\b(inhal|puff)/i.test(text) ? "inhaled" : /\b(inject|subq|sc|im)\b/i.test(text) ? "injection" : "oral";
  const m = text.match(DOSE);
  if (!m || m.index === undefined || m.index === 0) return { name: text.slice(0, 200), dose: "To be confirmed", route, frequency };
  const name = text.slice(0, m.index).replace(/[,;:\-\s]+$/, "").trim();
  return { name: name || text.slice(0, 200), dose: m[1].replace(/\s+/g, ""), route, frequency };
}
