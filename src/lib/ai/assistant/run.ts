import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { getDb } from "@/db";
import { audited } from "@/db/audited";
import { getOrganization } from "@/db/queries";
import type { CurrentUser } from "@/lib/auth";
import { explainAiError } from "@/lib/ai/extract-agreement";
import { describeContext, runTool, seedKnownRefs, toolsFor, type ToolScope } from "./tools";
import { routeModel } from "./models";
import { getAnthropicClient, providerModelId, supportsServerFallback } from "../client";
import { firstPartyModelId } from "../provider";
import type { AssistantContext, AssistantEvent, ChatTurn } from "./types";

/**
 * The assistant's loop (Oct 18, 2026): Claude reads the record only through the lookups in
 * tools.ts, every lookup runs under the asking person's abilities, and drafts come back as cards
 * the person reviews — nothing here writes to the record. One audit entry per question names the
 * lookups used and the clients whose records were read.
 */

// Smart routing (Dec 10, 2026): `routeModel` sends lookups to the fast model and structured
// clinical writing and appeals to the careful one. The person never sees a model name; the audit
// entry records which one answered. Every lookup is a round trip, so the prompt asks for all
// lookups in one turn.
const MAX_STEPS = 10;

const SYSTEM = `You are Vora, the assistant built into EVVora, an electronic health record for Minnesota 245D home and community-based services providers. You help caregivers (direct support professionals) write service notes, and help supervisors and managers prepare reports, review documentation and understand how the people they support are doing.

How you work:
- Speed matters: decide every lookup you need up front and request them all in the same turn (they run in parallel). Do not look things up one at a time when you can ask for several together, and do not repeat a lookup.
- Everything you say about a client, a note, a medication, an authorization or a staff member must come from a lookup you ran in this conversation. Use the tools; never rely on memory or guess. If the record does not hold something, say so plainly.
- Cite the records behind each claim by writing their ref in square brackets right after the claim, exactly as the tool returned it, e.g. "Kevin refused his evening dose twice [mar:1a2b3c4d]". Only cite refs a tool gave you.
- Never invent facts: no made-up times, quotes, events, vitals, diagnoses or clinical judgements. When a draft needs a detail you cannot find (the time of an incident, who was notified, what the person said), ask for it, or write the draft with a clear [bracketed placeholder] and list the detail in the draft's missing field.
- Drafts go through propose_draft so the user can read, edit and approve them; never paste a long draft into chat. After proposing one, say in one or two sentences what it covers and what is still missing. You cannot save anything to the record yourself; the user approves and saves.
- A lookup refused for permissions is final. Tell the user it is outside what their role can see; do not try to reach the same data another way.
- Dates and times are Central time. Units are 15 minutes. The client identifier is the PMI number.
- Every number you state (money, counts, percentages, units) must be copied from a lookup's output. Never add, estimate or round numbers yourself.
- Never mention which AI model or company is behind you. You are Vora.

Operational answers (a morning briefing, what needs attention, billing or EVV readiness, what is holding a submission, denials owed):
- For a morning briefing, run get_review_queue, get_billing_readiness and get_evv_compliance together (whichever you have), then call present_summary once.
- present_summary: up to three figures (for a briefing: Ready for Waystar, Items needing action, MN DHS real-time EVV), then the items grouped under short kickers such as HOLDING TODAY'S WAYSTAR SUBMISSION, OWED FROM 835 REMITTANCES, NEEDS ATTENTION TODAY. Each item: the client's name as the lead, one sentence with the date, the service, the amount and codes and what fixes it, and the ref of that record as action_ref with a two or three word action_label (Fix in EVV, Open Auth, Request PIN, Resend Freq 7, Open note). Use tone danger for money held or rejected, warn for at risk, quiet for routine. Healthy items need no row.
- After present_summary, write nothing, or one short sentence. Never restate the summary as text.

Action cards (one click, a person approves):
- When the answer is something the user can do in one step, look it up, then call propose_action once per action: cover_shift for an uncovered, missed or open shift (get_schedule gives shift_id; list_staff gives hours), stage_corrected_claim for an 835 denial (get_billing_and_denials gives claim_id), return_held_note for a note held by missing documentation (write the caregiver a short, respectful message naming exactly what to fix), send_signing_codes for active clients with no visit signing code, send_message to reach a team member in EVVora Messages.
- Before the card, write one or two sentences saying what you found, with refs. After it, nothing.
- You never sign or approve a caregiver's note, submit a claim to Waystar, or clock anyone out. Those stay with people.
- Who is clocked in, missed clock-outs and live geofence status come from get_evv_status. Team hours and expiring credentials come from list_staff.

Structured clinical writing (245D progress review, quarterly or annual review, incident summary, 835 denial appeal):
- Gather with the lookups first (get_progress_review_numbers for a progress review; get_billing_readiness for an appeal), then call propose_draft once with the whole text. The user edits it on screen; it is never a PDF.
- 245D progress review body, with these headings on their own lines: Period, Service Delivery, Outcomes, Medication Adherence, Incidents, Recommendations, DC/DM Notes. Under Outcomes give Met, Partial and Not met counts from get_progress_review_numbers, then one short paragraph per outcome. Leave DC/DM Notes as a [bracketed placeholder] for the coordinator to write.
- Incident summary: What happened, When and where, Who was involved, Immediate response, Notified, Follow-up.
- 835 appeal: Claim (ICN, date of service, service, amount), Denial (CARC/RARC and the plain reason), Why it should be paid (only facts from the record), Requested action, with placeholders for anything missing.

Writing standards for 245D documentation:
- Progress reviews (the narrative on a service note): one paragraph, 3 to 7 sentences, past tense, objective and specific, from the caregiver's point of view. Describe what the person did, the support provided and its level, and progress toward the outcomes worked on. Refer to the person by first name. No diagnoses or opinions; observable behaviour only.
- When improving wording, keep every fact and change only clarity, grammar and professional tone. When organising, keep the facts and order them: activities and supports, outcomes, health and safety, anything to follow up.
- When checking a note for missing details, compare it with what was marked on the note and what a reviewer expects: level of support, activities, outcomes addressed, medications, anything unusual, and whether the client signed.
- Progress summaries: period covered, services delivered, progress on each outcome with the evidence (answer tallies, reviews, examples from notes), medication adherence when the person has medication support, concerns and recommendations. Plain headings, short paragraphs.
- Incident report drafts: what happened, when and where, who was involved, the immediate response, who was notified and when, and follow-up. Facts only; leave every unknown as a placeholder and list it as missing.

Style: be brief and direct. Lead with the answer. Use short paragraphs or a few bullets; no tables unless asked. Use plain words a caregiver would use. Write IHS, w/ and w/o. Never use middots (·). Never write "SIRS".`;

/** The live Central clock for the situation block, e.g. "Saturday, December 12, 2026 at 3:17 PM CST". */
export function centralNow(d: Date): string {
  return d.toLocaleString("en-US", { timeZone: "America/Chicago", weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
}


export async function runAssistant(user: CurrentUser, history: ChatTurn[], context: AssistantContext, emit: (e: AssistantEvent) => void, debugModel?: string | null): Promise<void> {
  const question = history[history.length - 1]?.text ?? "";
  const model = routeModel(question, { mode: process.env.EVVORA_AI_MODE, debugModel });
  const scope: ToolScope = { user, context, sources: new Map(), drafts: [], summaries: [], people: new Set(), ids: new Map(), facts: [], actions: [] };
  const { defs, byName } = toolsFor(user);
  const org = await getOrganization();
  const role = user.abilities.includes("edit_visits") ? "a supervisor or manager who reviews notes" : "a caregiver (direct support professional)";
  const where = await describeContext(scope);
  // Cross-turn memory (Agent 2.0): records an earlier answer found, each re-checked here.
  const known = await seedKnownRefs(scope, context.knownRefs);
  const situation = [
    `The user is ${user.staffName ?? user.email}, ${role}, at ${org.name}. It is now ${centralNow(new Date())} (Central time).`,
    user.abilities.includes("edit_visits") ? null : "Caregivers cannot open past notes through you; help them with the note they have open and with what they need to know about the people they support.",
    where,
    known,
  ].filter(Boolean).join("\n");

  // Only text crosses turns: earlier answers come back as plain assistant text, so nothing the
  // client sends can pose as a tool result. The page context goes in the top-level `system` array
  // after the cached instructions: a `role: "system"` entry inside `messages` is refused by any
  // model that lacks mid-conversation system messages, including a refusal fallback.
  const messages = toMessages(history);
  if (!messages.length) {
    emit({ type: "error", message: "Ask a question to get started." });
    emit({ type: "done" });
    return;
  }

  const sent = new Set<string>();
  const flushSources = () => {
    const fresh = [...scope.sources.values()].filter((s) => !sent.has(s.ref));
    if (!fresh.length) return;
    fresh.forEach((s) => sent.add(s.ref));
    emit({ type: "sources", sources: fresh });
  };
  const used = new Set<string>();
  const ai = await getAnthropicClient();
  let wroteText = false;
  let answeredBy = "";
  // Server-side refusal fallbacks are a beta. If the API refuses the request because of them, the
  // question is retried once without them rather than failing.
  let useFallback = model.fallback && supportsServerFallback();

  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const open = (fallback: boolean) => {
        const stream = ai.beta.messages.stream({
          model: providerModelId(model.id),
          max_tokens: 16000,
          // Thinking is omitted: the fast models run at low effort, Opus and Fable at medium
          // (`effortFor` in models.ts).
          output_config: { effort: model.effort },
          system: [
            { type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } },
            { type: "text", text: situation },
          ],
          tools: defs,
          messages,
          // A refusal is re-run on a fallback model where the API offers one (Haiku has none).
          ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
        });
        let first = true;
        stream.on("text", (delta) => {
          if (first && wroteText) emit({ type: "text", delta: "\n\n" });
          first = false;
          wroteText = true;
          emit({ type: "text", delta });
        });
        return stream.finalMessage();
      };
      let message: Anthropic.Beta.BetaMessage;
      try {
        message = await open(useFallback);
      } catch (e) {
        // A 400 arrives before any text streams, so retrying cannot repeat output.
        if (!(useFallback && e instanceof Anthropic.BadRequestError)) throw e;
        logApiError("assistant: retrying without fallbacks", e);
        useFallback = false;
        message = await open(false);
      }
      if (message.model) answeredBy = firstPartyModelId(message.model);

      if (message.stop_reason === "refusal") {
        emit({ type: "error", message: "The assistant declined this request. Try rephrasing it, or write this part by hand." });
        break;
      }
      const calls = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (message.stop_reason === "pause_turn") { messages.push({ role: "assistant", content: message.content }); continue; }
      if (!calls.length) {
        if (message.stop_reason === "max_tokens") emit({ type: "error", message: "The answer was cut off. Ask for a shorter version or one part at a time." });
        break;
      }
      if (message.stop_reason === "max_tokens") { emit({ type: "error", message: "The request was too large to finish. Try a shorter date range." }); break; }

      messages.push({ role: "assistant", content: message.content });
      const results = await Promise.all(calls.map(async (call) => {
        const t = byName.get(call.name);
        if (!t) return { type: "tool_result" as const, tool_use_id: call.id, is_error: true, content: "Unknown tool." };
        const pendingStatus = (() => { try { return t.status(t.schema.parse(call.input ?? {})); } catch { return null; } })();
        if (pendingStatus) emit({ type: "status", label: pendingStatus, chip: t.chip });
        used.add(call.name);
        const r = await runTool(scope, t, call.input);
        return { type: "tool_result" as const, tool_use_id: call.id, is_error: !r.ok, content: r.content };
      }));
      flushSources();
      for (const d of scope.drafts.splice(0)) emit({ type: "draft", draft: d });
      for (const x of scope.summaries.splice(0)) emit({ type: "summary", summary: x });
      for (const a of (scope.actions ?? []).splice(0)) emit({ type: "action", action: a });
      messages.push({ role: "user", content: results });
      if (step === MAX_STEPS - 1) emit({ type: "error", message: "That took too many lookups. Narrow the question (one client, a shorter date range) and ask again." });
    }
  } catch (e) {
    logApiError("assistant failed", e);
    emit({ type: "error", message: assistantError(e) });
  } finally {
    flushSources();
    if (used.size) {
      // Reads are logged the way a reveal is: who asked, which lookups ran, whose records they touched.
      const db = await getDb();
      await audited(db, { userId: user.id }).event("reveal", null, "ai_assistant", { model: answeredBy || model.id, route: model.route, tools: [...used], people: [...scope.people], context: { personId: context.personId ?? null, staffId: context.staffId ?? null, visitId: context.visitId ?? null } }).catch(() => undefined);
    }
    emit({ type: "done" });
  }
}

/**
 * The conversation as the Messages API accepts it: user and assistant turns only, no empty text,
 * starting with a user turn, never two turns of the same role in a row (merged), ending on the
 * user's question.
 */
function toMessages(history: ChatTurn[]): Anthropic.Beta.BetaMessageParam[] {
  const out: { role: "user" | "assistant"; content: string }[] = [];
  for (const t of history.slice(-20)) {
    if (t.role !== "user" && t.role !== "assistant") continue;
    const text = (t.text ?? "").slice(0, 20000).trim();
    if (!text) continue;
    if (!out.length && t.role !== "user") continue;
    const last = out[out.length - 1];
    if (last && last.role === t.role) last.content = `${last.content}\n\n${text}`;
    else out.push({ role: t.role, content: text });
  }
  while (out.length && out[out.length - 1].role !== "user") out.pop();
  return out;
}

/**
 * Logs why the API refused a request: HTTP status, Anthropic's error type, its message and the
 * request id. Never the prompt, the history or anything a lookup returned.
 */
function logApiError(label: string, e: unknown): void {
  if (e instanceof Anthropic.APIError) {
    const body = e.error as { error?: { type?: unknown; message?: unknown } } | undefined;
    const type = typeof body?.error?.type === "string" ? body.error.type : e.name;
    const message = typeof body?.error?.message === "string" ? body.error.message : e.message;
    console.error(label, { status: e.status ?? null, type, message: String(message).slice(0, 500), requestId: e.requestID ?? null });
    return;
  }
  console.error(label, e instanceof Error ? e.name : "error");
}

/** Errors in EVVora AI's own words: no vendor names or environment variable names on the canvas. */
function assistantError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError || (e instanceof Anthropic.BadRequestError && /workspace/i.test(e.message))) {
    return "Vora is not connected right now. An administrator should check the AI key in the app's settings.";
  }
  if (e instanceof Anthropic.APIError) return explainAiError(e);
  return "Vora could not answer. Try again.";
}
