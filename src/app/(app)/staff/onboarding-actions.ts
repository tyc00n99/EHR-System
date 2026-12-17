"use server";

import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { requireAbility } from "@/lib/auth";
import { encryptField } from "@/lib/crypto";
import { KIOSK_DAYS, LINK_DAYS, ssnValid } from "@/lib/onboarding";
import { availabilitySummary, idKindsPresent, idLabel, renderingIdKind, type IdKind } from "@/lib/onboarding-application";
import { applicationComplete, kioskToken, mintToken, onboardingUrl } from "@/lib/onboarding-server";
import { parseContact } from "@/lib/onboarding-strip";
import { sendSms } from "@/lib/sms";
import { emailConfigured, sendEmail } from "@/lib/email";

/**
 * Office side of caregiver self-onboarding (Dec 14, 2026): make a personal link, show the walk-in
 * kiosk link, turn a link off, and approve a finished packet, which creates the staff record.
 */

async function origin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

const inviteSchema = z.object({
  inviteeName: z.string().trim().max(80).optional(),
  inviteePhone: z.string().trim().regex(/^[\d\s().+-]{7,20}$/, "Enter a phone number").optional().or(z.literal("")),
  days: z.coerce.number().refine((d) => (LINK_DAYS as readonly number[]).includes(d), "Choose how long the link stays open"),
});

/** A personal link for one caregiver. The URL is returned once and never stored. */
export async function createOnboardingInvite(input: { inviteeName?: string; inviteePhone?: string; days: number }): Promise<{ url: string; expiresAt: string } | { error: string }> {
  const user = await requireAbility("manage_staff");
  const parsed = inviteSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the invite." };
  const { token, hash } = mintToken();
  const expiresAt = new Date(Date.now() + parsed.data.days * 86_400_000);
  const db = await getDb();
  await audited(db, { userId: user.id }).insert(schema.staffOnboardingLinks, {
    kind: "personal", tokenHash: hash, language: "en", inviteeName: parsed.data.inviteeName || null,
    inviteePhone: parsed.data.inviteePhone || null, expiresAt, createdBy: user.id,
  });
  revalidatePath("/staff");
  return { url: onboardingUrl(await origin(), token), expiresAt: expiresAt.toISOString() };
}

export type InviteSent = { url: string; expiresAt: string; delivered: "sms" | "email" | null; reason?: string };

const fmtEnds = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric" }).format(d);

/** The invite text. Names the agency only: never the caregiver, a client or anything about care. */
function inviteText(org: string, url: string, ends: Date) {
  return `${org} invited you to join their care team. Start on your phone: ${url} The link works until ${fmtEnds(ends)}.`;
}

async function deliver(contact: { kind: "sms" | "email"; to: string }, org: string, url: string, ends: Date): Promise<{ delivered: "sms" | "email" | null; reason?: string }> {
  if (contact.kind === "sms") {
    const r = await sendSms(contact.to, inviteText(org, url, ends));
    return r.sent ? { delivered: "sms" } : { delivered: null, reason: r.reason };
  }
  if (!emailConfigured()) return { delivered: null, reason: "Email is not set up for this agency." };
  const r = await sendEmail({
    to: contact.to,
    subject: `Join the ${org} care team`,
    text: `${inviteText(org, url, ends)}\n\nOpen it on your phone. It takes about 4 minutes.`,
  });
  return r.ok ? { delivered: "email" } : { delivered: null, reason: r.error ?? "The email could not be sent." };
}

const sendSchema = z.object({ name: z.string().trim().min(2, "Enter the caregiver's full name").max(80), contact: z.string() });

/**
 * The strip's one-line invite (Dec 16, 2026): a name and a phone or email. Makes a 7-day personal
 * link, texts or emails it, and hands the URL back once so the office can copy it if sending is off.
 */
export async function sendOnboardingInvite(input: { name: string; contact: string }): Promise<InviteSent | { error: string }> {
  const user = await requireAbility("manage_staff");
  const parsed = sendSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the invite." };
  const contact = parseContact(parsed.data.contact);
  if ("error" in contact) return contact;
  const { token, hash } = mintToken();
  const expiresAt = new Date(Date.now() + 7 * 86_400_000);
  const db = await getDb();
  await audited(db, { userId: user.id }).insert(schema.staffOnboardingLinks, {
    kind: "personal", tokenHash: hash, language: "en", inviteeName: parsed.data.name,
    inviteePhone: contact.kind === "phone" ? contact.value : null, expiresAt, createdBy: user.id,
  });
  const url = onboardingUrl(await origin(), token);
  const sent = await deliver({ kind: contact.kind === "phone" ? "sms" : "email", to: contact.value }, user.organizationName, url, expiresAt);
  revalidatePath("/staff");
  return { url, expiresAt: expiresAt.toISOString(), ...sent };
}

/**
 * Resend a personal link. The token is stored only as a hash, so a resend mints a new one on the same
 * link (and its packet, which shares the link's token): answers already given stay, the old URL stops
 * working, and the link stays open at least 7 more days. Texted when the invite has a phone.
 */
export async function resendOnboardingInvite(linkId: string): Promise<InviteSent | { error: string }> {
  const user = await requireAbility("manage_staff");
  if (!z.string().uuid().safeParse(linkId).success) return { error: "That link was not found." };
  const db = await getDb();
  const L = schema.staffOnboardingLinks, P = schema.staffOnboardingPackets;
  const [link] = await db.select().from(L).where(eq(L.id, linkId)).limit(1);
  if (!link || link.kind !== "personal" || link.revokedAt) return { error: "That link was not found." };
  const packets = await db.select().from(P).where(eq(P.linkId, linkId));
  if (packets.some((p) => p.status !== "started")) return { error: "This packet was already sent to the office." };
  const { token, hash } = mintToken();
  const expiresAt = new Date(Math.max(link.expiresAt.getTime(), Date.now() + 7 * 86_400_000));
  await db.transaction(async (tx) => {
    const w = audited(tx, { userId: user.id });
    await w.update(L, linkId, { tokenHash: hash, expiresAt });
    for (const p of packets) if (p.tokenHash === link.tokenHash) await w.update(P, p.id, { tokenHash: hash });
  });
  const url = onboardingUrl(await origin(), token);
  const sent = link.inviteePhone
    ? await deliver({ kind: "sms", to: link.inviteePhone }, user.organizationName, url, expiresAt)
    : { delivered: null, reason: "No phone number on this invite." };
  revalidatePath("/staff");
  return { url, expiresAt: expiresAt.toISOString(), ...sent };
}

/** The agency's walk-in link: made on first use, open for a year, the same URL every time. */
export async function kioskInvite(): Promise<{ url: string; expiresAt: string } | { error: string }> {
  const user = await requireAbility("manage_staff");
  const db = await getDb();
  const L = schema.staffOnboardingLinks;
  const live = (await db.select().from(L).where(and(eq(L.kind, "kiosk"))))
    .filter((l) => !l.revokedAt && l.expiresAt.getTime() > Date.now())
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  let link = live;
  if (!link) {
    // The token depends on the row id, so the row is written with a placeholder hash first.
    const w = audited(db, { userId: user.id });
    const created = await w.insert(L, { kind: "kiosk", tokenHash: `pending:${crypto.randomUUID()}`, language: null, expiresAt: new Date(Date.now() + KIOSK_DAYS * 86_400_000), createdBy: user.id });
    link = await w.update(L, created.id, { tokenHash: kioskToken(created.id).hash });
    revalidatePath("/staff");
  }
  return { url: onboardingUrl(await origin(), kioskToken(link.id).token), expiresAt: link.expiresAt.toISOString() };
}

/** Turn a link off. Packets already sent to the office stay. */
export async function revokeOnboardingLink(linkId: string): Promise<{ ok: true } | { error: string }> {
  const user = await requireAbility("manage_staff");
  if (!z.string().uuid().safeParse(linkId).success) return { error: "That link was not found." };
  const db = await getDb();
  const [link] = await db.select({ id: schema.staffOnboardingLinks.id }).from(schema.staffOnboardingLinks).where(eq(schema.staffOnboardingLinks.id, linkId)).limit(1);
  if (!link) return { error: "That link was not found." };
  await audited(db, { userId: user.id }).update(schema.staffOnboardingLinks, linkId, { revokedAt: new Date() });
  revalidatePath("/staff");
  return { ok: true };
}

const approveSchema = z.object({
  packetId: z.string().uuid(),
  title: z.string().trim().min(2, "Enter a job title").max(80),
  hireDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the hire date"),
  payRate: z.coerce.number().min(7.25, "Enter the hourly rate").max(200),
  idKind: z.enum(["npi", "umpi"]),
  idNumber: z.string().trim().toUpperCase(),
  /** Asked by the office when the application did not carry them (the English application does not). */
  gender: z.enum(["female", "male", "nonbinary", "other", "undisclosed"]).optional(),
  ssn: z.string().transform((s) => s.replace(/\D/g, "")).optional(),
}).superRefine((v, ctx) => {
  if (v.idKind === "npi" && !/^\d{10}$/.test(v.idNumber)) ctx.addIssue({ code: "custom", path: ["idNumber"], message: "NPI is 10 digits" });
  if (v.idKind === "umpi" && !/^[A-Z0-9]{10}$/.test(v.idNumber)) ctx.addIssue({ code: "custom", path: ["idNumber"], message: "UMPI is 10 characters" });
});

const CATEGORY = { id: "license", netstudy: "background_study", credential: "training_certificate" } as const;
const ID_CATEGORY: Record<IdKind, "license" | "identification"> = { driverLicense: "license", passport: "identification", ssn: "identification" };

/**
 * Approve & Activate: the finished application becomes a staff record. Name, birth date, address
 * and contact come from the application; the job, start date, pay and rendering ID from the office.
 * The English application does not ask for the SSN or gender, so the office enters them here from
 * the documents on file; the SSN is encrypted before it is stored. Every file goes into the
 * personnel record (the ID files stay encrypted where they are).
 */
export async function approveOnboardingPacket(input: z.input<typeof approveSchema>): Promise<{ staffId: string } | { error: string }> {
  const user = await requireAbility("manage_staff");
  const parsed = approveSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const v = parsed.data;
  const db = await getDb();
  const P = schema.staffOnboardingPackets;
  const [p] = await db.select().from(P).where(eq(P.id, v.packetId)).limit(1);
  if (!p) return { error: "That packet was not found." };
  if (p.status !== "submitted") return { error: p.status === "approved" ? "This packet was already approved." : "The caregiver has not sent this packet yet." };
  if (!applicationComplete(p) || !p.firstName || !p.lastName || !p.dob || !p.address1 || !p.city || !p.zip) {
    return { error: "This application is missing a step. Ask the caregiver to finish it." };
  }
  const gender = p.gender ?? v.gender;
  if (!gender) return { error: "Choose the caregiver's gender as it appears on their documents." };
  let ssnEncrypted = p.ssnEncrypted, ssnLast4 = p.ssnLast4;
  if (!ssnEncrypted || !ssnLast4) {
    if (!v.ssn || !ssnValid(v.ssn)) return { error: "Enter the 9-digit Social Security number from the caregiver's documents." };
    try {
      ssnEncrypted = encryptField(v.ssn);
    } catch {
      return { error: "The Social Security number cannot be saved right now. Check DATA_ENCRYPTION_KEY." };
    }
    ssnLast4 = v.ssn.slice(-4);
  }
  const staffId = await db.transaction(async (tx) => {
    const w = audited(tx, { userId: user.id });
    const row = await w.insert(schema.staff, {
      firstName: p.firstName!, lastName: p.lastName!, dob: p.dob!, gender, ssnEncrypted: ssnEncrypted!, ssnLast4: ssnLast4!,
      payRate: v.payRate.toFixed(2), address1: p.address1!, city: p.city!, state: p.state || "MN", zip: p.zip!,
      email: p.email, phone: p.phone, hireDate: v.hireDate, title: v.title, preferredLanguage: "en",
      npi: v.idKind === "npi" ? v.idNumber : null, umpi: v.idKind === "umpi" ? v.idNumber : null,
    });
    await w.insert(schema.staffPayRates, { staffId: row.id, rate: v.payRate.toFixed(2), effectiveFrom: v.hireDate, note: "Starting rate", createdBy: user.id });
    const files: { path: string; fileName: string; contentType: string; category: (typeof schema.staffDocuments.$inferInsert)["category"]; title: string; kind: string }[] = [
      ...(p.idFilePath ? [{ path: p.idFilePath, fileName: "Driver license or state ID", contentType: "", category: "license" as const, title: "Driver's license or state ID", kind: "id" }] : []),
      ...p.files.map((f) => ({ path: f.path, fileName: f.fileName, contentType: f.contentType, category: CATEGORY[f.kind], title: f.label, kind: f.kind })),
      ...idKindsPresent(p.idDocuments).map((k) => {
        const d = p.idDocuments[k]!;
        return { path: d.path, fileName: d.fileName, contentType: d.contentType, category: ID_CATEGORY[k], title: idLabel(k), kind: "id" };
      }),
    ];
    for (const f of files) {
      const [stored] = await tx.select({ contentType: schema.storedFiles.contentType, sizeBytes: schema.storedFiles.sizeBytes }).from(schema.storedFiles).where(eq(schema.storedFiles.path, f.path)).limit(1);
      if (!stored) continue;
      const doc = await w.insert(schema.staffDocuments, {
        staffId: row.id, category: f.category, title: f.title, fileName: f.fileName, filePath: f.path,
        mimeType: f.contentType || stored.contentType, sizeBytes: stored.sizeBytes, note: "From self-onboarding", uploadedBy: user.id,
      });
      if (f.kind === "netstudy" && p.netstudySubmittedOn) {
        const cred = await w.insert(schema.staffCredentials, { staffId: row.id, type: "background_study", title: "NETStudy 2.0 submitted", completedOn: p.netstudySubmittedOn, note: "From self-onboarding" });
        await w.update(schema.staffDocuments, doc.id, { credentialId: cred.id });
      }
    }
    await w.update(P, p.id, { status: "approved", approvedAt: new Date(), approvedBy: user.id, staffId: row.id });
    return row.id;
  });
  revalidatePath("/staff");
  return { staffId };
}

/** Send a packet back to the start of the list without creating anyone. */
export async function declineOnboardingPacket(packetId: string): Promise<{ ok: true } | { error: string }> {
  const user = await requireAbility("manage_staff");
  if (!z.string().uuid().safeParse(packetId).success) return { error: "That packet was not found." };
  const db = await getDb();
  await audited(db, { userId: user.id }).update(schema.staffOnboardingPackets, packetId, { status: "declined" });
  revalidatePath("/staff");
  return { ok: true };
}

/**
 * What the office sees before approving: the application's answers, the IDs (opened through the
 * authenticated ID route, never a public URL), and when it was signed. Never the SSN, the account
 * number or the signature image.
 */
export async function packetSummary(packetId: string) {
  const user = await requireAbility("manage_staff");
  if (!z.string().uuid().safeParse(packetId).success) return null;
  const db = await getDb();
  const [p] = await db.select().from(schema.staffOnboardingPackets).where(eq(schema.staffOnboardingPackets.id, packetId)).limit(1);
  if (!p) return null;
  await audited(db, { userId: user.id }).phiAccess({ action: "view", resource: "staff_onboarding_packet", recordId: p.id });
  const week = p.weeklyAvailability ?? null;
  return {
    id: p.id, formVersion: p.formVersion, name: [p.firstName, p.lastName].filter(Boolean).join(" "), dob: p.dob, gender: p.gender,
    address: [p.address1, p.city, p.state, p.zip].filter(Boolean).join(", "), phone: p.phone, email: p.email,
    earliestStartDate: p.earliestStartDate, targetHours: p.targetHours, weeklyAvailability: week,
    availabilityLine: week ? availabilitySummary(week) : null, hasValidLicenseAndVehicle: p.hasValidLicenseAndVehicle,
    umpiOrNpi: p.umpiOrNpi, umpiOrNpiKind: p.umpiOrNpi ? renderingIdKind(p.umpiOrNpi) : null,
    ids: idKindsPresent(p.idDocuments).map((k) => ({ kind: k, label: idLabel(k), fileName: p.idDocuments[k]!.fileName, href: `/staff/onboarding/${p.id}/id/${k}` })),
    knownByOtherName: p.knownByOtherName, otherNames: p.otherNames, livedOutOfState5Yrs: p.livedOutOfState5Yrs, priorStateResidences: p.priorStateResidences,
    bgStudyConsentAt: p.bgStudyConsentAt?.toISOString() ?? null, signatureType: p.signatureType, signedAt: p.signedAt?.toISOString() ?? null,
    licenseLast4: p.licenseLast4, ssnLast4: p.ssnLast4, needsSsn: !p.ssnEncrypted, needsGender: !p.gender,
    files: [...(p.idFilePath ? ["Driver's license or state ID"] : []), ...p.files.map((f) => f.label)],
    netstudySubmittedOn: p.netstudySubmittedOn, ackSignedName: p.ackSignedName, ackSignedAt: p.ackSignedAt?.toISOString() ?? null,
    w4FilingStatus: p.w4?.filingStatus ?? null, bankLast4: p.bankAccountLast4, bankType: p.bankAccountType, submittedAt: p.submittedAt?.toISOString() ?? null,
  };
}
export type PacketSummary = NonNullable<Awaited<ReturnType<typeof packetSummary>>>;
