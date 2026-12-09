/** "Individualized Home Support(s)" → IHS, with → w/, without → w/o (the user's naming rule, Dec 2026). */
export function shortService(label: string) {
  return label
    .replace(/individuali[sz]ed home supports?/gi, "IHS")
    .replace(/\bwithout\b/gi, "w/o")
    .replace(/\bwith\b/gi, "w/")
    .replace(/\s+services$/i, "");
}
