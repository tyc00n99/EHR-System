/**
 * "Nov 29 – Dec 12, 2026"; a year on both ends only when the range crosses one. No middots.
 * Lives outside `filter-pill.tsx` (a client module) so server pages such as /evv can call it.
 */
const shortDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const utc = (iso: string) => Date.parse(iso + "T00:00:00Z");

export function fmtDateRange(from: string, to: string): string {
  if (!ISO.test(from) || !ISO.test(to)) return "";
  const a = new Date(utc(from)), b = new Date(utc(to));
  if (from === to) return shortDay.format(a);
  return from.slice(0, 4) === to.slice(0, 4) ? `${monthDay.format(a)} – ${shortDay.format(b)}` : `${shortDay.format(a)} – ${shortDay.format(b)}`;
}
