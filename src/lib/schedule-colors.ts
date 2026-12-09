/**
 * Colours for the schedule's services (Dec 9, 2026, the user's mockup): each authorized service on
 * the agency's books gets its own hue, in a fixed order, so no two services on the week share a
 * colour the way a hash over six warm tones did. The schedule grid, the month view and the
 * "Authorized event types" list in Schedule settings all read the same map, so a service is one
 * colour on both screens. Keys are the code with its modifiers ("S5135 UC").
 */
const PALETTE = ["#0098c0", "#6366f1", "#0f766e", "#d97706", "#be185d", "#4d7c0f", "#7c3aed", "#b45309"];

export function scheduleColors(services: { key: string; label: string }[]): Map<string, string> {
  const keys = [...new Map(services.map((s) => [s.key, s.label])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]))
    .map(([k]) => k);
  return new Map(keys.map((k, i) => [k, PALETTE[i % PALETTE.length]]));
}
