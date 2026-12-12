"use client";

import { useEffect, useLayoutEffect, useRef, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarDays, Check, ChevronLeft, ChevronRight, FileUp, Plus, X } from "lucide-react";
import { Crumbs } from "@/components/page-top-bar";
import { Month } from "@/components/filter-pill";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cx } from "@/components/kit";
import { MIGRATION_SOURCES, sourceLabel, type MigrationSource } from "@/lib/migration/roster";
import { CHECKS, checksFor, checksLeft, isReady, summarize, type CheckKey, type MigrationClient } from "@/lib/migration/readiness";
import { extractAgreement, saveReviewedAgreement } from "../actions";
import { AgreementDialog } from "../[id]/authorizations-panel";
import { AgreementReview } from "../[id]/agreements/new/agreement-review";
import {
  activateReady, attachSupportPlan, attestAllOrientations, importExport, matchAgreementPdf,
  setMigrationSettings, textSigningCodes, type AgreementMatch, type MigrateResult,
} from "./actions";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const longDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const name = (c: MigrationClient) => `${c.firstName} ${c.lastName}`;
const isExport = (f: File) => /\.(csv|tsv|txt|xlsx|xls)$/i.test(f.name);
const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);

// Successes and failures are toasts; the rows an export could not use stay on the page, where they
// can be read while fixing the file (a pile of toasts would cover the toolbar).
function report(r: MigrateResult) {
  if (r.ok) toast.success(r.message ?? "Done.");
  else toast.error(r.message ?? "That did not work.");
}

type Review = { personId: string; file: File; preread?: AgreementMatch; letterKey?: string };
type Letter = AgreementMatch & { key: string; file: File };

export function Playbook({ agencyName, source: initialSource, cutover: initialCutover, today, clients, aiReady, texting }: {
  agencyName: string; source: MigrationSource; cutover: string | null; today: string;
  clients: MigrationClient[]; aiReady: boolean; texting: boolean;
}) {
  const router = useRouter();
  const [source, setSource] = useState(initialSource);
  const [cutover, setCutover] = useState(initialCutover);
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const [drawer, setDrawer] = useState(false);
  const [letters, setLetters] = useState<Letter[]>([]);
  const [review, setReview] = useState<Review | null>(null);
  const [manual, setManual] = useState<MigrationClient | null>(null);
  const [notes, setNotes] = useState<string[]>([]);

  const s = summarize(clients);
  const src = sourceLabel(source);
  const startOn = cutover && cutover > today ? cutover : today;

  // One busy flag for the whole page: two bulk actions at once would race the same rows.
  const run = (key: string, work: () => Promise<MigrateResult | void>) => {
    if (busy) return;
    setBusy(key);
    startTransition(async () => {
      try { const r = await work(); if (r) { report(r); if (r.problems?.length) setNotes(r.problems); } }
      catch { toast.error("Something went wrong. Nothing was half saved; try again."); }
      finally { setBusy(null); router.refresh(); }
    });
  };

  const saveSettings = (nextSource: MigrationSource, nextCutover: string | null) => {
    setSource(nextSource); setCutover(nextCutover);
    void setMigrationSettings(nextSource, nextCutover).then((r) => { if (!r.ok) report(r); });
  };

  const dropFiles = (files: File[]) => {
    const exports = files.filter(isExport);
    const pdfs = files.filter(isPdf);
    const other = files.filter((f) => !isExport(f) && !isPdf(f));
    for (const f of other) toast.error(`${f.name} is not an export or a PDF.`);
    if (!exports.length && !pdfs.length) return;
    run("import", async () => {
      const problems: string[] = [];
      for (const f of exports) {
        const fd = new FormData(); fd.set("file", f); fd.set("source", source);
        const r = await importExport(fd);
        report(r);
        problems.push(...(r.problems ?? []));
      }
      setNotes(problems);
      if (exports.length) router.refresh();
      for (const f of pdfs) {
        const fd = new FormData(); fd.set("document", f);
        const m = await matchAgreementPdf(fd);
        setLetters((prev) => [...prev, { ...m, key: `${f.name}-${f.size}-${prev.length}`, fileName: f.name, file: f }]);
      }
      if (pdfs.length) toast.success(`${plural(pdfs.length, "letter")} read. Review each one before it is saved.`);
    });
  };

  return (
    <div className="mig -mx-4 -mt-5 flex min-h-full flex-col md:-mx-8 md:-mt-6">
      <div className="mig-toolbar sticky top-0 z-20 flex min-h-[54px] flex-wrap items-center gap-3 px-4 py-2 md:px-8">
        <div className="min-w-0 flex-1 text-[13.5px]"><Crumbs items={[{ label: "Clients", href: "/clients" }, { label: "Agency Migration" }]} /></div>
        <SourceSwitch value={source} onChange={(v) => saveSettings(v, cutover)} />
        <CutoverPill value={cutover} today={today} onChange={(v) => saveSettings(source, v)} />
      </div>

      <div className="mx-auto w-full max-w-[912px] px-4 pb-28 pt-10 md:px-6">
        <header className="flex flex-wrap items-end justify-between gap-6">
          <div className="min-w-0">
            <h1 className="font-display !text-[2rem] font-medium !leading-[1.12] !tracking-[-0.024em] text-[#1A1816]">Switch {agencyName} to EVVora</h1>
            <p className="mt-2 text-[14.5px] text-[#68625A]">Bring clients, authorizations and caregivers over from {src}. Each client goes live the moment their record is complete.</p>
          </div>
          <div className="w-[184px] shrink-0" aria-label={`${s.pct}% ready`}>
            <div className="flex items-baseline justify-between">
              <span className="text-[22px] font-semibold tabular-nums text-[#1A1816]">{s.pct}%</span>
              <span className="text-[12.5px] tabular-nums text-[#68625A]">{s.ready} of {s.total} ready</span>
            </div>
            <div className="mig-track mt-2"><div className="mig-fill" style={{ width: `${s.pct}%` }} /></div>
          </div>
        </header>

        <ol className="mt-9 border-t border-[rgba(35,31,29,0.10)]">
          <Milestone
            n={1} done={s.total > 0}
            title="Import exports & DHS service agreements"
            body={<>Drop the client export from {src}, or a stack of DHS service agreement letters. Clients are matched by their 8-digit PMI, remaining unit balances carry over, and everyone new arrives in intake.</>}
            action={<FilePick multiple accept=".csv,.tsv,.txt,.xlsx,.pdf" disabled={!!busy} onFiles={dropFiles} className="mig-ghost"><Plus size={14} />Add files</FilePick>}
          >
            <DropZone busy={busy === "import"} onFiles={dropFiles} source={src} aiReady={aiReady} />
            {s.total > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                <span className="mig-chip"><span className="tabular-nums">{s.total}</span> clients</span>
                <span className="mig-chip"><span className="tabular-nums">{clients.reduce((n, c) => n + c.activeAgreements, 0)}</span> active authorizations</span>
                <span className="mig-chip"><span className="tabular-nums">{clients.reduce((n, c) => n + c.pendingShifts, 0)}</span> weekly visits staged</span>
              </div>
            )}
            {notes.length > 0 && (
              <div className="mig-hint mt-3 px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[13px] font-medium text-[#1A1816]">{plural(notes.length, "row")} to look at</p>
                  <button type="button" aria-label="Dismiss" className="mig-close size-6" onClick={() => setNotes([])}><X size={12} /></button>
                </div>
                <ul className="mt-1.5 space-y-1 text-[13px] text-[#68625A]">
                  {notes.slice(0, 12).map((n) => <li key={n} className="flex gap-2"><span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-warn" />{n}</li>)}
                  {notes.length > 12 && <li>And {notes.length - 12} more.</li>}
                </ul>
              </div>
            )}
            {letters.length > 0 && (
              <ul className="mig-hint mt-3 divide-y divide-[rgba(35,31,29,0.08)] px-3">
                {letters.map((l) => (
                  <li key={l.key} className="flex flex-wrap items-center gap-3 py-2.5 text-[13px]">
                    <FileUp size={15} className="shrink-0 text-[#68625A]" />
                    <span className="min-w-0 flex-1 truncate">{l.fileName}</span>
                    {l.personId ? (
                      <>
                        <span className="text-[#68625A]">{l.personName}, PMI <span className="mig-pmi">{l.client?.pmi}</span></span>
                        <button type="button" className="mig-ghost" onClick={() => setReview({ personId: l.personId!, file: l.file, preread: l, letterKey: l.key })}>Review letter</button>
                      </>
                    ) : (
                      <span className="mig-tag warn">{l.message?.replace(`${l.fileName}: `, "") ?? "Not matched"}</span>
                    )}
                    <button type="button" aria-label="Dismiss" className="mig-close size-6" onClick={() => setLetters((p) => p.filter((x) => x.key !== l.key))}><X size={12} /></button>
                  </li>
                ))}
              </ul>
            )}
          </Milestone>

          <Milestone
            n={2} done={s.total > 0 && s.pendingOrientations.length === 0}
            title="Confirm staff client orientations"
            body={<>Caregivers already working with a client finished that orientation in {src}. Attesting records today&apos;s date for each pairing, under your name in the audit log.</>}
            action={<button type="button" className="mig-primary" disabled={!!busy || !s.pendingOrientations.length} onClick={() => run("attest", () => attestAllOrientations())}>Attest all {s.pendingOrientations.length} from {src}</button>}
          >
            <Chips items={s.pendingOrientations.map((o) => `${o.staffName} with ${o.client}`)} empty="Every caregiver is oriented to their clients." />
          </Milestone>

          <Milestone
            n={3} done={s.total > 0 && s.missingCodes.length === 0}
            title="Collect family visit signing codes"
            body={texting
              ? <>Each client gets a private 6-digit code to sign their visits. Clients with a mobile number and text consent get it by text; the rest have it read out from their record.</>
              : <>Each client gets a private 6-digit code to sign their visits. Texting is not set up, so codes are read out from each client&apos;s record.</>}
            action={<button type="button" className="mig-primary" disabled={!!busy || !s.missingCodes.length} onClick={() => run("codes", () => textSigningCodes())}>{texting ? "Text" : "Set"} all {s.missingCodes.length} signing codes</button>}
          >
            <Chips items={s.missingCodes.map(name)} empty="Every client has a signing code." />
          </Milestone>

          <Milestone
            n={4} done={s.total > 0 && s.toActivate.length === 0 && s.needsAction.length === 0}
            title="Stage recurring weekly shifts & activate"
            body={<>Ready clients move from intake to active and their weekly visits go on the schedule for four weeks from {longDate(startOn)}. Anyone still missing something stays in intake, where nothing is scheduled or billed.</>}
            action={
              <div className="flex flex-wrap items-center gap-2">
                {s.needsAction.length > 0 && <button type="button" className="mig-ghost" onClick={() => setDrawer(true)}>Inspect {s.needsAction.length} Intake<ChevronRight size={14} /></button>}
                <button type="button" className="mig-primary" disabled={!!busy || !s.toActivate.length} onClick={() => run("activate", () => activateReady())}>Activate {s.toActivate.length} Ready {s.toActivate.length === 1 ? "Client" : "Clients"}</button>
              </div>
            }
          >
            <div className="flex flex-wrap gap-1.5">
              <span className="mig-tag ok">{s.toActivate.length} ready to activate</span>
              {s.needsAction.length > 0 && <span className="mig-tag warn">{s.needsAction.length} still in intake</span>}
              {s.shiftsToStage > 0 && <span className="mig-tag ok">{plural(s.shiftsToStage, "weekly visit")} to stage</span>}
            </div>
          </Milestone>
        </ol>

        {s.needsAction.length > 0 && (
          <div className="mig-hint mt-8 flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <p className="text-[13.5px] text-[#68625A]"><span className="font-medium text-[#1A1816]">{plural(s.needsAction.length, "client")}</span> need something before they can go live. Work through them one at a time.</p>
            <button type="button" className="mig-ghost" onClick={() => setDrawer(true)}>Open Triage Drawer</button>
          </div>
        )}
      </div>

      <TriageDrawer
        open={drawer}
        nested={Boolean(review || manual)}
        onClose={() => setDrawer(false)}
        clients={clients}
        busy={busy}
        aiReady={aiReady}
        texting={texting}
        run={run}
        onDropAgreement={(c, file) => setReview({ personId: c.id, file })}
        onAddManually={(c) => setManual(c)}
      />

      {review && (
        <AgreementReview
          file={review.file}
          preread={review.preread}
          extract={extractAgreement.bind(null, review.personId)}
          save={saveReviewedAgreement.bind(null, review.personId)}
          onClose={() => setReview(null)}
          onSkip={() => { const c = clients.find((x) => x.id === review.personId); setReview(null); if (c) setManual(c); }}
          onSaved={(message) => {
            if (review.letterKey) setLetters((p) => p.filter((x) => x.key !== review.letterKey));
            setReview(null); toast.success(message ?? "Authorization saved."); router.refresh();
          }}
        />
      )}
      {manual && (
        <AgreementDialog
          personId={manual.id} defaultCounty={manual.county} aiReady={aiReady}
          onClose={() => setManual(null)}
          onSaved={() => { setManual(null); toast.success("Authorization saved."); router.refresh(); }}
        />
      )}
    </div>
  );
}

function SourceSwitch({ value, onChange }: { value: MigrationSource; onChange: (v: MigrationSource) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  // The thumb is moved by writing its style, never through state, so it glides without a re-render.
  useLayoutEffect(() => {
    const btn = wrap.current?.querySelector<HTMLElement>(`[data-key="${value}"]`);
    if (!btn || !thumb.current) return;
    thumb.current.style.width = `${btn.offsetWidth}px`;
    thumb.current.style.transform = `translateX(${btn.offsetLeft}px)`;
  }, [value]);
  return (
    <div ref={wrap} role="tablist" aria-label="Moving from" className="mig-seg">
      <span ref={thumb} className="mig-seg-thumb" aria-hidden />
      {MIGRATION_SOURCES.map((s) => (
        <button key={s.key} data-key={s.key} type="button" role="tab" aria-selected={value === s.key} className="mig-seg-btn" onClick={() => onChange(s.key)}>{s.label}</button>
      ))}
    </div>
  );
}

function CutoverPill({ value, today, onChange }: { value: string | null; today: string; onChange: (v: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [ym, setYm] = useState((value ?? today).slice(0, 7));
  const shift = (d: number) => { const [y, m] = ym.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + d, 1)); setYm(t.toISOString().slice(0, 7)); };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<button type="button" className="mig-pill-date" />}>
        <CalendarDays size={14} className="text-[#68625A]" />
        <span className="text-[#68625A]">Cutover</span>
        <span>{value ? longDate(value) : "Not set"}</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[280px] gap-0 rounded-[16px] border-0 bg-white p-4 shadow-[0_28px_64px_-12px_rgba(35,31,29,0.18),0_0_0_1px_rgba(35,31,29,0.06)] ring-0">
        <Month ym={ym} from={value ?? ""} to={value ?? ""} today={today} onPrev={() => shift(-1)} onNext={() => shift(1)} onPick={(iso) => { onChange(iso); setOpen(false); }} hideOutside />
        <p className="mt-3 text-[12.5px] text-[#68625A]">The first day visits are recorded in EVVora. Activated clients&apos; weekly visits start from here.</p>
        {value && <button type="button" className="mt-2 text-[12.5px] font-medium text-[#1A1816] underline-offset-2 hover:underline" onClick={() => { onChange(null); setOpen(false); }}>Clear date</button>}
      </PopoverContent>
    </Popover>
  );
}

function Milestone({ n, done, title, body, action, children }: { n: number; done: boolean; title: string; body: ReactNode; action: ReactNode; children?: ReactNode }) {
  return (
    <li className="grid grid-cols-[44px_1fr] gap-x-3 border-b border-[rgba(35,31,29,0.10)] py-[1.3rem] md:grid-cols-[44px_1fr_auto]">
      <span className={cx("mig-num", done && "is-done")} aria-label={done ? `Step ${n} done` : `Step ${n}`}>{done ? <Check size={15} strokeWidth={2.4} /> : String(n).padStart(2, "0")}</span>
      <div className="min-w-0">
        <div role="heading" aria-level={2} className="text-[15.5px] font-semibold leading-[34px] text-[#1A1816]">{title}</div>
        <p className="mt-0.5 max-w-[560px] text-[13.5px] leading-[1.55] text-[#68625A]">{body}</p>
        {children && <div className="mt-3.5">{children}</div>}
      </div>
      <div className="col-start-2 mt-3 md:col-start-3 md:mt-0 md:pt-0.5">{action}</div>
    </li>
  );
}

function Chips({ items, empty, max = 6 }: { items: string[]; empty: string; max?: number }) {
  if (!items.length) return <p className="flex items-center gap-2 text-[13px] text-[#68625A]"><span className="size-1.5 rounded-full bg-ok" />{empty}</p>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.slice(0, max).map((t) => <span key={t} className="mig-chip">{t}</span>)}
      {items.length > max && <span className="mig-chip text-[#68625A]">+{items.length - max} more</span>}
    </div>
  );
}

function FilePick({ accept, multiple, disabled, onFiles, className, children }: { accept: string; multiple?: boolean; disabled?: boolean; onFiles: (f: File[]) => void; className: string; children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={className} disabled={disabled} onClick={() => input.current?.click()}>{children}</button>
      <input ref={input} type="file" hidden accept={accept} multiple={multiple} onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; if (files.length) onFiles(files); }} />
    </>
  );
}

function DropZone({ busy, onFiles, source, aiReady }: { busy: boolean; onFiles: (f: File[]) => void; source: string; aiReady: boolean }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div
      className={cx("mig-drop flex cursor-pointer flex-col items-center justify-center gap-1 px-6 py-7 text-center", over && "is-over")}
      role="button" tabIndex={0}
      onClick={() => input.current?.click()}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.current?.click(); } }}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); onFiles(Array.from(e.dataTransfer.files)); }}
    >
      <FileUp size={20} className="text-[#68625A]" />
      <p className="text-[13.5px] font-medium text-[#1A1816]">{busy ? "Reading files…" : `Drop ${source} exports or DHS service agreement PDFs`}</p>
      <p className="text-[12.5px] text-[#8C857D]">CSV or Excel exports, any number of PDFs{aiReady ? "" : ". Reading PDFs is off for this site, so add letters per client in the triage drawer"}</p>
      <input ref={input} type="file" hidden multiple accept=".csv,.tsv,.txt,.xlsx,.pdf" onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; if (files.length) onFiles(files); }} />
    </div>
  );
}

const STATUS: Record<CheckKey, (c: MigrationClient, ok: boolean) => string> = {
  agreement: (c, ok) => ok ? plural(c.activeAgreements, "active authorization") + " on file" : "No active authorization. Nothing can be scheduled or billed until one is on file.",
  orientation: (c, ok) => ok ? `Oriented: ${c.assignments.map((a) => a.staffName).join(", ")}` : c.assignments.length ? `Waiting on ${c.assignments.filter((a) => !a.oriented).map((a) => a.staffName).join(", ")}` : "No caregiver is paired with this client yet.",
  code: (c, ok) => ok ? "Code set" : c.canText ? "No code yet. It can be texted to the client." : "No code yet. It will be read out from the record.",
  plan: (_c, ok) => ok ? "Support plan on file" : "No admission or support plan PDF on file.",
};

function TriageDrawer({ open, nested, onClose, clients, busy, aiReady, texting, run, onDropAgreement, onAddManually }: {
  open: boolean; nested: boolean; onClose: () => void; clients: MigrationClient[]; busy: string | null; aiReady: boolean; texting: boolean;
  run: (key: string, work: () => Promise<MigrateResult | void>) => void;
  onDropAgreement: (c: MigrationClient, file: File) => void;
  onAddManually: (c: MigrationClient) => void;
}) {
  const [tab, setTab] = useState<"needs" | "ready">("needs");
  const [activeId, setActiveId] = useState<string | null>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const s = summarize(clients);
  const ready = clients.filter((c) => c.status !== "discharged" && isReady(c));
  const list = tab === "needs" ? s.needsAction : ready;
  const idx = Math.max(0, list.findIndex((c) => c.id === activeId));
  const active = list[idx] ?? null;

  useEffect(() => {
    if (!open) return;
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !nested) { e.preventDefault(); onClose(); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, nested, onClose]);

  const go = (d: number) => { if (!list.length) return; setActiveId(list[(idx + d + list.length) % list.length].id); };
  const resolveAndNext = () => {
    if (!active) return;
    const next = list.length > 1 ? list[(idx + 1) % list.length].id : null;
    const c = active;
    run("resolve", async () => {
      const done: string[] = [];
      if (c.assignments.some((a) => !a.oriented)) { const r = await attestAllOrientations(c.id); if (r.ok) done.push("orientation attested"); }
      if (!c.hasCode) { const r = await textSigningCodes(c.id); if (r.ok) done.push(c.canText ? "code texted" : "code set"); }
      setActiveId(next);
      const left: string[] = [];
      if (!c.activeAgreements) left.push("an authorization");
      if (!c.assignments.length) left.push("a caregiver");
      if (!c.hasPlan) left.push("a support plan");
      if (left.length) return { ok: true, message: `${name(c)}: ${done.length ? `${done.join(", ")}. ` : ""}Still needs ${left.join(" and ")}.` };
      return { ok: true, message: `${name(c)}: ${done.length ? done.join(", ") : "nothing left to fix"}.` };
    });
  };

  return (
    <div className={cx("mig-scrim", open && "is-open")} inert={!open} aria-hidden={!open} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-label="Intake triage" className="mig-panel">
        <header className="mig-panel-head flex min-h-[56px] flex-wrap items-center gap-3 px-5 py-2">
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <div role="heading" aria-level={2} className="text-[15px] font-semibold text-[#1A1816]">Intake Triage</div>
            <span className="text-[13px] tabular-nums text-[#68625A]">{plural(s.needsAction.length, "client")} remaining</span>
            <div className="mig-track hidden w-[120px] sm:block"><div className="mig-fill" style={{ width: `${s.pct}%` }} /></div>
          </div>
          {s.missingCodes.length > 0 && <button type="button" className="mig-ghost" disabled={!!busy} onClick={() => run("codes", () => textSigningCodes())}>{texting ? "Text" : "Set"} missing signing codes</button>}
          <button ref={closeBtn} type="button" aria-label="Close triage" className="mig-close" onClick={onClose}><X size={15} /></button>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[292px_1fr]">
          <aside className="mig-rail flex min-h-0 flex-col max-md:max-h-[34vh]">
            <div className="p-3">
              <div className="mig-seg w-full" role="tablist" aria-label="Queue">
                {([["needs", `Needs action ${s.needsAction.length}`], ["ready", `Ready ${ready.length}`]] as const).map(([k, label]) => (
                  <button key={k} type="button" role="tab" aria-selected={tab === k} className={cx("mig-seg-btn flex-1", tab === k && "bg-white shadow-[0_1px_3px_rgba(35,31,29,0.10)]")} onClick={() => { setTab(k); setActiveId(null); }}>{label}</button>
                ))}
              </div>
            </div>
            <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
              {list.map((c) => {
                const left = checksLeft(c);
                return (
                  <li key={c.id}>
                    <button type="button" className={cx("mig-q", c.id === active?.id && "is-active")} onClick={() => setActiveId(c.id)}>
                      <span className="min-w-0">
                        <span className="block truncate text-[13.5px] font-medium text-[#1A1816]">{name(c)}</span>
                        <span className="mig-pmi block text-[12px] text-[#8C857D]">{c.pmi}</span>
                      </span>
                      {left ? <span className="mig-tag warn">{left} left</span> : <span className="mig-tag ok">Ready</span>}
                    </button>
                  </li>
                );
              })}
              {!list.length && <li className="px-3 py-6 text-[13px] text-[#68625A]">{tab === "needs" ? "Nobody is waiting. Every client is ready." : "No client is ready yet."}</li>}
            </ul>
          </aside>

          <div className="flex min-h-0 flex-col bg-white">
            {active ? (
              <>
                <div className="min-h-0 flex-1 overflow-y-auto px-6 py-7 md:px-9">
                  <p className="text-[12.5px] font-medium text-[#8C857D]">{active.status === "intake" ? "In intake" : "Active"}{active.importSource ? `, from ${sourceLabel(active.importSource)}` : ""}</p>
                  <div role="heading" aria-level={3} className="font-display mt-1 text-[1.75rem] font-medium leading-tight tracking-[-0.02em] text-[#1A1816]">{name(active)}</div>
                  <p className="mt-1.5 text-[13px] text-[#68625A]">PMI <span className="mig-pmi text-[#1A1816]">{active.pmi}</span>{active.waiver ? ` | ${active.waiver}` : ""}{active.county ? ` | ${active.county} County` : ""}{active.city ? ` | ${active.city}` : ""}</p>

                  <ul className="mt-7 border-t border-[rgba(35,31,29,0.10)]">
                    {CHECKS.map(({ key, label }) => {
                      const ok = checksFor(active)[key];
                      return (
                        <li key={key} className="flex flex-wrap items-start gap-3 border-b border-[rgba(35,31,29,0.10)] py-4">
                          <span className={cx("mig-ico", ok ? "ok" : "warn")} aria-hidden>{ok ? <Check size={12} strokeWidth={2.6} /> : "!"}</span>
                          <div className="min-w-0 flex-1">
                            <p className="text-[14px] font-medium text-[#1A1816]">{label}</p>
                            <p className="mt-0.5 text-[13px] text-[#68625A]">{STATUS[key](active, ok)}</p>
                          </div>
                          {!ok && (
                            <div className="flex flex-wrap gap-2">
                              {key === "agreement" && (
                                <>
                                  {aiReady && <FilePick accept=".pdf,application/pdf" disabled={!!busy} className="mig-ghost" onFiles={([f]) => onDropAgreement(active, f)}>Drop SA PDF</FilePick>}
                                  <button type="button" className="mig-ghost" onClick={() => onAddManually(active)}>Add manually</button>
                                </>
                              )}
                              {key === "orientation" && (active.assignments.length
                                ? <button type="button" className="mig-ghost" disabled={!!busy} onClick={() => run("attest", () => attestAllOrientations(active.id))}>Attest orientation</button>
                                : <Link href={`/clients/${active.id}?tab=overview`} className="mig-ghost">Assign caregiver</Link>)}
                              {key === "code" && <button type="button" className="mig-ghost" disabled={!!busy} onClick={() => run("code", () => textSigningCodes(active.id))}>{active.canText ? "Text signing code" : "Set signing code"}</button>}
                              {key === "plan" && <FilePick accept=".pdf,application/pdf" disabled={!!busy} className="mig-ghost" onFiles={([f]) => run("plan", () => { const fd = new FormData(); fd.set("file", f); return attachSupportPlan(active.id, fd); })}>Attach PDF</FilePick>}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {active.pendingShifts > 0 && <p className="mt-5 text-[13px] text-[#68625A]">{plural(active.pendingShifts, "weekly visit")} from {sourceLabel(active.importSource)} will go on the schedule when this client is activated.</p>}
                </div>
                <footer className="mig-foot flex min-h-[60px] flex-wrap items-center gap-2 px-5 py-2.5">
                  <button type="button" className="mig-ghost" onClick={() => go(-1)} disabled={list.length < 2}><ChevronLeft size={14} />Previous</button>
                  <span className="flex-1 text-center text-[12.5px] tabular-nums text-[#68625A]">Client {idx + 1} of {list.length}</span>
                  <button type="button" className="mig-ghost" onClick={() => go(1)} disabled={list.length < 2}>Skip</button>
                  {tab === "needs" && <button type="button" className="mig-primary" disabled={!!busy} onClick={resolveAndNext}>Resolve & next client<ChevronRight size={14} /></button>}
                </footer>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center p-10 text-[13.5px] text-[#68625A]">Choose a client on the left.</div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
