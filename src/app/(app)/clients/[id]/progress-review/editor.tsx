"use client";

import { ChevronDown, ChevronLeft, Plus, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { DateInput } from "@/components/date-input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { ProgressReviewData } from "@/db/progress-review-queries";
import {
  EMPTY_DRAFT, RECOMMENDATIONS, deltaText, kindLabel, longDay, recommendationLabel, shortDay, spanText, tallyText,
  type CoordinationRoles, type ProgressReviewDraft, type Recommendation, type ReviewKind,
} from "@/lib/progress-review";
import { finalizeProgressReview, saveProgressReview } from "./actions";

/**
 * The progress review workspace (Dec 9, 2026, Tycoon's "final-3" mockup). One white page: the
 * period's four figures on a #F6F6F7 strip, outcome cards with their tallies and an editable
 * summary, one Clinical & Coordination Notes card (never split into DC and DM: one person often
 * holds both roles), and the period's shift excerpts on the right, each insertable as a quote into
 * whichever editor was last in focus.
 */

const SOFT = "bg-[#F6F6F7]";
const INK = "#1A1816";
const LABEL = "text-[12px] font-medium uppercase tracking-[0.08em] text-muted-foreground";

interface Props {
  personId: string;
  clientName: string;
  kind: ReviewKind;
  start: string;
  end: string;
  data: ProgressReviewData;
  saved: { id: string; status: "draft" | "final"; finalizedAt: string | null; draft: ProgressReviewDraft } | null;
  author: { name: string; roles: CoordinationRoles };
  managers: { id: string; name: string }[];
  history: { id: string; kind: ReviewKind; start: string; end: string; status: "draft" | "final" }[];
}

function initialDraft(data: ProgressReviewData, saved: Props["saved"]): ProgressReviewDraft {
  const base = saved?.draft ?? EMPTY_DRAFT;
  const outcomes = { ...base.outcomes };
  for (const o of data.outcomes) if (!outcomes[o.goalId]) outcomes[o.goalId] = { summary: o.autoSummary, recommendation: "continue" };
  return { ...base, outcomes };
}

function rolesLine(r: CoordinationRoles) {
  if (r.dc && r.dm) return "Designated Coordinator & Designated Manager";
  if (r.dc) return "Designated Coordinator";
  if (r.dm) return "Designated Manager";
  return null;
}

async function download(href: string) {
  const res = await fetch(href);
  if (!res.ok) throw new Error(String(res.status));
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "Progress review.pdf";
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}

export function ProgressReviewEditor({ personId, clientName, kind, start, end, data, saved, author, managers, history }: Props) {
  const router = useRouter();
  const [draft, setDraft] = useState<ProgressReviewDraft>(() => initialDraft(data, saved));
  const [dirty, setDirty] = useState(false);
  const [pending, start_] = useTransition();
  const [winStart, setWinStart] = useState(start);
  const [winEnd, setWinEnd] = useState(end);
  // Where "+ Insert quote" lands: the editor last in focus, and the caret it left there.
  const target = useRef<{ key: string; pos: number | null }>({ key: "clinical", pos: null });
  const both = author.roles.dc && author.roles.dm;
  const roleText = rolesLine(author.roles);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const edit = (fn: (d: ProgressReviewDraft) => ProgressReviewDraft) => { setDraft(fn); setDirty(true); };
  const setOutcome = (goalId: string, patch: Partial<{ summary: string; recommendation: Recommendation }>) =>
    edit((d) => ({ ...d, outcomes: { ...d.outcomes, [goalId]: { ...(d.outcomes[goalId] ?? { summary: "", recommendation: "continue" }), ...patch } } }));

  const remember = (key: string) => (e: { currentTarget: HTMLTextAreaElement }) => { target.current = { key, pos: e.currentTarget.selectionStart }; };
  const bind = (key: string) => ({
    onFocus: remember(key), onSelect: remember(key), onKeyUp: remember(key), onClick: remember(key),
  });

  const outcomeIndex = useMemo(() => new Map(data.outcomes.map((o, i) => [o.goalId, i + 1])), [data.outcomes]);

  function insertQuote(q: { date: string; staff: string; quote: string }) {
    const line = `${shortDay(q.date)}, ${q.staff}: "${q.quote}"`;
    const { key, pos } = target.current;
    const current = key === "clinical" ? draft.clinicalNote : draft.outcomes[key]?.summary ?? "";
    const at = pos == null ? current.length : Math.min(pos, current.length);
    const before = current.slice(0, at), after = current.slice(at);
    const pre = before && !/\s$/.test(before) ? " " : "";
    const post = after && !/^\s/.test(after) ? " " : "";
    const next = `${before}${pre}${line}${post}${after}`;
    if (key === "clinical") edit((d) => ({ ...d, clinicalNote: next }));
    else setOutcome(key, { summary: next });
    const caret = (before + pre + line).length;
    target.current = { key, pos: caret };
    requestAnimationFrame(() => { const el = document.getElementById(key === "clinical" ? "clinical-note" : `sum-${key}`) as HTMLTextAreaElement | null; if (el) { el.focus(); el.setSelectionRange(caret, caret); } });
    toast.success(key === "clinical" ? "Quote added to Clinical & Coordination Notes." : `Quote added to Outcome ${outcomeIndex.get(key) ?? ""}.`);
  }

  function save() {
    start_(async () => {
      const r = await saveProgressReview(personId, kind, start, end, draft);
      if (!r.ok) { toast.error(r.message); return; }
      setDirty(false);
      toast.success(r.message);
      router.refresh();
    });
  }

  function finalize() {
    start_(async () => {
      const r = await finalizeProgressReview(personId, kind, start, end, draft);
      if (!r.ok) { toast.error(r.message); return; }
      setDirty(false);
      try { await download(`/clients/${personId}/progress-review.pdf?review=${r.id}`); toast.success("Review finalized. The PDF is downloading."); }
      catch { toast.error("The review is finalized, but the PDF could not be built. Try Download PDF again."); }
      router.refresh();
    });
  }

  const go = (k: ReviewKind, s: string, e: string) => router.push(`/clients/${personId}/progress-review?kind=${k}&start=${s}&end=${e}`);
  const switchKind = (k: ReviewKind) => {
    const months = k === "annual" ? 12 : 6;
    const [y, m, d] = end.split("-").map(Number);
    const t = y * 12 + (m - 1) - months;
    const last = new Date(Date.UTC(Math.floor(t / 12), (t % 12) + 1, 0)).getUTCDate();
    go(k, `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`, end);
  };

  const medPct = data.meds.scheduled ? Math.round((data.meds.given / data.meds.scheduled) * 100) : null;
  const isFinal = saved?.status === "final";
  const medOther = [data.meds.refused && `${data.meds.refused} refused`, data.meds.held && `${data.meds.held} held`, data.meds.missed && `${data.meds.missed} missed`].filter(Boolean).join(", ");
  const medHint = data.meds.scheduled ? [data.meds.since && data.meds.since > start ? `Since ${shortDay(data.meds.since)}, when the MAR began.` : "", medOther].filter(Boolean).join(" ") : "";

  return (
    <div className="mx-auto w-full max-w-[1500px] pb-24">
      {/* Top bar */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-[14px] text-muted-foreground">
            <Link href={`/clients/${personId}`} className="inline-flex items-center gap-0.5 hover:text-text-strong"><ChevronLeft className="size-4" aria-hidden />{clientName}</Link>
            <span aria-hidden>/</span>
            <Link href={`/clients/${personId}?tab=lifeplan`} className="hover:text-text-strong">Programming</Link>
            <span aria-hidden>/</span>
            <span className="text-text">Progress review</span>
          </nav>
          <div role="heading" aria-level={1} className="mt-1.5 text-[26px] leading-8 font-medium tracking-[-0.01em] text-text-strong">{kindLabel(kind)} 245D Progress Review ({spanText(start, end)})</div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-muted-foreground">
            <div role="radiogroup" aria-label="Review period" className={cx("inline-flex rounded-lg p-0.5", SOFT)}>
              {(["semi_annual", "annual"] as const).map((k) => (
                <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => kind !== k && switchKind(k)} className={cx("rounded-md px-2.5 py-1 text-[13px] font-medium", kind === k ? "bg-white text-text-strong shadow-sm" : "text-muted-foreground hover:text-text-strong")}>{kindLabel(k)}</button>
              ))}
            </div>
            <span className="inline-flex items-center gap-1.5">
              <DateInput value={winStart} onChange={(e) => setWinStart(e.target.value)} aria-label="Period start" className="w-[150px]" required />
              <span aria-hidden>to</span>
              <DateInput value={winEnd} onChange={(e) => setWinEnd(e.target.value)} aria-label="Period end" className="w-[150px]" required />
              {(winStart !== start || winEnd !== end) && winStart && winEnd && <button type="button" onClick={() => go(kind, winStart, winEnd)} className="rounded-md px-2 py-1 font-medium text-primary hover:bg-primary-soft">Apply dates</button>}
            </span>
            {history.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger render={<button type="button" className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-tab-hover hover:text-text-strong" />}>
                  Saved reviews ({history.length})<ChevronDown className="size-3.5" aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-auto min-w-72">
                  <DropdownMenuRadioGroup value={saved?.id ?? ""} onValueChange={(v) => router.push(`/clients/${personId}/progress-review?review=${String(v)}`)}>
                    {history.map((h) => (
                      <DropdownMenuRadioItem closeOnClick key={h.id} value={h.id} className="py-1.5 pr-9 pl-2.5 text-[14px]">
                        <span className="whitespace-nowrap">{kindLabel(h.kind)} {spanText(h.start, h.end)}</span>
                        <span className="ml-2 whitespace-nowrap text-muted-foreground">{h.status === "final" ? "Finalized" : "Draft"}</span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {isFinal && saved?.finalizedAt && (
              <span>
                Finalized {longDay(saved.finalizedAt.slice(0, 10))}.{" "}
                <button type="button" className="font-medium text-primary hover:underline" onClick={() => download(`/clients/${personId}/progress-review.pdf?review=${saved.id}`).catch(() => toast.error("The PDF could not be built. Try again."))}>Download PDF</button>
                {" "}Saving again starts a revision.
              </span>
            )}
            {!isFinal && saved && !dirty && <span>Draft saved</span>}
            {dirty && <span className="text-warn">Unsaved changes</span>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          <button type="button" onClick={save} disabled={pending} className="h-10 rounded-lg border border-line bg-white px-4 text-[15px] font-medium text-text-strong hover:bg-tab-hover disabled:opacity-50">Save draft</button>
          <button type="button" onClick={finalize} disabled={pending} style={{ background: INK }} className="h-10 rounded-lg px-4 text-[15px] font-medium text-white hover:opacity-90 disabled:opacity-50">{pending ? "Working…" : "Finalize & export PDF"}</button>
        </div>
      </div>

      {/* Summary strip */}
      <dl className={cx("mt-5 grid gap-x-6 gap-y-4 rounded-xl border border-line px-5 py-4 sm:grid-cols-2 xl:grid-cols-4", SOFT)}>
        <Stat label="Visits aggregated" value={`${data.visits} completed visit${data.visits === 1 ? "" : "s"}`} />
        <Stat label="Hours & SA pace" value={`${data.hours.toFixed(1)} hrs ${data.pacePct != null ? `(${data.pacePct}% of authorized)` : "(no authorization in period)"}`} hint={data.unitsAuthorized != null ? `${data.unitsDelivered.toLocaleString()} of ${data.unitsAuthorized.toLocaleString()} units for this window` : undefined} />
        <Stat label="Medication adherence" value={medPct != null ? `${data.meds.given} / ${data.meds.scheduled} given (${medPct}%)` : "No scheduled medications"} hint={medHint || undefined} />
        <Stat label="Incidents in period" value={`${data.incidents.count} reported incident${data.incidents.count === 1 ? "" : "s"}`} />
      </dl>

      <div className="mt-5 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,520px)]">
        <div className="space-y-4">
          {data.outcomes.length === 0 && (
            <div className="rounded-xl border border-line bg-white px-5 py-6 text-[14px] text-muted-foreground">
              No outcomes on the support plan for this period. Add them on <Link href={`/clients/${personId}?tab=lifeplan`} className="font-medium text-primary hover:underline">Programming</Link> and they will compile here.
            </div>
          )}
          {data.outcomes.map((o, i) => {
            const d = draft.outcomes[o.goalId] ?? { summary: o.autoSummary, recommendation: "continue" as Recommendation };
            const delta = deltaText(o.pct, o.priorPct);
            return (
              <section key={o.goalId} className="rounded-xl border border-line bg-white px-5 py-4">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
                  <div className="min-w-0">
                    <div role="heading" aria-level={2} className="text-[17px] leading-6 font-medium text-text-strong">Outcome {i + 1}: {o.title}</div>
                    {o.method && <p className="mt-0.5 text-[14px] text-muted-foreground">Method: {o.method}</p>}
                  </div>
                  <div className="shrink-0 text-right">
                    {o.pct != null ? (
                      <>
                        <div className="text-[15px] font-medium text-ok">{o.pct}% Met{delta ? ` (${delta})` : ""}</div>
                        <div className="mt-1.5 ml-auto h-1.5 w-36 overflow-hidden rounded-full bg-[#ecebe6]" role="img" aria-label={`${o.pct}% met`}>
                          <div className="h-full rounded-full bg-ok" style={{ width: `${o.pct}%` }} />
                        </div>
                      </>
                    ) : (
                      <div className="text-[14px] text-muted-foreground">{o.tally.addressed ? `Worked on in ${o.tally.addressed} visit${o.tally.addressed === 1 ? "" : "s"}` : "No ratings this period"}</div>
                    )}
                  </div>
                </div>
                <label className="sr-only" htmlFor={`sum-${o.goalId}`}>Summary for outcome {i + 1}</label>
                <textarea id={`sum-${o.goalId}`} {...bind(o.goalId)} value={d.summary} onChange={(e) => setOutcome(o.goalId, { summary: e.target.value })} rows={3} className={cx("mt-3 block w-full resize-y rounded-lg border border-transparent px-4 py-3 text-[15px] leading-6 text-text focus:border-line focus:bg-white focus:outline-none own-focus", SOFT)} />
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[14px]">
                  <div className="flex items-center gap-1">
                    <span className="text-text">Recommendation:</span>
                    <DropdownMenu>
                      <DropdownMenuTrigger render={<button type="button" aria-label={`Recommendation for outcome ${i + 1}`} className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-semibold text-text-strong hover:bg-tab-hover" />}>
                        {recommendationLabel(d.recommendation)}<ChevronDown className="size-3.5" aria-hidden />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="w-auto min-w-56">
                        <DropdownMenuRadioGroup value={d.recommendation} onValueChange={(v) => setOutcome(o.goalId, { recommendation: String(v) as Recommendation })}>
                          {RECOMMENDATIONS.map((r) => <DropdownMenuRadioItem closeOnClick key={r.value} value={r.value} className="py-1.5 pr-9 pl-2.5 text-[14px]">{r.label}</DropdownMenuRadioItem>)}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  <span className="text-muted-foreground">{tallyText(o.tally)}</span>
                </div>
              </section>
            );
          })}

          {/* Clinical & Coordination Notes: one card, whoever holds which role. */}
          <section className="rounded-xl border-2 bg-white px-5 py-4" style={{ borderColor: INK }}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div role="heading" aria-level={2} className="text-[17px] leading-6 font-medium text-text-strong">Clinical &amp; Coordination Notes</div>
                <p className="mt-0.5 text-[14px] text-muted-foreground">Author: {author.name}{roleText ? ` — ${roleText}` : ""}</p>
              </div>
              {both ? (
                <span className="shrink-0 rounded-full border border-line px-3 py-1 text-[13px] font-medium text-text-strong">Single signature on PDF</span>
              ) : managers.length > 0 && author.roles.dc ? (
                <DropdownMenu>
                  <DropdownMenuTrigger render={<button type="button" className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line px-3 py-1 text-[13px] font-medium text-text-strong hover:bg-tab-hover" />}>
                    {draft.cosignStaffId ? `Co-sign: ${managers.find((m) => m.id === draft.cosignStaffId)?.name ?? "Designated Manager"}` : "Add DM co-sign"}<ChevronDown className="size-3.5" aria-hidden />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-auto min-w-56">
                    <DropdownMenuRadioGroup value={draft.cosignStaffId ?? ""} onValueChange={(v) => edit((d) => ({ ...d, cosignStaffId: String(v) || null }))}>
                      <DropdownMenuRadioItem closeOnClick value="" className="py-1.5 pr-9 pl-2.5 text-[14px]">No co-sign</DropdownMenuRadioItem>
                      {managers.map((m) => <DropdownMenuRadioItem closeOnClick key={m.id} value={m.id} className="py-1.5 pr-9 pl-2.5 text-[14px]">{m.name}, Designated Manager</DropdownMenuRadioItem>)}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
            <label className="sr-only" htmlFor="clinical-note">Clinical and coordination notes</label>
            <textarea id="clinical-note" {...bind("clinical")} value={draft.clinicalNote} onChange={(e) => edit((d) => ({ ...d, clinicalNote: e.target.value }))} rows={5} placeholder="Clinical thoughts, coordination with the team, family and county, and what you recommend for the next period." className="mt-3 block w-full resize-y rounded-lg border border-line bg-white px-4 py-3 text-[15px] leading-6 text-text placeholder:text-hint focus:border-[#1A1816] focus:outline-none own-focus" />

            {draft.externalNotes.map((n, idx) => (
              <div key={n.id} className={cx("mt-3 rounded-lg px-4 py-3", SOFT)}>
                <div className="flex flex-wrap items-center gap-2">
                  <div role="radiogroup" aria-label="Who wrote this note" className="inline-flex rounded-md bg-white p-0.5">
                    {(["case_manager", "guardian"] as const).map((r) => (
                      <button key={r} type="button" role="radio" aria-checked={n.role === r} onClick={() => edit((d) => ({ ...d, externalNotes: d.externalNotes.map((x, j) => (j === idx ? { ...x, role: r } : x)) }))} className={cx("rounded px-2 py-0.5 text-[13px] font-medium", n.role === r ? "bg-[#1A1816] text-white" : "text-muted-foreground hover:text-text-strong")}>{r === "guardian" ? "Guardian" : "Case Manager"}</button>
                    ))}
                  </div>
                  <input value={n.name} onChange={(e) => edit((d) => ({ ...d, externalNotes: d.externalNotes.map((x, j) => (j === idx ? { ...x, name: e.target.value } : x)) }))} placeholder="Name" aria-label="Name" className="h-8 min-w-0 flex-1 rounded-md border border-line bg-white px-2.5 text-[14px] focus:outline-none" />
                  <DateInput value={n.date} onChange={(e) => edit((d) => ({ ...d, externalNotes: d.externalNotes.map((x, j) => (j === idx ? { ...x, date: e.target.value } : x)) }))} aria-label="Date of check-in" className="w-[150px]" />
                  <button type="button" aria-label="Remove this note" onClick={() => edit((d) => ({ ...d, externalNotes: d.externalNotes.filter((_, j) => j !== idx) }))} className="grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-white hover:text-danger"><X className="size-4" /></button>
                </div>
                <textarea value={n.text} onChange={(e) => edit((d) => ({ ...d, externalNotes: d.externalNotes.map((x, j) => (j === idx ? { ...x, text: e.target.value } : x)) }))} rows={3} aria-label="What they said" placeholder="What they said at the check-in." className="mt-2 block w-full resize-y rounded-md border border-line bg-white px-3 py-2 text-[14px] leading-6 focus:outline-none" />
              </div>
            ))}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-[14px]">
              <div className="flex flex-wrap items-center gap-5">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input type="checkbox" checked={draft.includeClinicalInPdf} onChange={(e) => edit((d) => ({ ...d, includeClinicalInPdf: e.target.checked, internalOnly: e.target.checked ? false : d.internalOnly }))} className="size-4 accent-[#1A1816]" />
                  <span className="text-text">Include in printed Progress Review PDF</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input type="checkbox" checked={draft.internalOnly} onChange={(e) => edit((d) => ({ ...d, internalOnly: e.target.checked, includeClinicalInPdf: e.target.checked ? false : d.includeClinicalInPdf }))} className="size-4 accent-[#1A1816]" />
                  <span className="text-muted-foreground">Internal note only</span>
                </label>
              </div>
              <button type="button" onClick={() => edit((d) => ({ ...d, externalNotes: [...d.externalNotes, { id: Math.random().toString(36).slice(2, 10), role: "case_manager", name: "", date: "", text: "" }] }))} disabled={draft.externalNotes.length >= 12} className="inline-flex items-center gap-1 font-medium text-primary hover:underline disabled:opacity-50">
                <Plus className="size-4" aria-hidden />Add Case Manager / Guardian note
              </button>
            </div>
          </section>
        </div>

        {/* Evidence rail */}
        <aside className={cx("rounded-xl border border-line p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto", SOFT)} aria-label="Shift evidence excerpts">
          <div role="heading" aria-level={2} className={cx(LABEL, "px-1 pb-3 text-text-strong")}>Shift evidence excerpts ({data.notesWithNarrative} notes)</div>
          {data.evidence.length === 0 ? (
            <p className="px-1 pb-2 text-[14px] text-muted-foreground">No written notes in this period yet.</p>
          ) : (
            <ul className="space-y-3">
              {data.evidence.map((q, idx) => (
                <li key={`${q.visitId}-${idx}`} className="rounded-lg border border-line bg-white px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[14px] font-medium text-text-strong">{shortDay(q.date)} — {q.staff}</span>
                    <button type="button" onClick={() => insertQuote(q)} className="inline-flex shrink-0 items-center gap-0.5 text-[14px] font-medium text-primary hover:underline"><Plus className="size-3.5" aria-hidden />Insert quote</button>
                  </div>
                  <p className="mt-1.5 text-[14px] leading-6 text-text">&ldquo;{q.quote}&rdquo;</p>
                  {q.outcome && <p className="mt-1 text-[13px] text-muted-foreground">On: {q.outcome}</p>}
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className={LABEL}>{label}</dt>
      <dd className="mt-1 text-[17px] font-medium text-text-strong">{value}</dd>
      {hint && <dd className="mt-0.5 text-[13px] text-muted-foreground">{hint}</dd>}
    </div>
  );
}
