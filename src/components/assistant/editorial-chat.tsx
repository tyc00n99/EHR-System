"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, ChevronDown, Copy, Loader2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { saveDraftToDocuments, saveSummaryToHistory } from "@/app/(app)/assistant/actions";
import { REF_PATTERN, type AssistantContext, type AssistantDraft, type AssistantSource, type AssistantSummary, type SummaryTone } from "@/lib/ai/assistant/types";
import { RichText } from "./assistant-chat";
import { Composer, type DirectoryEntry, type Workflow } from "./composer";
import { EvvoraAiMark } from "./evvora-ai-mark";
import { useAssistant, type Turn } from "./use-assistant";

/**
 * EVVora AI on the home canvas (Dec 10, 2026, Tycoon's "Option 1 editorial" design). No chat
 * bubbles and no boxes: each question is set as a serif headline, the answer sits on the canvas
 * under the EVVora AI mark, operational answers lay out as figures and grouped findings with an
 * action link per row, and long writing (progress reviews, appeals, incident summaries) is an
 * editable text summary right on the page. Copy summary and Save summary are the only exports:
 * EVVora AI makes no PDF.
 */

export const SERIF = "font-[Charter,'Bitstream_Charter','Iowan_Old_Style',Georgia,serif]";

const TONE_DOT: Record<SummaryTone, string> = { danger: "bg-[#c2410c]", warn: "bg-[#d97706]", info: "bg-[#0284c7]", quiet: "bg-[#9ca3af]" };
const TONE_FIG: Record<SummaryTone, string> = { danger: "text-[#b42318]", warn: "text-[#b54708]", info: "text-[#15803d]", quiet: "text-[#111827]" };
const FIGURE = "font-[family-name:var(--font-plex-mono),ui-monospace,monospace] [font-variant-numeric:tabular-nums]";

interface Asked { id: string; text: string; chips: DirectoryEntry[] }

/** A question as the model sees it: the words, plus who the attached chips are. */
function withChips(text: string, chips: DirectoryEntry[]) {
  if (!chips.length) return text;
  return `${text}\n\nAbout: ${chips.map((c) => `${c.name} (${c.kind === "client" ? "client" : "team member"})`).join(", ")}.`;
}

export function EditorialChat({ first, directory, workflows, canSave }: { first: Asked; directory: readonly DirectoryEntry[]; workflows: Workflow[]; canSave: boolean }) {
  const [context, setContext] = useState<AssistantContext>(() => scopeOf(first.chips));
  const { turns, sources, busy, ask, stop } = useAssistant({ path: "/" });
  const [asked, setAsked] = useState<Asked[]>([]);
  const started = useRef(false);
  const end = useRef<HTMLDivElement>(null);

  const submit = (q: Asked) => {
    const scope = q.chips.length ? scopeOf(q.chips) : context;
    if (q.chips.length) setContext(scope);
    setAsked((a) => [...a, q]);
    void ask(withChips(q.text, q.chips), scope);
  };

  useEffect(() => {
    // The flag is set inside the timer, not before it: React's development double-run clears the
    // first timer, and a flag set outside it would stop the second run from asking at all.
    if (started.current) return;
    const t = setTimeout(() => {
      if (started.current) return;
      started.current = true;
      submit(first);
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const count = turns.length;
  useEffect(() => { end.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }, [count]);

  const pairs = asked.map((q, i) => ({ q, answer: turns[i * 2 + 1] })).filter((p) => p.answer);
  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-1 flex-col">
      <div className="flex-1 space-y-16 pb-10 pt-4 md:pt-8">
        {pairs.map(({ q, answer }) => <Exchange key={q.id} q={q} turn={answer} sources={sources} canSave={canSave} />)}
        <div ref={end} />
      </div>
      <div className="sticky bottom-[88px] z-20 pb-2 md:bottom-4">
        <Composer dock placeholder="Ask a follow-up or narrow by @client…" directory={directory} workflows={workflows} busy={busy} onStop={stop}
          onSubmit={(text, chips) => submit({ id: crypto.randomUUID(), text, chips })} />
      </div>
    </div>
  );
}

function scopeOf(chips: DirectoryEntry[]): AssistantContext {
  const client = chips.find((c) => c.kind === "client");
  const staff = chips.find((c) => c.kind === "staff");
  return { path: "/", personId: client?.id, staffId: staff?.id };
}

/* ------------------------------------------------------------------------------------------------ */

function Exchange({ q, turn, sources, canSave }: { q: Asked; turn: Turn; sources: Record<string, AssistantSource>; canSave: boolean }) {
  const client = q.chips.find((c) => c.kind === "client");
  const draft = turn.drafts[turn.drafts.length - 1];
  // The text each draft holds now, edits included, so Copy and Save take what is on screen.
  const [bodies, setBodies] = useState<Record<string, string>>({});
  return (
    <article>
      <div role="heading" aria-level={2} className={cx(SERIF, "text-[28px] font-normal leading-[1.2] tracking-[-0.02em] text-[#111827] md:text-[32px]")}>{q.text}</div>
      <div className="mt-3 flex items-center gap-2 text-[13.5px] font-medium text-[#111827]">
        <EvvoraAiMark />EVVora AI
        {q.chips.map((c) => <span key={c.id} className="text-[13px] font-normal text-[#6b7280]">@{c.name}</span>)}
      </div>

      <div className="mt-7 space-y-8">
        {turn.summaries.map((s) => <SummaryView key={s.id} s={s} />)}
        {turn.text && <div className="[&>div]:text-[15.5px] [&>div]:leading-7 [&>div]:text-[#1f2937]"><RichText text={turn.text} sources={sources} /></div>}
        {turn.drafts.map((d) => <DraftView key={d.id} draft={d} body={bodies[d.id] ?? d.body} onChange={(v) => setBodies((b) => ({ ...b, [d.id]: v }))} />)}
        {turn.pending && (
          <div className="flex items-center gap-2.5 text-[14px] text-[#6b7280]">
            <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-[#7dd3fc] opacity-70" /><span className="relative inline-flex size-2 rounded-full bg-[#0284c7]" /></span>
            {turn.status ?? "Reading the record"}…
          </div>
        )}
        {turn.error && <div className="flex items-start gap-2 text-[14px] text-[#b54708]"><TriangleAlert className="mt-0.5 size-4 shrink-0" />{turn.error}</div>}
      </div>

      {!turn.pending && !turn.error && (turn.text || turn.summaries.length > 0 || draft) && (
        <Controls q={q} turn={turn} sources={sources} bodies={bodies} canSave={canSave} personId={draft?.personId ?? client?.id} clientFirst={client?.first} />
      )}
    </article>
  );
}

function SummaryView({ s }: { s: AssistantSummary }) {
  return (
    <div className="space-y-8">
      {s.figures.length > 0 && (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-3 sm:gap-10">
          {s.figures.map((f) => (
            <div key={f.label}>
              <div className={cx(FIGURE, "text-[30px] font-semibold leading-none tracking-[-0.02em]", TONE_FIG[f.tone])}>{f.value}</div>
              <div className="mt-2 text-[13.5px] text-[#6b7280]">{f.label}</div>
            </div>
          ))}
        </div>
      )}
      {s.groups.map((g) => (
        <section key={g.kicker}>
          <div className="mb-3 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[#6b7280]">{g.kicker}</div>
          <ul className="space-y-4">
            {g.items.map((it, i) => (
              <li key={i} className="flex gap-3">
                <span className={cx("mt-[9px] size-[7px] shrink-0 rounded-full", TONE_DOT[it.tone])} />
                <p className="min-w-0 flex-1 text-[15px] leading-7 text-[#1f2937]"><span className="font-semibold text-[#111827]">{it.lead}</span> — <Figures text={it.text} /></p>
                {it.action && <Link href={it.action.href} className="mt-[3px] shrink-0 whitespace-nowrap text-[14px] font-medium text-[#0284c7] hover:text-[#0369a1] hover:underline">{it.action.label} →</Link>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Money and codes inline in tabular figures, the way the approved design sets them. */
function Figures({ text }: { text: string }) {
  const parts = text.split(/(\$[\d,]+(?:\.\d{2})?|\b\d{5,}\b)/g);
  return <>{parts.map((p, i) => (i % 2 ? <span key={i} className={cx(FIGURE, "text-[14px]")}>{p}</span> : p))}</>;
}

function DraftView({ draft, body, onChange }: { draft: AssistantDraft; body: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = ref.current; if (el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; } }, [body]);
  return (
    <div>
      <div className="mb-3 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[#6b7280]">{draft.title}</div>
      <textarea ref={ref} value={body} onChange={(e) => onChange(e.target.value)} aria-label={`${draft.title}, editable`} spellCheck
        className="own-focus block w-full resize-none overflow-hidden rounded-[12px] bg-transparent px-0 text-[15.5px] leading-7 text-[#1f2937] outline-none transition-colors focus:bg-white/70 focus:px-3 focus:py-2" />
      {draft.missing.length > 0 && (
        <div className="mt-5">
          <div className="mb-2 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[#b54708]">Still needed from you</div>
          <ul className="space-y-1.5">{draft.missing.map((m) => <li key={m} className="flex gap-3 text-[14.5px] text-[#1f2937]"><span className="mt-[9px] size-[7px] shrink-0 rounded-full bg-[#d97706]" />{m}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

/** Plain text for the clipboard and for History. Refs become the names of the records they cite. */
export function summaryText(title: string, turn: Turn, sources: Record<string, AssistantSource>, bodies: Record<string, string> = {}): string {
  const out: string[] = [title, ""];
  for (const s of turn.summaries) {
    if (s.figures.length) { out.push(...s.figures.map((f) => `${f.value}  ${f.label}`), ""); }
    for (const g of s.groups) {
      out.push(g.kicker);
      out.push(...g.items.map((it) => `- ${it.lead}: ${it.text}`));
      out.push("");
    }
  }
  if (turn.text.trim()) out.push(turn.text.replace(REF_PATTERN, (_, r: string) => (sources[r] ? `(${sources[r].label})` : "")).replace(/\*\*/g, "").replace(/[ \t]+\n/g, "\n").trim(), "");
  for (const d of turn.drafts) out.push(d.title, "", bodies[d.id] ?? d.body, "");
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function kindOf(turn: Turn): "briefing" | "progress_review" | "incident_report" | "appeal" | "answer" {
  const d = turn.drafts[0];
  if (d?.kind === "progress_summary" || d?.kind === "progress_review") return "progress_review";
  if (d?.kind === "incident_report") return "incident_report";
  if (d && /appeal/i.test(d.title)) return "appeal";
  return turn.summaries.length ? "briefing" : "answer";
}

function Controls({ q, turn, sources, bodies, canSave, personId, clientFirst }: { q: Asked; turn: Turn; sources: Record<string, AssistantSource>; bodies: Record<string, string>; canSave: boolean; personId?: string; clientFirst?: string }) {
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState<null | "history" | "chart">(null);
  const primary = turn.summaries.map((s) => s.primary).find(Boolean);
  const draft = turn.drafts[0];
  const chartable = Boolean(draft && personId && canSave);

  const copy = () => navigator.clipboard.writeText(summaryText(q.text, turn, sources, bodies)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); }, () => toast.error("Could not copy."));
  const toHistory = async () => {
    const r = await saveSummaryToHistory({ title: q.text.slice(0, 300), kind: kindOf(turn), body: summaryText(q.text, turn, sources, bodies), personId });
    if (r.ok) { setSaved("history"); toast.success(r.message); } else toast.error(r.message);
  };
  const toChart = async () => {
    if (!draft || !personId) return;
    const kind = draft.kind === "progress_review" ? "progress_summary" : draft.kind;
    const r = await saveDraftToDocuments({ personId, kind, title: draft.title.slice(0, 160), body: bodies[draft.id] ?? draft.body, reviewed: true });
    if (r.ok) { setSaved("chart"); toast.success(r.message); } else toast.error(r.message);
  };

  const quiet = "inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-3.5 text-[13.5px] font-medium text-[#111827] shadow-[0_1px_2px_rgba(17,24,39,0.06)] hover:bg-[#fafaf8]";
  return (
    <div className="mt-8 flex flex-wrap items-center gap-2">
      <button type="button" onClick={copy} className={quiet} aria-live="polite">{copied ? <><Check className="size-3.5 text-[#0284c7]" />Copied</> : <><Copy className="size-3.5 text-[#6b7280]" />Copy summary</>}</button>
      {chartable ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<button type="button" className={quiet} />}>
            {saved ? <><Check className="size-3.5 text-[#0284c7]" />{saved === "chart" ? "Saved to chart" : "Saved"}</> : <>Save summary<ChevronDown className="size-3.5 text-[#6b7280]" /></>}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72">
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={toHistory}>Save to History</DropdownMenuItem>
              <DropdownMenuItem onClick={toChart}>I reviewed it. Save to {clientFirst ? `${clientFirst}'s` : "the"} chart</DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <button type="button" onClick={toHistory} disabled={saved !== null} className={quiet}>{saved ? <><Check className="size-3.5 text-[#0284c7]" />Saved</> : "Save summary"}</button>
      )}
      <span className="flex-1" />
      {primary && <Link href={primary.href} className="inline-flex h-8 items-center rounded-full bg-[#111827] px-4 text-[13.5px] font-medium text-white hover:bg-black">{primary.label} →</Link>}
      {turn.pending && <Loader2 className="size-4 animate-spin text-[#9ca3af]" />}
    </div>
  );
}
