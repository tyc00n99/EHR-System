"use server";

import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { runWithTenant } from "@/db/tenant";
import { aiConfigured } from "@/lib/ai/extract-agreement";
import { encryptField } from "@/lib/crypto";
import {
  ACK_ENGLISH, ACK_VERSION, accountValid, isOnboardingLang, licenseLast4, progressCount, routingValid, ssnValid,
  type OnboardingLang,
} from "@/lib/onboarding";
import { mintToken, packetView, resolveOnboardingToken, type PacketView, type ResolvedLink } from "@/lib/onboarding-server";
import { checkRate, clientIp, RATE_RULES, waitPhrase } from "@/lib/rate-limit";
import { deleteFile, putFile } from "@/lib/storage";
import type { OnboardingFile, OnboardingW4 } from "@/db/schema";

/**
 * The caregiver's side of self-onboarding (Dec 14, 2026). There is no login: the link's token is
 * the key, checked on every call, and every write is scoped to the link's agency and audited with
 * no user. Nothing here ever returns the SSN or the account number, only their last four.
 */

type Packet = typeof schema.staffOnboardingPackets.$inferSelect;
type Fail = { error: string };

const EXPIRED = "This link has expired or was turned off. Ask the office for a new one.";
const MAX_BYTES = 3_800_000;
const TYPES = /^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/;

async function gate(token: string): Promise<(ResolvedLink & { ok: true }) | Fail> {
  const ip = clientIp(await headers());
  const rate = await checkRate(RATE_RULES.onboardIp, ip);
  if (!rate.ok) return { error: `Too many tries. Try again ${waitPhrase(rate.retryAfterSec)}.` };
  const found = await resolveOnboardingToken(token);
  if (!found || found.state !== "active") return { error: EXPIRED };
  return { ...found, ok: true };
}

/** The packet behind a token, still open for changes. */
async function openPacket(token: string): Promise<{ packet: Packet; org: string } | Fail> {
  const g = await gate(token);
  if ("error" in g) return g;
  if (!g.packet) return { error: "Choose your language first." };
  if (g.packet.status !== "started") return { error: "This packet was already sent to the office." };
  return { packet: g.packet, org: g.link.organizationId };
}

function writer(org: string) {
  return async <T>(fn: (w: ReturnType<typeof audited>, db: Awaited<ReturnType<typeof getDb>>) => Promise<T>) => {
    const db = await getDb();
    return runWithTenant(org, () => fn(audited(db, { userId: null, organizationId: org }), db));
  };
}


/** A reference translation of the fraud statement; English stays the text that is signed. */
async function translateAck(lang: OnboardingLang): Promise<string | null> {
  if (lang === "en") return null;
  try {
    const { translateMessage } = await import("@/lib/translate");
    const r = await translateMessage({ text: ACK_ENGLISH, to: lang, from: "en" });
    return r.status === 200 ? r.text : null;
  } catch {
    return null;
  }
}

/**
 * Tap 1: the language. A personal link gets its one packet here; a kiosk link starts a new packet
 * with its own token, so two people scanning the same poster never share answers.
 */
export async function chooseLanguage(token: string, lang: string): Promise<{ token: string; view: PacketView } | Fail> {
  if (!isOnboardingLang(lang)) return { error: "Choose a language." };
  const g = await gate(token);
  if ("error" in g) return g;
  if (g.packet && g.packet.status !== "started") return { error: "This packet was already sent to the office." };
  const org = g.link.organizationId;
  const ack = await translateAck(lang);
  return writer(org)(async (w, db) => {
    if (g.packet) {
      const p = await w.update(schema.staffOnboardingPackets, g.packet.id, { language: lang, ackTranslation: ack, ackLanguage: lang, openedAt: g.packet.openedAt ?? new Date() });
      return { token, view: packetView(p) };
    }
    if (g.link.kind === "kiosk") {
      const fresh = mintToken();
      const p = await w.insert(schema.staffOnboardingPackets, { linkId: g.link.id, tokenHash: fresh.hash, language: lang, ackTranslation: ack, ackLanguage: lang, openedAt: new Date() });
      return { token: fresh.token, view: packetView(p) };
    }
    // A personal link's packet shares the link's token.
    const [again] = await db.select().from(schema.staffOnboardingPackets).where(eq(schema.staffOnboardingPackets.linkId, g.link.id)).limit(1);
    const p = again
      ? await w.update(schema.staffOnboardingPackets, again.id, { language: lang, ackTranslation: ack, ackLanguage: lang })
      : await w.insert(schema.staffOnboardingPackets, { linkId: g.link.id, tokenHash: g.link.tokenHash, language: lang, ackTranslation: ack, ackLanguage: lang, openedAt: new Date() });
    return { token, view: packetView(p) };
  });
}

async function fileFrom(fd: FormData): Promise<{ bytes: Uint8Array; type: string; name: string } | Fail> {
  const f = fd.get("file");
  if (!(f instanceof File) || f.size === 0) return { error: "Choose a photo or PDF." };
  if (f.size > MAX_BYTES) return { error: "That file is too large. Take the photo again, or send a smaller PDF." };
  if (!TYPES.test(f.type)) return { error: "Send a photo (JPEG, PNG) or a PDF." };
  return { bytes: new Uint8Array(await f.arrayBuffer()), type: f.type, name: f.name.replace(/[^\w .()-]/g, "").slice(0, 80) || "upload" };
}

export interface IdFields { firstName: string; lastName: string; dob: string; gender: string; address1: string; city: string; state: string; zip: string }

/** The ID photo: stored, then read so the form fills in. The caregiver checks every line before Continue. */
export async function uploadId(token: string, fd: FormData): Promise<{ fields: Partial<IdFields>; read: boolean; warning?: string } | Fail> {
  const open = await openPacket(token);
  if ("error" in open) return open;
  const file = await fileFrom(fd);
  if ("error" in file) return file;
  const path = `onboarding/${open.packet.id}/id-${crypto.randomUUID()}`;
  let fields: Partial<IdFields> = {};
  let read = false;
  let warning: string | undefined;
  let last4: string | null = null;
  const readable = file.type !== "image/heic" && file.type !== "image/heif";
  if (aiConfigured() && readable) {
    const rate = await checkRate(RATE_RULES.onboardRead, open.packet.id);
    if (rate.ok) {
      try {
        const { readIdDocument } = await import("@/lib/ai/read-document");
        const r = await readIdDocument(file.bytes, file.type, file.name);
        if (!r.isIdCard) warning = "That does not look like an ID card. Check the photo.";
        fields = {
          firstName: r.firstName ?? undefined, lastName: r.lastName ?? undefined, dob: r.dob ?? undefined,
          gender: r.sex === "F" ? "female" : r.sex === "M" ? "male" : r.sex === "X" ? "other" : undefined,
          address1: r.address1 ?? undefined, city: r.city ?? undefined, state: r.state ?? undefined, zip: r.zip?.slice(0, 5) ?? undefined,
        };
        last4 = licenseLast4(r.licenseNumber);
        read = r.isIdCard;
      } catch {
        warning = "We could not read the photo. Fill in the form by hand.";
      }
    }
  }
  const old = open.packet.idFilePath;
  await writer(open.org)(async (w) => {
    await putFile(path, file.bytes, file.type);
    await w.update(schema.staffOnboardingPackets, open.packet.id, { idFilePath: path, licenseLast4: last4 ?? open.packet.licenseLast4 });
  });
  if (old) await runWithTenant(open.org, () => deleteFile(old));
  return { fields, read, warning };
}

const idSchema = z.object({
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(60),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  gender: z.enum(["female", "male", "nonbinary", "other", "undisclosed"]),
  address1: z.string().trim().min(3).max(120),
  city: z.string().trim().min(2).max(60),
  state: z.string().trim().length(2).toUpperCase(),
  zip: z.string().trim().regex(/^\d{5}$/),
  phone: z.string().trim().regex(/^[\d\s().+-]{10,20}$/),
  email: z.string().trim().email().max(120).or(z.literal("")),
});

export async function saveIdentity(token: string, input: z.input<typeof idSchema>): Promise<{ view: PacketView } | Fail> {
  const open = await openPacket(token);
  if ("error" in open) return open;
  const parsed = idSchema.safeParse(input);
  if (!parsed.success) return { error: "Fill in every line. Check the date of birth and ZIP." };
  if (!open.packet.idFilePath) return { error: "Take a photo of your ID first." };
  const age = (Date.now() - new Date(parsed.data.dob).getTime()) / (365.25 * 86_400_000);
  if (!(age >= 16 && age < 100)) return { error: "Check your date of birth." };
  return writer(open.org)(async (w) => {
    const p = await w.update(schema.staffOnboardingPackets, open.packet.id, { ...parsed.data, email: parsed.data.email || null, idDoneAt: new Date() });
    return { view: packetView(p) };
  });
}

/** NETStudy 2.0 confirmation or a certificate. */
export async function addCredentialFile(token: string, fd: FormData): Promise<{ view: PacketView } | Fail> {
  const open = await openPacket(token);
  if ("error" in open) return open;
  if (open.packet.files.length >= 12) return { error: "That is the most files one packet can hold." };
  const file = await fileFrom(fd);
  if ("error" in file) return file;
  const kind = fd.get("kind") === "netstudy" ? "netstudy" : "credential";
  const label = kind === "netstudy" ? "NETStudy 2.0 confirmation" : String(fd.get("label") ?? "").trim().slice(0, 60) || "Training certificate";
  const entry: OnboardingFile = { path: `onboarding/${open.packet.id}/${kind}-${crypto.randomUUID()}`, fileName: file.name, contentType: file.type, kind, label };
  return writer(open.org)(async (w) => {
    await putFile(entry.path, file.bytes, file.type);
    const p = await w.update(schema.staffOnboardingPackets, open.packet.id, { files: [...open.packet.files, entry] });
    return { view: packetView(p) };
  });
}

export async function removeCredentialFile(token: string, path: string): Promise<{ view: PacketView } | Fail> {
  const open = await openPacket(token);
  if ("error" in open) return open;
  if (!open.packet.files.some((f) => f.path === path)) return { error: "That file was not found." };
  return writer(open.org)(async (w) => {
    await deleteFile(path);
    const p = await w.update(schema.staffOnboardingPackets, open.packet.id, { files: open.packet.files.filter((f) => f.path !== path), credentialsDoneAt: null });
    return { view: packetView(p) };
  });
}

export async function saveCredentials(token: string, netstudySubmittedOn: string): Promise<{ view: PacketView } | Fail> {
  const open = await openPacket(token);
  if ("error" in open) return open;
  if (!open.packet.files.some((f) => f.kind === "netstudy")) return { error: "Add your NETStudy 2.0 confirmation." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(netstudySubmittedOn) || new Date(netstudySubmittedOn).getTime() > Date.now() + 86_400_000) return { error: "Enter the date you submitted NETStudy 2.0." };
  return writer(open.org)(async (w) => {
    const p = await w.update(schema.staffOnboardingPackets, open.packet.id, { netstudySubmittedOn, credentialsDoneAt: new Date() });
    return { view: packetView(p) };
  });
}

const norm = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");

/** The signature: the full name typed, matching the name from the ID. English is what is signed. */
export async function signAcknowledgment(token: string, name: string): Promise<{ view: PacketView } | Fail> {
  const open = await openPacket(token);
  if ("error" in open) return open;
  const p0 = open.packet;
  if (!p0.idDoneAt) return { error: "Finish your ID first." };
  const typed = name.trim().replace(/\s+/g, " ");
  const n = norm(typed);
  if (!n.startsWith(norm(p0.firstName ?? "")) || !n.endsWith(norm(p0.lastName ?? ""))) return { error: `Type your full name as it is on your ID: ${p0.firstName} ${p0.lastName}.` };
  return writer(open.org)(async (w) => {
    const p = await w.update(schema.staffOnboardingPackets, p0.id, { ackVersion: ACK_VERSION, ackLanguage: p0.language ?? "en", ackSignedName: typed, ackSignedAt: new Date() });
    return { view: packetView(p) };
  });
}

const money = z.coerce.number().min(0).max(1_000_000);
const paySchema = z.object({
  ssn: z.string().transform((s) => s.replace(/\D/g, "")),
  filingStatus: z.enum(["single", "married_joint", "head"]),
  multipleJobs: z.boolean(),
  dependentsAmount: money, otherIncome: money, deductions: money, extraWithholding: money,
  routing: z.string().transform((s) => s.replace(/\D/g, "")),
  account: z.string().transform((s) => s.replace(/\D/g, "")),
  accountType: z.enum(["checking", "savings"]),
});

/** W-4 and direct deposit. The SSN and account number are encrypted before they are stored. */
export async function savePay(token: string, input: z.input<typeof paySchema>): Promise<{ view: PacketView } | Fail> {
  const open = await openPacket(token);
  if ("error" in open) return open;
  const parsed = paySchema.safeParse(input);
  if (!parsed.success) return { error: "Check the amounts and choices." };
  const v = parsed.data;
  if (!ssnValid(v.ssn)) return { error: "Enter your 9-digit Social Security number." };
  if (!routingValid(v.routing)) return { error: "That routing number is not valid. It is the 9 digits at the bottom left of a check." };
  if (!accountValid(v.account)) return { error: "Enter your account number." };
  const w4: OnboardingW4 = { filingStatus: v.filingStatus, multipleJobs: v.multipleJobs, dependentsAmount: v.dependentsAmount, otherIncome: v.otherIncome, deductions: v.deductions, extraWithholding: v.extraWithholding };
  let ssnEncrypted: string, bankAccountEncrypted: string;
  try {
    ssnEncrypted = encryptField(v.ssn);
    bankAccountEncrypted = encryptField(v.account);
  } catch {
    return { error: "This step cannot be saved right now. Ask the office." };
  }
  return writer(open.org)(async (w) => {
    const p = await w.update(schema.staffOnboardingPackets, open.packet.id, {
      ssnEncrypted, ssnLast4: v.ssn.slice(-4), w4, bankRouting: v.routing, bankAccountEncrypted, bankAccountLast4: v.account.slice(-4), bankAccountType: v.accountType, payDoneAt: new Date(),
    });
    return { view: packetView(p) };
  });
}

export async function submitPacket(token: string): Promise<{ view: PacketView } | Fail> {
  const open = await openPacket(token);
  if ("error" in open) return open;
  if (progressCount(open.packet) < 4) return { error: "Finish every step first." };
  return writer(open.org)(async (w) => {
    const p = await w.update(schema.staffOnboardingPackets, open.packet.id, { status: "submitted", submittedAt: new Date() });
    return { view: packetView(p) };
  });
}
