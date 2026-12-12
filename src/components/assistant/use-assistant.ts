"use client";

import { useEffect, useRef, useState } from "react";
import type { AssistantActionProposal, AssistantContext, AssistantDraft, AssistantEvent, AssistantSource, AssistantSummary, NoteDraftFacts } from "@/lib/ai/assistant/types";

/**
 * The EVVora AI conversation state (Dec 10, 2026), shared by the home workspace and the helper in
 * the service record. Streams /assistant/chat. Nothing is kept in browser storage: a conversation
 * can hold PHI, so it lives in memory and is gone when the page is closed. Only text crosses turns.
 */

export interface Turn {
  id: string;
  role: "user" | "assistant";
  text: string;
  status?: string;
  /** Every lookup this answer ran, in order, for the "Checked …" line. */
  trace?: string[];
  /** Short names of the record kinds read ("Schedule", "Waystar 835"), for the trace chips. */
  chips?: string[];
  drafts: AssistantDraft[];
  /** Action cards awaiting the person's approval (Agent 2.0). */
  actions?: AssistantActionProposal[];
  summaries: AssistantSummary[];
  error?: string;
  pending?: boolean;
  startedAt?: number;
}

export function useAssistant(baseContext: AssistantContext, facts?: () => NoteDraftFacts) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [sources, setSources] = useState<Record<string, AssistantSource>>({});
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const patch = (id: string, f: (t: Turn) => Turn) => setTurns((cur) => cur.map((t) => (t.id === id ? f(t) : t)));

  async function ask(question: string, extra?: Partial<AssistantContext>) {
    const q = question.trim();
    if (!q || busy) return;
    const userTurn: Turn = { id: crypto.randomUUID(), role: "user", text: q, drafts: [], summaries: [] };
    const answer: Turn = { id: crypto.randomUUID(), role: "assistant", text: "", drafts: [], summaries: [], pending: true, status: "Reading the record", startedAt: Date.now() };
    const history = [...turns, userTurn].filter((t) => t.text.trim()).map((t) => ({ role: t.role, text: t.text }));
    setTurns((cur) => [...cur, userTurn, answer]);
    setBusy(true);
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      const res = await fetch("/assistant/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ turns: history, context: { ...baseContext, ...extra, noteDraft: facts?.(), knownRefs: knownRefs(sources) } }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const msg = await res.json().then((j: { message?: string }) => j.message).catch(() => null);
        patch(answer.id, (t) => ({ ...t, pending: false, status: undefined, error: msg ?? "EVVora AI could not answer. Try again." }));
        return;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const e = JSON.parse(line) as AssistantEvent;
          if (e.type === "text") patch(answer.id, (t) => ({ ...t, text: t.text + e.delta, status: undefined }));
          else if (e.type === "status") patch(answer.id, (t) => ({
            ...t, status: e.label,
            trace: (t.trace ?? []).includes(e.label) ? t.trace : [...(t.trace ?? []), e.label],
            chips: !e.chip || (t.chips ?? []).includes(e.chip) ? t.chips : [...(t.chips ?? []), e.chip],
          }));
          else if (e.type === "action") patch(answer.id, (t) => ({ ...t, actions: [...(t.actions ?? []), e.action] }));
          else if (e.type === "sources") setSources((cur) => ({ ...cur, ...Object.fromEntries(e.sources.map((s) => [s.ref, s])) }));
          else if (e.type === "draft") patch(answer.id, (t) => ({ ...t, drafts: [...t.drafts, e.draft] }));
          else if (e.type === "summary") patch(answer.id, (t) => ({ ...t, summaries: [...t.summaries, e.summary] }));
          else if (e.type === "error") patch(answer.id, (t) => ({ ...t, error: e.message }));
        }
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) patch(answer.id, (t) => ({ ...t, error: "The connection dropped. Try again." }));
    } finally {
      patch(answer.id, (t) => ({ ...t, pending: false, status: undefined }));
      setBusy(false);
      abort.current = null;
    }
  }

  return { turns, sources, busy, ask, stop: () => abort.current?.abort() };
}

/**
 * Clients and team members earlier answers found, as "client:<uuid>" refs. The server re-checks
 * each one against the person's permissions before the model hears of it; newest last, at most 20.
 */
function knownRefs(sources: Record<string, AssistantSource>): string[] {
  return Object.values(sources)
    .filter((s): s is AssistantSource & { id: string } => (s.kind === "client" || s.kind === "staff") && Boolean(s.id))
    .map((s) => `${s.kind}:${s.id}`)
    .slice(-20);
}
