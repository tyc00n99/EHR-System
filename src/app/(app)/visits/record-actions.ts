"use server";

import { noteHash } from "@/lib/client-sign/note-hash";
import { getAnthropicClient, providerModelId } from "@/lib/ai/client";
import { z } from "zod";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { getVisitRecord } from "@/db/queries";
import { syncIncidentForVisit } from "@/db/incidents";
import { addAddendum, lockedMessage, signedLockMessage } from "@/billing/notes";
import { aiConfigured, explainAiError } from "@/lib/ai/extract-agreement";
import { requireAbility, requireUser } from "@/lib/auth";
import { verifyPassword } from "@/lib/password";
import { formatIncident, formatOutcomeEntry, NO_INCIDENT, OUTCOME_STATUSES, parseIncident, parseOutcomeEntry, type OutcomeStatus } from "@/lib/note-fields";
import { applyRollingRule, baselinesFor, scoreNarrative } from "@/lib/audit-protection";
import { WARN_PCT } from "@/lib/note-similarity";
import { signatureStyleOf } from "@/lib/signature-styles";
import { documentationSchema, fieldErrors, formToObject, medAdminSchema, type ActionState } from "@/lib/validation";

const { visits, goalResponses, goalEntries, medicationAdministrations, people } = schema;

const shortDay = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Chicago" });

function revalidateVisit(id: string, personId: string) {
  revalidatePath(`/visits/${id}`);
  revalidatePath("/visits");
  revalidatePath(`/clients/${personId}`);
  revalidatePath("/");
}

/** Saves structured documentation, goal responses, and the progress review. Optionally records the staff signature. */
export async function saveDocumentation(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const parsed = documentationSchema.safeParse({ ...formToObject(fd), skills: fd.getAll("skills[]").map(String), activities: fd.getAll("activities[]").map(String), staffSign: fd.get("staffSign") === "true" });
  if (!parsed.success) return { errors: fieldErrors(parsed.error), message: "Check the highlighted fields." };
  const d = parsed.data;
  const record = await getVisitRecord(d.visitId);
  if (!record) return { message: "Note not found." };
  const v = record.visit;
  if (!user.abilities.includes("edit_visits") && v.staffId !== user.staffId) return { message: "This is not your visit." };
  if (v.status === "void") return { message: "Voided notes cannot be documented." };
  const locked = signedLockMessage(v);
  if (locked) return { message: locked };

  // The statute-backed structure (Dec 9, 2026). Each active outcome carries a status and the
  // caregiver's own words for today; the status rides at the front of the progress-log line.
  const outcomeRows = record.activeGoals.map((g) => {
    const raw = String(fd.get(`goal_status_${g.id}`) ?? "");
    const status = (OUTCOME_STATUSES as readonly string[]).includes(raw) ? (raw as OutcomeStatus) : null;
    const text = String(fd.get(`goal_response_${g.id}`) ?? fd.get(`goalline_${g.id}`) ?? "").trim().slice(0, 1900);
    return { goal: g, status, text };
  });
  // The incident attestation: the exact "no incident" sentence, or a reported incident's lines.
  const incidentKind = String(fd.get("incidentKind") ?? "");
  const when = (k: string) => { const raw = String(fd.get(k) ?? ""); if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return ""; const [d, t] = raw.split("T"); const [h, m] = t.split(":").map(Number); return `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)} ${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"} CT`; };
  const incidentNote = incidentKind === "none" ? NO_INCIDENT
    : incidentKind === "report" ? formatIncident({ what: String(fd.get("incidentWhat") ?? ""), action: String(fd.get("incidentAction") ?? ""), legalRep: when("incidentLegalRep") || parseIncident(v.incidentNote).report.legalRep, caseManager: when("incidentCaseManager") || parseIncident(v.incidentNote).report.caseManager })
    : v.incidentNote;

  const db = await getDb();
  if (d.staffSign) {
    // Signing needs the whole record: every outcome judged in today's words, the narrative, the
    // level of assistance and an explicit incident attestation.
    const missing: string[] = [];
    if (!d.shiftNote.trim()) missing.push("the progress narrative");
    if (!d.interactionLevel) missing.push("the level of assistance");
    if (incidentKind !== "none" && !(incidentKind === "report" && String(fd.get("incidentWhat") ?? "").trim() && String(fd.get("incidentAction") ?? "").trim())) missing.push("the incident attestation");
    for (const o of outcomeRows) {
      if (!o.status) missing.push(`a status for "${o.goal.title}"`);
      else if (o.status !== "N/A" && o.text.length < 10) missing.push(`today's response for "${o.goal.title}"`);
    }
    if (missing.length) return { message: `Before signing, add ${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ` and ${missing.length - 3} more` : ""}.` };
    // No copy-forward: a narrative or outcome response that matches another note word for word is refused.
    const [clone] = await db.select({ id: visits.id }).from(visits).where(and(eq(visits.personId, v.personId), ne(visits.id, v.id), eq(visits.shiftNote, d.shiftNote.trim()))).limit(1);
    if (clone) return { message: "This narrative matches an earlier note word for word. Write what happened on this visit." };
    for (const o of outcomeRows) {
      if (!o.status || o.status === "N/A") continue;
      const past = await db.select({ body: goalEntries.body }).from(goalEntries).where(and(eq(goalEntries.goalId, o.goal.id), ne(goalEntries.visitId, v.id))).orderBy(desc(goalEntries.recordedAt)).limit(400);
      const mine = o.text.toLowerCase().replace(/\s+/g, " ");
      if (past.some((p) => parseOutcomeEntry(p.body).text.toLowerCase().replace(/\s+/g, " ") === mine)) return { message: `Today's response for "${o.goal.title}" matches an earlier note word for word. Describe this visit.` };
    }
  }

  // Audit Protection: score the narrative against the caregiver's recent notes. At 75% or more the
  // signature waits until the narrative changes or the caregiver confirms it reflects this visit.
  const attest = fd.get("similarityAttest") === "true";
  const scored = d.staffSign && d.shiftNote.trim() ? scoreNarrative(d.shiftNote, await baselinesFor(db, v)) : null;
  if (scored && scored.pct >= WARN_PCT && !attest) {
    return { message: `Audit protection: this narrative matches the ${shortDay.format(scored.match!.clockInAt)} note closely (${scored.pct}% text overlap). Add one specific detail from today, or confirm it reflects today's visit.` };
  }

  // The caregiver's handwritten style is frozen onto the note the moment they sign it.
  const [signer] = d.staffSign ? await db.select({ style: schema.staff.signatureStyle }).from(schema.staff).where(eq(schema.staff.id, v.staffId)).limit(1) : [];
  await db.transaction(async (tx) => {
    const w = audited(tx, { userId: user.id });
    const lat = Number(fd.get("lat")), lng = Number(fd.get("lng"));
    await w.update(visits, v.id, {
      interactionLevel: d.interactionLevel ?? null,
      skills: d.skills,
      activities: d.activities,
      shiftNote: d.shiftNote || null,
      incidentNote,
      staffSignedAt: d.staffSign ? new Date() : v.staffSignedAt,
      staffSignatureStyle: d.staffSign ? signatureStyleOf(signer?.style) : v.staffSignatureStyle,
      // Submitting accepts the note. Supervisors review in batches and return the ones they reject.
      approvedAt: d.staffSign ? new Date() : v.approvedAt,
      approvedBy: d.staffSign ? null : v.approvedBy,
      returnedAt: d.staffSign ? null : v.returnedAt,
      returnedBy: d.staffSign ? null : v.returnedBy,
      returnReason: d.staffSign ? null : v.returnReason,
      ...(scored ? {
        maxSimilarityPct: scored.pct,
        matchedSessionId: scored.match?.id ?? null,
        auditProtectionTriggered: scored.pct >= WARN_PCT,
        similarityAttestedAt: scored.pct >= WARN_PCT && attest ? new Date() : null,
      } : {}),
      noteSavedAt: new Date(),
      noteSavedBy: user.id,
      noteSavedLat: Number.isFinite(lat) && fd.get("lat") ? lat : v.noteSavedLat,
      noteSavedLng: Number.isFinite(lng) && fd.get("lng") ? lng : v.noteSavedLng,
      updatedBy: user.id,
    });
    // One progress-log row per outcome given a status on this visit; no status removes the row.
    for (const o of outcomeRows) {
      const existing = record.entries.find((x) => x.goalId === o.goal.id);
      if (!o.status) {
        // A line logged before statuses existed has none; keep it (and its wording) rather than drop it.
        if (existing && !parseOutcomeEntry(existing.body).status && o.text) { if ((existing.body ?? "") !== o.text) await w.update(goalEntries, existing.id, { body: o.text }); }
        else if (existing) await w.delete(goalEntries, existing.id);
        continue;
      }
      const body = formatOutcomeEntry(o.status, o.text);
      if (existing) { if (existing.body !== body) await w.update(goalEntries, existing.id, { body }); }
      else await w.insert(goalEntries, { goalId: o.goal.id, visitId: v.id, body, recordedBy: user.id });
    }
    for (const { q } of record.questions) {
      const raw = fd.get(`goal_${q.id}`);
      const response = raw === "yes" || raw === "no" || raw === "na" ? raw : null;
      const note = String(fd.get(`goalnote_${q.id}`) ?? "").trim() || null;
      const existing = record.responses.find((r) => r.questionId === q.id);
      if (!response) { if (existing) await w.delete(goalResponses, existing.id); continue; }
      if (existing) await w.update(goalResponses, existing.id, { response, note });
      else await w.insert(goalResponses, { visitId: v.id, questionId: q.id, response, note });
    }
  });
  if (scored) {
    // The rolling rule never blocks the signature that was just saved.
    try { if (await applyRollingRule(db, { userId: user.id }, v.staffId)) revalidatePath("/compliance"); }
    catch (err) { console.error("audit protection rule failed", err instanceof Error ? err.message : "unknown"); }
  }
  // A reported incident opens its report and the notices the office owes. Never blocks the save.
  if (parseIncident(incidentNote).kind === "report") {
    try { await syncIncidentForVisit(db, { userId: user.id }, v.id); revalidatePath("/attention"); }
    catch (err) { console.error("incident sync failed", err instanceof Error ? err.message : "unknown"); }
  }
  revalidateVisit(v.id, v.personId);
  return { message: d.staffSign ? "Documentation signed and saved." : "Documentation saved." };
}

/** Client co-signs from the service record with their signing code (for visits closed without one). */
export async function signVisitWithCode(visitId: string, code: string): Promise<ActionState> {
  const user = await requireUser();
  const db = await getDb();
  const [v] = await db.select().from(visits).where(eq(visits.id, visitId)).limit(1);
  if (!v) return { message: "Note not found." };
  if (!user.abilities.includes("edit_visits") && v.staffId !== user.staffId) return { message: "This is not your visit." };
  if (v.clientSignedAt) return { message: "Already signed." };
  if (v.lockedAt) return { message: lockedMessage(v)! };
  const [person] = await db.select().from(people).where(eq(people.id, v.personId)).limit(1);
  if (!person?.signatureCodeHash) return { message: "This client has no signing code yet." };
  if (!/^\d{6}$/.test(code) || !(await verifyPassword(code, person.signatureCodeHash))) return { message: "That code is not correct." };
  await audited(db, { userId: user.id }).update(visits, v.id, { clientSignedAt: new Date(), clientSignatureStyle: signatureStyleOf(person.signatureStyle), clientUnsignedReason: null, clientSignMethod: "pin", clientSignCredentialId: null, clientSignedNoteHash: noteHash(v), updatedBy: user.id });
  revalidateVisit(v.id, v.personId);
  return { message: "Client signature recorded." };
}

/**
 * Notes are accepted when the caregiver submits them. A supervisor reviews in batches and returns
 * the ones that need work; the caregiver fixes and resubmits, which accepts it again.
 */
export async function returnNote(visitId: string, reason: string): Promise<ActionState> {
  const user = await requireAbility("edit_visits");
  const text = reason.trim();
  if (text.length < 3) return { message: "Say what needs fixing so the caregiver can correct it." };
  const db = await getDb();
  const [v] = await db.select().from(visits).where(eq(visits.id, visitId)).limit(1);
  if (!v) return { message: "Note not found." };
  if (v.lockedAt) return { message: lockedMessage(v)! };
  await audited(db, { userId: user.id }).update(visits, v.id, { approvedAt: null, approvedBy: null, returnedAt: new Date(), returnedBy: user.id, returnReason: text.slice(0, 400), updatedBy: user.id });
  revalidateVisit(v.id, v.personId);
  return { message: "Returned to the caregiver." };
}

/** Supervisor accepts a note they had returned. */
export async function acceptNote(visitId: string): Promise<ActionState> {
  const user = await requireAbility("edit_visits");
  const db = await getDb();
  const [v] = await db.select().from(visits).where(eq(visits.id, visitId)).limit(1);
  if (!v) return { message: "Note not found." };
  if (!v.shiftNote) return { message: "Add a progress review first." };
  if (v.lockedAt) return { message: lockedMessage(v)! };
  await audited(db, { userId: user.id }).update(visits, v.id, { approvedAt: new Date(), approvedBy: user.id, returnedAt: null, returnedBy: null, returnReason: null, updatedBy: user.id });
  revalidateVisit(v.id, v.personId);
  return { message: "Accepted." };
}

/** Asks Claude to draft the progress review from the structured fields. The caregiver edits it before signing. */
export async function draftProgressReview(visitId: string, input: { interactionLevel?: string; skills: string[]; goalAnswers: { prompt: string; response: string; note?: string }[]; outcomes?: { title: string; line: string }[]; tasks: string[]; notes: string }): Promise<{ text?: string; message?: string }> {
  const user = await requireUser();
  if (!aiConfigured()) return { message: "AI drafting is off. An admin can turn it on by adding ANTHROPIC_API_KEY to the app's environment settings and redeploying." };
  const record = await getVisitRecord(visitId);
  if (!record) return { message: "Note not found." };
  if (!user.abilities.includes("edit_visits") && record.visit.staffId !== user.staffId) return { message: "This is not your visit." };
  const minutes = record.visit.clockOutAt ? Math.round((record.visit.clockOutAt.getTime() - record.visit.clockInAt.getTime()) / 60000) : null;
  const facts = [
    `Service: ${record.visit.serviceCode} ${record.visit.modifiers.join(" ")} (${record.program?.name ?? "245D service"})`,
    minutes != null ? `Duration: ${minutes} minutes` : "Visit in progress",
    input.interactionLevel ? `Level of interaction: ${input.interactionLevel}` : null,
    input.skills.length ? `Skills worked on: ${input.skills.join(", ")}` : null,
    input.tasks.length ? `Tasks completed: ${input.tasks.join(", ")}` : null,
    ...(input.outcomes ?? []).map((o) => `Outcome addressed "${o.title}"${o.line ? `: ${o.line}` : ""}`),
    ...input.goalAnswers.map((g) => `Goal question "${g.prompt}": ${g.response}${g.note ? ` (${g.note})` : ""}`),
    input.notes ? `Caregiver's rough notes: ${input.notes}` : null,
  ].filter(Boolean).join("\n");
  try {
    const client = await getAnthropicClient();
    const res = await client.messages.create({
      model: providerModelId("claude-opus-5"),
      max_tokens: 600,
      system: "You write progress notes for a Minnesota 245D home and community-based services provider. Write in plain, objective, past-tense prose from the caregiver's point of view, 3 to 6 sentences, one paragraph. Describe what the person did, what support was provided, and progress toward the goals mentioned. Use only the facts given. Do not invent events, quotes, times, or clinical judgments. Refer to the person by first name.",
      messages: [{ role: "user", content: `Person: ${record.person.firstName}\n${facts}\n\nWrite the progress review.` }],
    });
    const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    return text ? { text } : { message: "The draft came back empty. Try again." };
  } catch (e) {
    return { message: explainAiError(e) };
  }
}

/** Records one medication administration slot (given, refused, held, missed). */
export async function recordMedAdmin(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const parsed = medAdminSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: fieldErrors(parsed.error), message: "Check the fields." };
  const d = parsed.data;
  const db = await getDb();
  const [existing] = await db.select().from(medicationAdministrations).where(and(eq(medicationAdministrations.medicationId, d.medicationId), eq(medicationAdministrations.scheduledDate, d.scheduledDate), eq(medicationAdministrations.scheduledTime, d.scheduledTime))).limit(1);
  const touched = [d.visitId, existing?.visitId].filter((x): x is string => !!x);
  if (touched.length) {
    const lockedRows = await db.select({ lockedAt: visits.lockedAt, staffSignedAt: visits.staffSignedAt, returnedAt: visits.returnedAt }).from(visits).where(inArray(visits.id, touched));
    const hit = lockedRows.map(signedLockMessage).find(Boolean);
    if (hit) return { message: hit };
  }
  const w = audited(db, { userId: user.id });
  const values = { status: d.status, note: d.note ?? null, givenAt: d.status === "given" ? new Date() : null, recordedBy: user.id, staffId: user.staffId, visitId: d.visitId ?? null };
  if (existing) await w.update(medicationAdministrations, existing.id, values);
  else await w.insert(medicationAdministrations, { medicationId: d.medicationId, personId: d.personId, scheduledDate: d.scheduledDate, scheduledTime: d.scheduledTime, ...values });
  revalidatePath(`/clients/${d.personId}`);
  if (d.visitId) revalidatePath(`/visits/${d.visitId}`);
  return { message: "Recorded." };
}

/**
 * Undo for the MAR's "Record dose" toast (Dec 17, 2026): puts a dose back exactly as it was a moment
 * ago, or removes the row when the slot was unrecorded. Same lock as recording, and audited.
 */
export async function undoMedAdmin(input: { medicationId: string; personId: string; scheduledDate: string; scheduledTime: string; previous: { status: "given" | "refused" | "held" | "missed"; note: string | null } | null }): Promise<{ ok: boolean; message?: string }> {
  const user = await requireUser();
  const key = medAdminSchema.pick({ medicationId: true, personId: true, scheduledDate: true, scheduledTime: true }).safeParse(input);
  if (!key.success) return { ok: false, message: "That dose could not be found." };
  const d = key.data;
  const db = await getDb();
  const [existing] = await db.select().from(medicationAdministrations).where(and(eq(medicationAdministrations.medicationId, d.medicationId), eq(medicationAdministrations.personId, d.personId), eq(medicationAdministrations.scheduledDate, d.scheduledDate), eq(medicationAdministrations.scheduledTime, d.scheduledTime))).limit(1);
  if (!existing) return { ok: true };
  if (existing.visitId) {
    const lockedRows = await db.select({ lockedAt: visits.lockedAt, staffSignedAt: visits.staffSignedAt, returnedAt: visits.returnedAt }).from(visits).where(eq(visits.id, existing.visitId));
    const hit = lockedRows.map(signedLockMessage).find(Boolean);
    if (hit) return { ok: false, message: hit };
  }
  const w = audited(db, { userId: user.id });
  const prev = input.previous;
  if (!prev) await w.delete(medicationAdministrations, existing.id);
  else {
    const status = z.enum(["given", "refused", "held", "missed"]).parse(prev.status);
    await w.update(medicationAdministrations, existing.id, { status, note: prev.note ? String(prev.note).slice(0, 500) : null, givenAt: status === "given" ? existing.givenAt ?? new Date() : null, recordedBy: user.id, staffId: user.staffId });
  }
  revalidatePath(`/clients/${d.personId}`);
  return { ok: true };
}

/**
 * Cleans up dictated speech for the progress review (Oct 18, 2026): punctuation, capitals, filler
 * words and obvious mishearings only. It never adds facts; the caregiver reads it before saving.
 */
export async function cleanDictation(visitId: string, spoken: string): Promise<{ text?: string; message?: string }> {
  const user = await requireUser();
  const raw = spoken.trim().slice(0, 8000);
  if (!raw) return { message: "Nothing was heard." };
  if (!aiConfigured()) return { message: "Clean-up is off, so the words were added as heard." };
  const record = await getVisitRecord(visitId);
  if (!record) return { message: "Note not found." };
  if (!user.abilities.includes("edit_visits") && record.visit.staffId !== user.staffId) return { message: "This is not your visit." };
  try {
    const client = await getAnthropicClient();
    const res = await client.messages.create({
      model: providerModelId("claude-sonnet-5-5"),
      max_tokens: 3000,
      output_config: { effort: "low" },
      system: `You clean up speech-to-text dictation from a caregiver writing a progress note about ${record.person.firstName}. Add punctuation, sentence breaks and capitals; remove filler words (um, uh, like, you know), false starts and repeated words; spell out spoken punctuation ("period", "comma", "new paragraph"); fix a word only when the speech engine clearly misheard it. Keep the caregiver's own words, meaning and order. Never add, remove or change a fact, and never add anything that was not said. Return only the cleaned text.`,
      messages: [{ role: "user", content: raw }],
    });
    const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    return text ? { text } : { message: "Clean-up came back empty, so the words were added as heard." };
  } catch (e) {
    return { message: explainAiError(e) };
  }
}

/**
 * Adds an addendum to a note (Oct 19, 2026). The only way to add to a note once it is approved for
 * billing; allowed on any note the person may document.
 */
export async function addNoteAddendum(visitId: string, body: string): Promise<ActionState> {
  const user = await requireUser();
  const db = await getDb();
  const [v] = await db.select().from(visits).where(eq(visits.id, visitId)).limit(1);
  if (!v) return { message: "Note not found." };
  if (!user.abilities.includes("edit_visits") && v.staffId !== user.staffId) return { message: "This is not your visit." };
  const r = await addAddendum(db, { userId: user.id }, v.id, body);
  if (!r.ok) return { message: r.message };
  revalidateVisit(v.id, v.personId);
  return { message: "Addendum added." };
}

/**
 * The matched note behind an Audit Protection warning. Re-scores on the server and returns the
 * earlier note's text only when the overlap is at the warning line, so the form cannot be used to
 * read back past notes.
 */
export async function auditMatch(visitId: string, text: string): Promise<{ pct: number; match?: { id: string; date: string; author: string; text: string } }> {
  const user = await requireUser();
  const db = await getDb();
  const [v] = await db.select().from(visits).where(eq(visits.id, visitId)).limit(1);
  if (!v) return { pct: 0 };
  if (!user.abilities.includes("edit_visits") && v.staffId !== user.staffId) return { pct: 0 };
  const scored = scoreNarrative(text.slice(0, 20000), await baselinesFor(db, v));
  if (!scored.match || scored.pct < WARN_PCT) return { pct: scored.pct };
  const [s] = await db.select({ firstName: schema.staff.firstName, lastName: schema.staff.lastName }).from(schema.staff).where(eq(schema.staff.id, scored.match.staffId)).limit(1);
  return { pct: scored.pct, match: { id: scored.match.id, date: longDay.format(scored.match.clockInAt), author: s ? `${s.firstName} ${s.lastName}` : "", text: scored.match.text } };
}
const longDay = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" });
