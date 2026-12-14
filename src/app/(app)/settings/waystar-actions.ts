"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { ensureBillingDefaults } from "@/billing/claims";
import { requireAbility } from "@/lib/auth";
import { fieldErrors, formToObject, type ActionState } from "@/lib/validation";

/**
 * Settings → Waystar Billing (Dec 14, 2026). The SFTP connection itself lives in Vercel environment
 * variables and is never written from here; these two actions edit only the agency's own billing
 * rows: the billing provider's taxonomy and pay-to address, and each payer's Waystar payer ID.
 * Both are audited.
 */

const providerSchema = z.object({
  taxonomy: z.string().trim().regex(/^[0-9A-Z]{9}X$/i, "10 characters ending in X, like 253Z00000X").optional().or(z.literal("")),
  payToAddress1: z.string().trim().max(200).optional(),
  payToCity: z.string().trim().max(100).optional(),
  payToState: z.string().trim().length(2, "2 letters").optional().or(z.literal("")),
  payToZip: z.string().trim().regex(/^\d{5}(-\d{4})?$/, "5-digit ZIP").optional().or(z.literal("")),
});

export async function saveBillingProviderAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("settings");
  const parsed = providerSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: fieldErrors(parsed.error), message: "Check the highlighted fields." };
  const db = await getDb();
  const { provider } = await ensureBillingDefaults(db, user.organizationId, { userId: user.id });
  const d = parsed.data;
  const blank = (v?: string) => (v ? v : null);
  await audited(db, { userId: user.id }).update(schema.billingProviders, provider.id, {
    taxonomy: d.taxonomy ? d.taxonomy.toUpperCase() : null,
    payToAddress1: blank(d.payToAddress1), payToCity: blank(d.payToCity),
    payToState: d.payToState ? d.payToState.toUpperCase() : null, payToZip: blank(d.payToZip),
  });
  revalidatePath("/settings");
  revalidatePath("/billing");
  return { ok: true, message: "Billing provider saved." };
}

const routeSchema = z.object({
  payerId: z.string().uuid(),
  clearinghousePayerId: z.string().trim().max(20).regex(/^[A-Za-z0-9-]*$/, "Letters, digits and dashes only"),
});

/** Sets or clears one payer's Waystar payer ID. Empty falls back to the environment's ID for that profile. */
export async function savePayerRouteAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("settings");
  const parsed = routeSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: fieldErrors(parsed.error), message: "Check the payer ID." };
  const db = await getDb();
  const [row] = await db.select({ id: schema.payers.id }).from(schema.payers).where(and(eq(schema.payers.id, parsed.data.payerId), eq(schema.payers.organizationId, user.organizationId))).limit(1);
  if (!row) return { message: "That payer is not on this agency." };
  await audited(db, { userId: user.id }).update(schema.payers, row.id, { clearinghousePayerId: parsed.data.clearinghousePayerId.toUpperCase() || null });
  revalidatePath("/settings");
  revalidatePath("/billing");
  return { ok: true, message: "Payer route saved." };
}
