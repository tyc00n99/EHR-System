/**
 * What a PHI view or export may write into the audit log (Dec 13, 2026). The log records *that*
 * someone opened a chart or downloaded notes, never the content: only ids, counts, short codes
 * (format, kind, field) and dates. Anything else is dropped, so a caller that passes a name, a
 * PMI or a narrative by mistake cannot leak it into `audit_log.after`. Pure, tested.
 */
export type PhiAccessAction = "view" | "export";
export type PhiMeta = Record<string, string | number | boolean | null | undefined | string[]>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// A short machine word: "pdf", "csv", "notes", "payroll", "client_documents", "ssn".
const CODE = /^[a-z][a-z0-9_.:-]{0,39}$/i;
const MAX_IDS = 500;

// A SHA-256 digest (64 hex) or a packet manifest id (its first 16): a fingerprint of a file, not its content.
const DIGEST = /^(?:[0-9a-f]{16}|[0-9a-f]{64})$/i;

function safeString(v: string): boolean {
  if (UUID.test(v) || ISO_DATE.test(v) || DIGEST.test(v)) return true;
  // A code word, and never a digit run long enough to be a PMI (8), SSN (9) or phone number.
  return CODE.test(v) && !/\d{7,}/.test(v);
}

export function sanitizePhiMeta(meta: PhiMeta | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!meta) return out;
  for (const [k, v] of Object.entries(meta)) {
    if (!CODE.test(k) || v === undefined) continue;
    if (v === null || typeof v === "boolean") out[k] = v;
    else if (typeof v === "number") { if (Number.isFinite(v)) out[k] = v; }
    else if (typeof v === "string") { if (safeString(v)) out[k] = v; }
    else if (Array.isArray(v)) {
      const ids = v.filter((x) => typeof x === "string" && UUID.test(x));
      out[k] = ids.slice(0, MAX_IDS);
      if (ids.length > MAX_IDS) out[`${k}Count`] = ids.length;
    }
  }
  return out;
}
