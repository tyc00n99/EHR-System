"use client";

import { useCallback, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { DatePreset, PillOption } from "@/components/filter-pill";
import type { VisitDetail } from "@/lib/visit-table";
import type { SessionPeriod } from "@/lib/session-table";
import { matchesNoteQuery, writeNotesFilters, type NotesUrlFilters } from "@/lib/notes-filter";
import { FullScreenNoteReader } from "@/components/fullscreen-note-reader";
import { shortService } from "@/lib/short-service";
import { VisitsTable, type NotesSegment, type VisitFilters, type VisitRow } from "../../visits/visits-table";

/**
 * The client record's Notes tab (Dec 17, 2026, "Notes table 10 of 10"; it was "Sessions"). The
 * shared `VisitsTable` without the Client column, grouped by pay period. The note body is never
 * printed in the list, but "/" still searches it.
 */
export function ClientNotesTab({ personId, clientFirst, rows, details, periodOf, filters, counts, options, presets, today, canCsv, canReturn, error }: {
  personId: string;
  clientFirst: string;
  rows: VisitRow[];
  details: Record<string, VisitDetail>;
  periodOf: Record<string, SessionPeriod>;
  filters: VisitFilters;
  counts: { all: number; unsigned: number; returned: number };
  options: { staff: PillOption[]; services: PillOption[] };
  presets: DatePreset[];
  today: string;
  canCsv: boolean;
  canReturn: boolean;
  error?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [q, setQ] = useState("");
  // `?open=<id>` reopens a note (the reader's Copy link writes it).
  const [openId, setOpenIdState] = useState<string | null>(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("open")));
  const setOpenId = useCallback((id: string | null) => {
    setOpenIdState(id);
    const p = new URLSearchParams(window.location.search);
    if (id) p.set("open", id); else p.delete("open");
    window.history.replaceState(window.history.state, "", `${window.location.pathname}?${p}`);
  }, []);

  const navigate = (patch: Partial<NotesUrlFilters> & { rangeParam?: string }) => {
    const p = new URLSearchParams(patch.rangeParam ?? filters.rangeParam);
    p.set("tab", "notes");
    writeNotesFilters(p, {
      caregivers: patch.caregivers ?? filters.staff,
      services: patch.services ?? filters.service,
      unsigned: patch.unsigned ?? filters.state === "unsigned",
      state: patch.state ?? (["returned", "manual", "open"].includes(filters.state) ? filters.state : ""),
    });
    startTransition(() => router.push(`/clients/${personId}?${p}`, { scroll: false }));
  };

  // The reader and the times need the clock-out; older rows carry it only in the details.
  const withOut = rows.map((r) => (r.clockOutIso !== undefined ? r : { ...r, clockOutIso: details[r.id]?.clockOutIso ?? null }));
  const segment: NotesSegment = filters.state === "unsigned" ? "unsigned" : filters.state === "returned" ? "returned" : "all";
  const serverFiltered = Boolean(filters.staff.length || filters.service.length || filters.state);
  const hasRange = Boolean(filters.from && filters.to);

  return (
    <>
      <VisitsTable
        heading={<h2 className="vt-heading">Notes</h2>}
        rows={withOut}
        periodOf={periodOf}
        segment={segment}
        counts={counts}
        onSegment={(s) => navigate({ unsigned: s === "unsigned", state: s === "returned" ? "returned" : "" })}
        date={{ label: filters.rangeLabel, presets, maxDate: today, current: { param: filters.rangeParam, from: filters.from, to: filters.to }, onApply: (rangeParam) => navigate({ rangeParam }) }}
        q={q}
        onQ={setQ}
        match={matchesNoteQuery}
        searchText={(r) => details[r.id]?.note ?? ""}
        filters={{
          caregivers: { options: options.staff.map((o) => ({ value: o.value, label: o.label, count: o.count })), value: filters.staff, onChange: (caregivers) => navigate({ caregivers }) },
          services: { options: options.services.map((o) => ({ value: o.value, label: shortService(o.label), meta: o.hint, count: o.count })), value: filters.service, onChange: (services) => navigate({ services }) },
        }}
        // A narrowed list exports exactly its notes; otherwise the whole range, with its service summary.
        exportPdf={(ids, narrowed) => (narrowed || serverFiltered) ? (ids.length ? `/clients/${personId}/notes.pdf?ids=${ids.join(",")}` : null) : hasRange ? `/clients/${personId}/notes.pdf?from=${filters.from}&to=${filters.to}` : null}
        selectionPdf={(ids) => `/clients/${personId}/notes.pdf?ids=${ids.join(",")}`}
        selectionCsv={canCsv ? (ids) => `/reports/visits.csv?from=${filters.from}&to=${filters.to}&ids=${ids.join(",")}` : null}
        canReturn={canReturn}
        onChanged={() => router.refresh()}
        openId={openId}
        onOpen={setOpenId}
        pending={pending}
        error={error ? { message: error, retry: () => startTransition(() => router.refresh()) } : null}
        emptyLabel={filters.rangeLabel ? filters.rangeLabel.charAt(0).toLowerCase() + filters.rangeLabel.slice(1) : "this range"}
        serverFiltered={serverFiltered}
        onClearAll={() => { setQ(""); if (serverFiltered) navigate({ caregivers: [], services: [], unsigned: false, state: "" }); }}
        reader={(shown) => (
          <FullScreenNoteReader rows={shown} openId={openId} canReturn={canReturn} backLabel="Notes"
            reasons={Object.fromEntries(Object.entries(details).map(([k, d]) => [k, d.returnReason]))}
            onSelect={(id) => { setOpenId(id); document.getElementById(`note-row-${id}`)?.scrollIntoView({ block: "nearest" }); }}
            onClose={() => setOpenId(null)} onReturned={() => router.refresh()}
            actions={(r) => r.status === "completed" && !r.signed ? (
              <a href={`/clients/${personId}?tab=notes&visit=${r.id}`} title={`Opens the service record, where ${clientFirst} enters their code`} className="hidden h-9 shrink-0 items-center rounded-full bg-white px-3 text-[13.5px] font-medium text-[#1A1816] shadow-[0_0_0_1px_rgba(24,22,21,0.09)] hover:bg-[#F6F6F7] md:inline-flex">Request signature</a>
            ) : null} />
        )}
      />
    </>
  );
}
