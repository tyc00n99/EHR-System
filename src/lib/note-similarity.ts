/**
 * Note similarity for Audit Protection (Dec 9, 2026). Pure and deterministic so the same numbers
 * come out in the browser, while the caregiver writes, and on the server when the note is signed.
 *
 * A narrative is lowercased, stripped of punctuation and split into word tokens. Two measures are
 * blended: Jaccard overlap of three-word shingles (catches reused phrasing in order) and cosine
 * overlap of word counts (catches the same words shuffled). The score is their mean, 0 to 100.
 *
 * The browser never receives another note's text: it gets a `Fingerprint` (hashed shingles and
 * hashed word counts), which is enough to score and to mark the overlapping words in the note being
 * written. The matched note's text is only sent back once the score crosses the warning line.
 */

export const WARN_PCT = 75;
export const HIT_PCT = 80;
/** The shift companion's inline nudge while the caregiver writes at clock-out (Dec 11, 2026). */
export const NUDGE_PCT = 78;
export const WINDOW = 7;
export const RULE_HITS = 2;
const K = 3;

/** FNV-1a, 32-bit. Same result in every runtime. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export interface Token { word: string; start: number; end: number }

/** Words with their character positions in the original text, so overlaps can be drawn in place. */
export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  const re = /[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu;
  for (let m = re.exec(text); m; m = re.exec(text)) out.push({ word: m[0].toLowerCase().replace(/[’']/g, ""), start: m.index, end: m.index + m[0].length });
  return out;
}

export interface Fingerprint { shingles: number[]; terms: [number, number][] }

function shingleKeys(tokens: Token[]): number[] {
  if (tokens.length === 0) return [];
  if (tokens.length < K) return [hash(tokens.map((t) => t.word).join(" "))];
  const keys: number[] = [];
  for (let i = 0; i + K <= tokens.length; i++) keys.push(hash(tokens.slice(i, i + K).map((t) => t.word).join(" ")));
  return keys;
}

export function fingerprint(text: string): Fingerprint {
  const tokens = tokenize(text);
  const terms = new Map<number, number>();
  for (const t of tokens) { const h = hash(t.word); terms.set(h, (terms.get(h) ?? 0) + 1); }
  return { shingles: [...new Set(shingleKeys(tokens))].sort((a, b) => a - b), terms: [...terms.entries()].sort((a, b) => a[0] - b[0]) };
}

/** 0 to 100. Empty text scores 0 against anything. */
export function similarity(a: Fingerprint, b: Fingerprint): number {
  if (!a.shingles.length || !b.shingles.length) return 0;
  const bs = new Set(b.shingles);
  let inter = 0;
  for (const s of a.shingles) if (bs.has(s)) inter++;
  const jaccard = inter / (a.shingles.length + b.shingles.length - inter);
  const bt = new Map(b.terms);
  let dot = 0, na = 0, nb = 0;
  for (const [h, c] of a.terms) { na += c * c; const o = bt.get(h); if (o) dot += c * o; }
  for (const [, c] of b.terms) nb += c * c;
  const cosine = na && nb ? dot / Math.sqrt(na * nb) : 0;
  return Math.round(((jaccard + cosine) / 2) * 100);
}

export function textSimilarity(a: string, b: string): number {
  return similarity(fingerprint(a), fingerprint(b));
}

export interface Baseline { id: string; fp: Fingerprint }

/** The closest earlier note, or null when there is nothing to compare with. */
export function bestMatch<T extends Baseline>(text: string, baselines: T[]): { match: T; pct: number } | null {
  const fp = fingerprint(text);
  let best: { match: T; pct: number } | null = null;
  for (const b of baselines) {
    const pct = similarity(fp, b.fp);
    if (!best || pct > best.pct) best = { match: b, pct };
  }
  return best;
}

/** Character ranges of `text` covered by any three-word run that also appears in the other note. */
export function overlapRanges(text: string, other: Fingerprint | string): [number, number][] {
  const fp = typeof other === "string" ? fingerprint(other) : other;
  const set = new Set(fp.shingles);
  const tokens = tokenize(text);
  if (tokens.length < K) return [];
  const covered = new Array<boolean>(tokens.length).fill(false);
  for (let i = 0; i + K <= tokens.length; i++) {
    if (set.has(hash(tokens.slice(i, i + K).map((t) => t.word).join(" ")))) for (let j = i; j < i + K; j++) covered[j] = true;
  }
  const out: [number, number][] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (!covered[i]) continue;
    let j = i;
    while (j + 1 < tokens.length && covered[j + 1]) j++;
    // Carry the run to the end of a sentence when only punctuation follows, so the mark reads cleanly.
    let end = tokens[j].end;
    const tail = /^[.,;:!?)"']+/.exec(text.slice(end));
    if (tail) end += tail[0].length;
    out.push([tokens[i].start, end]);
    i = j;
  }
  return out;
}

/** Splits text into plain and overlapping pieces, for rendering. */
export function segments(text: string, ranges: [number, number][]): { text: string; hit: boolean }[] {
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [s, e] of ranges) {
    if (s > at) out.push({ text: text.slice(at, s), hit: false });
    out.push({ text: text.slice(s, e), hit: true });
    at = e;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out;
}

/**
 * The escalation rule: in the caregiver's last seven completed notes, two or more scored 80% or
 * higher. `scores` is newest first; nulls (notes signed before Audit Protection) count as clean.
 */
export function ruleHits(scores: (number | null)[]): number {
  return scores.slice(0, WINDOW).filter((s) => s != null && s >= HIT_PCT).length;
}
export function ruleTriggered(scores: (number | null)[]): boolean {
  return ruleHits(scores) >= RULE_HITS;
}
