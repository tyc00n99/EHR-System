"use client";

import { startTransition, useActionState, useCallback, useEffect, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Download, FileText, Loader2, X } from "lucide-react";
import { cx, Select } from "@/components/kit";
import { PdfPages } from "@/components/pdf-pages";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { credentialLabel } from "@/lib/credentials";
import type { PersonnelItem, PersonnelStatus } from "@/lib/personnel-file";
import { addCredential, deleteCredential } from "../actions";
import { attachToCredential, readCredentialFile } from "../document-actions";
import { DateInput } from "@/components/date-input";
import { PreviewButton } from "../../clients/[id]/doc-preview";
import { DeleteDocument, DocumentForm } from "./panels";
import { BTN_PRIMARY, BTN_QUIET, CHIP_ROW, Dot, MONO, Tag, dateIso, type DotTone } from "./ui";

/**
 * The Compliance tab (Dec 9, 2026, Tycoon's spec): a line of counts, the next twelve months of
 * renewals as tiles, then two soft ledgers — what renews, and what is done once plus the other
 * personnel files. Any row or tile opens a 420px sheet on the right with the real document drawn
 * by the app's PDF viewer (the site's security headers refuse an iframe), its dates, and the
 * controls to record a renewal, attach paper or remove a record.
 *
 * Nothing here is satisfied without paper: "Record" always asks for the document, and a row that
 * was recorded before that rule shows as undocumented until one is attached.
 */

export interface OtherDoc { id: string; title: string; category: string; mime: string; createdAt: string; note: string | null }

const field = "h-10 w-full rounded-lg border border-line bg-card px-3 text-[14.5px] text-text outline-none focus:border-primary focus:ring-4 focus:ring-primary-soft";
const fileField = "h-10 w-full rounded-lg border border-line bg-card px-2 pt-1.5 text-[13px] file:mr-2 file:rounded file:border-0 file:bg-panel file:px-2 file:py-0.5 file:text-[13px]";
const LEDGER = "rounded-[12px] bg-[#F6F6F7] p-3 shadow-[0_1px_3px_rgba(15,23,42,0.04),0_0_0_1px_rgba(15,23,42,0.05)]";

function Label({ children, required }: { children: React.ReactNode; required?: boolean }) {
  return <div className="mb-1.5 text-[14.5px] text-text-strong">{children}{required && <span className="text-danger"> *</span>}</div>;
}

const BAD = (st: PersonnelStatus) => st === "overdue" || st === "missing" || st === "undocumented";
const STATUS: Record<PersonnelStatus, { tone: DotTone; label: string }> = {
  ok: { tone: "ok", label: "On file" }, due_soon: { tone: "warn", label: "Due soon" }, overdue: { tone: "danger", label: "Overdue" }, missing: { tone: "danger", label: "Missing" },
  undocumented: { tone: "danger", label: "No document" }, pending: { tone: "warn", label: "Pending" }, optional: { tone: "muted", label: "Not recorded" },
};
const shortLabel = (l: string) => l.replace(/ training$/i, "").replace(/^Maltreatment reporting$/i, "Maltreat.").replace(/^Annual performance evaluation$|^Performance evaluation$/i, "Eval").replace(/^Minnesota /i, "").replace(/'s license$/i, "'s lic.");
const fileKind = (mime: string) => mime === "application/pdf" ? "PDF" : mime.startsWith("image/") ? "Image" : mime.includes("word") ? "Word document" : "File";

type Open = { kind: "item"; key: string; record?: boolean } | { kind: "doc"; id: string } | null;

export function PersonnelFile({ staffId, items, aiReady, staffName, mimeOf, otherDocs, categories }: {
  staffId: string; items: PersonnelItem[]; aiReady: boolean; staffName: string;
  mimeOf: Record<string, string>; otherDocs: OtherDoc[]; categories: { value: string; label: string }[];
}) {
  const sp = useSearchParams();
  const router = useRouter();
  const [open, setOpen] = useState<Open>(() => {
    const k = sp.get("item");
    return k && items.some((i) => i.key === k) ? { kind: "item", key: k, record: sp.get("record") === "1" } : null;
  });
  const [uploading, setUploading] = useState(false);
  const close = useCallback(() => {
    setOpen(null);
    if (sp.get("item")) { const p = new URLSearchParams(sp); p.delete("item"); p.delete("record"); router.replace(`/staff/${staffId}?${p}`, { scroll: false }); }
  }, [sp, router, staffId]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  const today = new Date().toISOString().slice(0, 10);
  const inDays = (iso: string) => Math.round((Date.parse(iso + "T12:00:00Z") - Date.parse(today + "T12:00:00Z")) / 86_400_000);
  const required = items.filter((i) => i.required);
  const satisfied = required.filter((i) => i.status === "ok" || i.status === "due_soon").length;
  const bad = required.filter((i) => BAD(i.status));
  const soon = items.filter((i) => i.status === "due_soon");
  const later = items.filter((i) => i.status === "ok" && i.due && inDays(i.due) > 30 && inDays(i.due) <= 365);
  const renewing = items.filter((i) => i.renews !== "never" && (i.required || i.status !== "optional"));
  const notRecordedExtras = items.filter((i) => i.renews !== "never" && !i.required && i.status === "optional");
  const once = items.filter((i) => i.renews === "never");

  // Twelve month tiles from this month; each lists the items due inside it.
  const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 + i, 1)); return { key: d.toISOString().slice(0, 7), label: d.toLocaleString("en-US", { month: "short", timeZone: "UTC" }) + (d.getUTCMonth() === 0 && i > 0 ? " ’" + String(d.getUTCFullYear()).slice(2) : "") }; });
  const byMonth = new Map<string, PersonnelItem[]>();
  for (const i of items) if (i.due) { const k = inDays(i.due) < 0 ? months[0].key : i.due.slice(0, 7); if (inDays(i.due) < 365) byMonth.set(k, [...(byMonth.get(k) ?? []), i]); }

  const openItem = open?.kind === "item" ? items.find((i) => i.key === open.key) ?? null : null;
  const openDoc = open?.kind === "doc" ? otherDocs.find((d) => d.id === open.id) ?? null : null;
  const pick = (key: string, record?: boolean) => setOpen({ kind: "item", key, record });

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-[15px]">
          <span className="text-[#46413C]"><b className={cx("font-semibold", bad.length ? "text-[#A62B2B]" : "text-[#1A1816]")}>{satisfied} of {required.length}</b> required on file</span>
          {bad.length > 0 && <span className="font-medium text-[#A62B2B]">{bad.length} overdue or missing</span>}
          {soon.length > 0 && <span className="font-medium text-[#9A5B13]">{soon.length} due within 30 days</span>}
          <span className="text-[#68625A]">{later.length} renewing later this year</span>
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <button type="button" onClick={() => setUploading(true)} className={BTN_QUIET}>+ Upload other document</button>
          <button type="button" onClick={() => pick("annual_training", true)} className={BTN_PRIMARY}>+ Record training</button>
        </div>
      </div>

      <div className="mb-7">
        <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
          <div className="text-[16px] font-semibold text-[#1A1816]">Upcoming 12-month renewals</div>
          <div className="text-[13.5px] text-[#68625A]">Click any renewal to open and update</div>
        </div>
        <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6 lg:grid-cols-12">
          {months.map((m) => {
            const due = byMonth.get(m.key) ?? [];
            const urgent = due.some((i) => i.status === "due_soon" || BAD(i.status));
            return (
              <div key={m.key} className={cx("min-h-[84px] min-w-0 rounded-[8px] px-2 py-2", urgent ? "bg-[#FCF6EC]" : "bg-[#F6F6F7]")}>
                <div className={cx("text-[12.5px]", MONO, urgent ? "font-medium text-[#9A5B13]" : "text-[#8C857D]")}>{m.label}</div>
                {due.map((it) => (
                  <button key={it.key} type="button" onClick={() => pick(it.key)} title={`${it.label}, ${dateIso(it.due)}`}
                    className={cx("mt-1.5 block w-full truncate rounded-[6px] px-1.5 py-0.5 text-left text-[13px] font-medium hover:brightness-95", BAD(it.status) ? "bg-[#FBF1F1] text-[#A62B2B]" : it.status === "due_soon" ? "bg-[#fef3c7] text-[#9A5B13]" : "bg-[#EBF4EF] text-[#2F6B4F]")}>
                    {shortLabel(it.label)}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      </div>

      <div className="grid items-start gap-[26px] lg:grid-cols-2">
        <section className={LEDGER}>
          <div className="flex items-baseline justify-between px-2 pb-2.5 pt-1"><div className="text-[16px] font-semibold text-[#1A1816]">Annual &amp; expiring</div><span className="text-[13.5px] text-[#68625A]">{renewing.length} item{renewing.length === 1 ? "" : "s"}</span></div>
          <ul className="space-y-1.5">
            {renewing.map((it) => {
              const last = it.records[0]?.completedOn;
              return (
                <li key={it.key}>
                  <button type="button" onClick={() => pick(it.key)} className={cx(CHIP_ROW, "flex w-full items-center gap-3 px-3.5 py-3 text-left hover:bg-[#F2F1F0]", openItem?.key === it.key && "bg-row-selected shadow-[inset_3px_0_0_var(--accent-clay)]")}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium text-[#1A1816]">{it.label}</span>
                      <span className="block text-[13.5px] text-[#68625A]">{last ? `Last ${dateIso(last)}` : it.status === "optional" ? "Not recorded" : "Never recorded"}</span>
                    </span>
                    {BAD(it.status) ? <Tag tone="danger">{it.due ? `Overdue ${dateIso(it.due)}` : STATUS[it.status].label}</Tag>
                      : it.status === "due_soon" ? <Tag tone="warn">Due {dateIso(it.due)}</Tag>
                      : it.due ? <span className={cx("text-[14px] text-[#46413C]", MONO)}>{dateIso(it.due)}</span>
                      : <span className="text-[13.5px] text-[#8C857D]">{STATUS[it.status].label}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          {notRecordedExtras.length > 0 && (
            <div className="px-2 pt-3 text-[13.5px] text-[#68625A]">
              Not tracked: {notRecordedExtras.map((it, i) => <span key={it.key}>{i > 0 && ", "}<button type="button" onClick={() => pick(it.key)} className="font-medium text-clay-text hover:underline">{it.label}</button></span>)}
            </div>
          )}
        </section>

        <section className={LEDGER}>
          <div className="flex items-baseline justify-between px-2 pb-2.5 pt-1"><div className="text-[16px] font-semibold text-[#1A1816]">One-time &amp; other files</div><span className="text-[13.5px] text-[#68625A]">{once.filter((i) => i.required).length} required{otherDocs.length ? `, ${otherDocs.length} other` : ""}</span></div>
          <ul className="space-y-1.5">
            {once.map((it) => {
              const st = it.type?.startsWith("first_") && it.status === "ok" ? { tone: "ok" as DotTone, label: "Recorded" } : STATUS[it.status];
              return (
                <li key={it.key}>
                  <button type="button" onClick={() => pick(it.key)} className={cx(CHIP_ROW, "flex w-full items-center gap-3 px-3.5 py-3 text-left hover:bg-[#F2F1F0]", openItem?.key === it.key && "bg-row-selected shadow-[inset_3px_0_0_var(--accent-clay)]")}>
                    <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-[#1A1816]">{it.label}</span>
                    <span className="hidden text-[13.5px] text-[#8C857D] sm:inline">One-time</span>
                    <Dot tone={st.tone} className="w-[104px] justify-end">{st.label}</Dot>
                  </button>
                </li>
              );
            })}
            {otherDocs.map((d) => (
              <li key={d.id}>
                <button type="button" onClick={() => setOpen({ kind: "doc", id: d.id })} className={cx(CHIP_ROW, "flex w-full items-center gap-3 px-3.5 py-3 text-left hover:bg-[#F2F1F0]", openDoc?.id === d.id && "bg-row-selected shadow-[inset_3px_0_0_var(--accent-clay)]")}>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-medium text-[#1A1816]">{d.title}</span>
                    <span className="block text-[13.5px] text-[#68625A]">{d.category}</span>
                  </span>
                  <span className="hidden text-[13.5px] text-[#8C857D] sm:inline">As needed</span>
                  <span className="w-[104px] text-right text-[13.5px] font-medium text-clay-text">Preview ›</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {(openItem || openDoc) && (
        <>
          <div aria-hidden className="fixed inset-0 z-40 bg-black/10 lg:bg-transparent" onClick={close} />
          <aside aria-label="Document preview" className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[420px] flex-col overflow-y-auto bg-[#F6F6F7] p-5 shadow-[-12px_0_32px_rgba(15,23,42,0.10),0_0_0_1px_rgba(15,23,42,0.05)] animate-in slide-in-from-right duration-200">
            {openItem && <ItemSheet key={`${openItem.key}-${open?.kind === "item" && open.record ? 1 : 0}`} staffId={staffId} item={openItem} aiReady={aiReady} staffName={staffName} mimeOf={mimeOf} startRecording={open?.kind === "item" && Boolean(open.record)} onClose={close} today={today} />}
            {openDoc && <DocSheet key={openDoc.id} staffId={staffId} doc={openDoc} onClose={close} />}
          </aside>
        </>
      )}

      <Dialog open={uploading} onOpenChange={setUploading}>
        <DialogContent overlayClassName="bg-black/20 supports-backdrop-filter:backdrop-blur-sm" className="w-[calc(100%-2rem)] p-0 sm:max-w-[720px]">
          <DialogTitle className="border-b border-line px-6 py-4 text-[17px] font-semibold text-text-strong">Upload other document</DialogTitle>
          <div className="px-6 py-5">
            <p className="mb-4 text-[14px] text-[#68625A]">Employment and tax forms, policy acknowledgments, anything not tied to one item in the file.</p>
            <DocumentForm staffId={staffId} categories={categories} onDone={() => setUploading(false)} />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The mat the real file is drawn on: pdf.js for PDFs, an <img> for photos, a download for the rest. */
function Preview({ href, title, mime }: { href: string; title: string; mime: string }) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const isPdf = mime === "application/pdf", isImage = mime.startsWith("image/");
  return (
    <div className="mt-4 overflow-hidden rounded-[10px] bg-[#e9eef4]">
      <div className="flex h-9 items-center justify-between px-3 text-[13px] text-[#68625A]">
        <span className={MONO}>{fileKind(mime)}</span>
        {(isPdf || isImage) && <PreviewButton variant="fullscreen" href={href} title={title} mime={mime} />}
      </div>
      <div className="relative h-[320px] px-1 pb-1">
        {isPdf ? (
          <>
            {!ready && <div className="absolute inset-0 flex items-center justify-center gap-2 text-[13px] text-[#68625A]"><Loader2 className="size-4 animate-spin" aria-hidden /> Opening…</div>}
            <PdfPages src={href} fit="width" onFirstPage={() => setReady(true)} />
          </>
        ) : isImage && !failed ? (
          // eslint-disable-next-line @next/next/no-img-element -- private, auth-gated file
          <img src={href} alt={title} onError={() => setFailed(true)} className="size-full rounded-[8px] object-contain" />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <FileText className="size-7 text-[#8C857D]" aria-hidden />
            <p className="text-[13.5px] text-[#46413C]">{failed ? "This file could not be shown here." : `A ${fileKind(mime).toLowerCase()} cannot be previewed in the browser.`}</p>
            <a href={href} download className={BTN_QUIET}><Download className="size-3.5" aria-hidden /> Download</a>
          </div>
        )}
      </div>
    </div>
  );
}

function SheetHead({ title, status, subtitle, onClose }: { title: string; status?: React.ReactNode; subtitle?: string; onClose: () => void }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5"><span className="text-[17px] font-semibold text-[#1A1816]">{title}</span>{status}</div>
        {subtitle && <div className="mt-0.5 text-[13.5px] text-[#68625A]">{subtitle}</div>}
      </div>
      <button type="button" onClick={onClose} aria-label="Close (Esc)" className="-mr-1 flex size-8 shrink-0 items-center justify-center rounded-[8px] text-[#68625A] hover:bg-[#F2F1F0] hover:text-[#1A1816]"><X className="size-4" /></button>
    </div>
  );
}

function ItemSheet({ staffId, item, aiReady, staffName, mimeOf, startRecording, onClose, today }: { staffId: string; item: PersonnelItem; aiReady: boolean; staffName: string; mimeOf: Record<string, string>; startRecording: boolean; onClose: () => void; today: string }) {
  const [recording, setRecording] = useState(startRecording && Boolean(item.type));
  const [history, setHistory] = useState(false);
  const latest = item.records[0];
  const doc = latest?.documents[0];
  const href = doc ? `/staff/${staffId}/documents/${doc.id}` : null;
  const mime = doc ? mimeOf[doc.id] ?? "application/pdf" : "";
  const st = item.type?.startsWith("first_") && item.status === "ok" ? { tone: "ok" as DotTone, label: "Recorded" } : STATUS[item.status];
  const left = item.due ? Math.round((Date.parse(item.due + "T12:00:00Z") - Date.parse(today + "T12:00:00Z")) / 86_400_000) : null;
  const subtitle = [doc ? fileKind(mime) : null, item.due ? `${item.renews === "expiry" ? "Expires" : "Renews"} ${dateIso(item.due)}` : item.renews === "never" ? "One-time" : null].filter(Boolean).join(", ");
  const actionLabel = !item.records.length ? "Record" : item.renews === "never" ? "Replace" : "Record renewal";

  return (
    <div className="flex min-h-full flex-col">
      <SheetHead title={item.label} status={<Dot tone={st.tone}>{st.label}</Dot>} subtitle={subtitle || undefined} onClose={onClose} />

      {!item.type ? (
        <p className="mt-5 text-[14px] text-[#46413C]">{item.detail} This comes from the staff record; change it with Edit at the top.</p>
      ) : recording ? (
        <RecordForm staffId={staffId} item={item} aiReady={aiReady} staffName={staffName} onDone={() => setRecording(false)} />
      ) : (<>
        {href ? <Preview href={href} title={item.label} mime={mime} />
          : latest ? <div className="mt-4 rounded-[10px] bg-[#e9eef4] p-4"><p className="mb-3 text-[13.5px] text-[#46413C]">{item.type?.startsWith("first_") ? "The date is what counts. An observation note can be attached." : "No document is attached, so this does not count as on file yet."}</p><AttachForm staffId={staffId} credentialId={latest.id} /></div>
          : <div className="mt-4 rounded-[10px] bg-[#e9eef4] px-4 py-8 text-center text-[13.5px] text-[#46413C]">Nothing recorded yet.</div>}

        {latest && (
          <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 text-[14px]">
            <div><dt className="text-[#68625A]">{item.type === "background_study" ? "Submitted" : item.type === "background_study_results" ? "Received" : item.type?.startsWith("first_") ? "Contact date" : "Completed"}</dt><dd className={cx("mt-0.5 text-[#1A1816]", MONO)}>{dateIso(latest.completedOn)}</dd></div>
            <div><dt className="text-[#68625A]">{item.renews === "expiry" ? "Expires" : "Next due"}</dt><dd className={cx("mt-0.5", item.due ? MONO : "", item.status === "due_soon" ? "text-[#9A5B13]" : BAD(item.status) ? "text-[#A62B2B]" : "text-[#1A1816]")}>{item.due ? <>{dateIso(item.due)}{left != null && left >= 0 && left <= 90 ? ` (${left}d)` : left != null && left < 0 ? ` (${-left}d over)` : ""}</> : <span className="text-[#68625A]">One-time</span>}</dd></div>
            {latest.hours && <div><dt className="text-[#68625A]">Hours</dt><dd className={cx("mt-0.5 text-[#1A1816]", MONO)}>{Number(latest.hours).toFixed(1)} hrs</dd></div>}
            {(item.needsInstructor || latest.instructor) && <div><dt className="text-[#68625A]">Trainer</dt><dd className={cx("mt-0.5", latest.instructor ? "text-[#1A1816]" : "text-[#A62B2B]")}>{latest.instructor ?? "Not named"}</dd></div>}
            {latest.note && <div className="col-span-2"><dt className="text-[#68625A]">{item.type === "position_requirements" ? "Source" : "Note"}</dt><dd className="mt-0.5 text-[#46413C]">{latest.note}</dd></div>}
          </dl>
        )}

        {history && item.records.length > 1 && (
          <ul className="mt-5 space-y-1.5">
            {item.records.slice(1).map((r) => (
              <li key={r.id} className={cx(CHIP_ROW, "flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[13.5px] text-[#68625A]")}>
                <span className={cx("text-[#1A1816]", MONO)}>{dateIso(r.completedOn)}</span>
                {r.hours && <span className={MONO}>{r.hours} h</span>}
                {r.instructor && <span>{r.instructor}</span>}
                {r.documents[0] ? <a href={`/staff/${staffId}/documents/${r.documents[0].id}`} target="_blank" rel="noopener" className="font-medium text-clay-text hover:underline">Open</a> : <span className="text-[#A62B2B]">no document</span>}
                <RemoveRecord id={r.id} staffId={staffId} />
              </li>
            ))}
          </ul>
        )}

        <div className="mt-auto pt-6">
          <div className="flex flex-wrap items-center gap-2">
            {item.records.length > 1 && <button type="button" onClick={() => setHistory((h) => !h)} className={BTN_QUIET}>History ({item.records.length - 1})</button>}
            {href && <a href={href} download className={BTN_QUIET}><Download className="size-3.5" aria-hidden /> Download</a>}
            <button type="button" onClick={() => setRecording(true)} className={cx(BTN_PRIMARY, "ml-auto")}>{actionLabel}</button>
          </div>
          {latest && <div className="mt-3 text-[13px] text-[#8C857D]">Recorded {dateIso(latest.createdAt)}<RemoveRecord id={latest.id} staffId={staffId} /></div>}
        </div>
      </>)}
    </div>
  );
}

function DocSheet({ staffId, doc, onClose }: { staffId: string; doc: OtherDoc; onClose: () => void }) {
  const href = `/staff/${staffId}/documents/${doc.id}`;
  return (
    <div className="flex min-h-full flex-col">
      <SheetHead title={doc.title} subtitle={`${fileKind(doc.mime)}, ${doc.category}`} onClose={onClose} />
      <Preview href={href} title={doc.title} mime={doc.mime} />
      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 text-[14px]">
        <div><dt className="text-[#68625A]">Filed</dt><dd className={cx("mt-0.5 text-[#1A1816]", MONO)}>{dateIso(doc.createdAt)}</dd></div>
        <div><dt className="text-[#68625A]">Renews</dt><dd className="mt-0.5 text-[#68625A]">As needed</dd></div>
        {doc.note && <div className="col-span-2"><dt className="text-[#68625A]">Note</dt><dd className="mt-0.5 text-[#46413C]">{doc.note}</dd></div>}
      </dl>
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-6">
        <a href={href} download className={BTN_QUIET}><Download className="size-3.5" aria-hidden /> Download</a>
        <span className="ml-auto"><DeleteDocument id={doc.id} staffId={staffId} /></span>
      </div>
    </div>
  );
}

/** A small mark beside a field the document filled in, so the reviewer knows which values to check. */
function FromDoc({ on }: { on: boolean }) {
  return on ? <span className="ml-1.5 rounded bg-primary-soft px-1.5 py-px text-[13px] font-medium text-primary">from document</span> : null;
}

/** What paper each item wants, in the licensor's terms (Sept 28, 2026, user: one generic sentence fitted none of them). */
const DOC_HINT: Record<string, string> = {
  application: "The completed employment application, signed and dated.",
  duties_acknowledgment: "The job description signed by the employee to show they received it.",
  position_requirements: "Optional: the diploma, licence or resume if there is one, or describe the source below.",
  qualifications: "Proof of the qualifications the position requires: transcript, licence, certificate or the verified resume.",
  background_study: "The NETStudy 2.0 submission confirmation, showing the date the study was submitted.",
  background_study_results: "The DHS determination letter: cleared, set aside, or the notice received.",
  orientation: "The orientation record signed by the employee and the trainer, listing what was covered.",
  maltreatment_reporting: "The training certificate or sign-in sheet, with the trainer named below.",
  annual_training: "The certificate, agenda or sign-in sheet for the training, with hours and the trainer.",
  evaluation: "The signed performance evaluation.",
  first_supervised_contact: "Optional: the observation note from that contact, if one was written. The date is what counts.",
  first_unsupervised_contact: "Optional: the observation note from that contact, if one was written. The date is what counts.",
  drivers_license: "A copy of the licence, front side, showing the expiry date.",
  auto_insurance: "The current insurance card or declaration page.",
  first_aid: "The certificate, showing the expiry date.",
  cpr: "The certificate, showing the expiry date.",
  other: "The certificate or record that shows it.",
};

function RecordForm({ staffId, item, aiReady, staffName, onDone }: { staffId: string; item: PersonnelItem; aiReady: boolean; staffName: string; onDone: () => void }) {
  const [state, action, pending] = useActionState(addCredential.bind(null, staffId), {});
  // Reading the document is its own action: choosing a file sends it to the reader, and the
  // fields below fill in from what it returns. The file is uploaded again with the form; the text
  // read here rides along in hidden inputs so the page is read once.
  const [rs, runRead, reading] = useActionState(readCredentialFile.bind(null, staffId, item.type ?? ""), {});
  const e = state.errors ?? {};
  useEffect(() => {
    if (state.ok) { toast.success("Recorded."); onDone(); }
    else if (state.message) toast.error(state.message);
  }, [state, onDone]);
  const dated = item.renews === "expiry";
  const sourceOk = item.type === "position_requirements";
  const dateOnly = Boolean(item.type?.startsWith("first_"));
  const dateLabel = item.type === "background_study" ? "Date submitted" : item.type === "background_study_results" ? "Date results received from DHS" : item.type?.startsWith("first_") ? "Date of first contact" : "Date completed";

  const r = rs.read;
  const noteFromDoc = r ? [
    r.backgroundResult && item.type === "background_study_results" ? `DHS determination: ${r.backgroundResult.replace("_", " ")}` : null,
    r.issuer, r.certificateNumber ? `Cert. ${r.certificateNumber}` : null,
  ].filter(Boolean).join(", ") : "";
  const has = (v: unknown) => v != null && v !== "";

  return (
    <form action={action} className="mt-4 rounded-[10px] bg-white p-4 shadow-[0_0_0_1px_rgba(15,23,42,0.06)]">
      <input type="hidden" name="type" value={item.type ?? ""} />
      <input type="hidden" name="extractedText" value={r?.text ?? ""} />
      <input type="hidden" name="extractionSummary" value={r?.summary ?? ""} />
      <div className="mb-4 text-[15px] font-semibold text-text-strong">{item.records.length ? (item.renews === "never" ? "Replace" : "Record renewal") : "Record"}, {item.label}</div>

      <div className="mb-4">
        <Label required={!sourceOk && !dateOnly}>Document</Label>
        <input
          name="file" type="file" required={!sourceOk && !dateOnly} accept=".pdf,image/*,.doc,.docx" className={fileField}
          onChange={(ev) => { const f = ev.currentTarget.files?.[0]; if (f && aiReady) { const fd = new FormData(); fd.append("file", f); startTransition(() => runRead(fd)); } }}
        />
        <p className="mt-1 text-[13px] text-muted-foreground">
          {DOC_HINT[item.type ?? "other"] ?? DOC_HINT.other}
          {aiReady ? " Choose it first and the fields fill in from the page." : ""}
        </p>
        {e.file && <p className="mt-1 text-[13px] text-danger">{e.file}</p>}
        {reading && <p className="mt-2 flex items-center gap-2 text-[13.5px] text-primary"><span className="inline-block size-3.5 animate-spin rounded-full border-2 border-primary border-t-transparent" /> Reading {rs.fileName ?? "the document"}…</p>}
        {!reading && rs.readId && (
          <div className={cx("mt-2 rounded-lg px-3 py-2.5 text-[13.5px]", r ? "bg-ok-soft text-ok" : "bg-warn-soft text-warn")}>
            {r ? (
              <>
                <div className="font-medium">Read {rs.fileName}. Check the fields before saving.</div>
                {r.summary && <div className="mt-0.5">{r.summary}</div>}
                {rs.nameOk === false && <div className="mt-1 font-medium text-danger">The name on the document ({r.personName}) is not {staffName}. Make sure this is the right file and the right person.</div>}
                {rs.looksLike && <div className="mt-1 font-medium text-danger">This looks like “{credentialLabel(rs.looksLike as never)}” rather than “{item.label}”.</div>}
                {r.notes && <div className="mt-1">Reviewer note: {r.notes}</div>}
              </>
            ) : <div>{rs.message}</div>}
          </div>
        )}
      </div>

      <div key={rs.readId ?? 0} className="grid gap-4">
        <div className="md:col-span-2">
          <Label required>Title<FromDoc on={has(r?.title)} /></Label>
          <input name="title" required defaultValue={r?.title ?? item.label} className={field} />
          {e.title && <p className="mt-1 text-[13px] text-danger">{e.title}</p>}
        </div>
        <div>
          <Label required>{dateLabel}<FromDoc on={has(r?.completedOn)} /></Label>
          <DateInput name="completedOn" required defaultValue={r?.completedOn ?? ""} className="w-full" />
          {e.completedOn && <p className="mt-1 text-[13px] text-danger">{e.completedOn}</p>}
        </div>
        {dated && (
          <div>
            <Label>Expires on<FromDoc on={has(r?.expiresOn)} /></Label>
            <DateInput name="expiresOn" defaultValue={r?.expiresOn ?? ""} className="w-full" />
            {e.expiresOn && <p className="mt-1 text-[13px] text-danger">{e.expiresOn}</p>}
          </div>
        )}
        {item.needsInstructor && (<>
          <div>
            <Label required>Trainer or instructor<FromDoc on={has(r?.instructor)} /></Label>
            <input name="instructor" required placeholder="Who delivered it" defaultValue={r?.instructor ?? ""} className={field} />
            {e.instructor && <p className="mt-1 text-[13px] text-danger">{e.instructor}</p>}
          </div>
          <div>
            <Label>Hours<FromDoc on={has(r?.hours)} /></Label>
            <input name="hours" type="number" step="0.5" min={0} defaultValue={r?.hours ?? ""} className={field} />
            {e.hours && <p className="mt-1 text-[13px] text-danger">{e.hours}</p>}
          </div>
        </>)}
        {item.type?.startsWith("first_") && (
          <div className="md:col-span-2">
            <Label required>Person served and, for supervised contact, who supervised</Label>
            <input name="note" required placeholder="Jordan Abelard, supervised by Maria Peters" className={field} />
          </div>
        )}
        {item.type === "evaluation" && (
          <div>
            <Label required>Frequency</Label>
            <Select name="renewMonths" defaultValue="12">
              <option value="12">Annually</option>
              <option value="3">Quarterly</option>
            </Select>
            <p className="mt-1 text-[13px] text-muted-foreground">Sets when the next one is due.</p>
          </div>
        )}
        {sourceOk && (
          <div className="md:col-span-2">
            <Label required>Source<FromDoc on={has(noteFromDoc)} /></Label>
            <input name="note" defaultValue={noteFromDoc} placeholder="How they meet the requirements — e.g. HS diploma on file; 2 years' experience per the application" className={field} />
            {e.note && <p className="mt-1 text-[13px] text-danger">{e.note}</p>}
          </div>
        )}
        {!sourceOk && !item.type?.startsWith("first_") && (
          <div className="md:col-span-2">
            <Label>Note<FromDoc on={has(noteFromDoc)} /></Label>
            <input name="note" defaultValue={noteFromDoc} placeholder="Provider, certificate number, or what was covered" className={field} />
          </div>
        )}
      </div>
      <div className="mt-4 flex items-center gap-2">
        <button disabled={pending || reading} className="h-10 rounded-lg bg-primary px-4 text-[14.5px] font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-60">{pending ? "Saving…" : "Save"}</button>
        <button type="button" onClick={onDone} className="h-10 px-3 text-[14.5px] text-muted-foreground hover:text-text-strong">Cancel</button>
      </div>
    </form>
  );
}

function AttachForm({ staffId, credentialId, compact }: { staffId: string; credentialId: string; compact?: boolean }) {
  const [state, action, pending] = useActionState(attachToCredential.bind(null, staffId, credentialId), {});
  useEffect(() => {
    if (state.ok) toast.success(state.message ?? "Attached.");
    else if (state.message) toast.error(state.message);
  }, [state]);
  return (
    <form action={action} className={cx("flex items-center gap-2", !compact && "rounded-lg border border-danger/40 bg-danger-soft/40 p-2")}>
      <input name="file" type="file" required accept=".pdf,image/*,.doc,.docx" aria-label="Attach a document" className={cx(fileField, "h-9 max-w-[320px]")} />
      <button disabled={pending} className="h-9 shrink-0 rounded-lg border border-line bg-card px-3 text-[14px] font-medium text-text-strong hover:bg-hover disabled:opacity-60">{pending ? "Attaching…" : "Attach"}</button>
      {state.errors?.file && <span className="text-[13px] text-danger">{state.errors.file}</span>}
    </form>
  );
}

function RemoveRecord({ id, staffId }: { id: string; staffId: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => { if (confirm("Remove this record? Its documents stay in the file.")) start(() => deleteCredential(id, staffId)); }}
      className="ml-2 text-[13px] font-medium text-danger hover:underline disabled:opacity-50"
    >
      Remove
    </button>
  );
}
