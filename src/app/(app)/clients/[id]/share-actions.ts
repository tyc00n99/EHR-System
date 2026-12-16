"use server";

import { and, eq, isNull } from "drizzle-orm";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { canViewPerson } from "@/db/queries";
import {
  createShareLink, revealPin, restoreShareLink, revokeShareLink, rotateSharePin, updateShareLink, type ShareLinkRow,
} from "@/db/client-share";
import { requireAbility } from "@/lib/auth";
import { emailConfigured, sendEmail } from "@/lib/email";
import { logPhiAccess } from "@/lib/phi-log";
import { sendSms, smsConfigured, toE164 } from "@/lib/sms";
import { anyScope, linkEmail, shareLanguages, linkView, type LinkView, normalizeScopes, pinSms, shareDate, type ShareLang, type ShareRecipient, type ShareScopes } from "@/lib/client-share";
import { shareUrl } from "@/lib/client-share-server";

/**
 * The coordinator's side of Share summary (Dec 16, 2026). Needs the "add and edit clients" ability
 * and the client in view. Every write is audited (through `src/db/client-share.ts`); revealing the
 * PIN is logged as a PHI view. The link email and the PIN text carry no client details.
 */

const { clientShareLinks } = schema;
const uuid = z.string().uuid();

const recipientSchema = z.object({
  role: z.enum(["case_manager", "legal_guardian"]),
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(200).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  detail: z.string().max(120).nullable().optional(),
});
const inputSchema = z.object({ recipient: recipientSchema, language: z.enum(["en", "so"]), scopes: z.unknown() });

export type { LinkView };
export type ShareInput = { recipient: ShareRecipient; language: ShareLang; scopes: ShareScopes };
type Fail = { ok: false; error: string };

async function origin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

async function gate(personId: string) {
  const user = await requireAbility("manage_people");
  if (!uuid.safeParse(personId).success || !(await canViewPerson(user, personId))) return null;
  return user;
}

async function linkFor(personId: string, linkId: string): Promise<ShareLinkRow | null> {
  if (!uuid.safeParse(linkId).success) return null;
  const db = await getDb();
  const [l] = await db.select().from(clientShareLinks).where(eq(clientShareLinks.id, linkId)).limit(1);
  return l && l.personId === personId ? l : null;
}

/** Somali only when the record says the client or this recipient reads it. Read from the records, never from the browser. */
async function languageAllowed(personId: string, recipient: { role: string; name: string }, language: ShareLang): Promise<boolean> {
  if (language === "en") return true;
  const db = await getDb();
  const [p] = await db.select({ lang: schema.people.preferredLanguage }).from(schema.people).where(eq(schema.people.id, personId)).limit(1);
  let recipientLang: string | null = null;
  if (recipient.role === "legal_guardian") {
    const [c] = await db.select({ lang: schema.clientContacts.preferredLanguage }).from(schema.clientContacts)
      .where(and(eq(schema.clientContacts.personId, personId), eq(schema.clientContacts.name, recipient.name), eq(schema.clientContacts.isLegalRepresentative, true))).limit(1);
    recipientLang = c?.lang ?? null;
  }
  return shareLanguages(p?.lang, recipientLang).includes(language);
}

const NO_SOMALI = "Somali is offered only when the client's or the recipient's record lists Somali as their language.";

async function agencyName(): Promise<string> {
  const { getOrganization } = await import("@/db/queries");
  return (await getOrganization())?.name ?? "Your agency";
}

/** Creates the link (turning off any earlier live one for this client), then sends the link and the PIN separately. */
export async function sendShareLink(personId: string, raw: ShareInput): Promise<
  | { ok: true; url: string; pin: string; emailed: boolean; texted: boolean; link: LinkView; previous: string[] }
  | Fail
> {
  const user = await gate(personId);
  if (!user) return { ok: false, error: "You cannot share this client's summary." };
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Choose who the summary is for." };
  const scopes = normalizeScopes(parsed.data.scopes);
  if (!anyScope(scopes)) return { ok: false, error: "Turn on at least one section to share." };
  const recipient: ShareRecipient = { role: parsed.data.recipient.role, name: parsed.data.recipient.name, email: parsed.data.recipient.email ?? null, phone: parsed.data.recipient.phone ?? null, detail: null };
  if (!(await languageAllowed(personId, recipient, parsed.data.language))) return { ok: false, error: NO_SOMALI };

  const db = await getDb();
  const actor = { userId: user.id, organizationId: user.organizationId };
  const live = await db.select({ id: clientShareLinks.id }).from(clientShareLinks)
    .where(and(eq(clientShareLinks.personId, personId), isNull(clientShareLinks.revokedAt), isNull(clientShareLinks.signedAt)));
  const now = new Date();
  for (const l of live) await revokeShareLink(db, actor, l.id, now);
  const { link, token, pin } = await createShareLink(db, actor, { personId, recipient, language: parsed.data.language, scopes, now });

  const url = shareUrl(await origin(), token);
  const agency = await agencyName();
  const phone = toE164(recipient.phone);
  let texted = false;
  if (phone && smsConfigured()) texted = (await sendSms(phone, pinSms(agency, pin, parsed.data.language))).sent;
  let emailed = false;
  if (recipient.email && emailConfigured()) {
    const mail = linkEmail({ agency, recipientName: recipient.name, url, expires: shareDate(link.expiresAt.toISOString(), "en"), pinTexted: texted });
    emailed = (await sendEmail({ to: recipient.email, ...mail })).ok;
  }
  revalidatePath(`/clients/${personId}`);
  return { ok: true, url, pin, emailed, texted, link: linkView(link), previous: live.map((l) => l.id) };
}

/** Keeps a live, unsigned link in step with the switches, language and recipient. */
export async function saveShareSettings(personId: string, linkId: string, raw: ShareInput): Promise<{ ok: true; link: LinkView } | Fail> {
  const user = await gate(personId);
  const link = user ? await linkFor(personId, linkId) : null;
  if (!user || !link) return { ok: false, error: "That link was not found." };
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Choose who the summary is for." };
  const scopes = normalizeScopes(parsed.data.scopes);
  if (!anyScope(scopes)) return { ok: false, error: "Turn on at least one section to share." };
  if (!(await languageAllowed(personId, parsed.data.recipient, parsed.data.language))) return { ok: false, error: NO_SOMALI };
  try {
    const r = parsed.data.recipient;
    const updated = await updateShareLink(await getDb(), { userId: user.id, organizationId: user.organizationId }, link.id, {
      recipient: { role: r.role, name: r.name, email: r.email ?? null, phone: r.phone ?? null, detail: null }, language: parsed.data.language, scopes,
    });
    return { ok: true, link: linkView(updated) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not save." };
  }
}

/** Reads the PIN back for the coordinator to give by phone. Logged as a PHI view. */
export async function revealSharePin(personId: string, linkId: string): Promise<{ ok: true; pin: string } | Fail> {
  const user = await gate(personId);
  const link = user ? await linkFor(personId, linkId) : null;
  if (!user || !link) return { ok: false, error: "That link was not found." };
  const pin = revealPin(link);
  if (!pin) return { ok: false, error: "This PIN cannot be read back. Rotate it to get a new one." };
  await logPhiAccess(user.id, "view", "client_share_pin", link.id, { personId });
  return { ok: true, pin };
}

export async function rotateSharePinAction(personId: string, linkId: string): Promise<{ ok: true; pin: string; texted: boolean; link: LinkView } | Fail> {
  const user = await gate(personId);
  const link = user ? await linkFor(personId, linkId) : null;
  if (!user || !link) return { ok: false, error: "That link was not found." };
  if (link.revokedAt) return { ok: false, error: "This link is turned off." };
  const { link: updated, pin } = await rotateSharePin(await getDb(), { userId: user.id, organizationId: user.organizationId }, link.id);
  let texted = false;
  const phone = toE164(link.recipientPhone);
  if (phone && smsConfigured()) texted = (await sendSms(phone, pinSms(await agencyName(), pin, link.language === "so" ? "so" : "en"))).sent;
  revalidatePath(`/clients/${personId}`);
  return { ok: true, pin, texted, link: linkView(updated) };
}

export async function revokeShareAction(personId: string, linkId: string): Promise<{ ok: true; link: LinkView } | Fail> {
  const user = await gate(personId);
  const link = user ? await linkFor(personId, linkId) : null;
  if (!user || !link) return { ok: false, error: "That link was not found." };
  const updated = await revokeShareLink(await getDb(), { userId: user.id, organizationId: user.organizationId }, link.id);
  revalidatePath(`/clients/${personId}`);
  return { ok: true, link: linkView(updated) };
}

/** Undo for a revoke, and for the links a new send turned off. */
export async function restoreShareAction(personId: string, linkId: string): Promise<{ ok: true; link: LinkView } | Fail> {
  const user = await gate(personId);
  const link = user ? await linkFor(personId, linkId) : null;
  if (!user || !link) return { ok: false, error: "That link was not found." };
  const updated = await restoreShareLink(await getDb(), { userId: user.id, organizationId: user.organizationId }, link.id);
  revalidatePath(`/clients/${personId}`);
  return { ok: true, link: linkView(updated) };
}
