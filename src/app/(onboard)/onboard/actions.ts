"use server";

import { eq } from "drizzle-orm";
import { schema } from "@/db";
import { runWithTenant } from "@/db/tenant";
import { encryptField } from "@/lib/crypto";
import { ACK_VERSION } from "@/lib/onboarding";
import {
  disclosuresForStorage, draftSchema, idKindsPresent, isIdKind, normalizeDraft, signatureSchema, validateAbout, validateApplication,
  validateAvailability, validateDocuments, type ApplicationDraft, type ApplicationStep,
} from "@/lib/onboarding-application";
import { gate, openPacket, SENT, writer, type Fail, type Packet } from "@/lib/onboarding-gate";
import { mintToken, packetView, type PacketView } from "@/lib/onboarding-server";
import { chicagoDate } from "@/lib/pay-period";
import { deleteFile } from "@/lib/storage";

/**
 * The applicant's side of the English onboarding application (Dec 17, 2026). Four steps: about
 * you, availability, two IDs with the background study disclosures, then a signature. Drafts save
 * as the applicant types; Continue checks the step on the server; Submit checks everything again.
 */

type Out = { token: string; view: PacketView; field?: string } | (Fail & { field?: string });

/** The columns a draft writes. A No answer stores no names or addresses. */
function draftColumns(d: ApplicationDraft) {
  const disc = disclosuresForStorage(d);
  return {
    firstName: d.firstName || null, lastName: d.lastName || null, dob: /^\d{4}-\d{2}-\d{2}$/.test(d.dob) ? d.dob : null,
    phone: d.phone || null, email: d.email || null, address1: d.address1 || null, city: d.city || null, state: "MN", zip: d.zip || null,
    earliestStartDate: /^\d{4}-\d{2}-\d{2}$/.test(d.earliestStartDate) ? d.earliestStartDate : null, targetHours: d.targetHours || null,
    weeklyAvailability: d.weeklyAvailability, hasValidLicenseAndVehicle: d.hasValidLicenseAndVehicle, umpiOrNpi: d.umpiOrNpi || null,
    knownByOtherName: d.knownByOtherName, otherNames: d.knownByOtherName ? d.otherNames.map((n) => n.trim()).filter(Boolean) : [],
    livedOutOfState5Yrs: d.livedOutOfState5Yrs, priorStateResidences: disc.priorStateResidences,
  };
}

function stepCheck(step: ApplicationStep, d: ApplicationDraft, p: Packet | null, today: string) {
  if (step === "about") return validateAbout(d, today);
  if (step === "availability") return validateAvailability(d);
  if (step === "documents") return validateDocuments(d, idKindsPresent(p?.idDocuments), today);
  return { ok: true as const };
}

const DONE_COLUMN = { about: "aboutDoneAt", availability: "availabilityDoneAt", documents: "documentsDoneAt" } as const;

/**
 * Save the draft. With `complete`, the step is checked first and marked done. A personal link gets
 * its one packet on the first save; a kiosk link starts a new packet with its own token, so two
 * people scanning the same poster never share answers.
 */
export async function saveApplication(token: string, input: { draft: unknown; complete?: ApplicationStep }): Promise<Out> {
  const parsed = draftSchema.safeParse(input.draft);
  if (!parsed.success) return { error: "Some answers could not be read. Check the form and try again." };
  const d = normalizeDraft(parsed.data);
  const g = await gate(token);
  if ("error" in g) return g;
  if (g.packet && g.packet.status !== "started") return { error: SENT };
  const today = chicagoDate(new Date());
  const step = input.complete && input.complete !== "sign" ? input.complete : undefined;
  if (step) {
    const c = stepCheck(step, d, g.packet, today);
    if (!c.ok) return { error: c.message, field: c.field };
  }
  const now = new Date();
  const cols = {
    ...draftColumns(d),
    // A step whose answers change after it was marked done stays done only while they still pass.
    ...(d.bgStudyConsent !== g.packet?.bgStudyConsent ? { bgStudyConsent: d.bgStudyConsent, bgStudyConsentAt: d.bgStudyConsent ? now : null } : {}),
    ...(step ? { [DONE_COLUMN[step]]: now } : {}),
  };
  const org = g.link.organizationId;
  return writer(org)(async (w, db) => {
    if (g.packet) {
      const p = await w.update(schema.staffOnboardingPackets, g.packet.id, { ...cols, openedAt: g.packet.openedAt ?? now });
      return { token, view: packetView(p) };
    }
    const base = { linkId: g.link.id, language: "en", formVersion: 2, openedAt: now, ...cols };
    if (g.link.kind === "kiosk") {
      const fresh = mintToken();
      const p = await w.insert(schema.staffOnboardingPackets, { ...base, tokenHash: fresh.hash });
      return { token: fresh.token, view: packetView(p) };
    }
    // A personal link's packet shares the link's token.
    const [again] = await db.select().from(schema.staffOnboardingPackets).where(eq(schema.staffOnboardingPackets.linkId, g.link.id)).limit(1);
    const p = again
      ? await w.update(schema.staffOnboardingPackets, again.id, cols)
      : await w.insert(schema.staffOnboardingPackets, { ...base, tokenHash: g.link.tokenHash });
    return { token, view: packetView(p) };
  });
}

/** Take one ID off the packet: the file is deleted, and the documents step is no longer done. */
export async function removeIdDocument(token: string, kind: string): Promise<{ view: PacketView } | Fail> {
  if (!isIdKind(kind)) return { error: "That ID was not found." };
  const open = await openPacket(token);
  if ("error" in open) return open;
  const doc = open.packet.idDocuments[kind];
  if (!doc) return { error: "That ID was not found." };
  const rest = { ...open.packet.idDocuments };
  delete rest[kind];
  const view = await writer(open.org)(async (w) => {
    const p = await w.update(schema.staffOnboardingPackets, open.packet.id, { idDocuments: rest, documentsDoneAt: null });
    return packetView(p);
  });
  await runWithTenant(open.org, () => deleteFile(doc.path));
  return { view };
}

/**
 * Submit: every answer checked again, at least two different IDs on file, the background study
 * authorized, and a signature. The signature is encrypted before it is stored.
 */
export async function submitApplication(token: string, input: { draft: unknown; signature: unknown }): Promise<{ view: PacketView } | (Fail & { field?: string; step?: ApplicationStep })> {
  const parsedDraft = draftSchema.safeParse(input.draft);
  const parsedSig = signatureSchema.safeParse(input.signature);
  if (!parsedDraft.success || !parsedSig.success) return { error: "Some answers could not be read. Check the form and try again." };
  const d = normalizeDraft(parsedDraft.data);
  const sig = parsedSig.data;
  const open = await openPacket(token);
  if ("error" in open) return open;
  const today = chicagoDate(new Date());
  const ids = idKindsPresent(open.packet.idDocuments);
  const check = validateApplication(d, ids, sig, today);
  if (!check.ok) {
    const step: ApplicationStep = !validateAbout(d, today).ok ? "about" : !validateAvailability(d).ok ? "availability" : !validateDocuments(d, ids, today).ok ? "documents" : "sign";
    return { error: check.message, field: check.field, step };
  }
  let signatureData: string;
  try {
    signatureData = encryptField(sig.type === "type" ? sig.data.trim() : sig.data);
  } catch {
    return { error: "Your application cannot be sent right now. Ask the office." };
  }
  const now = new Date();
  const name = `${d.firstName} ${d.lastName}`.trim();
  return writer(open.org)(async (w) => {
    const p = await w.update(schema.staffOnboardingPackets, open.packet.id, {
      ...draftColumns(d), bgStudyConsent: true, bgStudyConsentAt: open.packet.bgStudyConsentAt ?? now,
      aboutDoneAt: open.packet.aboutDoneAt ?? now, availabilityDoneAt: open.packet.availabilityDoneAt ?? now, documentsDoneAt: open.packet.documentsDoneAt ?? now,
      signatureType: sig.type, signatureData, signedAt: now,
      ackVersion: ACK_VERSION, ackLanguage: "en", ackSignedName: sig.type === "type" ? sig.data.trim() : name, ackSignedAt: now,
      status: "submitted", submittedAt: now,
    });
    return { view: packetView(p) };
  });
}
