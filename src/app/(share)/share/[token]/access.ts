import "server-only";
import { eq } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { getDb, schema } from "@/db";
import { runAsSystem } from "@/db/tenant";
import { findShareByToken, type ShareLinkRow } from "@/db/client-share";
import { shareState, type ShareState } from "@/lib/client-share";
import { shareCookieName, shareIpHash, shareTokenShape, verifyShareCookie } from "@/lib/client-share-server";
import { clientIp } from "@/lib/rate-limit";

/**
 * The public page's gate. The link is found by its token's hash as the system (the visitor has no
 * session); its agency comes from that row, never from anything the visitor sends.
 */
export async function resolveShare(token: string): Promise<{ link: ShareLinkRow; state: ShareState; agency: string } | null> {
  if (!shareTokenShape(token)) return null;
  const db = await getDb();
  return runAsSystem(async () => {
    const link = await findShareByToken(db, token);
    if (!link) return null;
    const [org] = await db.select({ name: schema.organizations.name }).from(schema.organizations).where(eq(schema.organizations.id, link.organizationId)).limit(1);
    return { link, state: shareState(link, new Date()), agency: org?.name ?? "Your agency" };
  });
}

/** Whether this browser entered the right PIN for this link within the last half hour. */
export async function pinPassed(link: Pick<ShareLinkRow, "tokenHash">): Promise<boolean> {
  const jar = await cookies();
  return verifyShareCookie(link.tokenHash, jar.get(shareCookieName(link.tokenHash))?.value);
}

export async function visitorIp(): Promise<{ ip: string; hash: string }> {
  const ip = clientIp(await headers());
  return { ip, hash: shareIpHash(ip) };
}
