/** Does the name on a document plausibly belong to this person? Loose on purpose: "NGUYEN, SAM" vs "Sam Nguyen". Null when nothing is printed. */
export function nameMatchesClient(onDocument: string | null | undefined, first: string, last: string): boolean | null {
  if (!onDocument?.trim()) return null;
  const words = onDocument.toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean);
  return words.includes(first.toLowerCase()) && words.includes(last.toLowerCase());
}
