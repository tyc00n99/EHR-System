"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { PdfPages } from "@/components/pdf-pages";
import { cx } from "@/components/kit";
import type { ClientDocument, DocumentType } from "@/db/schema";
import { cadenceLabel, typeIdOf, type ChecklistItem } from "@/lib/client-documents";
import { fmtDate } from "@/lib/format";
import { DocumentTypesEditor } from "../../settings/document-types";
import { PreviewButton } from "./doc-preview";
import { ArchiveDocument, DeleteDocument, DocumentUpload } from "./documents";
import "./documents-tab.css";

/**
 * The client's documents as one quiet compliance list (user, Dec 9, 2026): what the agency requires,
 * then anything else on file, on a white canvas with no table frame and no rules between rows.
 * Clicking a row that has a file opens the file itself in a sheet beside the list.
 */

type View = "all" | "required" | "due" | "archived";
type Tone = "ok" | "due" | "missing" | "archived";
type Row = {
  key: string;
  kind: "required" | "extra" | "archived";
  title: string;
  sub: string;
  /** The Cadence column: "Yearly", "Every 6 mos", "At intake", "As needed". */
  every: string;
  renews: { text: string; warn: boolean };
  status: { tone: Tone; label: string };
  doc: ClientDocument | null;
  typeId: string;
  cadence: string;
  renewBy: string | null;
};

const STATUS: Record<Tone, string> = {
  ok: "font-medium text-[#2F6B4F]",
  due: "font-medium text-[#9A5B13]",
  missing: "font-medium text-[#A62B2B]",
  archived: "text-[#8C857D]",
};

/** "Yearly", "Every 6 mos", "At intake": the cadence as a short subline. */
function shortCadence(renewMonths: number | null): string {
  if (renewMonths == null) return "At intake";
  if (renewMonths === 12) return "Yearly";
  if (renewMonths % 12 === 0) return `Every ${renewMonths / 12} yrs`;
  if (renewMonths < 12) return `Every ${renewMonths} mos`;
  return cadenceLabel(renewMonths);
}

/** Titles are shown clean: a file extension typed into the title is not part of the name. */
const cleanTitle = (t: string) => t.replace(/\.(pdf|png|jpe?g|heic|webp|gif|docx?|txt)$/i, "");
const fmtSize = (bytes: number) => bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
const fileKind = (mime: string) => (mime === "application/pdf" ? "PDF" : mime.startsWith("image/") ? "Image" : mime.includes("word") ? "Word document" : "File");
const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

export function DocumentsTab({ personId, items, others, archived, types, uploaders, manage, canEditTypes, orgName, today }: {
  personId: string; items: ChecklistItem[]; others: ClientDocument[]; archived: ClientDocument[]; types: DocumentType[];
  uploaders: Record<string, string>; manage: boolean; canEditTypes: boolean; orgName: string; today: string;
}) {
  const [view, setView] = useState<View>("all");
  const [selected, setSelected] = useState<string | null>(null);
  // The inspector plays a 130ms exit before it unmounts; reopening cancels it (Dec 17, 2026).
  const [leaving, setLeaving] = useState(false);
  const leaveTimer = useRef<number | null>(null);
  const [upload, setUpload] = useState<string | null>(null);
  // The required list opens in a window here rather than sending the person to Settings (user, Sept 24, 2026).
  const [editingList, setEditingList] = useState(false);

  const typeOf = (d: ClientDocument) => types.find((t) => t.id === typeIdOf(d, types));
  const fallbackType = types.find((t) => t.active && !t.required)?.id ?? types.find((t) => t.active)?.id ?? "";

  const required: Row[] = useMemo(() => items.map((it) => {
    const due = it.status === "due_soon" || it.status === "overdue";
    const every = shortCadence(it.type.renewMonths);
    return {
      key: `req:${it.type.id}`, kind: "required", title: it.type.label, sub: "", every,
      // A missing document that renews has no date yet: a dash, never "As needed" (user, Dec 9, 2026).
      renews: it.type.renewMonths == null ? { text: "One-time", warn: false }
        : it.status === "missing" ? { text: "—", warn: false }
        : { text: fmtDate(it.renewBy), warn: due },
      status: it.status === "missing" ? { tone: "missing", label: "Missing" } : it.status === "overdue" ? { tone: "due", label: "Overdue" } : it.status === "due_soon" ? { tone: "due", label: "Due soon" } : { tone: "ok", label: "On file" },
      // One cadence word everywhere: the table and the inspector both say "Yearly" (Dec 17, 2026).
      doc: it.latest, typeId: it.type.id, cadence: every, renewBy: it.renewBy,
    };
  }), [items]);

  const fileRow = (d: ClientDocument, kind: "extra" | "archived"): Row => {
    const t = typeOf(d);
    const when = kind === "archived" && d.archivedAt ? `Archived ${fmtDate(d.archivedAt)}` : fmtDate(d.effectiveOn ?? d.createdAt);
    return {
      key: `doc:${d.id}`, kind, title: cleanTitle(d.title), sub: `${t?.label ?? "Other file"}, ${when}`, every: "As needed",
      renews: { text: "—", warn: false },
      status: kind === "archived" ? { tone: "archived", label: "Archived" } : { tone: "ok", label: "On file" },
      doc: d, typeId: t?.id ?? fallbackType, cadence: "As needed", renewBy: null,
    };
  };
  const extras = others.map((d) => fileRow(d, "extra"));
  const archivedRows = archived.map((d) => fileRow(d, "archived"));

  const onFile = required.filter((r) => r.status.tone !== "missing").length;
  const dueRows = required.filter((r) => r.status.tone === "due");
  const sections: { title: string; count: string; rows: Row[] }[] =
    view === "all" ? [{ title: "Required paperwork", count: `${onFile} of ${required.length}`, rows: required }, { title: "Additional files", count: String(extras.length), rows: extras }]
    : view === "required" ? [{ title: "Required paperwork", count: `${onFile} of ${required.length}`, rows: required }]
    : view === "due" ? [{ title: "Due soon or overdue", count: String(dueRows.length), rows: dueRows }]
    : [{ title: "Archived", count: String(archivedRows.length), rows: archivedRows }];

  // Every row in screen order (for focus), and the ones that open in the inspector (for ↑ ↓ stepping).
  const visible = sections.flatMap((s) => s.rows);
  const openable = visible.filter((r) => r.doc);
  const current = openable.find((r) => r.key === selected) ?? null;

  const clearLeave = () => { if (leaveTimer.current != null) { window.clearTimeout(leaveTimer.current); leaveTimer.current = null; } };
  useEffect(() => clearLeave, []);
  const open = useCallback((key: string) => { clearLeave(); setLeaving(false); setSelected(key); }, []);
  const close = useCallback(() => {
    clearLeave();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setLeaving(false); setSelected(null); return; }
    setLeaving(true);
    leaveTimer.current = window.setTimeout(() => { leaveTimer.current = null; setLeaving(false); setSelected(null); }, 130);
  }, []);
  const focusRow = (key: string) => document.querySelector<HTMLElement>(`[data-doc-row="${CSS.escape(key)}"]`)?.focus();

  // With the inspector open, ↑ ↓ step through files and Esc closes it, wherever focus sits (but never
  // over an open dialog, which closes first on its own Esc).
  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (document.querySelector("[role=dialog]")) return;
      if (e.key === "Escape") { e.preventDefault(); close(); return; }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const i = openable.findIndex((r) => r.key === current.key);
      const next = openable[i + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) { open(next.key); focusRow(next.key); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, openable, close, open]);

  // Keys on a focused row: Enter/Space opens it; ↑ ↓ move to the neighbouring row (and step the
  // inspector along when it is open and the row has a file).
  const onRowKey = (e: ReactKeyboardEvent<HTMLTableRowElement>, r: Row, activate: () => void) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const list = current ? openable : visible;
    const i = list.findIndex((x) => x.key === r.key);
    const next = list[i === -1 ? 0 : i + (e.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    focusRow(next.key);
    if (current && next.doc) open(next.key);
  };

  const tabs: { key: View; label: string; count: string; warn?: boolean }[] = [
    { key: "all", label: "All", count: String(required.length + extras.length) },
    { key: "required", label: "Required", count: `${onFile}/${required.length}` },
    { key: "due", label: "Due soon", count: String(dueRows.length), warn: dueRows.length > 0 },
    { key: "archived", label: "Archived", count: String(archivedRows.length) },
  ];
  const nothingAtAll = required.length === 0 && extras.length === 0 && archivedRows.length === 0;
  const cols = manage ? 5 : 4;
  // With the inspector open on a narrower screen, Cadence steps aside (the inspector shows it) so the
  // document names keep room to read on one or two lines.
  // The column collapses to zero width rather than display:none, so the fixed table keeps its five columns.
  const cadenceCol = current ? "sm:table-cell overflow-hidden max-[1399px]:w-0! max-[1399px]:px-0! max-[1399px]:text-[0px]" : "sm:table-cell";
  const th = "border-b border-[#ECEBE9] px-3.5 py-2.5 text-[11.5px] font-medium uppercase tracking-[0.05em] text-[#8C857D]";

  return (
    // The tab sits centred at the table's width; opening a file widens the frame by the inspector's width.
    // pb-24 keeps the inspector's footer clear of the Messages button pinned bottom-right (Dec 17, 2026).
    <div className={cx("dt-root mx-auto w-full pb-24 [font-feature-settings:'cv02','cv03','cv04','cv11']", current ? "lg:max-w-[1300px]" : "lg:max-w-[900px]")}>
      {/* One toolbar row: views left, the two actions right. No search: the list is short by nature. */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Documents view" className="flex flex-wrap items-center gap-1">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={view === t.key} onClick={() => { setView(t.key); clearLeave(); setLeaving(false); setSelected(null); }}
              className={cx("dt-press inline-flex h-8 items-center gap-1.5 rounded-[8px] px-3 text-[13.5px] font-medium", view === t.key ? "bg-[#F2F1F0] text-[#1A1816]" : "text-[#46413C] hover:bg-[#FAFAF9] hover:text-[#1A1816]")}>
              {t.label}
              <span className={cx("text-[13px] tabular-nums", t.warn ? "text-[#9A5B13]" : "text-[#8C857D]")}>{t.count}</span>
            </button>
          ))}
        </div>
        {(manage || canEditTypes) && (
          <div className="flex items-center gap-2">
            {canEditTypes && <button type="button" onClick={() => setEditingList(true)} className="dt-press inline-flex h-8 items-center rounded-[8px] px-3 text-[13.5px] font-medium text-[#68625A] hover:bg-[#FAFAF9] hover:text-[#1A1816]">Edit list</button>}
            {manage && <button type="button" onClick={() => setUpload(items.find((it) => it.status === "missing")?.type.id ?? items[0]?.type.id ?? fallbackType)} className="dt-press inline-flex h-8 items-center rounded-[8px] bg-[#231F1D] px-3.5 text-[13.5px] font-medium text-white hover:bg-[#383330]">+ Upload</button>}
          </div>
        )}
      </div>

      <div className={cx("grid items-start gap-5", current && "lg:grid-cols-[minmax(0,1fr)_368px]")}>
        <div className="min-w-0">
          {nothingAtAll ? (
            <div className="py-16 text-center">
              <DocGlyph className="mx-auto size-6 text-[#8C857D]" />
              <div className="mt-3 text-[15px] font-medium text-[#1A1816]">No documents yet</div>
              <p className="mt-1 text-[14px] text-[#68625A]">{orgName} has not set a required list, and nothing has been uploaded for this client.</p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-[12px] border border-[#ECEBE9] bg-white">
              <table className="w-full table-auto border-separate border-spacing-0 text-[14px] sm:table-fixed">
                <thead>
                  <tr className="bg-[#FAFAF9] text-left">
                    <th className={th}>Document</th>
                    <th className={cx(th, "hidden whitespace-nowrap sm:w-[104px]", cadenceCol)}>Cadence</th>
                    <th className={cx(th, "hidden whitespace-nowrap sm:table-cell sm:w-[116px]")}>Renews</th>
                    <th className={cx(th, "w-[104px] whitespace-nowrap")}>Status</th>
                    {manage && <th className={cx(th, "w-[88px]")} aria-hidden />}
                  </tr>
                </thead>
                <tbody>
                  {sections.map((s) => (
                    <Fragment key={s.title}>
                      <tr>
                        <td colSpan={cols} className="border-b border-[#F2F1F0] bg-[#FCFCFB] px-3.5 py-2 text-[13px] font-semibold text-[#1A1816]">
                          {s.title}<span className="ml-2 text-[13px] font-normal tabular-nums text-[#8C857D]">{s.count}</span>
                        </td>
                      </tr>
                      {s.rows.length === 0 ? (
                        <tr><td colSpan={cols} className="border-b border-[#F2F1F0] px-3.5 py-3 text-[13.5px] text-[#68625A]">{
                          s.title === "Additional files" ? (
                            <div className="flex items-center justify-between gap-4">
                              <span>No additional files yet — medical orders, correspondence, or shift-prep notes.</span>
                              {manage && <button type="button" onClick={() => setUpload(fallbackType)} className="dt-press -mr-2.5 inline-flex h-7 shrink-0 items-center rounded-md px-2.5 text-[13px] font-medium text-[#1A1816] hover:bg-[#F2F1F0]">Upload file</button>}
                            </div>
                          ) : view === "due" ? "Nothing renews in the next 30 days." : view === "archived" ? "Nothing archived." : `${orgName} has not set a required list yet.`
                        }</td></tr>
                      ) : s.rows.map((r) => {
                        const activate = () => { if (r.doc) { if (current?.key === r.key && !leaving) close(); else open(r.key); } else if (manage) setUpload(r.typeId); };
                        return (
                          <DocRow key={r.key} row={r} active={current?.key === r.key && !leaving} manage={manage} personId={personId} cadenceCol={cadenceCol}
                            onOpen={activate} onKeyDown={(e) => onRowKey(e, r, activate)} onUpload={() => setUpload(r.typeId)} />
                        );
                      })}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {current?.doc && (
          <>
            {/* Below lg the inspector slides over the list; the veil is there only to close it. */}
            <button type="button" aria-label="Close preview" onClick={close} className="dt-veil fixed inset-0 z-40 bg-black/10 lg:hidden" />
            <Inspector row={current} doc={current.doc} leaving={leaving} personId={personId} manage={manage} today={today} addedBy={uploaders[current.doc.id] ?? ""}
              onClose={close} onUpload={() => setUpload(current.typeId)} />
          </>
        )}
      </div>

      {upload && manage && (
        <Dialog open onOpenChange={(o) => { if (!o) setUpload(null); }}>
          <DialogContent showCloseButton className="block w-[calc(100%-2rem)] p-6 sm:max-w-[760px]">
            <DialogTitle className="mb-4 text-[17px] font-semibold text-[#1A1816]">Upload a document</DialogTitle>
            <DocumentUpload key={upload} personId={personId} types={types} defaultTypeId={upload} onDone={() => setUpload(null)} />
          </DialogContent>
        </Dialog>
      )}

      {canEditTypes && editingList && (
        <Dialog open onOpenChange={(o) => { if (!o) setEditingList(false); }}>
          <DialogContent showCloseButton className="block max-h-[calc(100vh-3rem)] w-[calc(100%-2rem)] overflow-y-auto p-6 sm:max-w-[1040px]">
            <DialogTitle className="mb-1 text-[17px] font-semibold text-[#1A1816]">Required documents</DialogTitle>
            <p className="mb-4 text-[13px] text-[#68625A]">The list every client&apos;s Documents tab checks against. Changes apply to all clients.</p>
            <DocumentTypesEditor types={types} onDone={() => setEditingList(false)} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

/* Inline SVG marks, never Unicode glyphs (Dec 17, 2026). */
function DocGlyph({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className}><path d="M4 2.2h5.2l2.8 2.8v8.8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3.2a1 1 0 0 1 1-1z" /><path d="M9.2 2.2v2.8H12" /></svg>;
}
function CloseGlyph() {
  return <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" className="size-4"><path d="M4 4l8 8M12 4l-8 8" /></svg>;
}
function DownloadGlyph() {
  return <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="size-3.5"><path d="M8 2.5v7.5M4.8 7l3.2 3.2L11.2 7M3 13.2h10" /></svg>;
}

function StatusMark({ tone }: { tone: Tone }) {
  if (tone === "missing") {
    // A triangle, not a hollow dot: "Missing" must never read as "0 Missing" (Dec 17, 2026).
    return <svg aria-hidden="true" viewBox="0 0 14 14" className="size-[14px] shrink-0" fill="none"><path d="M7 1.6L13 12.2H1L7 1.6z" stroke="#A62B2B" strokeWidth="1.3" strokeLinejoin="round" /><path d="M7 5.4v3.2" stroke="#A62B2B" strokeWidth="1.3" strokeLinecap="round" /><circle cx="7" cy="10.4" r="0.75" fill="#A62B2B" /></svg>;
  }
  if (tone === "archived") return null;
  return <svg aria-hidden="true" viewBox="0 0 6 6" className="size-1.5 shrink-0"><circle cx="3" cy="3" r="3" fill={tone === "ok" ? "#2F6B4F" : "#9A5B13"} /></svg>;
}

function StatusText({ status }: { status: Row["status"] }) {
  return <span className={cx("inline-flex items-center gap-1.5 text-[13px]", STATUS[status.tone])}><StatusMark tone={status.tone} />{status.label}</span>;
}

function DocRow({ row: r, active, manage, personId, cadenceCol, onOpen, onKeyDown, onUpload }: {
  row: Row; active: boolean; manage: boolean; personId: string; cadenceCol: string; onOpen: () => void;
  onKeyDown: (e: ReactKeyboardEvent<HTMLTableRowElement>) => void; onUpload: () => void;
}) {
  const clickable = Boolean(r.doc) || manage;
  const td = "border-b border-[#F2F1F0] px-3.5 py-2.5 align-middle";
  const act = "dt-press -mr-2.5 inline-flex h-7 items-center rounded-md px-2.5 text-[13px] font-medium hover:bg-[#F2F1F0] disabled:opacity-50";
  return (
    <tr
      data-doc-row={r.key}
      tabIndex={clickable ? 0 : undefined}
      aria-selected={r.doc ? active : undefined}
      onClick={clickable ? onOpen : undefined}
      onKeyDown={clickable ? onKeyDown : undefined}
      className={cx("dt-row outline-none transition-colors [&:last-child>td]:border-b-0", clickable && "cursor-pointer", !active && "hover:bg-[#FAFAF9]")}
    >
      <td className={td}>
        <div className="font-medium text-[#1A1816]">{r.title}</div>
        {r.sub && <div className="mt-0.5 text-[13px] text-[#68625A] sm:truncate">{r.sub}</div>}
        <div className="mt-0.5 text-[13px] tabular-nums text-[#68625A] sm:hidden">{r.every}{r.renews.text !== "—" && `, ${r.renews.text}`}</div>
      </td>
      <td className={cx(td, "hidden whitespace-nowrap text-[13px] text-[#68625A]", cadenceCol)}>{r.every}</td>
      <td className={cx(td, "hidden whitespace-nowrap text-[13px] tabular-nums sm:table-cell", r.renews.warn ? "text-[#9A5B13]" : "text-[#68625A]")}>{r.renews.text}</td>
      <td className={cx(td, "whitespace-nowrap")}><StatusText status={r.status} /></td>
      {manage && (
        <td className={cx(td, "whitespace-nowrap text-right")} onClick={(e) => e.stopPropagation()}>
          {r.kind === "required" ? (
            r.doc
              ? <button type="button" onClick={onUpload} className={cx(act, "dt-act")}>Replace</button>
              : <button type="button" onClick={onUpload} className={cx(act, "text-[#1A1816] hover:bg-[#EBF4EF] hover:text-[#2F6B4F]")}>+ Add</button>
          ) : r.doc && (
            <ArchiveDocument id={r.doc.id} personId={personId} archived={r.kind === "archived"} className={cx(act, r.kind === "archived" ? "text-[#1A1816]" : "dt-act")} />
          )}
        </td>
      )}
    </tr>
  );
}

/** The file itself beside the list: a compact warm-stone well, four facts, and what to do next. */
function Inspector({ row, doc, leaving, personId, manage, today, addedBy, onClose, onUpload }: {
  row: Row; doc: ClientDocument; leaving: boolean; personId: string; manage: boolean; today: string; addedBy: string; onClose: () => void; onUpload: () => void;
}) {
  const href = `/clients/${personId}/documents/${doc.id}`;
  const isPdf = doc.mimeType === "application/pdf";
  const isImage = doc.mimeType.startsWith("image/");
  const left = row.renewBy ? dayDiff(today, row.renewBy) : null;
  const subline = row.kind === "archived" && doc.archivedAt ? `Archived ${fmtDate(doc.archivedAt)}`
    : row.renewBy ? `Renews ${fmtDate(row.renewBy)}`
    : row.kind === "required" ? "One-time intake record" : "Additional file";
  const btn = "dt-press inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#ECEBE9] bg-white px-3 text-[13px] font-medium text-[#1A1816] hover:bg-[#FAFAF9] disabled:opacity-50";
  // The inspector never reaches the Messages button pinned bottom-right (72px tall with its margin):
  // its height ends 104px above the window's foot wherever it sits, and the file preview gives up
  // height first so the footer always shows (Dec 17, 2026). Written to the element, never to state.
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wide = window.matchMedia("(min-width: 1024px)");
    const fit = () => {
      if (!wide.matches) { el.style.maxHeight = ""; return; }
      const top = Math.max(16, el.getBoundingClientRect().top);
      el.style.maxHeight = `${Math.max(340, window.innerHeight - top - 104)}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    window.addEventListener("scroll", fit, true);
    return () => { window.removeEventListener("resize", fit); window.removeEventListener("scroll", fit, true); };
  }, []);

  return (
    <aside
      ref={ref}
      aria-label={`${row.title} preview`}
      className={cx(
        "dt-insp fixed inset-y-0 right-0 z-50 flex w-full max-w-[368px] flex-col overflow-y-auto bg-white p-4",
        "border-l border-[#ECEBE9] shadow-[0_2px_10px_rgba(26,24,22,0.04)]",
        "lg:sticky lg:inset-auto lg:top-4 lg:z-auto lg:w-[368px] lg:min-w-[368px] lg:rounded-xl lg:border",
        leaving && "is-leaving",
      )}
    >
      <div className="flex shrink-0 items-start justify-between gap-3">
        {/* A div, not an h2: the unlayered h2 rule in globals.css would turn it into a 24px serif. */}
        <div role="heading" aria-level={2} className="text-[16px] font-semibold leading-snug text-[#1A1816] [text-wrap:balance]">{row.title}</div>
        <button type="button" onClick={onClose} aria-label="Close preview" className="dt-press -mr-1 flex size-7 shrink-0 items-center justify-center rounded-md text-[#8C857D] hover:bg-[#F2F1F0] hover:text-[#1A1816]"><CloseGlyph /></button>
      </div>
      <div className="mt-1.5 shrink-0 text-[13px] tabular-nums">
        <StatusText status={row.status} />
        <div className="mt-0.5 text-[12px] text-[#68625A]">{subline}</div>
      </div>

      {/* Keyed on the file, so a step swaps the viewer at once while the inspector itself stays put. */}
      <PreviewWell key={doc.id} href={href} title={row.title} mime={doc.mimeType} size={doc.sizeBytes} isPdf={isPdf} isImage={isImage} />

      <dl className="mt-3.5 grid shrink-0 grid-cols-2 gap-x-4 gap-y-2.5 text-[13px] tabular-nums">
        <div><dt className="text-[12px] text-[#8C857D]">Effective</dt><dd className="mt-0.5 font-medium text-[#1A1816]">{fmtDate(doc.effectiveOn ?? doc.createdAt)}</dd></div>
        <div><dt className="text-[12px] text-[#8C857D]">Renews</dt><dd className={cx("mt-0.5 font-medium", row.status.tone === "due" ? "text-[#9A5B13]" : "text-[#1A1816]")}>
          {row.renewBy ? <>{fmtDate(row.renewBy)}{row.status.tone === "due" && left != null && ` (${left < 0 ? `${-left}d overdue` : `${left}d`})`}</> : row.renews.text}
        </dd></div>
        <div><dt className="text-[12px] text-[#8C857D]">Cadence</dt><dd className="mt-0.5 font-medium text-[#1A1816]">{row.cadence}</dd></div>
        <div className="min-w-0"><dt className="text-[12px] text-[#8C857D]">Added by</dt><dd className="mt-0.5 truncate font-medium text-[#1A1816]">{addedBy || "Unknown"}</dd><dd className="text-[12px] text-[#8C857D]">{fmtDate(doc.createdAt)}</dd></div>
      </dl>

      <div className="mt-4 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[#ECEBE9] pt-3.5">
        <div className="flex items-center gap-1.5">
          {manage && <ArchiveDocument id={doc.id} personId={personId} archived={Boolean(doc.archivedAt)} className={btn} />}
          <a href={href} download className={btn}><DownloadGlyph /> Download</a>
          {manage && row.kind === "archived" && <span className="px-1"><DeleteDocument id={doc.id} personId={personId} /></span>}
        </div>
        {manage && row.kind !== "archived" && (
          <button type="button" onClick={onUpload} className="dt-press inline-flex h-8 items-center rounded-lg bg-[#231F1D] px-3.5 text-[13px] font-medium text-white hover:bg-[#383330]">Replace</button>
        )}
      </div>
      <p className="mt-3 hidden shrink-0 border-t border-[#F2F1F0] pt-2.5 text-center text-[12px] text-[#8C857D] lg:block">↑↓ to step through files, Esc to close</p>
    </aside>
  );
}

function PreviewWell({ href, title, mime, size, isPdf, isImage }: { href: string; title: string; mime: string; size: number; isPdf: boolean; isImage: boolean }) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pages, setPages] = useState<number | null>(null);
  const meta = [fileKind(mime), pages != null ? `${pages} ${pages === 1 ? "page" : "pages"}` : null, fmtSize(size)].filter(Boolean).join(" · ");
  return (
    <div className="mt-3.5 flex min-h-[124px] shrink flex-col overflow-hidden rounded-xl border border-[#ECEBE9] bg-[#F5F4F2]">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#ECEBE9] px-3 text-[12px]">
        <span className="font-[family-name:var(--font-plex-mono)] text-[12px] tabular-nums text-[#68625A]">{meta}</span>
        {(isPdf || isImage) && <span className="text-[12.5px]"><PreviewButton variant="fullscreen" href={href} title={title} mime={mime} /></span>}
      </div>
      <div className="relative h-[202px] min-h-0 shrink">
        {isPdf ? (
          <>
            {!ready && <div className="absolute inset-0 flex items-center justify-center gap-2 text-[13px] text-[#68625A]"><Loader2 className="size-4 animate-spin" aria-hidden /> Opening…</div>}
            <PdfPages src={href} fit="width" pad={12} className="size-full overflow-auto" pageClassName="rounded-[4px] border border-[#E5E3DF] shadow-[0_2px_6px_rgba(26,24,22,0.05)]" onFirstPage={() => setReady(true)} onPageCount={setPages} />
          </>
        ) : isImage && !failed ? (
          // eslint-disable-next-line @next/next/no-img-element -- private, auth-gated file
          <img src={href} alt={title} onError={() => setFailed(true)} className="size-full object-contain p-3" />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-5 text-center">
            <div className="rounded-md border border-[#E5E3DF] bg-white px-5 py-4">
              <DocGlyph className="mx-auto size-6 text-[#8C857D]" />
              <p className="mt-2 text-[13px] text-[#46413C]">{failed ? "This file could not be shown here." : `A ${fileKind(mime).toLowerCase()} cannot be previewed in the browser.`}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
