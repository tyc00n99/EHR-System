/**
 * One-click fixes for HHAeXchange rejections (Dec 14, 2026). Each function makes the one change a
 * playbook names, through `audited` writers, then queues the visit's current version again through
 * the ordinary submission path. Nothing here marks a visit accepted, sends a caregiver's SSN, or logs
 * PHI: audit details carry ids, field names and outcomes only.
 *
 * Fixing the service code from the agreement is a new version of the visit (snapshot kept), not a
 * DHS time correction: the clock data does not change, so the visit keeps its real-time standing.
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { schema } from "@/db";
import type { EvvVisit } from "@/db/schema";
import type { EvvAggregatorAdapter } from "./adapters/types";
import { evvAudit } from "./audit";
import { writer, type EvvCtx } from "./context";
import { inMiwsTable } from "./dhs-codes";
import { ensureCaregiverSynced, resubmitVisit } from "./submission";
import { applyVersion, evaluateVisit, EvvError, requireVisit } from "./visits";

export interface FixResult { message: string; resubmitted: boolean }

const zipRe = /^\d{5}(-?\d{4})?$/;
const optional = (s: z.ZodString) => z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : typeof v === "string" ? v.trim() : v), s.optional());

export const caregiverFixSchema = z.object({
  umpi: optional(z.string().regex(/^[A-Za-z0-9]{6,15}$/, "A UMPI is 6 to 15 letters and numbers")),
  dob: optional(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date of birth")),
  firstName: optional(z.string().min(1).max(30, "30 characters at most")),
  lastName: optional(z.string().min(1).max(30, "30 characters at most")),
  state: optional(z.string().regex(/^[A-Za-z]{2}$/, "Two letters, like MN")),
  zip: optional(z.string().regex(zipRe, "Five or nine digits")),
}).refine((d) => Object.values(d).some((v) => v !== undefined), "Fill in at least one field.")
  .refine((d) => !d.dob || (d.dob >= "1900-01-01" && Date.parse(`${d.dob}T12:00:00Z`) < Date.now()), { message: "Enter a real date of birth", path: ["dob"] });
export type CaregiverFix = z.infer<typeof caregiverFixSchema>;

export const addressFixSchema = z.object({
  address1: z.string().trim().min(1, "Enter the street address").max(120),
  city: z.string().trim().min(1, "Enter the city").max(60),
  state: z.string().trim().regex(/^[A-Za-z]{2}$/, "Two letters, like MN"),
  zip: z.string().trim().regex(zipRe, "Five or nine digits"),
});
export type AddressFix = z.infer<typeof addressFixSchema>;

async function retry(ctx: EvvCtx, visit: EvvVisit): Promise<boolean> {
  if (!visit.evvRequired || visit.status !== "completed") return false;
  await resubmitVisit(ctx, visit.id);
  return true;
}

/** Sends the caregiver's record to the aggregator again (even if unchanged) and queues the visit. */
export async function syncCaregiverAndRetry(ctx: EvvCtx, adapter: EvvAggregatorAdapter, evvVisitId: string): Promise<FixResult> {
  const visit = await requireVisit(ctx, evvVisitId);
  const sync = await ensureCaregiverSynced(ctx, adapter, visit.staffId, { force: true });
  if (!sync.ok && sync.outcome.kind === "rejected") throw new EvvError(422, "CAREGIVER_SYNC_REJECTED", sync.outcome.rejection.message);
  const resubmitted = await retry(ctx, visit);
  await evvAudit(ctx, "autopilot.sync_caregiver", visit.id, { staffId: visit.staffId, synced: sync.ok, resubmitted });
  const head = sync.ok ? "Caregiver sent to HHAeXchange." : "Caregiver will be sent once HHAeXchange is connected.";
  return { resubmitted, message: resubmitted ? `${head} Visit queued again.` : head };
}

/** Fills in the caregiver fields HHAeXchange asked for, then syncs the caregiver and retries. */
export async function fixCaregiverAndRetry(ctx: EvvCtx, adapter: EvvAggregatorAdapter, evvVisitId: string, raw: unknown): Promise<FixResult> {
  const input = caregiverFixSchema.parse(raw);
  const visit = await requireVisit(ctx, evvVisitId);
  const [staff] = await ctx.db.select({ id: schema.staff.id }).from(schema.staff).where(eq(schema.staff.id, visit.staffId)).limit(1);
  if (!staff) throw new EvvError(404, "STAFF_NOT_FOUND", "Caregiver not found.");
  const patch: Record<string, string> = {};
  if (input.umpi) patch.umpi = input.umpi.toUpperCase();
  if (input.dob) patch.dob = input.dob;
  if (input.firstName) patch.firstName = input.firstName;
  if (input.lastName) patch.lastName = input.lastName;
  if (input.state) patch.state = input.state.toUpperCase();
  if (input.zip) patch.zip = input.zip.replace(/-/g, "");
  await writer(ctx).update(schema.staff, staff.id, patch);
  await evvAudit(ctx, "autopilot.fix_caregiver", visit.id, { staffId: staff.id, fields: Object.keys(patch) });
  const r = await syncCaregiverAndRetry(ctx, adapter, evvVisitId);
  return { ...r, message: `Caregiver updated. ${r.message}` };
}

/**
 * Takes the service code and modifiers from the visit's agreement (or the client's only active
 * agreement) and writes them onto the visit as a new version, when they differ and, for a Waiver
 * Services payer, appear in HHAX's MIWS table. Then retries.
 */
export async function syncCodeFromAgreementAndRetry(ctx: EvvCtx, evvVisitId: string): Promise<FixResult> {
  const visit = await requireVisit(ctx, evvVisitId);
  if (visit.status === "voided") throw new EvvError(409, "VISIT_VOIDED", "A voided visit cannot be changed.");
  const a = schema.serviceAgreements;
  const cols = { id: a.id, serviceCode: a.serviceCode, modifiers: a.modifiers, status: a.status };
  let agreement = visit.serviceAgreementId ? (await ctx.db.select(cols).from(a).where(and(eq(a.id, visit.serviceAgreementId), eq(a.personId, visit.personId))).limit(1))[0] ?? null : null;
  if (!agreement || agreement.status !== "active") {
    const active = await ctx.db.select(cols).from(a).where(and(eq(a.personId, visit.personId), eq(a.status, "active")));
    const same = active.filter((x) => x.serviceCode.toUpperCase() === visit.serviceCode.toUpperCase());
    agreement = same.length === 1 ? same[0] : active.length === 1 ? active[0] : agreement;
  }
  if (!agreement) throw new EvvError(422, "NO_AGREEMENT", "This client has no active service agreement to match. Add or renew the authorization first.");
  const code = agreement.serviceCode.toUpperCase();
  const modifiers = agreement.modifiers.map((m) => m.toUpperCase());
  if (modifiers.length > 4 || modifiers.some((m) => m.length !== 2)) throw new EvvError(422, "BAD_MODIFIERS", "The agreement's modifiers need fixing first: up to four, two letters each.");
  const payer = visit.payerId ? (await ctx.db.select({ ext: schema.evvPayers.externalPayerId }).from(schema.evvPayers).where(eq(schema.evvPayers.id, visit.payerId)).limit(1))[0] : null;
  if (payer?.ext === "MIWS" && !inMiwsTable(code, modifiers)) throw new EvvError(422, "NOT_IN_MIWS", `${[code, ...modifiers].join(" ")} is not on HHAeXchange's Waiver Services list either. Check the authorization with the county.`);
  const same = code === visit.serviceCode.toUpperCase() && JSON.stringify(modifiers) === JSON.stringify(visit.modifiers.map((m) => m.toUpperCase())) && visit.serviceAgreementId === agreement.id;
  let current = visit;
  if (!same) {
    await applyVersion(ctx, visit, { serviceCode: code, modifiers, serviceAgreementId: agreement.id }, "agreement_code_sync", null);
    current = await evaluateVisit(ctx, visit.id);
  }
  await evvAudit(ctx, "autopilot.sync_agreement_code", visit.id, { agreementId: agreement.id, changed: !same, from: [visit.serviceCode, ...visit.modifiers].join(" "), to: [code, ...modifiers].join(" ") });
  const resubmitted = await retry(ctx, current);
  const head = same ? "The visit already matches its agreement." : `Visit now billed as ${[code, ...modifiers].join(" ")}.`;
  return { resubmitted, message: resubmitted ? `${head} Visit queued again.` : head };
}

/** Fills in the client's service address (home location, else the profile), then retries. */
export async function fixClientAddressAndRetry(ctx: EvvCtx, evvVisitId: string, raw: unknown): Promise<FixResult> {
  const input = addressFixSchema.parse(raw);
  const visit = await requireVisit(ctx, evvVisitId);
  const value = { address1: input.address1, city: input.city, state: input.state.toUpperCase(), zip: input.zip.replace(/-/g, "") };
  const locs = await ctx.db.select({ id: schema.clientLocations.id, type: schema.clientLocations.type, isDefault: schema.clientLocations.isDefault }).from(schema.clientLocations).where(eq(schema.clientLocations.personId, visit.personId));
  const home = locs.find((l) => l.isDefault && l.type === "home") ?? locs.find((l) => l.type === "home") ?? locs.find((l) => l.isDefault) ?? null;
  if (home) await writer(ctx).update(schema.clientLocations, home.id, value);
  else await writer(ctx).update(schema.people, visit.personId, value);
  await evvAudit(ctx, "autopilot.fix_client_address", visit.id, { personId: visit.personId, target: home ? "location" : "profile" });
  // The address is read fresh into each payload, so the visit's own row does not change.
  const resubmitted = await retry(ctx, visit);
  return { resubmitted, message: resubmitted ? "Address saved. Visit queued again." : "Address saved." };
}
