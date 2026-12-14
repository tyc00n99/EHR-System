/**
 * Care-term locks for translated messages (Dec 14, 2026). Pure, client-safe, tested.
 *
 * Before a message is translated, the terms a caregiver must read exactly as the office wrote them
 * are lifted out and replaced by numbered placeholders: client and staff names, shift times, HCPCS
 * codes with their modifiers (H2015 U3), and the EVV token. The translator sees only placeholders,
 * so it cannot respell a name, turn 9:00 AM into a 24-hour clock, or translate "EVV". After
 * translation every placeholder must come back exactly once; if one is missing or doubled the
 * translation is refused rather than sent. The terms are then restored verbatim.
 */
export interface LockedText { text: string; terms: string[] }

const TIME = String.raw`\b(?:[01]?\d|2[0-3])(?::[0-5]\d)?\s?(?:[AaPp]\.?\s?[Mm]\.?)(?![A-Za-z])|\b(?:[01]?\d|2[0-3]):[0-5]\d\b`;
// A HCPCS Level II code (letter + 4 digits), then any two-character modifiers that follow it.
const HCPCS = String.raw`\b[A-Z]\d{4}(?:[ \-]+(?:[A-Z][A-Z0-9]|[0-9][A-Z]))*\b`;
const TOKENS = String.raw`\b(?:EVV|HHAX|PMI|NETStudy 2\.0|ICLS|IHS|CADI|DD|BI|CAC|EW)\b`;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `[[1]]`, `[[2]]`: short, ASCII, and something no translation model tries to translate. */
export const placeholder = (i: number) => `[[${i}]]`;

/**
 * Lift the care terms out of `text`. `names` are the people this conversation can name (full names
 * first, so "Maren Solberg" wins over "Maren"). Longest match first everywhere, no overlaps.
 */
export function lockCareTerms(text: string, names: readonly string[] = []): LockedText {
  const nameParts = [...new Set(names.map((n) => n.trim()).filter((n) => n.length >= 2))].sort((a, b) => b.length - a.length).map(escape);
  const sources = [...(nameParts.length ? [String.raw`\b(?:${nameParts.join("|")})\b`] : []), HCPCS, TIME, TOKENS];
  const re = new RegExp(sources.map((s) => `(${s})`).join("|"), "g");
  const terms: string[] = [];
  const out = text.replace(re, (m) => {
    const t = m.trim();
    let i = terms.indexOf(t);
    if (i < 0) { terms.push(t); i = terms.length - 1; }
    return m.replace(t, placeholder(i + 1));
  });
  return { text: out, terms };
}

export type RestoreResult = { ok: true; text: string } | { ok: false; error: string; missing: string[] };

/**
 * Put the terms back. Each placeholder used in the source must appear in the translation as often
 * as it did in the source; any other `[[n]]` means the model invented one.
 */
export function restoreCareTerms(source: LockedText, translated: string): RestoreResult {
  const count = (s: string, ph: string) => s.split(ph).length - 1;
  const missing: string[] = [];
  for (let i = 0; i < source.terms.length; i++) {
    const ph = placeholder(i + 1);
    if (count(translated, ph) !== count(source.text, ph)) missing.push(source.terms[i]);
  }
  const stray = (translated.match(/\[\[\d+\]\]/g) ?? []).some((p) => { const n = Number(p.slice(2, -2)); return n < 1 || n > source.terms.length; });
  if (missing.length || stray) return { ok: false, error: missing.length ? `The translation changed ${missing.join(", ")}. Nothing was sent.` : "The translation added a term that was not in your message. Nothing was sent.", missing };
  let text = translated;
  for (let i = source.terms.length; i >= 1; i--) text = text.split(placeholder(i)).join(source.terms[i - 1]);
  return { ok: true, text };
}

/** True when every locked term appears verbatim in `text`, as the server checks once more before saving. */
export function termsPreserved(terms: readonly string[], text: string): boolean {
  return terms.every((t) => text.includes(t));
}

/** Short badge for a contact's language: SO, HMN, ES. Null for English or unknown. */
export function languageBadge(code: string | null | undefined): string | null {
  if (!code || code === "en") return null;
  return code === "hmn" ? "HMN" : code.toUpperCase();
}
