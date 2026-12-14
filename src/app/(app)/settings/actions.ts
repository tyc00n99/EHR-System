"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { getOrganization } from "@/db/queries";
import { requireAbility } from "@/lib/auth";
import { fieldErrors, formToObject, type ActionState } from "@/lib/validation";
import { ABILITY_KEYS, DEFAULTS, type Ability, type RoleKey } from "@/lib/abilities";
import { eq } from "drizzle-orm";

const orgSchema = z.object({
  name: z.string().min(1, "Required").max(200),
  taxId: z.string().regex(/^\d{2}-?\d{7}$/, "EIN like 41-1234567"),
  npi: z.string().regex(/^\d{10}$/, "10 digits").optional(),
  umpi: z.string().regex(/^[A-Z0-9]{10}$/i, "10 characters").optional(),
  licenseNumber: z.string().max(50).optional(),
  address1: z.string().max(200).optional(),
  address2: z.string().max(100).optional(),
  city: z.string().max(100).optional(),
  state: z.string().length(2).default("MN"),
  zip: z.string().regex(/^\d{5}(-\d{4})?$/, "5-digit ZIP").optional(),
  phone: z.string().max(30).optional(),
});

export async function updateOrganization(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("settings");
  const parsed = orgSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  const org = await getOrganization();
  const db = await getDb();
  const values = Object.fromEntries(Object.keys(orgSchema.shape).map((k) => [k, (parsed.data as Record<string, unknown>)[k] ?? null]));
  await audited(db, { userId: user.id }).update(schema.organizations, org.id, values);
  revalidatePath("/", "layout");
  return { message: "Saved." };
}

const typeRows = z.array(z.object({
  id: z.string().uuid().optional(),
  label: z.string().trim().min(1, "Name every document").max(120),
  required: z.boolean(),
  renewMonths: z.number().int().positive().max(120).nullable(),
  remove: z.boolean().optional(),
})).max(60);

const slug = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "type";

/** Saves the agency's client document list: order, names, required ticks and renewal. Locked (245D) types stay required. */
export async function saveDocumentTypes(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("settings");
  let raw: unknown;
  try { raw = JSON.parse(String(fd.get("types") ?? "[]")); } catch { return { message: "The list could not be read." }; }
  const parsed = typeRows.safeParse(raw);
  if (!parsed.success) return { errors: { types: "Check the list" }, message: parsed.error.issues[0]?.message ?? "Check the list." };
  const db = await getDb();
  const existing = await db.select().from(schema.documentTypes);
  const keys = new Set(existing.map((t) => t.key));
  const actor = audited(db, { userId: user.id });
  let order = 1;
  for (const row of parsed.data) {
    const cur = row.id ? existing.find((t) => t.id === row.id) : undefined;
    if (row.id && !cur) continue;
    if (cur) {
      const required = cur.locked ? true : row.required;
      const active = cur.locked ? true : !row.remove;
      await actor.update(schema.documentTypes, cur.id, { label: row.label, required, renewMonths: row.renewMonths, active, sortOrder: active ? order : cur.sortOrder });
    } else if (!row.remove) {
      let key = slug(row.label);
      while (keys.has(key)) key = `${slug(row.label)}_${Math.random().toString(16).slice(2, 6)}`;
      keys.add(key);
      await actor.insert(schema.documentTypes, { key, label: row.label, required: row.required, locked: false, renewMonths: row.renewMonths, sortOrder: order, active: true });
    }
    if (!row.remove) order++;
  }
  void eq;
  revalidatePath("/settings");
  revalidatePath("/clients", "layout");
  return { ok: true };
}

/**
 * Settings → Roles (Sept 28, 2026): one row per role and ability that differs from the shipped
 * default; a choice that matches the default deletes its override. Administrator is never written.
 */
export async function saveRoleAbilities(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("settings");
  let raw: unknown;
  try { raw = JSON.parse(String(fd.get("grants") ?? "{}")); } catch { return { message: "The roles could not be read." }; }
  const parsed = z.object({ supervisor: z.array(z.string()), dsp: z.array(z.string()) }).safeParse(raw);
  if (!parsed.success) return { message: "The roles could not be read." };
  const db = await getDb();
  const existing = await db.select().from(schema.roleAbilities);
  await db.transaction(async (tx) => {
    const w = audited(tx, { userId: user.id });
    for (const role of ["supervisor", "dsp"] as const satisfies readonly RoleKey[]) {
      const wanted = new Set(parsed.data[role].filter((a): a is Ability => (ABILITY_KEYS as string[]).includes(a)));
      for (const ability of ABILITY_KEYS) {
        const allowed = wanted.has(ability);
        const isDefault = DEFAULTS[role].includes(ability) === allowed;
        const row = existing.find((r) => r.role === role && r.ability === ability);
        if (isDefault) { if (row) await w.delete(schema.roleAbilities, row.id); }
        else if (row) { if (row.allowed !== allowed) await w.update(schema.roleAbilities, row.id, { allowed, updatedBy: user.id, updatedAt: new Date() }); }
        else await w.insert(schema.roleAbilities, { role, ability, allowed, updatedBy: user.id });
      }
    }
  });
  revalidatePath("/", "layout");
  return { ok: true, message: "Roles saved." };
}

/** One audit entry's Before/After, loaded only when a row is opened (Dec 14, 2026). Secrets never leave the server. */
export type AuditDiffField = { field: string; before: string | null; after: string | null };
const SECRET_FIELD = /hash|encrypted|secret|token|password|ssn|signatureCode|unlock|credential_?key/i;
const showValue = (v: unknown): string | null => {
  if (v === undefined || v === null || v === "") return null;
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > 160 ? `${s.slice(0, 157)}…` : s;
};
export async function auditDiff(id: string): Promise<{ fields: AuditDiffField[] } | { error: string }> {
  const user = await requireAbility("settings");
  if (!z.string().uuid().safeParse(id).success) return { error: "Unknown entry" };
  const db = await getDb();
  const [row] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.id, id)).limit(1);
  if (!row) return { error: "Unknown entry" };
  const before = (row.before ?? {}) as Record<string, unknown>;
  const after = (row.after ?? {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => k !== "updatedAt" && k !== "createdAt" && k !== "organizationId");
  const changed = row.action === "update" ? keys.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k])) : keys;
  const fields = changed.slice(0, 24).map((k) => SECRET_FIELD.test(k)
    ? { field: k, before: k in before ? "Hidden" : null, after: k in after ? "Hidden" : null }
    : { field: k, before: showValue(before[k]), after: showValue(after[k]) });
  await audited(db, { userId: user.id }).phiAccess({ action: "view", resource: "audit_log", recordId: row.id, meta: { source: "settings_audit_diff" } });
  return { fields };
}
