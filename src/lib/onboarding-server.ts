import "server-only";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { runAsSystem } from "@/db/tenant";
import { linkState, type LinkState } from "@/lib/onboarding";

/**
 * Caregiver self-onboarding, server side (Dec 14, 2026). Tokens are 32 random bytes in the URL and
 * only their SHA-256 in the database, like password resets. The kiosk link is the exception: its
 * token is an HMAC of the link id under the data key, so the office can show the same QR code and
 * copy the same URL again without the token ever being stored.
 */

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function mintToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

function kioskSecret(): Buffer {
  const raw = process.env.DATA_ENCRYPTION_KEY?.trim().replace(/^["']|["']$/g, "");
  if (!raw) throw new Error("DATA_ENCRYPTION_KEY is not set. See .env.example.");
  return createHash("sha256").update(`evvora-onboarding-kiosk:${raw}`).digest();
}

export function kioskToken(linkId: string): { token: string; hash: string } {
  const token = createHmac("sha256", kioskSecret()).update(linkId).digest("base64url");
  return { token, hash: hashToken(token) };
}

/** The public URL for a token, on whatever host the office is using. */
export function onboardingUrl(origin: string, token: string) {
  return `${origin.replace(/\/$/, "")}/onboard/${token}`;
}

/** Tokens are base64url, 43 characters. Anything else is refused before a lookup. */
export const tokenShape = (t: string) => /^[A-Za-z0-9_-]{40,64}$/.test(t);

export type ResolvedLink = { link: typeof schema.staffOnboardingLinks.$inferSelect; packet: typeof schema.staffOnboardingPackets.$inferSelect | null; state: LinkState };

/**
 * Find a link or a packet by its URL token. Runs as the system because the visitor has no session
 * yet; every write that follows is scoped to the link's agency.
 */
export async function resolveOnboardingToken(token: string, now = new Date()): Promise<ResolvedLink | null> {
  if (!tokenShape(token)) return null;
  const hash = hashToken(token);
  const db = await getDb();
  return runAsSystem(async () => {
    const [packet] = await db.select().from(schema.staffOnboardingPackets).where(eq(schema.staffOnboardingPackets.tokenHash, hash)).limit(1);
    const [link] = packet
      ? await db.select().from(schema.staffOnboardingLinks).where(eq(schema.staffOnboardingLinks.id, packet.linkId)).limit(1)
      : await db.select().from(schema.staffOnboardingLinks).where(eq(schema.staffOnboardingLinks.tokenHash, hash)).limit(1);
    if (!link) return null;
    return { link, packet: packet ?? null, state: linkState(link, now) };
  });
}

export interface PipelineRow {
  packetId: string | null;
  linkId: string;
  kind: "personal" | "kiosk";
  name: string;
  language: string | null;
  status: "waiting" | "started" | "submitted";
  done: { id: boolean; credentials: boolean; ack: boolean; pay: boolean };
  expiresAt: string;
  openedAt: string | null;
  submittedAt: string | null;
  createdAt: string;
}

export interface OnboardingPipeline {
  rows: PipelineRow[];
  /** Finished packets in the last 180 days, for the median. */
  finished: { openedAt: string | null; submittedAt: string | null }[];
  kiosk: { linkId: string; expiresAt: string } | null;
}

/** The office strip: open personal links, packets in progress, packets waiting for approval. */
export async function onboardingPipeline(now = new Date()): Promise<OnboardingPipeline> {
  const db = await getDb();
  const L = schema.staffOnboardingLinks, P = schema.staffOnboardingPackets;
  const links = await db.select().from(L).where(isNull(L.revokedAt)).orderBy(desc(L.createdAt)).limit(200);
  const linkIds = links.map((l) => l.id);
  const packets = linkIds.length ? await db.select().from(P).where(inArray(P.linkId, linkIds)).orderBy(desc(P.createdAt)) : [];
  const recent = await db.select({ openedAt: P.openedAt, submittedAt: P.submittedAt }).from(P)
    .where(and(inArray(P.status, ["submitted", "approved"])))
    .orderBy(desc(P.submittedAt)).limit(200);
  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  const rows: PipelineRow[] = [];
  for (const l of links) {
    const active = linkState(l, now) === "active";
    const mine = packets.filter((p) => p.linkId === l.id && (p.status === "started" || p.status === "submitted"));
    // A kiosk scan that never got past the language screen is not worth a row.
    for (const p of mine) {
      if (p.status === "started" && !active) continue;
      if (l.kind === "kiosk" && p.status === "started" && !p.firstName && !p.idDoneAt) continue;
      rows.push({
        packetId: p.id, linkId: l.id, kind: l.kind === "kiosk" ? "kiosk" : "personal",
        name: [p.firstName, p.lastName].filter(Boolean).join(" ") || l.inviteeName || "New caregiver",
        language: p.language ?? l.language, status: p.status === "submitted" ? "submitted" : "started",
        done: { id: !!p.idDoneAt, credentials: !!p.credentialsDoneAt, ack: !!p.ackSignedAt, pay: !!p.payDoneAt },
        expiresAt: l.expiresAt.toISOString(), openedAt: iso(p.openedAt), submittedAt: iso(p.submittedAt), createdAt: p.createdAt.toISOString(),
      });
    }
    if (l.kind === "personal" && mine.length === 0 && active && !packets.some((p) => p.linkId === l.id)) {
      rows.push({
        packetId: null, linkId: l.id, kind: "personal", name: l.inviteeName || "Invite sent", language: l.language, status: "waiting",
        done: { id: false, credentials: false, ack: false, pay: false },
        expiresAt: l.expiresAt.toISOString(), openedAt: null, submittedAt: null, createdAt: l.createdAt.toISOString(),
      });
    }
  }
  const order = { submitted: 0, started: 1, waiting: 2 } as const;
  rows.sort((a, b) => order[a.status] - order[b.status] || b.createdAt.localeCompare(a.createdAt));
  const kiosk = links.find((l) => l.kind === "kiosk" && linkState(l, now) === "active");
  return {
    rows,
    finished: recent.filter((r) => r.submittedAt && now.getTime() - r.submittedAt.getTime() < 180 * 86_400_000).map((r) => ({ openedAt: iso(r.openedAt), submittedAt: iso(r.submittedAt) })),
    kiosk: kiosk ? { linkId: kiosk.id, expiresAt: kiosk.expiresAt.toISOString() } : null,
  };
}

/** What the phone page may show back: the caregiver's own answers, never a full SSN or account. */
export function packetView(p: typeof schema.staffOnboardingPackets.$inferSelect) {
  return {
    language: p.language, firstName: p.firstName ?? "", lastName: p.lastName ?? "", dob: p.dob ?? "", gender: p.gender ?? "",
    address1: p.address1 ?? "", city: p.city ?? "", state: p.state ?? "MN", zip: p.zip ?? "", phone: p.phone ?? "", email: p.email ?? "",
    hasId: !!p.idFilePath, files: p.files.map((f) => ({ path: f.path, label: f.label, kind: f.kind })), netstudySubmittedOn: p.netstudySubmittedOn ?? "",
    ackTranslation: p.ackTranslation, ackSignedName: p.ackSignedName,
    ssnLast4: p.ssnLast4, w4: p.w4, bankRoutingLast4: p.bankRouting?.slice(-4) ?? null, bankAccountLast4: p.bankAccountLast4, bankAccountType: p.bankAccountType,
    done: { id: !!p.idDoneAt, credentials: !!p.credentialsDoneAt, ack: !!p.ackSignedAt, pay: !!p.payDoneAt },
    submitted: p.status !== "started",
  };
}
export type PacketView = ReturnType<typeof packetView>;
