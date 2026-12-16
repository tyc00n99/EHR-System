"use client";

import { FileText, Upload, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { DateInput } from "@/components/date-input";
import { PdfPages } from "@/components/pdf-pages";
import { PersonAvatar } from "@/components/directory/directory-ui";
import type { CellStatus } from "@/lib/compliance-hub";
import { bucketCounts, inBucket, itemChip, PILLARS, readiness, rowState, type HorizonBucket, type Pillar, type PillarKey, type RowState } from "@/lib/compliance-matrix";
import { fmtDate } from "@/lib/format";
import { logRenewal, requestPdfUpload, undoRenewal } from "./actions";

export interface InspectDoc { id: string; title: string; fileName: string; mime: string; added: string }
export interface InspectItem {
  key: string; label: string; type: string; status: CellStatus; detail: string; due: string | null; days: number | null;
  needsInstructor: boolean; renews: "never" | "annual" | "expiry"; recordedOn: string | null; docs: InspectDoc[];
}
export interface MatrixRow {
  id: string; name: string; fullName: string; title: string; hired: string; verified: string | null;
  fraction: { ok: number; total: number }; pillars: Pillar[]; inspect: Record<string, InspectItem>; uploads: InspectDoc[];
  flags: { id: string; kind: string }[]; dmHref: string | null;
}

const CHECK = (
  <svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M20 6 9 17l-5-5" /></svg>
);

const STATE_WORD: Record<RowState, string> = { overdue: "Overdue", due: "Due soon", ok: "All current" };
const STATE_TONE: Record<RowState, string> = {
  overdue: "bg-[var(--danger-soft)] text-[var(--danger)]",
  due: "bg-[var(--warn-soft)] text-[var(--warn)]",
  ok: "bg-[var(--ok-soft)] text-[var(--ok)]",
};
const ITEM_WORD: Record<CellStatus, string> = { ok: "Verified", due_soon: "Due soon", overdue: "Overdue", missing: "Missing", undocumented: "No PDF", pending: "DHS pending", none: "Not recorded" };
const itemTone = (s: CellStatus) =>
  s === "ok" ? STATE_TONE.ok : s === "due_soon" || s === "pending" ? STATE_TONE.due : s === "none" ? "bg-[#F4F3F1] text-[var(--cp-ink2)]" : STATE_TONE.overdue;

/* ------------------------------------------------------------------ horizon strip */

export function HorizonStrip({ rows, bucket, onBucket }: { rows: MatrixRow[]; bucket: HorizonBucket; onBucket: (b: HorizonBucket) => void }) {
  const r = readiness(rows);
  const c = bucketCounts(rows);
  const buckets: { id: HorizonBucket; label: string; dot: string | null }[] = [
    { id: "all", label: "All", dot: null },
    { id: "overdue", label: "Overdue", dot: c.overdue ? "var(--danger)" : null },
    { id: "next14", label: "Next 14 days", dot: c.next14 ? "var(--warn)" : null },
    { id: "current", label: "All current", dot: "var(--ok)" },
  ];
  return (
    <div className="am-horizon flex flex-wrap items-center justify-between gap-3 py-2.5">
      <div className="flex items-center gap-3">
        <div className="text-[0.8125rem] text-[var(--cp-ink2)]">
          Agency readiness <strong className="ml-1 font-semibold text-[var(--cp-ink)] cp-num">{r.label}</strong>
          <span className="ml-1 text-[12px] text-[var(--cp-hint)] cp-num">({r.ok}/{r.total} verified)</span>
        </div>
        <div className="am-bar max-sm:hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={r.pct} aria-label="Agency readiness">
          <div className="am-bar-fill" style={{ transform: `scaleX(${r.pct / 100})` }} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by when items come due">
        {buckets.map((b) => (
          <button key={b.id} type="button" aria-pressed={bucket === b.id} onClick={() => onBucket(b.id)} className="am-bucket">
            {b.dot && <span aria-hidden className="size-1.5 rounded-full" style={{ background: b.dot }} />}
            <span>{b.label}</span>
            <span className="text-[12px] text-[var(--cp-hint)] cp-num">{c[b.id]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ tooltip (180ms warm-up, 0ms scrub) */

type Tip = { x: number; y: number; title: string; sub: string; open: boolean; instant: boolean };

function useScrubTip() {
  const [tip, setTip] = useState<Tip>({ x: 0, y: 0, title: "", sub: "", open: false, instant: false });
  const warm = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cool = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isOpen = useRef(false);
  useEffect(() => () => { if (warm.current) clearTimeout(warm.current); if (cool.current) clearTimeout(cool.current); }, []);
  const enter = (el: HTMLElement, title: string, sub: string) => {
    if (cool.current) clearTimeout(cool.current);
    const r = el.getBoundingClientRect();
    const show = (instant: boolean) => { isOpen.current = true; setTip({ x: r.left + r.width / 2, y: r.top, title, sub, open: true, instant }); };
    if (isOpen.current) show(true);
    else { if (warm.current) clearTimeout(warm.current); warm.current = setTimeout(() => show(false), 180); }
  };
  const leave = () => {
    if (warm.current) clearTimeout(warm.current);
    cool.current = setTimeout(() => { isOpen.current = false; setTip((t) => ({ ...t, open: false, instant: false })); }, 90);
  };
  const node = (
    <div role="tooltip" className="am-tip rounded-[9px] bg-[#1A1816] px-3 py-2 text-[12px] text-white shadow-[0_8px_24px_rgba(24,22,21,0.22)]"
      data-open={tip.open ? "" : undefined} data-instant={tip.instant ? "" : undefined} style={{ left: tip.x, top: tip.y }}>
      <div className="font-semibold">{tip.title}</div>
      <div className="text-white/75 cp-num">{tip.sub}</div>
    </div>
  );
  return { enter, leave, node };
}

/* ------------------------------------------------------------------ matrix */

function PillarCell({ row, p, audit, onOpen, tip }: { row: MatrixRow; p: Pillar; audit: boolean; onOpen: () => void; tip: ReturnType<typeof useScrubTip> }) {
  const title = `${row.fullName}, ${p.label}`;
  const detail = p.worst ? row.inspect[p.worst.key]?.detail ?? "" : p.state === "none" ? "Not recorded" : "";
  const said = detail && !/[.!?]$/.test(detail.trim()) ? `${detail.trim()}.` : detail;
  const sub = `${p.state === "ok" ? "All verified. " : ""}${said}${p.state === "ok" && audit ? " Click to view the PDF." : " Click to inspect."}`;
  const handlers = {
    onClick: onOpen,
    onPointerEnter: (e: React.PointerEvent<HTMLButtonElement>) => { if (e.pointerType === "mouse") tip.enter(e.currentTarget, title, sub); },
    onPointerLeave: tip.leave,
    onFocus: (e: React.FocusEvent<HTMLButtonElement>) => tip.enter(e.currentTarget, title, sub),
    onBlur: tip.leave,
  };
  const label = p.state === "ok" ? "Verified" : p.state === "none" ? "Not recorded" : p.chip;
  return (
    <button type="button" data-state={p.state} aria-label={`${title}: ${label}`} className="am-pillar" {...handlers}>
      {p.state === "ok" ? CHECK : p.state === "none" ? "None" : p.chip}
    </button>
  );
}

export function StaffMatrix({ rows, audit, canWrite, onOpen, activeId }: { rows: MatrixRow[]; audit: boolean; canWrite: boolean; onOpen: (id: string, pillar: PillarKey | null) => void; activeId: string | null }) {
  const tip = useScrubTip();
  if (!rows.length) return <div className="py-16 text-center text-[0.875rem] text-[var(--cp-hint)]">No staff match this filter.</div>;
  return (
    <div className="overflow-x-auto">
      {tip.node}
      <table className="w-full min-w-[820px] border-collapse text-left">
        <thead>
          <tr className="border-b border-[#F2F1F0] text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--cp-hint)]">
            <th scope="col" className="py-3 pr-4 font-semibold">Team member</th>
            {PILLARS.map((p) => <th key={p.key} scope="col" title={p.hint} className="px-2 py-3 text-center font-semibold">{p.label}</th>)}
            <th scope="col" className="py-3 pl-4 text-right font-semibold">Score</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const st = rowState(r.pillars);
            const focus = r.pillars.find((p) => p.state === "late") ?? r.pillars.find((p) => p.state === "due") ?? null;
            const resolve = !audit && canWrite && st === "overdue";
            return (
              <tr key={r.id} className={cx("am-row border-b border-[#F2F1F0]", activeId === r.id && "bg-[#FAFAF9]")}>
                <td className="py-3.5 pr-4">
                  <button type="button" onClick={() => onOpen(r.id, focus?.key ?? null)} className="flex items-center gap-3 text-left">
                    <PersonAvatar name={r.fullName} toneKey={r.id} size={36} />
                    <span className="min-w-0">
                      <span className="block font-medium text-[var(--cp-ink)] hover:underline">{r.fullName}</span>
                      <span className="mt-0.5 block text-[0.8125rem] text-[var(--cp-ink2)] cp-num">{[r.title, r.hired].filter(Boolean).join(", ")}</span>
                    </span>
                  </button>
                </td>
                {r.pillars.map((p) => (
                  <td key={p.key} className="px-2 py-3.5 text-center">
                    <PillarCell row={r} p={p} audit={audit} tip={tip} onOpen={() => onOpen(r.id, p.key)} />
                  </td>
                ))}
                <td className="py-3.5 pl-4 text-right">
                  <span className="inline-flex items-center justify-end gap-2.5">
                    {r.uploads.length > 0 && !audit && <span className="text-[12px] font-medium text-[#8F3F29]">{r.uploads.length} sent in</span>}
                    <span className={cx("text-[0.8125rem] font-semibold cp-num", st === "overdue" ? "text-[var(--danger)]" : "text-[var(--cp-ink)]")}>{r.fraction.ok}/{r.fraction.total}</span>
                    <button type="button" onClick={() => onOpen(r.id, focus?.key ?? null)} className={cx("am-btn h-7 px-2.5 text-[12px]", resolve ? "am-btn-resolve" : "am-btn-ghost")}>
                      {resolve ? "Resolve" : "Inspect"}
                    </button>
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function filterRows(rows: MatrixRow[], bucket: HorizonBucket, q: string) {
  const needle = q.trim().toLowerCase();
  return rows.filter((r) => inBucket(r, bucket) && (!needle || `${r.fullName} ${r.title}`.toLowerCase().includes(needle)));
}

/* ------------------------------------------------------------------ inspector drawer */

export function Inspector({ row, pillar, open, audit, canWrite, instant, onClose }: {
  row: MatrixRow | null; pillar: PillarKey | null; open: boolean; audit: boolean; canWrite: boolean; instant: boolean; onClose: () => void;
}) {
  const body = useRef<HTMLDivElement>(null);
  // The focused pillar comes into view whenever the drawer opens on it or steps to another person.
  useEffect(() => {
    if (!open || !pillar) return;
    body.current?.querySelector<HTMLElement>(`[data-pillar="${pillar}"]`)?.scrollIntoView({ block: "start" });
  }, [open, pillar, row?.id]);
  const st = row ? rowState(row.pillars) : "ok";
  return (
    <aside className="am-sheet flex flex-col" aria-label="Credential inspector" aria-hidden={!open} inert={!open ? true : undefined}
      data-open={open ? "" : undefined} data-instant={instant ? "" : undefined}>
      {row && (
        <>
          <div className="flex items-center justify-between gap-3 border-b border-[var(--cp-line)] px-5 py-4">
            <div className="flex min-w-0 items-center gap-3">
              <PersonAvatar name={row.fullName} toneKey={row.id} size={36} />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-semibold text-[var(--cp-ink)]">{row.fullName}</span>
                  <span className={cx("rounded-full px-2 py-0.5 text-[12px] font-medium", STATE_TONE[st])}>{STATE_WORD[st]}</span>
                </div>
                <div className="text-[12px] text-[var(--cp-ink2)] cp-num">{row.fraction.ok}/{row.fraction.total} verified{row.verified ? `, last check ${row.verified}` : ""}</div>
              </div>
            </div>
            <button type="button" onClick={onClose} aria-label="Close inspector (Esc)" className="am-btn size-8 rounded-full text-[var(--cp-ink2)] hover:bg-[#F4F3F1] hover:text-[var(--cp-ink)]"><X size={16} aria-hidden /></button>
          </div>
          <div ref={body} className="flex-1 overflow-y-auto px-5 pb-10">
            {PILLARS.map((meta) => {
              const p = row.pillars.find((x) => x.key === meta.key)!;
              return (
                <section key={meta.key} data-pillar={meta.key} style={{ scrollMarginTop: 8 }} aria-label={meta.label} className={cx("border-b border-[#F2F1F0] py-4", pillar === meta.key && "-mx-5 border-y border-[var(--cp-line)] bg-[#FAFAF9] px-5")}>
                  <div className="flex items-center gap-2">
                    <span className="text-[0.875rem] font-semibold text-[var(--cp-ink)]">{meta.label}</span>
                    <span className={cx("rounded-full px-2 py-0.5 text-[12px] font-medium", p.state === "ok" ? STATE_TONE.ok : p.state === "due" ? STATE_TONE.due : p.state === "late" ? STATE_TONE.overdue : "bg-[#F4F3F1] text-[var(--cp-ink2)]")}>
                      {p.state === "ok" ? "Verified" : p.state === "none" ? "Not recorded" : p.chip}
                    </span>
                  </div>
                  <ul className="mt-2 space-y-3">
                    {(p.items.length ? p.items : []).map((i) => {
                      const it = row.inspect[i.key];
                      if (!it) return null;
                      // Audit mode opens the pillar's first verified certificate, not every file in it.
                      const firstDoc = p.items.find((x) => row.inspect[x.key]?.status === "ok" && row.inspect[x.key]?.docs.length)?.key;
                      return <ItemBlock key={`${row.id}-${i.key}`} staffId={row.id} first={row.fullName.split(" ")[0] ?? ""} it={it} uploads={row.uploads}
                        startPreview={audit && pillar === meta.key && i.key === firstDoc} audit={audit} canWrite={canWrite} />;
                    })}
                  </ul>
                </section>
              );
            })}
            {!audit && canWrite && st !== "ok" && <RequestPdf key={row.id} staffId={row.id} first={row.fullName.split(" ")[0] ?? ""} />}
            <div className="mt-5 flex items-center justify-between gap-3 text-[12px] text-[var(--cp-ink2)]">
              <span>Records and files live on the staff record.</span>
              <Link href={`/staff/${row.id}?tab=compliance`} className="am-btn am-btn-ghost h-8 px-3 text-[12px]">Open staff file</Link>
            </div>
          </div>
        </>
      )}
    </aside>
  );
}

function ItemBlock({ staffId, first, it, uploads, startPreview, audit, canWrite }: { staffId: string; first: string; it: InspectItem; uploads: InspectDoc[]; startPreview: boolean; audit: boolean; canWrite: boolean }) {
  const [preview, setPreview] = useState<string | null>(startPreview ? it.docs[0]?.id ?? null : null);
  const [shownFor, setShownFor] = useState(startPreview);
  // Audit mode opens a verified item straight to its certificate.
  if (startPreview !== shownFor) { setShownFor(startPreview); if (startPreview && it.docs[0]) setPreview(it.docs[0].id); }
  const fixable = it.status !== "ok" && !(it.key === "cpr" && it.status === "none") && !(it.key === "medication_admin" && it.status === "none");
  const due = it.due ? `${it.status === "overdue" ? "Was due" : "Due"} ${fmtDate(it.due)}` : null;
  return (
    <li>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[0.8125rem] font-medium text-[var(--cp-ink)]">{it.label}</span>
            <span className={cx("rounded-full px-1.5 py-px text-[11.5px] font-medium cp-num", itemTone(it.status))}>{it.status === "ok" ? "Verified" : itemChip(it) || ITEM_WORD[it.status]}</span>
          </div>
          <p className="mt-0.5 text-[0.8125rem] leading-5 text-[var(--cp-ink2)] cp-num">{it.detail}{due && it.status !== "ok" ? ` ${due}.` : ""}</p>
        </div>
        {it.docs[0] && (
          <button type="button" onClick={() => setPreview((v) => (v ? null : it.docs[0]!.id))} aria-expanded={Boolean(preview)} className="am-btn am-btn-ghost h-7 shrink-0 px-2.5 text-[12px]">
            {preview ? "Hide PDF" : "View PDF"}
          </button>
        )}
      </div>
      {it.docs[0] && (
        <div className="am-expand" data-open={preview ? "" : undefined}>
          <div>{preview && <DocPreview staffId={staffId} doc={it.docs.find((d) => d.id === preview) ?? it.docs[0]} verified={it.status === "ok"} />}</div>
        </div>
      )}
      {!audit && canWrite && fixable && <RenewalForm staffId={staffId} first={first} it={it} uploads={uploads} />}
    </li>
  );
}

function DocPreview({ staffId, doc, verified }: { staffId: string; doc: InspectDoc; verified: boolean }) {
  const href = `/staff/${staffId}/documents/${doc.id}`;
  return (
    <div className="mt-2.5 rounded-[10px] border border-[var(--cp-line)] bg-white text-[12px]">
      <div className="flex items-center justify-between gap-2 border-b border-[#F2F1F0] px-3 py-2">
        <span className="flex min-w-0 items-center gap-1.5 font-medium text-[var(--cp-ink)]"><FileText size={13} aria-hidden className="shrink-0" /><span className="truncate">{doc.fileName}</span></span>
        <span className={cx("shrink-0 font-medium", verified ? "text-[var(--ok)]" : "text-[var(--cp-ink2)]")}>{verified ? "On file, verified" : "On file"}</span>
      </div>
      <div className="h-[260px] overflow-hidden">
        {doc.mime === "application/pdf"
          ? <PdfPages src={href} fit="width" pad={8} gap={8} className="h-full bg-[#F6F6F7]" />
          : doc.mime.startsWith("image/")
          // eslint-disable-next-line @next/next/no-img-element -- auth-gated route, not optimisable
          ? <img src={href} alt={doc.title} className="size-full object-contain bg-[#F6F6F7]" />
          : <p className="p-3 text-[var(--cp-ink2)]">This file type cannot be previewed here.</p>}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-[#F2F1F0] px-3 py-2 text-[var(--cp-ink2)]">
        <span className="cp-num">Added {fmtDate(doc.added)}</span>
        <a href={href} target="_blank" rel="noreferrer" className="font-medium text-[#8F3F29] hover:underline">Open full file</a>
      </div>
    </div>
  );
}

function needsExpiry(it: InspectItem) { return it.renews === "expiry"; }

function RenewalForm({ staffId, first, it, uploads }: { staffId: string; first: string; it: InspectItem; uploads: InspectDoc[] }) {
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const [existing, setExisting] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const dateOnly = it.key.startsWith("first_");
  const sourceOk = it.key === "position_requirements";
  const verb = it.status === "undocumented" ? "Attach & clear" : "Save renewal & clear";

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    const fd = new FormData(e.currentTarget);
    fd.set("type", it.type);
    fd.set("title", it.label);
    if (file) fd.set("file", file); else fd.delete("file");
    if (!file && existing) fd.set("existingDocId", existing);
    const res = await logRenewal(staffId, fd);
    setPending(false);
    if (!res.ok) { setErrors(res.errors); return; }
    setErrors({}); setFile(null); setExisting("");
    toast.success(`Logged ${it.label.toLowerCase()} for ${first}`, {
      action: { label: "Undo", onClick: async () => { const u = await undoRenewal(res.undo); if (u.ok) toast(`Undid ${it.label.toLowerCase()} for ${first}`); else toast.error(u.error ?? "Could not undo."); } },
      duration: 8000,
    });
  }

  return (
    <form onSubmit={submit} className="mt-2.5 space-y-2.5 rounded-[10px] border border-[var(--cp-line)] bg-white p-3" noValidate>
      {errors.form && <p className="text-[12px] text-[var(--danger)]">{errors.form}</p>}
      <Row label={dateOnly ? "Contact date" : it.status === "pending" ? "Results received" : "Completion date"} error={errors.completedOn}>
        <DateInput name="completedOn" required className="w-[150px]" aria-label="Completion date" />
      </Row>
      {needsExpiry(it) && (
        <Row label="Expires" error={errors.expiresOn}><DateInput name="expiresOn" className="w-[150px]" aria-label="Expires" /></Row>
      )}
      {it.needsInstructor && (
        <Row label="Trainer" error={errors.instructor}><input name="instructor" required className="am-input h-9 w-[150px] px-2.5" autoComplete="off" /></Row>
      )}
      {it.key === "annual_training" && (
        <Row label="Hours" error={errors.hours}><input name="hours" inputMode="decimal" className="am-input h-9 w-[150px] px-2.5 cp-num" /></Row>
      )}
      {sourceOk && (
        <Row label="Source" error={errors.note}><input name="note" placeholder="How they meet it" className="am-input h-9 w-[150px] px-2.5" /></Row>
      )}
      {!dateOnly && (
        <div>
          <label
            className="am-drop flex cursor-pointer items-center gap-2 rounded-[8px] border border-dashed border-[var(--cp-line2)] px-3 py-2.5 text-[12px] text-[var(--cp-ink2)]"
            data-over={over ? "" : undefined}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) { setFile(f); setExisting(""); } }}
          >
            <Upload size={14} aria-hidden className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">{file ? <span className="font-medium text-[var(--cp-ink)]">{file.name}</span> : "Certificate PDF: drop it here or choose a file"}</span>
            <input ref={input} type="file" accept="application/pdf,image/*,.doc,.docx" className="sr-only" onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); if (f) setExisting(""); }} />
          </label>
          {errors.file && <p className="mt-1 text-[12px] text-[var(--danger)]">{errors.file}</p>}
          {uploads.length > 0 && !file && (
            <div className="mt-2 text-[12px] text-[var(--cp-ink2)]">
              <span>Or use what {first} sent in:</span>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {uploads.map((u) => (
                  <button key={u.id} type="button" aria-pressed={existing === u.id} onClick={() => setExisting((v) => (v === u.id ? "" : u.id))}
                    className={cx("am-btn h-7 max-w-full px-2 text-[12px]", existing === u.id ? "border border-[var(--ok)] bg-[var(--ok-soft)] text-[var(--ok)]" : "am-btn-ghost")}>
                    <span className="truncate">{u.fileName}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      <button type="submit" disabled={pending} className="am-btn am-btn-ok h-9 w-full text-[0.8125rem] disabled:opacity-60">{pending ? "Saving…" : verb}</button>
    </form>
  );
}

function Row({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-[var(--cp-ink2)]">{label}</span>
        <div className="am-date [color-scheme:light]">{children}</div>
      </div>
      {error && <p className="mt-1 text-right text-[12px] text-[var(--danger)]">{error}</p>}
    </div>
  );
}

function RequestPdf({ staffId, first }: { staffId: string; first: string }) {
  const [state, setState] = useState<"idle" | "sending" | "sms" | "message">("idle");
  const sent = state === "sms" || state === "message";
  return (
    <button type="button" disabled={state === "sending" || sent}
      onClick={async () => {
        setState("sending");
        const res = await requestPdfUpload(staffId);
        if (res.ok) setState(res.via); else { setState("idle"); toast.error(res.error); }
      }}
      className="am-btn am-btn-ghost mt-4 h-9 w-full text-[0.8125rem] disabled:cursor-default">
      {sent
        ? <span className="inline-flex items-center gap-1.5 text-[var(--ok)]">{CHECK}{state === "sms" ? `Upload link texted to ${first}` : `Upload link sent to ${first} in Messages`}</span>
        : state === "sending" ? "Sending…" : `Request PDF from ${first} via SMS`}
    </button>
  );
}

/* ------------------------------------------------------------------ keyboard stepping */

/** ↑ / ↓ step the inspector through the rows on screen; Esc closes it (or leaves a field first). */
export function useInspectorKeys(open: boolean, order: string[], current: string | null, step: (id: string) => void, close: () => void) {
  const latest = useMemo(() => ({ open, order, current, step, close }), [open, order, current, step, close]);
  const ref = useRef(latest);
  useEffect(() => { ref.current = latest; }, [latest]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = ref.current;
      if (!s.open) return;
      const t = e.target as HTMLElement | null;
      const typing = t?.closest("input, textarea, select, [contenteditable=true]");
      if (e.key === "Escape") { if (typing) { (t as HTMLElement).blur(); return; } e.preventDefault(); s.close(); return; }
      if (typing || (e.key !== "ArrowDown" && e.key !== "ArrowUp") || !s.order.length) return;
      e.preventDefault();
      const i = Math.max(0, s.order.indexOf(s.current ?? ""));
      const next = s.order[(i + (e.key === "ArrowDown" ? 1 : s.order.length - 1)) % s.order.length];
      if (next) s.step(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
