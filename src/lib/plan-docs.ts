/**
 * The 245D client plan documents a billed date of service rests on (Dec 14, 2026): the support plan
 * (CSSP or support plan addendum) and the individual abuse prevention plan. Pure, client-safe.
 *
 * A document covers a date when it took effect on or before that date and, for a type that renews,
 * its renewal had not passed. Archived documents are left out by the caller. The renewal rule is the
 * one the client Documents tab uses (`buildDocumentChecklist`), read on the date of service instead
 * of today.
 */
export const PLAN_DOC_KEYS = ["support_plan", "iapp"] as const;

export interface PlanDocType { id: string; key: string; label: string; renewMonths: number | null; active: boolean }
export interface PlanDoc { typeId: string; effectiveOn: string }
export interface PlanDocsResult { missing: string[]; expired: { label: string; expiredOn: string }[] }

const addMonths = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };

/** The plan document types this agency has active, in the order above. */
export function planTypes(types: PlanDocType[]): PlanDocType[] {
  return PLAN_DOC_KEYS.map((k) => types.find((t) => t.key === k && t.active)).filter((t): t is PlanDocType => Boolean(t));
}

export function planDocsOn(date: string, docs: PlanDoc[], types: PlanDocType[]): PlanDocsResult {
  const out: PlanDocsResult = { missing: [], expired: [] };
  for (const t of planTypes(types)) {
    const latest = docs.filter((d) => d.typeId === t.id && d.effectiveOn <= date).map((d) => d.effectiveOn).sort().at(-1);
    if (!latest) { out.missing.push(t.label); continue; }
    if (t.renewMonths == null) continue;
    const renewBy = addMonths(latest, t.renewMonths);
    if (renewBy < date) out.expired.push({ label: t.label, expiredOn: renewBy });
  }
  return out;
}

export const planDocsClean = (r: PlanDocsResult | null | undefined) => !r || (!r.missing.length && !r.expired.length);
