import "server-only";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { runAsSystem } from "@/db/tenant";
import { linkState, type LinkState } from "@/lib/onboarding";
import {
  APPLICATION_STEPS, defaultWeek, emptyDraft, emptyResidence, idKindsPresent, type ApplicationDraft, type ApplicationStep, type IdKind,
} from "@/lib/onboarding-application";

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
  status: "waiting" | "started" | "submitted";
  done: Record<ApplicationStep, boolean>;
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
    // A kiosk scan that never got a name typed in is not worth a row.
    for (const p of mine) {
      if (p.status === "started" && !active) continue;
      if (l.kind === "kiosk" && p.status === "started" && !p.firstName && !p.aboutDoneAt && !p.idDoneAt) continue;
      rows.push({
        packetId: p.id, linkId: l.id, kind: l.kind === "kiosk" ? "kiosk" : "personal",
        name: [p.firstName, p.lastName].filter(Boolean).join(" ") || l.inviteeName || "New caregiver",
        status: p.status === "submitted" ? "submitted" : "started",
        done: applicationDone(p),
        expiresAt: l.expiresAt.toISOString(), openedAt: iso(p.openedAt), submittedAt: iso(p.submittedAt), createdAt: p.createdAt.toISOString(),
      });
    }
    if (l.kind === "personal" && mine.length === 0 && active && !packets.some((p) => p.linkId === l.id)) {
      rows.push({
        packetId: null, linkId: l.id, kind: "personal", name: l.inviteeName || "Invite sent", status: "waiting",
        done: { about: false, availability: false, documents: false, sign: false },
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

type Packet = typeof schema.staffOnboardingPackets.$inferSelect;

/**
 * The four steps, done or not. A packet from the first flow (form version 1) maps its old steps
 * onto the new ones so packets already in the pipeline still read right.
 */
export function applicationDone(p: Packet): Record<ApplicationStep, boolean> {
  if (p.formVersion < 2) {
    return { about: !!p.idDoneAt, availability: !!p.credentialsDoneAt, documents: !!p.ackSignedAt, sign: !!p.payDoneAt };
  }
  return { about: !!p.aboutDoneAt, availability: !!p.availabilityDoneAt, documents: !!p.documentsDoneAt, sign: !!p.signedAt };
}

export const applicationComplete = (p: Packet) => APPLICATION_STEPS.every((s) => applicationDone(p)[s]);

/** The applicant's answers as the form holds them. */
export function draftFromPacket(p: Packet): ApplicationDraft {
  const blank = emptyDraft();
  const week = p.weeklyAvailability && p.weeklyAvailability.length === 7 ? p.weeklyAvailability : defaultWeek();
  return {
    firstName: p.firstName ?? "", lastName: p.lastName ?? "", dob: p.dob ?? "", phone: p.phone ?? "", email: p.email ?? "",
    address1: p.address1 ?? "", city: p.city ?? "", zip: p.zip ?? "",
    earliestStartDate: p.earliestStartDate ?? "", targetHours: p.targetHours ?? "", weeklyAvailability: week,
    hasValidLicenseAndVehicle: !!p.hasValidLicenseAndVehicle, umpiOrNpi: p.umpiOrNpi ?? "",
    knownByOtherName: p.knownByOtherName ?? null, otherNames: p.otherNames.length ? p.otherNames : blank.otherNames,
    livedOutOfState5Yrs: p.livedOutOfState5Yrs ?? null, priorStateResidences: p.priorStateResidences.length ? p.priorStateResidences : [emptyResidence()],
    bgStudyConsent: p.bgStudyConsent,
  };
}

/**
 * What the phone page may show back: the applicant's own answers and the names of the files they
 * uploaded. Never a file's bytes or path, and never the signature image.
 */
export function packetView(p: Packet) {
  const ids = idKindsPresent(p.idDocuments);
  const idFiles: Partial<Record<IdKind, { fileName: string }>> = {};
  for (const k of ids) idFiles[k] = { fileName: p.idDocuments[k]!.fileName };
  return { draft: draftFromPacket(p), idFiles, done: applicationDone(p), submitted: p.status !== "started" };
}
export type PacketView = ReturnType<typeof packetView>;
