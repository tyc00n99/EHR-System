"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { Download, FileText, Loader2, X } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { PdfPages } from "@/components/pdf-pages";
import { cx } from "@/components/kit";
import type { ClientDocument, DocumentType } from "@/db/schema";
import { cadenceLabel, typeIdOf, type ChecklistItem } from "@/lib/client-documents";
import { fmtDate } from "@/lib/format";
import { DocumentTypesEditor } from "../../settings/document-types";
import { PreviewButton } from "./doc-preview";
import { ArchiveDocument, DeleteDocument, DocumentUpload } from "./documents";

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
  renews: { text: string; mono: boolean; warn: boolean };
  status: { tone: Tone; label: string };
  doc: ClientDocument | null;
  typeId: string;
  cadence: string;
  renewBy: string | null;
};

const STATUS: Record<Tone, string> = {
  ok: "text-[#2F6B4F]",
  due: "text-[#9A5B13]",
  missing: "text-[#68625A]",
  archived: "text-[#68625A]",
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
const fileKind = (mime: string) => (mime === "application/pdf" ? "PDF" : mime.startsWith("image/") ? "Image" : mime.includes("word") ? "Word document" : "File");
const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

export function DocumentsTab({ personId, items, others, archived, types, uploaders, manage, canEditTypes, orgName, today }: {
  personId: string; items: ChecklistItem[]; others: ClientDocument[]; archived: ClientDocument[]; types: DocumentType[];
  uploaders: Record<string, string>; manage: boolean; canEditTypes: boolean; orgName: string; today: string;
}) {
  const [view, setView] = useState<View>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [upload, setUpload] = useState<string | null>(null);
  // The required list opens in a window here rather than sending the person to Settings (user, Sept 24, 2026).
  const [editingList, setEditingList] = useState(false);

  const typeOf = (d: ClientDocument) => types.find((t) => t.id === typeIdOf(d, types));
  const fallbackType = types.find((t) => t.active && !t.required)?.id ?? types.find((t) => t.active)?.id ?? "";

  const required: Row[] = useMemo(() => items.map((it) => {
    const due = it.status === "due_soon" || it.status === "overdue";
    return {
      key: `req:${it.type.id}`, kind: "required", title: it.type.label, sub: "", every: shortCadence(it.type.renewMonths),
      // A missing document that renews has no date yet: a dash, never "As needed" (user, Dec 9, 2026).
      renews: it.type.renewMonths == null ? { text: "One-time", mono: false, warn: false }
        : it.status === "missing" ? { text: "—", mono: false, warn: false }
        : { text: fmtDate(it.renewBy), mono: true, warn: due },
      status: it.status === "missing" ? { tone: "missing", label: "Missing" } : it.status === "overdue" ? { tone: "due", label: "Overdue" } : it.status === "due_soon" ? { tone: "due", label: "Due soon" } : { tone: "ok", label: "On file" },
      doc: it.latest, typeId: it.type.id, cadence: cadenceLabel(it.type.renewMonths), renewBy: it.renewBy,
    };
  }), [items]);

  const fileRow = (d: ClientDocument, kind: "extra" | "archived"): Row => {
    const t = typeOf(d);
    const when = kind === "archived" && d.archivedAt ? `Archived ${fmtDate(d.archivedAt)}` : fmtDate(d.effectiveOn ?? d.createdAt);
    return {
      key: `doc:${d.id}`, kind, title: cleanTitle(d.title), sub: `${t?.label ?? "Other file"}, ${when}`, every: "As needed",
      renews: { text: "—", mono: false, warn: false },
      status: kind === "archived" ? { tone: "archived", label: "Archived" } : { tone: "ok", label: "On file" },
      doc: d, typeId: t?.id ?? fallbackType, cadence: t ? cadenceLabel(t.renewMonths) : "As needed", renewBy: null,
    };
  };
  const extras = others.map((d) => fileRow(d, "extra"));
  const archivedRows = archived.map((d) => fileRow(d, "archived"));

  const onFile = required.filter((r) => r.status.tone !== "missing").length;
  const dueRows = required.filter((r) => r.status.tone === "due");
  const sections: { title: string; count: string; rows: Row[]; columns?: boolean }[] =
    view === "all" ? [{ title: "Required paperwork", count: `${onFile} of ${required.length}`, rows: required, columns: true }, { title: "Additional files", count: String(extras.length), rows: extras }]
    : view === "required" ? [{ title: "Required paperwork", count: `${onFile} of ${required.length}`, rows: required, columns: true }]
    : view === "due" ? [{ title: "Due soon or overdue", count: String(dueRows.length), rows: dueRows, columns: true }]
    : [{ title: "Archived", count: String(archivedRows.length), rows: archivedRows, columns: true }];

  // The rows that open in the sheet, in screen order, so ↑ ↓ step through what the person sees.
  const openable = sections.flatMap((s) => s.rows).filter((r) => r.doc);
  const current = openable.find((r) => r.key === selected) ?? null;

  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (document.querySelector("[role=dialog]")) return;
      if (e.key === "Escape") { setSelected(null); return; }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const i = openable.findIndex((r) => r.key === current.key);
      const next = openable[i + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) { (document.activeElement as HTMLElement | null)?.blur(); setSelected(next.key); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, openable]);

  const tabs: { key: View; label: string; count: string; warn?: boolean }[] = [
    { key: "all", label: "All", count: String(required.length + extras.length) },
    { key: "required", label: "Required", count: `${onFile}/${required.length}` },
    { key: "due", label: "Due soon", count: String(dueRows.length), warn: dueRows.length > 0 },
    { key: "archived", label: "Archived", count: String(archivedRows.length) },
  ];
  const nothingAtAll = required.length === 0 && extras.length === 0 && archivedRows.length === 0;

  return (
    // The tab sits centred at the table's width; opening a file widens the frame by the sheet's width,
    // so the table slides left and the sheet grows in beside it, both animated (user, Dec 9, 2026).
    <div className={cx("mx-auto w-full transition-[max-width] duration-300 ease-out [font-feature-settings:'cv02','cv03','cv04','cv11']", current ? "lg:max-w-[1352px]" : "lg:max-w-[900px]")}>
      {/* One toolbar row: views left, the two actions right. No search: the list is short by nature. */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Documents view" className="flex flex-wrap items-center gap-1">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={view === t.key} onClick={() => { setView(t.key); setSelected(null); }}
              className={cx("inline-flex h-8 items-center gap-1.5 rounded-[8px] px-3 text-[13.5px] font-medium transition-colors", view === t.key ? "bg-[#F2F1F0] text-text-strong" : "text-[#46413C] hover:bg-[#F6F6F7] hover:text-text-strong")}>
              {t.label}
              <span className={cx("font-[family-name:var(--font-plex-mono)] text-[13px] [font-variant-numeric:tabular-nums]", t.warn ? "text-[#9A5B13]" : "text-[#8C857D]")}>{t.count}</span>
            </button>
          ))}
        </div>
        {(manage || canEditTypes) && (
          <div className="flex items-center gap-2">
            {canEditTypes && <button type="button" onClick={() => setEditingList(true)} className="inline-flex h-8 items-center rounded-[8px] px-3 text-[13.5px] font-medium text-text hover:bg-[#F6F6F7]">Edit list</button>}
            {manage && <button type="button" onClick={() => setUpload(items[0]?.type.id ?? fallbackType)} className="inline-flex h-8 items-center rounded-[8px] bg-primary px-3 text-[13.5px] font-medium text-primary-foreground hover:bg-primary-hover">+ Upload</button>}
          </div>
        )}
      </div>

      <div className={cx("grid items-start gap-8 [overflow-x:clip] lg:transition-[grid-template-columns,column-gap] lg:duration-300 lg:ease-out", current ? "lg:grid-cols-[minmax(0,1fr)_420px]" : "lg:grid-cols-[minmax(0,1fr)_0px] lg:gap-x-0")}>
        <div className="min-w-0">
          {nothingAtAll ? (
            <div className="py-16 text-center">
              <FileText className="mx-auto size-6 text-[#8C857D]" aria-hidden />
              <div className="mt-3 text-[15px] font-medium text-text-strong">No documents yet</div>
              <p className="mt-1 text-[14px] text-[#68625A]">{orgName} has not set a required list, and nothing has been uploaded for this client.</p>
            </div>
          ) : (
            // A framed table capped at 900px (user's pick "A", Dec 9, 2026): the columns sit beside the
            // names instead of across the screen, and group rows carry the section titles.
            <div className="overflow-hidden rounded-[12px] border border-[#ECEBE9]">
              <table className="w-full table-auto border-separate sm:table-fixed border-spacing-0 text-[14px]">
                <thead>
                  <tr className="bg-[#F6F6F7] text-left text-[13px] text-[#68625A]">
                    <th className="border-b border-[#ECEBE9] px-3.5 py-2.5 font-medium">Document</th>
                    <th className="hidden border-b border-[#ECEBE9] px-3.5 py-2.5 font-medium sm:table-cell sm:w-[112px]">Cadence</th>
                    <th className="hidden border-b border-[#ECEBE9] px-3.5 py-2.5 font-medium sm:table-cell sm:w-[128px]">Renews</th>
                    <th className="border-b border-[#ECEBE9] w-[104px] px-3.5 py-2.5 font-medium">Status</th>
                    {manage && <th className="w-[84px] border-b border-[#ECEBE9] px-3.5 py-2.5"><span className="sr-only">Action</span></th>}
                  </tr>
                </thead>
                <tbody>
                  {sections.map((s) => (
                    <Fragment key={s.title}>
                      <tr>
                        <td colSpan={manage ? 5 : 4} className="border-b border-[#F2F1F0] bg-[#fcfcfd] px-3.5 py-2 text-[13.5px] font-semibold text-text-strong">
                          {s.title}<span className="ml-2 font-[family-name:var(--font-plex-mono)] text-[13px] font-normal [font-variant-numeric:tabular-nums] text-[#8C857D]">{s.count}</span>
                        </td>
                      </tr>
                      {s.rows.length === 0 ? (
                        <tr><td colSpan={manage ? 5 : 4} className="border-b border-[#F2F1F0] px-3.5 py-3 text-[14px] text-[#68625A]">{
                          view === "due" ? "Nothing renews in the next 30 days." : view === "archived" ? "Nothing archived." : s.title === "Additional files" ? "No other files. Medical orders, correspondence and anything staff should read before a shift go here." : `${orgName} has not set a required list yet.`
                        }</td></tr>
                      ) : s.rows.map((r) => (
                        <DocRow key={r.key} row={r} active={current?.key === r.key} manage={manage} personId={personId}
                          onOpen={() => { if (r.doc) setSelected(current?.key === r.key ? null : r.key); else if (manage) setUpload(r.typeId); }}
                          onUpload={() => setUpload(r.typeId)} />
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {current?.doc && (
          <>
            {/* Below lg the sheet slides over the list; the veil is there only to close it. */}
            <button type="button" aria-label="Close preview" onClick={() => setSelected(null)} className="fixed inset-0 z-40 bg-black/10 lg:hidden" />
            <PreviewSheet key={current.key} row={current} doc={current.doc} personId={personId} manage={manage} today={today} addedBy={uploaders[current.doc.id] ?? ""}
              onClose={() => setSelected(null)} onUpload={() => setUpload(current.typeId)} />
          </>
        )}
      </div>

      {upload && manage && (
        <Dialog open onOpenChange={(o) => { if (!o) setUpload(null); }}>
          <DialogContent showCloseButton className="block w-[calc(100%-2rem)] p-6 sm:max-w-[760px]">
            <DialogTitle className="mb-4 text-[17px] font-semibold text-text-strong">Upload a document</DialogTitle>
            <DocumentUpload key={upload} personId={personId} types={types} defaultTypeId={upload} onDone={() => setUpload(null)} />
          </DialogContent>
        </Dialog>
      )}

      {canEditTypes && editingList && (
        <Dialog open onOpenChange={(o) => { if (!o) setEditingList(false); }}>
          <DialogContent showCloseButton className="block max-h-[calc(100vh-3rem)] w-[calc(100%-2rem)] overflow-y-auto p-6 sm:max-w-[1040px]">
            <DialogTitle className="mb-1 text-[17px] font-semibold text-text-strong">Required documents</DialogTitle>
            <p className="mb-4 text-[13px] text-muted-foreground">The list every client&apos;s Documents tab checks against. Changes apply to all clients.</p>
            <DocumentTypesEditor types={types} onDone={() => setEditingList(false)} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function Dot({ tone }: { tone: Tone }) {
  return tone === "missing" || tone === "archived"
    ? <span aria-hidden className="inline-block size-1.5 shrink-0 rounded-full ring-1 ring-inset ring-[#8C857D]" />
    : <span aria-hidden className={cx("inline-block size-1.5 shrink-0 rounded-full", tone === "ok" ? "bg-[#2F6B4F]" : "bg-[#9A5B13]")} />;
}

function StatusText({ status }: { status: Row["status"] }) {
  return <span className={cx("inline-flex items-center gap-1.5 text-[13.5px]", STATUS[status.tone])}><Dot tone={status.tone} />{status.label}</span>;
}

function DocRow({ row: r, active, manage, personId, onOpen, onUpload }: { row: Row; active: boolean; manage: boolean; personId: string; onOpen: () => void; onUpload: () => void }) {
  const clickable = Boolean(r.doc) || manage;
  const td = "border-b border-[#F2F1F0] px-3.5 py-2.5 align-middle";
  return (
    <tr
      tabIndex={clickable ? 0 : undefined}
      aria-selected={r.doc ? active : undefined}
      onClick={clickable ? onOpen : undefined}
      onKeyDown={(e) => { if (clickable && (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); onOpen(); } }}
      className={cx("outline-none transition-colors focus-visible:bg-[#F6F6F7] [&:last-child>td]:border-b-0", clickable && "cursor-pointer", active ? "bg-row-selected" : "hover:bg-[#F6F6F7]")}
    >
      <td className={cx(td, active && "shadow-[inset_3px_0_0_var(--accent-clay)]")}>
        <div className="font-medium text-text-strong sm:truncate">{r.title}</div>
        {r.sub && <div className="mt-0.5 text-[13px] text-[#68625A] sm:truncate">{r.sub}</div>}
        <div className="mt-0.5 text-[13px] text-[#68625A] sm:hidden">{r.every}{r.renews.text !== "—" && `, ${r.renews.text}`}</div>
      </td>
      <td className={cx(td, "hidden whitespace-nowrap text-[13.5px] text-[#68625A] sm:table-cell")}>{r.every}</td>
      <td className={cx(td, "hidden whitespace-nowrap text-[13.5px] sm:table-cell", r.renews.mono && "font-[family-name:var(--font-plex-mono)] text-[13px] [font-variant-numeric:tabular-nums]", r.renews.warn ? "text-[#9A5B13]" : r.renews.mono ? "text-text-strong" : "text-[#68625A]")}>{r.renews.text}</td>
      <td className={cx(td, "whitespace-nowrap")}><StatusText status={r.status} /></td>
      {manage && (
        <td className={cx(td, "text-right")} onClick={(e) => e.stopPropagation()}>
          {r.kind === "required" ? (
            <button type="button" onClick={onUpload} className={cx("text-[13.5px] font-medium hover:underline", r.doc ? "text-[#46413C]" : "text-primary")}>{r.doc ? "Replace" : "+ Add"}</button>
          ) : r.doc && (
            <ArchiveDocument id={r.doc.id} personId={personId} archived={r.kind === "archived"} />
          )}
        </td>
      )}
    </tr>
  );
}

/** The file itself beside the list: a real viewer, four facts, and what to do next. */
function PreviewSheet({ row, doc, personId, manage, today, addedBy, onClose, onUpload }: {
  row: Row; doc: ClientDocument; personId: string; manage: boolean; today: string; addedBy: string; onClose: () => void; onUpload: () => void;
}) {
  const href = `/clients/${personId}/documents/${doc.id}`;
  const isPdf = doc.mimeType === "application/pdf";
  const isImage = doc.mimeType.startsWith("image/");
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const left = row.renewBy ? dayDiff(today, row.renewBy) : null;
  const renews = row.renewBy
    ? <span className={cx("font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]", row.status.tone === "due" ? "text-[#9A5B13]" : "text-text-strong")}>{fmtDate(row.renewBy)}{row.status.tone === "due" && left != null && ` (${left < 0 ? `${-left}d overdue` : `${left}d`})`}</span>
    : <span className="text-[#68625A]">{row.renews.text}</span>;
  const subtitle = [fileKind(doc.mimeType), row.renewBy ? `Renews ${fmtDate(row.renewBy)}` : row.kind === "required" ? "One-time" : row.kind === "archived" ? "Archived" : null].filter(Boolean).join(", ");
  const fallback = (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <FileText className="size-7 text-[#8C857D]" aria-hidden />
      <p className="text-[13.5px] text-[#46413C]">{failed ? "This file could not be shown here." : `A ${fileKind(doc.mimeType).toLowerCase()} cannot be previewed in the browser.`}</p>
      <a href={href} download className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-white px-3 text-[13.5px] font-medium text-text-strong shadow-[0_0_0_1px_rgba(15,23,42,0.08)] hover:bg-[#F6F6F7]"><Download className="size-3.5" aria-hidden /> Download</a>
    </div>
  );

  return (
    <aside
      aria-label={`${row.title} preview`}
      className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[420px] flex-col overflow-y-auto bg-[#F6F6F7] p-5 shadow-[0_1px_3px_rgba(15,23,42,0.05),0_0_0_1px_rgba(15,23,42,0.05)] animate-in slide-in-from-right duration-200 lg:sticky lg:inset-auto lg:top-4 lg:z-auto lg:w-[420px] lg:min-w-[420px] lg:max-h-[calc(100vh-2rem)] lg:rounded-[12px] lg:animate-none"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-[16px] font-semibold text-text-strong">{row.title}</span>
            <StatusText status={row.status} />
          </div>
          <div className="mt-0.5 text-[13px] text-[#68625A]">{subtitle}</div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close preview" className="-mr-1 flex size-8 shrink-0 items-center justify-center rounded-[8px] text-[#68625A] hover:bg-[#F2F1F0] hover:text-text-strong"><X className="size-4" /></button>
      </div>

      <div className="mt-4 overflow-hidden rounded-[10px] bg-[#e9eef4]">
        <div className="flex h-9 items-center justify-between px-3 text-[13px] text-[#68625A]">
          <span className="font-[family-name:var(--font-plex-mono)]">{fileKind(doc.mimeType)}</span>
          {(isPdf || isImage) && <PreviewButton variant="fullscreen" href={href} title={row.title} mime={doc.mimeType} />}
        </div>
        <div className="relative h-[360px] px-1 pb-1 lg:h-[300px]">
          {isPdf ? (
            <>
              {!ready && <div className="absolute inset-0 flex items-center justify-center gap-2 text-[13px] text-[#68625A]"><Loader2 className="size-4 animate-spin" aria-hidden /> Opening…</div>}
              <PdfPages src={href} fit="width" onFirstPage={() => setReady(true)} />
            </>
          ) : isImage && !failed ? (
            // eslint-disable-next-line @next/next/no-img-element -- private, auth-gated file
            <img src={href} alt={row.title} onError={() => setFailed(true)} className="size-full rounded-[8px] object-contain" />
          ) : fallback}
        </div>
      </div>

      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 text-[13.5px]">
        <div><dt className="text-[#68625A]">Effective</dt><dd className="mt-0.5 font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums] text-text-strong">{fmtDate(doc.effectiveOn ?? doc.createdAt)}</dd></div>
        <div><dt className="text-[#68625A]">Renews</dt><dd className="mt-0.5">{renews}</dd></div>
        <div><dt className="text-[#68625A]">Cadence</dt><dd className="mt-0.5 text-text-strong">{row.kind === "required" ? row.cadence : "As needed"}</dd></div>
        <div><dt className="text-[#68625A]">Added by</dt><dd className="mt-0.5 truncate text-text-strong">{addedBy || "Unknown"}<span className="text-[#68625A]">, {fmtDate(doc.createdAt)}</span></dd></div>
      </dl>

      <div className="mt-auto flex flex-wrap items-center gap-2 pt-6">
        {manage && <span className="[&_button]:inline-flex [&_button]:h-8 [&_button]:items-center [&_button]:rounded-[8px] [&_button]:bg-white [&_button]:px-3 [&_button]:text-[13.5px] [&_button]:text-text-strong [&_button]:no-underline [&_button]:shadow-[0_0_0_1px_rgba(15,23,42,0.08)] [&_button:hover]:bg-[#F2F1F0]"><ArchiveDocument id={doc.id} personId={personId} archived={Boolean(doc.archivedAt)} /></span>}
        <a href={href} download className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-white px-3 text-[13.5px] font-medium text-text-strong shadow-[0_0_0_1px_rgba(15,23,42,0.08)] hover:bg-[#F2F1F0]"><Download className="size-3.5" aria-hidden /> Download</a>
        {manage && row.kind === "archived" && <span className="px-1"><DeleteDocument id={doc.id} personId={personId} /></span>}
        {manage && row.kind !== "archived" && (
          <button type="button" onClick={onUpload} className="ml-auto inline-flex h-8 items-center gap-1 rounded-[8px] bg-primary px-3 text-[13.5px] font-medium text-primary-foreground hover:bg-primary-hover">
            {row.renewBy ? "Upload renewal" : "Replace file"}
          </button>
        )}
      </div>
      <p className="mt-3 hidden text-[13px] text-[#8C857D] lg:block">↑ ↓ to step through files, Esc to close</p>
    </aside>
  );
}
