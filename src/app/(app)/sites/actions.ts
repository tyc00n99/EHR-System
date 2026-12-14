"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { requireAbility } from "@/lib/auth";
import { SERVICE_TYPES } from "@/lib/services";
import { fieldErrors, formToObject, programSchema, siteSchema, type ActionState } from "@/lib/validation";

export async function createSite(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("manage_sites");
  const parsed = siteSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  const db = await getDb();
  const site = await audited(db, { userId: user.id }).insert(schema.sites, parsed.data);
  revalidatePath("/settings");
  redirect(`/sites/${site.id}`);
}

export async function createProgram(siteId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireAbility("manage_sites");
  const parsed = programSchema.safeParse({ ...formToObject(fd), siteId });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  const db = await getDb();
  await audited(db, { userId: user.id }).insert(schema.programs, parsed.data);
  revalidatePath(`/sites/${siteId}`);
  revalidatePath("/settings");
  return {};
}

export async function toggleProgram(id: string, siteId: string, active: boolean) {
  const user = await requireAbility("manage_sites");
  const db = await getDb();
  await audited(db, { userId: user.id }).update(schema.programs, id, { active });
  revalidatePath(`/sites/${siteId}`);
  revalidatePath("/settings");
}

/**
 * The New site drawer in Settings (Dec 14, 2026): the site and, optionally, its first program, in one
 * audited transaction. Returns instead of redirecting so the drawer closes over the same page.
 */
export async function createSiteInSettings(fd: FormData): Promise<ActionState & { ok?: boolean }> {
  const user = await requireAbility("manage_sites");
  const raw = formToObject(fd);
  const serviceTypeId = typeof raw.serviceTypeId === "string" ? raw.serviceTypeId : "";
  delete raw.serviceTypeId;
  const parsed = siteSchema.safeParse(raw);
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  const service = serviceTypeId ? SERVICE_TYPES.find((t) => t.id === serviceTypeId) : null;
  if (serviceTypeId && !service) return { errors: { serviceTypeId: "Choose a service from the list" } };
  const db = await getDb();
  await db.transaction(async (tx) => {
    const w = audited(tx, { userId: user.id });
    const site = await w.insert(schema.sites, parsed.data);
    if (service) await w.insert(schema.programs, { siteId: site.id, serviceTypeId: service.id, name: service.name });
  });
  revalidatePath("/settings");
  return { ok: true };
}
