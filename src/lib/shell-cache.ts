import "server-only";
import { unstable_cache } from "next/cache";
import { runWithTenant } from "@/db";
import { listPeople, listStaff } from "@/db/queries";
import { pipelineCounts } from "@/db/pipeline-queries";
import { billingSnapshot, evvSnapshot } from "@/lib/ai/assistant/briefing";
import { shellTag, SHELL_TTL_SECONDS } from "@/lib/shell-tag";

/**
 * Short-lived server cache for the office shell's heavy aggregates (Dec 14, 2026): the spine's
 * counts, the billing and EVV figures, and the command palette. 30 seconds, and dropped at once by
 * `invalidateShell(orgId)` whenever an audited write lands for that agency.
 *
 * Isolation rules, all three load-bearing:
 *  - The agency id is the first argument of every cached function, so it is part of the cache key;
 *    two agencies can never share an entry. The role is in the key too where the value depends on it.
 *  - Each cached function runs its reads in an explicit `runWithTenant(orgId)`, so row-level
 *    security binds them to that agency even on a background revalidation outside the request.
 *  - Tags carry only the agency's UUID (`org:<uuid>:shell`), never a name, PMI or anything else.
 *
 * Values are reduced to what the shell draws (numbers, palette strings) before they are cached.
 */

const opts = (orgId: string) => ({ revalidate: SHELL_TTL_SECONDS, tags: [shellTag(orgId)] });

export function cachedPipelineCounts(orgId: string, dayStartIso: string, dayEndIso: string) {
  return unstable_cache(
    async (org: string, from: string, to: string) => runWithTenant(org, () => pipelineCounts(new Date(from), new Date(to))),
    ["shell:pipeline:v1"],
    opts(orgId),
  )(orgId, dayStartIso, dayEndIso);
}

export interface ShellBilling { readyCents: number; deniedCount: number; inflightCents: number; paid30Cents: number }

export function cachedBilling(orgId: string, role: string): Promise<ShellBilling> {
  return unstable_cache(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the role is an argument only so it is part of the cache key
    async (org: string, _role: string) => runWithTenant(org, async () => {
      const p = (await billingSnapshot()).ws.pipeline;
      return { readyCents: p.readyCents, deniedCount: p.deniedCount, inflightCents: p.inflightCents, paid30Cents: p.paid30Cents };
    }),
    ["shell:billing:v1"],
    opts(orgId),
  )(orgId, role);
}

export function cachedEvvPercent(orgId: string, role: string): Promise<number | null> {
  return unstable_cache(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the role is an argument only so it is part of the cache key
    async (org: string, _role: string) => runWithTenant(org, async () => (await evvSnapshot()).summary.estimatedCompliancePercent ?? null),
    ["shell:evv:v1"],
    opts(orgId),
  )(orgId, role);
}

export interface ShellPaletteEntry { id: string; label: string; hint: string; href: string; group: "Clients" | "Staff" }

export function cachedPalette(orgId: string, role: string): Promise<ShellPaletteEntry[]> {
  return unstable_cache(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the role is an argument only so it is part of the cache key
    async (org: string, _role: string) => runWithTenant(org, async () => {
      const [people, staff] = await Promise.all([listPeople(), listStaff()]);
      return [
        ...people.map((p) => ({ id: p.id, label: `${p.firstName} ${p.lastName}`, hint: `PMI ${p.pmi}, ${p.waiverProgram}`, href: `/clients/${p.id}`, group: "Clients" as const })),
        ...staff.map((s) => ({ id: s.id, label: `${s.firstName} ${s.lastName}`, hint: s.title, href: `/staff/${s.id}`, group: "Staff" as const })),
      ];
    }),
    ["shell:palette:v1"],
    opts(orgId),
  )(orgId, role);
}
