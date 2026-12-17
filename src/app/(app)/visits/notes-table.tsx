"use client";

import Link from "next/link";
import { useCallback, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { X } from "lucide-react";
import type { PillOption } from "@/components/filter-pill";
import { matchesNoteQuery, writeNotesFilters, type NotesUrlFilters } from "@/lib/notes-filter";
import { FullScreenNoteReader } from "@/components/fullscreen-note-reader";
import { shortService } from "@/lib/short-service";
import { VisitsTable, type NotesPeriod, type NotesSegment, type VisitRow } from "./visits-table";

/**
 * The agency-wide Notes page (Dec 17, 2026, "Notes table 10 of 10"): the shared `VisitsTable` with
 * the Client column on. Every server filter is the URL (the segment, dates, Client / Caregiver /
 * Service headers); Status and EVV filter the loaded rows in the browser. A click opens the note
 * full screen.
 */

export interface NotesPreset { key: string; label: string; short?: string; hint: string; param: string }

export interface NotesTableFilters {
  rangeParam: string; rangeLabel: string; from: string; to: string;
  clients: string[]; caregivers: string[]; services: string[];
  attention: boolean; unsigned: boolean; state: string; q: string;
}

const RANGE_KEYS = ["period", "week", "month", "from", "to"];

export function NotesTable({ title, rows, periodOf, filters, counts, options, presets, today, canReturn, canExport, canManual, initialOpen }: {
  title: string;
  rows: VisitRow[];
  periodOf: Record<string, NotesPeriod>;
  filters: NotesTableFilters;
  counts: { all: number; unsigned: number; returned: number; attention: number };
  options: { clients: PillOption[]; staff: PillOption[]; services: PillOption[] };
  presets: NotesPreset[];
  /** Chicago today: the last day the date picker allows. */
  today: string;
  canReturn: boolean;
  canExport: boolean;
  canManual: boolean;
  initialOpen: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [q, setQState] = useState(filters.q);
  const [openId, setOpenId] = useState<string | null>(initialOpen);

  /** Every server filter is the URL: change it in place and let the server re-read the rows. */
  const go = (patch: Partial<NotesUrlFilters>, rangeParam?: string) => {
    const p = new URLSearchParams(window.location.search);
    if (rangeParam !== undefined) { for (const k of RANGE_KEYS) p.delete(k); for (const [k, v] of new URLSearchParams(rangeParam)) p.set(k, v); }
    writeNotesFilters(p, patch);
    p.delete("open");
    startTransition(() => router.replace(`${pathname}?${p}`, { scroll: false }));
  };
  // "/" narrows the loaded rows at once; the URL keeps it (replaceState, no reload) so the export matches.
  const setQ = (v: string) => {
    setQState(v);
    const p = new URLSearchParams(window.location.search);
    writeNotesFilters(p, { q: v });
    const qs = p.toString();
    window.history.replaceState(window.history.state, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
  };
  const setOpen = useCallback((id: string | null) => {
    setOpenId(id);
    const p = new URLSearchParams(window.location.search);
    if (id) p.set("open", id); else p.delete("open");
    const qs = p.toString();
    window.history.replaceState(window.history.state, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
  }, []);

  const segment: NotesSegment = filters.unsigned ? "unsigned" : filters.state === "returned" ? "returned" : "all";
  const onSegment = (s: NotesSegment) => go({ unsigned: s === "unsigned", state: s === "returned" ? "returned" : "" });

  // Exports carry the page's own query string, so they hold the rows on screen.
  const exportQ = (() => {
    const p = new URLSearchParams(filters.rangeParam);
    writeNotesFilters(p, { clients: filters.clients, caregivers: filters.caregivers, services: filters.services, attention: filters.attention, unsigned: filters.unsigned, state: filters.state, q });
    return p.toString();
  })();
  const serverFiltered = filters.clients.length + filters.caregivers.length + filters.services.length > 0 || filters.attention || filters.unsigned || Boolean(filters.state);

  return (
    <VisitsTable
      fill
      showClient
      heading={<h1 className="vt-heading">{title}</h1>}
      rows={rows}
      periodOf={periodOf}
      segment={segment}
      counts={counts}
      onSegment={onSegment}
      chips={(filters.attention || (filters.state && filters.state !== "returned")) ? (
        <button type="button" onClick={() => go({ attention: false, state: filters.state === "returned" ? "returned" : "" })} className="vt-btn h-[30px] rounded-full px-3 text-[13px]">
          {filters.attention ? "Needs attention" : filters.state === "manual" ? "Manual entries" : "In progress"}<X aria-hidden className="size-3.5" />
        </button>
      ) : null}
      date={{ label: filters.rangeLabel, presets, maxDate: today, current: { param: filters.rangeParam, from: filters.from, to: filters.to }, onApply: (rangeParam) => go({}, rangeParam) }}
      q={q}
      onQ={setQ}
      match={matchesNoteQuery}
      filters={{
        clients: { options: options.clients.map((o) => ({ value: o.value, label: o.label, meta: o.hint ? `PMI ${o.hint}` : undefined, count: o.count })), value: filters.clients, onChange: (clients) => go({ clients }) },
        caregivers: { options: options.staff.map((o) => ({ value: o.value, label: o.label, count: o.count })), value: filters.caregivers, onChange: (caregivers) => go({ caregivers }) },
        services: { options: options.services.map((o) => ({ value: o.value, label: shortService(o.label), meta: o.hint, count: o.count })), value: filters.services, onChange: (services) => go({ services }) },
      }}
      exportPdf={canExport ? (ids, narrowed) => `/reports/visits.pdf?${exportQ}${narrowed && ids.length <= 400 ? `&ids=${ids.join(",")}` : ""}` : undefined}
      selectionPdf={canExport ? (ids) => `/reports/visits.pdf?${exportQ}&ids=${ids.join(",")}` : undefined}
      selectionCsv={canExport ? (ids) => `/reports/visits.csv?${exportQ}&ids=${ids.join(",")}` : null}
      canReturn={canReturn}
      onChanged={() => router.refresh()}
      actions={canManual ? <Link href="/visits/new" className="inline-flex h-9 items-center rounded-[9px] bg-[#231F1D] px-3.5 text-[13.5px] font-semibold text-white hover:bg-[#352F2C]">+ Manual note</Link> : null}
      openId={openId}
      onOpen={setOpen}
      pending={pending}
      emptyLabel={filters.rangeLabel}
      serverFiltered={serverFiltered}
      onClearAll={() => { setQState(""); go({ clients: [], caregivers: [], services: [], attention: false, unsigned: false, state: "", q: "" }); }}
      reader={(shown) => (
        <FullScreenNoteReader rows={shown} openId={openId} canReturn={canReturn} backLabel="Notes" onSelect={(id) => { setOpen(id); document.getElementById(`note-row-${id}`)?.scrollIntoView({ block: "nearest" }); }} onClose={() => setOpen(null)} onReturned={() => router.refresh()} />
      )}
    />
  );
}
