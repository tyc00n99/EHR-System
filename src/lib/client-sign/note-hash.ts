/**
 * The canonical form of a visit note that a client signs. The hash binds a signature to exactly
 * these fields: if any of them changes after the client was asked to sign, the signature fails.
 * Pure, so the tests and the routes compute the same value.
 */
import { createHash } from "node:crypto";

export interface SignableNote {
  id: string;
  personId: string;
  clockInAt: Date | string | null;
  clockOutAt: Date | string | null;
  units: number;
  serviceCode: string;
  modifiers: string[] | null;
  shiftNote: string | null;
}

const iso = (v: Date | string | null) => (v == null ? null : new Date(v).toISOString());

/** Fixed key order, normalised line endings, so the same note always serialises the same way. */
export function canonicalNote(v: SignableNote): string {
  return JSON.stringify({
    visitId: v.id,
    personId: v.personId,
    clockInAt: iso(v.clockInAt),
    clockOutAt: iso(v.clockOutAt),
    units: v.units,
    serviceCode: v.serviceCode,
    modifiers: [...(v.modifiers ?? [])],
    shiftNote: (v.shiftNote ?? "").replace(/\r\n?/g, "\n"),
  });
}

/** SHA-256 hex digest of `canonicalNote`. */
export function noteHash(v: SignableNote): string {
  return createHash("sha256").update(canonicalNote(v), "utf8").digest("hex");
}
