"use client";

import { ChevronDown, ChevronUp, Lock, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { SelectMenu } from "@/components/select-menu";
import type { DocumentType } from "@/db/schema";
import { RENEW_OPTIONS } from "@/lib/client-documents";
import { saveDocumentTypes } from "./actions";
import { useDirty } from "./dirty";
import { FIELD, FormNote, GreenButton, QuietButton, SplitRow, cx } from "./ui";
import "./settings.css";

interface Row { id?: string; label: string; required: boolean; locked: boolean; renewMonths: number | null; remove?: boolean; tmp: string; /** The row is on the "Custom months" choice: a typed number of months (Sept 24, 2026). */ custom?: boolean }

const fromTypes = (types: DocumentType[]): Row[] => types.filter((t) => t.active).map((t) => ({ id: t.id, label: t.label, required: t.required, locked: t.locked, renewMonths: t.renewMonths, tmp: t.id, custom: t.renewMonths != null && !RENEW_OPTIONS.some((o) => o.months === t.renewMonths) }));
const wire = (rows: Row[]) => rows.map(({ id, label, required, renewMonths, remove }) => ({ id, label: label.trim(), required, renewMonths, remove: Boolean(remove) }));

/**
 * The agency's list of client document types (Dec 14, 2026 look): which are required on every
 * client's checklist, how often each renews, and the order. The Minnesota 245D minimum stays required
 * and locked. One Save writes it all through `saveDocumentTypes` (audited).
 */
export function DocumentTypesEditor({ types, onDone }: { types: DocumentType[]; /** Set when the editor sits in a window over another screen (the client Documents tab, Sept 24, 2026): called after a save and on Cancel. */ onDone?: () => void }) {
  const router = useRouter();
  const loaded = useMemo(() => fromTypes(types), [types]);
  const [rows, setRows] = useState<Row[]>(loaded);
  const [state, submit, pending] = useActionState(saveDocumentTypes, {});
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state.ok) { toast.success("Document list saved."); router.refresh(); onDone?.(); } else if (state.message && !state.errors) toast.error(state.message); }, [state, router, onDone]);

  const baseJson = JSON.stringify(wire(loaded));
  const nowWire = wire(rows);
  const changes = useMemo(() => {
    const before = JSON.parse(baseJson) as ReturnType<typeof wire>;
    let n = 0;
    nowWire.forEach((r, i) => { const b = r.id ? before.find((x) => x.id === r.id) : undefined; if (!b) n++; else if (JSON.stringify(b) !== JSON.stringify(r) || before.indexOf(b) !== i) n++; });
    return n;
  }, [baseJson, nowWire]);
  useDirty("documents", "Client Documents", onDone ? 0 : changes, () => form.current?.requestSubmit(), () => setRows(loaded));

  const patch = (tmp: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.tmp === tmp ? { ...r, ...p } : r)));
  const add = () => setRows((rs) => [...rs, { label: "", required: true, locked: false, renewMonths: 12, tmp: `new-${rs.length}-${rs.map((r) => r.tmp).join("").length}` }]);
  const move = (tmp: string, by: -1 | 1) => setRows((rs) => {
    const live = rs.filter((r) => !r.remove);
    const i = live.findIndex((r) => r.tmp === tmp), j = i + by;
    if (i < 0 || j < 0 || j >= live.length) return rs;
    const next = [...live];
    [next[i], next[j]] = [next[j], next[i]];
    return [...next, ...rs.filter((r) => r.remove)];
  });
  const live = rows.filter((r) => !r.remove);

  const [drag, setDrag] = useState<string | null>(null);
  const onDrop = (e: DragEvent, target: string) => {
    e.preventDefault();
    if (!drag || drag === target) return;
    setRows((rs) => { const from = rs.findIndex((r) => r.tmp === drag), to = rs.findIndex((r) => r.tmp === target); if (from < 0 || to < 0) return rs; const next = [...rs]; const [m] = next.splice(from, 1); next.splice(to, 0, m); return next; });
    setDrag(null);
  };

  const body: ReactNode = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13.5px] text-[var(--st-ink2)]">Drag or reorder checklist items</p>
        <QuietButton type="button" onClick={add} className="h-8"><Plus size={14} />Add document type</QuietButton>
      </div>
      <div className="relative mt-3 overflow-x-auto">
        <div className="min-w-[560px]">
          <div className="grid grid-cols-[40px_minmax(0,1fr)_200px_92px] items-center gap-x-3 border-b border-[var(--st-line)] pb-2.5 text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[var(--st-ink2)]">
            <span>Req</span><span>Document type</span><span>Renewal cadence</span><span className="text-right">Order</span>
          </div>
          {live.map((r, i) => (
            <div key={r.tmp} draggable onDragStart={() => setDrag(r.tmp)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDrop(e, r.tmp)}
              className={cx("grid grid-cols-[40px_minmax(0,1fr)_200px_92px] items-center gap-x-3 border-b border-[var(--st-line)] py-2", drag === r.tmp && "opacity-40")}>
              <button type="button" role="checkbox" disabled={r.locked} onClick={() => patch(r.tmp, { required: !r.required })} aria-checked={r.required} aria-label={`${r.label || "Document"} required`} title={r.locked ? "Part of the Minnesota 245D minimum" : undefined}
                className={cx("inline-flex size-[22px] items-center justify-center rounded-md border-[1.5px] transition-colors duration-150", r.required ? (r.locked ? "border-[var(--st-ink2)] bg-[var(--st-ink2)]" : "border-[var(--st-green)] bg-[var(--st-green)]") : "border-[var(--st-line2)] bg-[var(--st-sheet)] hover:border-[var(--st-ink2)]", r.locked && "cursor-default")}>
                {r.required && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M20 6 9 17l-5-5" /></svg>}
              </button>
              <div className="flex min-w-0 items-center gap-2">
                <input value={r.label} onChange={(e) => patch(r.tmp, { label: e.target.value })} placeholder="Name the document" aria-label="Document name" className="own-focus h-9 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 text-[16px] font-medium text-[var(--st-ink)] placeholder:font-normal placeholder:text-[var(--st-hint)] hover:border-[var(--st-line2)] focus:border-[var(--st-green)] focus:outline-none sm:text-[14.5px]" />
                {r.locked && <span className="shrink-0 rounded-md bg-[var(--st-canvas)] px-1.5 py-0.5 text-[12px] font-medium text-[var(--st-ink2)] ring-1 ring-inset ring-[var(--st-line2)]">245D</span>}
              </div>
              <span className="flex min-w-0 items-center gap-2">
                <SelectMenu aria-label="Renewal cadence" value={r.custom ? "custom" : r.renewMonths == null ? "once" : String(r.renewMonths)} className={cx(FIELD, "h-9 pr-8", r.custom ? "w-[112px]" : "w-full")}
                  onChange={(e) => { const v = e.target.value; patch(r.tmp, v === "custom" ? { custom: true, renewMonths: r.renewMonths ?? 24 } : { custom: false, renewMonths: v === "once" ? null : Number(v) }); }}>
                  {RENEW_OPTIONS.map((o) => <option key={o.label} value={o.months == null ? "once" : String(o.months)}>{o.label}</option>)}
                  <option value="custom">Custom months</option>
                </SelectMenu>
                {r.custom && <input type="number" min={1} max={120} value={r.renewMonths ?? ""} onChange={(e) => patch(r.tmp, { renewMonths: e.target.value ? Math.max(1, Math.min(120, Number(e.target.value))) : null })} aria-label="Months between renewals" required className={cx(FIELD, "st-mono h-9 w-[72px] px-2 text-center")} />}
              </span>
              <span className="flex items-center justify-end gap-0.5 text-[var(--st-ink2)]">
                <IconBtn label="Move up" disabled={i === 0} onClick={() => move(r.tmp, -1)}><ChevronUp size={16} /></IconBtn>
                <IconBtn label="Move down" disabled={i === live.length - 1} onClick={() => move(r.tmp, 1)}><ChevronDown size={16} /></IconBtn>
                {r.locked
                  ? <span className="flex size-7 items-center justify-center text-[var(--st-hint)]" title="Locked Minnesota 245D minimum"><Lock size={14} /><span className="sr-only">Locked</span></span>
                  : <IconBtn label="Remove" onClick={() => (r.id ? patch(r.tmp, { remove: true }) : setRows((rs) => rs.filter((x) => x.tmp !== r.tmp)))} danger><Trash2 size={15} /></IconBtn>}
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <GreenButton type="submit" disabled={pending}>{pending ? "Saving…" : "Save document list"}</GreenButton>
        {onDone && <QuietButton type="button" onClick={onDone}>Cancel</QuietButton>}
        <FormNote state={state} />
      </div>
    </>
  );

  return (
    <form ref={form} action={submit}>
      <input type="hidden" name="types" value={JSON.stringify(nowWire)} />
      {onDone ? body : <SplitRow id="docs-list" title="Required Documents" description="Ticked items appear on every client's Documents checklist. Minnesota 245D minimums remain locked." last wide>{body}</SplitRow>}
    </form>
  );
}

function IconBtn({ label, onClick, disabled, danger, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: ReactNode }) {
  return <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled} className={cx("flex size-7 items-center justify-center rounded-md transition-[background-color,color,transform] duration-150 hover:bg-[var(--st-canvas)] active:scale-[0.96] disabled:opacity-30", danger ? "text-[var(--st-danger)]" : "hover:text-[var(--st-ink)]")}>{children}</button>;
}
