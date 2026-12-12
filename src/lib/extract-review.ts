/**
 * Pure helpers for the split-pane document review (Dec 12, 2026): finding a printed value on a PDF
 * page from pdf.js text items, and the search strings a field's value can appear as. No DOM, no
 * pdf.js import, so it is tested with `npm test` and shared by both extraction flows.
 */

/** One pdf.js text item, already placed in page coordinates (top-left origin, scale 1). */
export interface PlacedText { str: string; x: number; y: number; w: number; h: number }
export interface Box { x: number; y: number; w: number; h: number }

/** What the model said about where a field is, and whether it was sure. */
export interface FieldHint { field: string; text: string; page: number }
export interface FieldDoubt { field: string; reason: string }

const compactChar = (c: string) => c.toLowerCase().replace(/[\s ]/g, "");

/**
 * Finds `needle` across a page's text items, ignoring whitespace and case (pdf.js splits runs at
 * arbitrary places and drops or doubles spaces). Returns one box per line the match spans, with
 * partial items trimmed proportionally by character, or null when the text is not on the page.
 */
export function findOnPage(items: PlacedText[], needle: string): Box[] | null {
  const want = [...needle].map(compactChar).join("");
  if (want.length < 2) return null;
  let hay = "";
  const at: { item: number; off: number }[] = [];
  items.forEach((it, i) => {
    [...it.str].forEach((c, off) => {
      const k = compactChar(c);
      if (!k) return;
      hay += k;
      at.push({ item: i, off });
    });
  });
  const start = hay.indexOf(want);
  if (start < 0) return null;
  const end = start + want.length - 1;
  // Per item: the first and last character of the match inside it.
  const spans = new Map<number, { from: number; to: number }>();
  for (let k = start; k <= end; k++) {
    const { item, off } = at[k];
    const s = spans.get(item);
    if (!s) spans.set(item, { from: off, to: off });
    else s.to = off;
  }
  const boxes: Box[] = [];
  for (const [i, { from, to }] of spans) {
    const it = items[i];
    const len = Math.max(1, [...it.str].length);
    const x = it.x + (it.w * from) / len;
    const w = Math.max(2, (it.w * (to + 1 - from)) / len);
    const line = boxes.find((b) => Math.abs(b.y - it.y) < it.h * 0.6);
    if (line) {
      const right = Math.max(line.x + line.w, x + w);
      line.x = Math.min(line.x, x);
      line.w = right - line.x;
      line.h = Math.max(line.h, it.h);
    } else boxes.push({ x, y: it.y, w, h: it.h });
  }
  return boxes.sort((a, b) => a.y - b.y || a.x - b.x);
}

/** "2026-07-01" → the ways a DHS letter prints it: 07/01/2026, 07/01/26, 7/1/2026. */
export function dateVariants(iso: string | null | undefined): string[] {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return [];
  const [, y, mo, d] = m;
  return [`${mo}/${d}/${y}`, `${mo}/${d}/${y.slice(2)}`, `${+mo}/${+d}/${y}`, `${+mo}/${+d}/${y.slice(2)}`, `${mo}-${d}-${y}`];
}

/** "Grace Kowalski" → also "Kowalski, Grace" and "KOWALSKI GRACE", since letters print last name first. */
export function nameVariants(first: string, last: string): string[] {
  const f = first.trim(), l = last.trim();
  if (!f && !l) return [];
  return [`${l}, ${f}`, `${l} ${f}`, `${f} ${l}`, l].filter((s) => s.trim().length > 1);
}

/** The model's own pointer first (exact print), then whatever the value can be found as. */
export function needlesFor(field: string, hints: FieldHint[] | undefined, fallback: (string | null | undefined)[]): { needles: string[]; page: number | null } {
  const own = (hints ?? []).filter((h) => h.field === field && h.text.trim());
  const needles = [...own.map((h) => h.text.trim()), ...fallback.filter((s): s is string => Boolean(s && s.trim().length > 1)).map((s) => s.trim())];
  return { needles: [...new Set(needles)], page: own[0]?.page ?? null };
}

/** The reader's reason for doubting a field, if it gave one. */
export function doubtFor(field: string, doubts: FieldDoubt[] | undefined): string | null {
  return doubts?.find((d) => d.field === field)?.reason.trim() || null;
}

/** "07/01/2026" or "7/1/26" typed into a field → ISO, or null when it is not a date. */
export function parseUsDate(s: string): string | null {
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
  if (!m) return null;
  const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
  const mo = +m[1], d = +m[2];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** ISO → MM/DD/YYYY for display in a review field. */
export function usDate(iso: string | null | undefined): string {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : "";
}

/** "S5130 TG" or "s5130-tg" → code and modifiers. */
export function parseCodeMods(s: string): { code: string; modifiers: string[] } {
  const parts = s.toUpperCase().split(/[\s,\-/]+/).filter(Boolean);
  return { code: parts[0] ?? "", modifiers: parts.slice(1, 5) };
}
