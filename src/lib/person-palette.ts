/**
 * One signature colour per person (Dec 13, 2026). A caregiver hashes to the same soft tint on the
 * Clients care-team chips, the Team avatar and their own record, so a coordinator learns to spot
 * "Amara's terracotta" across screens. Pure and deterministic: the key is the staff or person id,
 * or the name when there is no id yet.
 */

export interface PersonTone {
  name: string;
  bg: string;
  ink: string;
  border: string;
}

export const PERSON_PALETTE: readonly PersonTone[] = [
  { name: "terracotta", bg: "#F6E2DC", ink: "#8E3A23", border: "#E9C3B7" },
  { name: "slate-blue", bg: "#E4ECF7", ink: "#1E4D8C", border: "#C3D5EE" },
  { name: "ochre-gold", bg: "#F8ECD6", ink: "#8A530B", border: "#E9D1A5" },
  { name: "sage", bg: "#E2F0E8", ink: "#165B3B", border: "#BCE0CC" },
  { name: "warm-stone", bg: "#EFEAE6", ink: "#574B44", border: "#DDD4CD" },
  { name: "plum", bg: "#EEEAF4", ink: "#4B387A", border: "#D6CBEB" },
] as const;

/** FNV-1a over the key's UTF-16 units: stable across runs, servers and browsers. */
export function hashKey(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** The tone for a person. Pass the staff id (or person id); the name is only a fallback. */
export function personTone(id: string | null | undefined, fallbackName = ""): PersonTone {
  const key = (id ?? "").trim() || fallbackName.trim().toLowerCase();
  return PERSON_PALETTE[hashKey(key) % PERSON_PALETTE.length];
}

/** "Amara Okafor" -> "AO"; one word gives one letter. */
export function initialsOf(name: string): string {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
}
