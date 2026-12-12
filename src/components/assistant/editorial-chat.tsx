"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowDown, Bookmark, Check, ChevronRight, Copy, RotateCcw, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { saveDraftToDocuments, saveSummaryToHistory } from "@/app/(app)/assistant/actions";
import { REF_PATTERN, type AssistantContext, type AssistantDraft, type AssistantSource, type AssistantSummary, type SummaryTone } from "@/lib/ai/assistant/types";
import { RichText } from "./assistant-chat";
import { Composer, type DirectoryEntry, type Workflow } from "./composer";
import { ActionCard } from "./action-card";
import { LoonaMark, useLoonaNod } from "./loona-mark";
import { useAssistant, type Turn } from "./use-assistant";

/**
 * EVVora AI on the home canvas (Dec 10, 2026, Tycoon's "Option 1 editorial" design). No chat
 * bubbles and no boxes: each question is set as a serif headline, the answer sits on the canvas
 * under the EVVora AI mark, operational answers lay out as figures and grouped findings with an
 * action link per row, and long writing (progress reviews, appeals, incident summaries) is an
 * editable text summary right on the page. Copy summary and Save summary are the only exports:
 * EVVora AI makes no PDF.
 */

export const SERIF = "font-display [font-optical-sizing:auto] font-medium tracking-[-0.02em]";

const TONE_DOT: Record<SummaryTone, string> = { danger: "bg-[#A62B2B]", warn: "bg-[#9A5B13]", info: "bg-[#B85A3F]", quiet: "bg-[#8C857D]" };
const TONE_FIG: Record<SummaryTone, string> = { danger: "text-[#b42318]", warn: "text-[#b54708]", info: "text-[#2F6B4F]", quiet: "text-[#1A1816]" };
const FIGURE = "[font-variant-numeric:tabular-nums]";
const IDENT = "font-[family-name:var(--font-plex-mono),ui-monospace,monospace]";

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
  const scroller = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const measure = () => {
    const el = scroller.current;
    if (el) setAway(el.scrollHeight - el.scrollTop - el.clientHeight > 28);
  };
  const toBottom = () => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  useEffect(() => { end.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }, [count]);
  // A streaming answer grows without a scroll event, so the ↓ button also listens for size.
  useEffect(() => {
    const el = scroller.current;
    const inner = el?.firstElementChild;
    if (!el || !inner) return;
    const ro = new ResizeObserver(measure);
    ro.observe(inner);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pairs = asked.map((q, i) => ({ q, answer: turns[i * 2 + 1] })).filter((p) => p.answer);
  // A viewport-locked column (Dec 12, 2026): the answers scroll in their own pane, which ends
  // above the composer, so no text can ever sit under or below it. The dock is solid white with a
  // short feather on top; `main:has([data-ai-chat])` in globals.css drops the shell's bottom padding.
  return (
    <div data-ai-chat className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">
      <div ref={scroller} onScroll={measure} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-10">
        <div className="mx-auto w-full max-w-[720px] space-y-14 pt-4 md:pt-6">
          {pairs.map(({ q, answer }) => <Exchange key={q.id} q={q} turn={answer} sources={sources} canSave={canSave} busy={busy} onRetry={() => submit({ ...q, id: crypto.randomUUID() })} />)}
          <div ref={end} />
        </div>
      </div>
      <div className="relative shrink-0 bg-white">
        <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-11 h-11 bg-gradient-to-t from-white via-white/85 to-transparent" />
        <button type="button" onClick={toBottom} aria-label="Scroll to the latest message" tabIndex={away ? 0 : -1} aria-hidden={!away}
          className={cx("absolute -top-11 left-1/2 z-10 flex size-8 -translate-x-1/2 items-center justify-center rounded-full border border-[#E7E5E1] bg-white text-[#68625A] shadow-[0_1px_2px_rgba(17,24,39,0.06),0_6px_16px_-6px_rgba(17,24,39,0.18)] transition-[opacity,transform] duration-200 [transition-timing-function:var(--ease-out)] hover:text-[#1A1816] active:scale-95",
            away ? "opacity-100" : "pointer-events-none translate-y-1 opacity-0")}>
          <ArrowDown className="size-4" strokeWidth={1.75} />
        </button>
        <div className="mx-auto w-full max-w-[720px] pb-5 pt-1 md:pb-6">
          <Composer variant="pill" dock placeholder="Reply to EVVora AI…" directory={directory} workflows={workflows} busy={busy} onStop={stop}
            onSubmit={(text, chips) => submit({ id: crypto.randomUUID(), text, chips })} />
        </div>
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

function Exchange({ q, turn, sources, canSave, busy, onRetry }: { q: Asked; turn: Turn; sources: Record<string, AssistantSource>; canSave: boolean; busy: boolean; onRetry: () => void }) {
  const client = q.chips.find((c) => c.kind === "client");
  const draft = turn.drafts[turn.drafts.length - 1];
  // The text each draft holds now, edits included, so Copy and Save take what is on screen.
  const [bodies, setBodies] = useState<Record<string, string>>({});
  // The answer's byline Loona nods once whenever something in this answer is approved or saved.
  const [approved, nod] = useLoonaNod();
  return (
    <article>
      <div className="flex justify-end">
        <div role="heading" aria-level={2} className="max-w-[85%] rounded-[22px] bg-[#F5F5F4] px-4 py-2 text-[14.5px] leading-6 text-[#1A1816]">
          {q.text}
          {q.chips.map((c) => <span key={c.id} className="ml-1.5 text-[13px] text-[#8F3F29]">@{c.name}</span>)}
        </div>
      </div>

      <Trace turn={turn} approved={approved} />

      <div className="mt-4 space-y-7">
        {turn.text && <div className="[&>div]:text-[17.5px] [&>div]:leading-[1.6] [&>div]:text-[#1A1816]" style={{ fontFamily: "var(--font-display)", fontOpticalSizing: "auto" }}><RichText text={turn.text} sources={sources} /></div>}
        {turn.summaries.map((s) => <SummaryView key={s.id} s={s} />)}
        {(turn.actions ?? []).map((a) => <ActionCard key={a.id} action={a} onApproved={nod} />)}
        {turn.drafts.map((d) => <DraftView key={d.id} draft={d} body={bodies[d.id] ?? d.body} onChange={(v) => setBodies((b) => ({ ...b, [d.id]: v }))} />)}
        {turn.error && <div className="flex items-start gap-2 text-[14px] text-[#b54708]"><TriangleAlert className="mt-0.5 size-4 shrink-0" />{turn.error}</div>}
      </div>

      {!turn.pending && (turn.text || turn.summaries.length > 0 || draft || turn.error || (turn.actions?.length ?? 0) > 0) && (
        <Controls q={q} turn={turn} sources={sources} bodies={bodies} canSave={canSave} busy={busy} onRetry={onRetry} onSaved={nod} personId={draft?.personId ?? client?.id} clientFirst={client?.first} />
      )}
    </article>
  );
}

/**
 * The byline of an answer. While it runs it is a pill whose Loona glides ("thinking"); this is the
 * only moving mark on screen. Once done it is Loona beside the trace chips (Agent 2.0): "Checked N
 * records" and one quiet pill per kind of record read, which opens the step list. The mark stays
 * mounted across that change, so it settles from wherever it is mid-glide instead of jumping back,
 * and it nods ("approved") when something in this answer is approved or saved.
 */
function Trace({ turn, approved }: { turn: Turn; approved: boolean }) {
  const [open, setOpen] = useState(false);
  const steps = (turn.trace ?? []).map(plainStep);
  const chips = turn.chips ?? [];
  const running = !!turn.pending;
  const line = steps.length === 1 ? steps[0] : `${steps.slice(0, -1).join(", ")} and ${steps[steps.length - 1]}`;
  const label = running
    ? (steps.length ? `Checking ${line}` : `${turn.status ?? "Reading the record"}…`)
    : (steps.length ? `Checked ${line}` : "EVVora AI");
  const markState = running ? "thinking" : approved ? "approved" : "idle";
  const chip = "inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-full border border-[#E7E5E1] bg-white px-2.5 text-[12.5px] text-[#46413C]";
  return (
    <div className="mt-4">
      <div className={cx("flex max-w-full items-center gap-2 text-[13.5px] text-[#68625A] transition-[padding,background-color,box-shadow] duration-200 ease-[var(--ease-out)]",
        running ? "w-fit rounded-full bg-white py-1 pl-1.5 pr-3.5 shadow-[0_0_0_1px_rgba(24,22,21,0.08),0_1px_2px_rgba(24,22,21,0.04)]" : "py-0 pl-0 pr-0")}>
        <LoonaMark size={running ? 30 : 28} state={markState} />
        {!running && chips.length > 0 ? (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className={cx(chip, "font-medium text-[#1A1816] transition-colors hover:bg-[#F6F6F7]")}>
              <Check className="size-3.5 text-[#68625A]" />Checked {chips.length} record{chips.length === 1 ? "" : "s"}
            </button>
            {chips.map((c) => <span key={c} className={chip}>{c}</span>)}
          </div>
        ) : steps.length ? (
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-w-0 items-center gap-2 text-left hover:text-[#1A1816]">
            <span className={cx("truncate", running && "font-medium text-[#1A1816]")}>{label}</span>
            <ChevronRight className={cx("size-3.5 shrink-0 transition-transform duration-150", open && "rotate-90")} />
          </button>
        ) : (
          <span className={cx("truncate", running ? "font-medium text-[#1A1816]" : "font-medium text-[#46413C]")} aria-live="polite">{label}</span>
        )}
      </div>
      {open && <ul className="mt-2 space-y-1 border-l-2 border-[#F0EEEA] pl-4 text-[13px] text-[#68625A]">{(turn.trace ?? []).map((t) => <li key={t}>{t}</li>)}</ul>}
    </div>
  );
}

function plainStep(label: string) {
  return label.replace(/^(Reading|Checking for|Checking)\s+/i, "").replace(/^the client's chart$/i, "the chart");
}

function SummaryView({ s }: { s: AssistantSummary }) {
  return (
    <div className="space-y-7">
      {s.figures.length > 0 && (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-3 sm:gap-8">
          {s.figures.map((f) => (
            <div key={f.label}>
              <div className={cx(FIGURE, "text-[26px] font-semibold leading-none tracking-[-0.02em]", TONE_FIG[f.tone])}>{f.value}</div>
              <div className="mt-2 text-[13px] text-[#68625A]">{f.label}</div>
            </div>
          ))}
        </div>
      )}
      {s.groups.map((g) => (
        <section key={g.kicker}>
          <div className="mb-1 text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[#68625A]">{g.kicker}</div>
          <ul>
            {g.items.map((it, i) => {
              const { amount, rest } = splitAmount(it.text);
              return (
                <li key={i} className="flex items-baseline gap-3 border-b border-[#F0EEEA] py-3 last:border-b-0">
                  <span className={cx("relative top-[-1px] size-1.5 shrink-0 self-center rounded-full", TONE_DOT[it.tone])} />
                  <p className="min-w-0 flex-1 text-[14.5px] leading-6 text-[#1A1816]"><span className="font-semibold">{it.lead}</span> <span className="text-[#46413C]"><Figures text={rest} /></span></p>
                  {amount && <span className="shrink-0 text-[14px] font-medium text-[#1A1816] [font-variant-numeric:tabular-nums]">{amount}</span>}
                  {it.action && <Link href={it.action.href} className="shrink-0 whitespace-nowrap text-[13.5px] font-medium text-[#8F3F29] underline decoration-[#8F3F29]/35 underline-offset-[3px] hover:decoration-[#8F3F29]">{it.action.label}</Link>}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** The row's dollar figure moves to its own right-aligned column; the sentence keeps the rest. */
function splitAmount(text: string): { amount: string | null; rest: string } {
  const m = /\$[\d,]+(?:\.\d{2})?/.exec(text);
  if (!m) return { amount: null, rest: text };
  const rest = (text.slice(0, m.index) + text.slice(m.index + m[0].length)).replace(/\s*\(\s*\)/g, "").replace(/\s+([,.;])/g, "$1").replace(/\s{2,}/g, " ").trim();
  return { amount: m[0], rest };
}

/** Codes (HCPCS, CARC/RARC, PMI) in IBM Plex Mono; money and percents in Geist figures, never mono. */
function Figures({ text }: { text: string }) {
  const parts = text.split(/(\b(?:CO|PR|OA|PI|CR)-\d{1,3}\b|\b[A-Z]\d{4}(?:\s+[A-Z][A-Z0-9])*\b|\b[MN]\d{1,3}\b|\b\d{8}\b|\$[\d,]+(?:\.\d{2})?|\b\d+(?:\.\d+)?%)/g);
  return <>{parts.map((p, i) => {
    if (i % 2 === 0 || !p) return p;
    if (/^\$|%$/.test(p)) return <span key={i} className="[font-variant-numeric:tabular-nums]">{p}</span>;
    return <span key={i} className={cx(IDENT, "text-[13px]")}>{p}</span>;
  })}</>;
}

function DraftView({ draft, body, onChange }: { draft: AssistantDraft; body: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = ref.current; if (el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; } }, [body]);
  return (
    <div>
      <div className="mb-3 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[#68625A]">{draft.title}</div>
      <textarea ref={ref} value={body} onChange={(e) => onChange(e.target.value)} aria-label={`${draft.title}, editable`} spellCheck
        className="own-focus block w-full resize-none overflow-hidden rounded-[12px] bg-transparent px-0 text-[15.5px] leading-7 text-[#1A1816] outline-none transition-colors focus:bg-white/70 focus:px-3 focus:py-2" />
      {draft.missing.length > 0 && (
        <div className="mt-5">
          <div className="mb-2 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[#b54708]">Still needed from you</div>
          <ul className="space-y-1.5">{draft.missing.map((m) => <li key={m} className="flex gap-3 text-[14.5px] text-[#1A1816]"><span className="mt-[9px] size-[7px] shrink-0 rounded-full bg-[#9A5B13]" />{m}</li>)}</ul>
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

function Controls({ q, turn, sources, bodies, canSave, busy, onRetry, onSaved, personId, clientFirst }: { q: Asked; turn: Turn; sources: Record<string, AssistantSource>; bodies: Record<string, string>; canSave: boolean; busy: boolean; onRetry: () => void; onSaved: () => void; personId?: string; clientFirst?: string }) {
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState<null | "history" | "chart">(null);
  const primary = turn.summaries.map((s) => s.primary).find(Boolean);
  const draft = turn.drafts[0];
  const chartable = Boolean(draft && personId && canSave);
  const answered = Boolean(turn.text || turn.summaries.length || draft);

  const copy = () => navigator.clipboard.writeText(summaryText(q.text, turn, sources, bodies)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); }, () => toast.error("Could not copy."));
  const toHistory = async () => {
    const r = await saveSummaryToHistory({ title: q.text.slice(0, 300), kind: kindOf(turn), body: summaryText(q.text, turn, sources, bodies), personId });
    if (r.ok) { setSaved("history"); onSaved(); toast.success(r.message); } else toast.error(r.message);
  };
  const toChart = async () => {
    if (!draft || !personId) return;
    const kind = draft.kind === "progress_review" ? "progress_summary" : draft.kind;
    const r = await saveDraftToDocuments({ personId, kind, title: draft.title.slice(0, 160), body: bodies[draft.id] ?? draft.body, reviewed: true });
    if (r.ok) { setSaved("chart"); onSaved(); toast.success(r.message); } else toast.error(r.message);
  };

  const icon = "flex size-8 items-center justify-center rounded-full text-[#8C857D] transition-colors hover:bg-[#F6F6F7] hover:text-[#1A1816] disabled:opacity-40";
  return (
    <div className="mt-5 flex flex-wrap items-center gap-1">
      {answered && <button type="button" onClick={copy} aria-label="Copy summary" title={copied ? "Copied" : "Copy"} className={icon} aria-live="polite">{copied ? <Check className="size-4 text-[#8F3F29]" /> : <Copy className="size-4" />}</button>}
      <button type="button" onClick={onRetry} disabled={busy} aria-label="Retry" title="Retry" className={icon}><RotateCcw className="size-4" /></button>
      {answered && (chartable ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<button type="button" aria-label="Save summary" title="Save" className={icon} />}>
            {saved ? <Check className="size-4 text-[#8F3F29]" /> : <Bookmark className="size-4" />}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72">
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={toHistory}>Save to History</DropdownMenuItem>
              <DropdownMenuItem onClick={toChart}>I reviewed it. Save to {clientFirst ? `${clientFirst}'s` : "the"} chart</DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <button type="button" onClick={toHistory} disabled={saved !== null} aria-label="Save summary to History" title={saved ? "Saved" : "Save to History"} className={icon}>{saved ? <Check className="size-4 text-[#8F3F29]" /> : <Bookmark className="size-4" />}</button>
      ))}
      <span className="flex-1" />
      {primary && <Link href={primary.href} className="inline-flex h-8 items-center rounded-full bg-[#231F1D] px-4 text-[13.5px] font-medium text-white hover:bg-[#352F2C]">{primary.label}</Link>}
    </div>
  );
}
