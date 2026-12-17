import "server-only";
import { headers } from "next/headers";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { runWithTenant } from "@/db/tenant";
import { resolveOnboardingToken, type ResolvedLink } from "@/lib/onboarding-server";
import { checkRate, clientIp, RATE_RULES, waitPhrase } from "@/lib/rate-limit";

/**
 * The checks every public onboarding call makes (Dec 17, 2026): a rate limit per address, then the
 * token. There is no login: the link's token is the key, checked on every call, and every write is
 * scoped to the link's agency and audited with no user. Shared by the server actions and the ID
 * upload route so neither can skip a check.
 */

export type Packet = typeof schema.staffOnboardingPackets.$inferSelect;
export type Fail = { error: string };

export const EXPIRED = "This link has expired or was turned off. Ask the office for a new one.";
export const SENT = "This application was already sent to the office.";

export async function gate(token: string): Promise<(ResolvedLink & { ok: true }) | Fail> {
  const ip = clientIp(await headers());
  const rate = await checkRate(RATE_RULES.onboardIp, ip);
  if (!rate.ok) return { error: `Too many tries. Try again ${waitPhrase(rate.retryAfterSec)}.` };
  const found = await resolveOnboardingToken(token);
  if (!found || found.state !== "active") return { error: EXPIRED };
  return { ...found, ok: true };
}

/** The packet behind a token, still open for changes. */
export async function openPacket(token: string): Promise<{ packet: Packet; org: string } | Fail> {
  const g = await gate(token);
  if ("error" in g) return g;
  if (!g.packet) return { error: "Fill in your details on the first step first." };
  if (g.packet.status !== "started") return { error: SENT };
  return { packet: g.packet, org: g.link.organizationId };
}

export function writer(org: string) {
  return async <T>(fn: (w: ReturnType<typeof audited>, db: Awaited<ReturnType<typeof getDb>>) => Promise<T>) => {
    const db = await getDb();
    return runWithTenant(org, () => fn(audited(db, { userId: null, organizationId: org }), db));
  };
}
