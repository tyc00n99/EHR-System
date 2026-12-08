"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowRight, ChevronRight, Plus, SquarePen } from "@keyline-icons/react";
import { serviceColor } from "@/components/chart";
import {
  type DirectoryColumnMeta,
  DirectoryHeader,
  Facepile,
  type FilterOption,
  InlineFilters,
  PersonAvatar,
  SortableTable,
  StatusPill,
} from "@/components/directory/directory-ui";
import { cn } from "@/lib/utils";

export type ClientStatus = "intake" | "active" | "discharged";

export interface ClientAuthRingItem {
  id: string;
  code: string;
  serviceCode: string;
  remainingUnits: number;
  authorizedUnits: number;
  remainingPct: number;
}

export interface ClientRow {
  id: string;
  name: string;
  pmi: string;
  status: ClientStatus;
  photo: string | null;
  county: string;
  waiverProgram: string;
  hasSigningCode: boolean;
  activeAuthCount: number;
  earliestAuthEnd: string | null;
  activeAuths: ClientAuthRingItem[];
  lowestAuth: ClientAuthRingItem | null;
  caregivers: { id: string; name: string; oriented: boolean }[];
  unorientedCount: number;
}

function AuthRing({ item }: { item: ClientAuthRingItem }) {
  const size = 20;
  const r = 7.5;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, item.remainingPct));
  const color = serviceColor(item.serviceCode);
  return (
    <span
      title={`${item.code} · ${item.remainingUnits.toLocaleString()} of ${item.authorizedUnits.toLocaleString()} left (${pct}%)`}
      className="inline-flex shrink-0 items-center"
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#eef2f6" strokeWidth="2.6" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="2.6"
          strokeDasharray={`${(c * pct) / 100} ${c}`}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
    </span>
  );
}

type FilterKey = "active" | "discharged" | "all";

const STATUS_LABEL: Record<ClientStatus, { label: string; tone: "ok" | "accent" | "neutral" }> = {
  active: { label: "Active", tone: "ok" },
  intake: { label: "Intake", tone: "accent" },
  discharged: { label: "Discharged", tone: "neutral" },
};

export function ClientsTable({
  title,
  rows,
  canAdd,
  canEditVisits,
}: {
  title: string;
  rows: ClientRow[];
  canAdd: boolean;
  canEditVisits: boolean;
}) {
  const [filter, setFilter] = useState<FilterKey>("active");
  const [search, setSearch] = useState("");

  const pass = (r: ClientRow, f: FilterKey) => f === "all" || r.status === f;

  const data = useMemo(() => rows.filter((r) => pass(r, filter)), [rows, filter]);

  const counts = useMemo(() => {
    const activeRows = rows.filter((r) => r.status === "active");
    const activeAuthTotal = activeRows.reduce((sum, r) => sum + r.activeAuthCount, 0);
    return {
      active: activeRows.length,
      discharged: rows.filter((r) => r.status === "discharged").length,
      all: rows.length,
      activeAuthTotal,
    };
  }, [rows]);

  const filterOptions: FilterOption<FilterKey>[] = [
    { key: "active", label: "Active", count: counts.active },
    { key: "discharged", label: "Discharged", count: counts.discharged },
    { key: "all", label: "All", count: counts.all },
  ];

  const columns = useMemo<ColumnDef<ClientRow, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Client",
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div className="flex items-center gap-3">
              <PersonAvatar name={r.name} photo={r.photo} size={34} />
              <div className="min-w-0">
                <Link
                  href={`/clients/${r.id}`}
                  className="block truncate font-medium text-[#0f172a] hover:text-primary hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {r.name}
                </Link>
                <div className="ux-subtle flex flex-wrap items-center gap-x-1.5 text-[12.5px]">
                  <span>{r.waiverProgram}</span>
                  <span aria-hidden="true">·</span>
                  <span>{r.county} County</span>
                  <span className="md:hidden" aria-hidden="true">
                    ·
                  </span>
                  <span className="tabular-nums md:hidden">PMI {r.pmi}</span>
                </div>
                {r.activeAuthCount > 0 && r.lowestAuth && (
                  <div className="ux-muted mt-1 text-[12px] tabular-nums sm:hidden">
                    {r.activeAuthCount} active · <span className="font-mono">{r.lowestAuth.code}</span>{" "}
                    {r.lowestAuth.remainingUnits.toLocaleString()} / {r.lowestAuth.authorizedUnits.toLocaleString()} left
                  </div>
                )}
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: "pmi",
        header: "PMI",
        meta: { hideBelow: "md" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => (
          <span className="font-mono text-[13px] text-[#334155] tabular-nums">{row.original.pmi}</span>
        ),
      },
      {
        id: "authorizations",
        accessorFn: (r) => r.lowestAuth?.remainingPct ?? -1,
        header: "Authorizations",
        meta: { hideBelow: "sm" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => {
          const r = row.original;
          if (r.status === "discharged") {
            return <span className="ux-subtle text-[13px]">Closed</span>;
          }
          if (r.activeAuthCount === 0 || !r.lowestAuth) {
            return (
              <StatusPill tone="danger" dot>
                No active auth
              </StatusPill>
            );
          }
          const lowTone =
            r.lowestAuth.remainingPct <= 15
              ? "font-medium text-[#b42318]"
              : r.lowestAuth.remainingPct <= 25
                ? "font-medium text-[#92400e]"
                : "ux-subtle";
          return (
            <div className="flex items-center gap-3">
              <div className="flex shrink-0 items-center gap-1">
                {r.activeAuths.slice(0, 4).map((auth) => (
                  <AuthRing key={auth.id} item={auth} />
                ))}
                {r.activeAuths.length > 4 && (
                  <span className="ux-subtle text-[11px] font-medium tabular-nums">
                    +{r.activeAuths.length - 4}
                  </span>
                )}
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="text-[13px] tabular-nums">
                  <span className="font-medium text-[#0f172a]">{r.activeAuthCount} active</span>
                  {r.earliestAuthEnd && <span className="ux-subtle"> · Thru {r.earliestAuthEnd}</span>}
                </div>
                <div className={cn("text-[12.5px] tabular-nums", lowTone)}>
                  {r.activeAuthCount > 1 ? "Lowest " : ""}
                  <span className="font-mono">{r.lowestAuth.code}</span> ·{" "}
                  {r.lowestAuth.remainingUnits.toLocaleString()} / {r.lowestAuth.authorizedUnits.toLocaleString()} left ({r.lowestAuth.remainingPct}%)
                </div>
              </div>
            </div>
          );
        },
      },
      {
        id: "careTeam",
        accessorFn: (r) => r.caregivers.length,
        header: "Care team",
        meta: { hideBelow: "lg" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div className="space-y-1">
              <div className="flex items-center gap-2.5">
                <Facepile
                  people={r.caregivers.map((c) => ({
                    id: c.id,
                    name: c.name,
                    warning: !c.oriented,
                  }))}
                />
                {r.caregivers.length > 0 && (
                  <span className="ux-muted text-[12.5px] tabular-nums">{r.caregivers.length}</span>
                )}
              </div>
              {r.unorientedCount > 0 && (
                <div className="text-[11.5px] font-medium text-[#92400e]">
                  {r.unorientedCount} orientation pending
                </div>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => {
          const r = row.original;
          const st = STATUS_LABEL[r.status];
          return (
            <div className="flex flex-col items-start gap-1">
              <StatusPill tone={st.tone} dot>
                {st.label}
              </StatusPill>
              {r.status === "active" && !r.hasSigningCode && (
                <StatusPill tone="danger">No signing code</StatusPill>
              )}
            </div>
          );
        },
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { align: "right", hideBelow: "sm" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div className="relative flex items-center justify-end gap-1.5">
              <div className="flex items-center gap-1.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                {canEditVisits && (
                  <Link
                    href={`/clients/${r.id}?tab=notes`}
                    className="inline-flex h-7 items-center rounded-[6px] border border-[#e5e7eb] bg-white px-2.5 text-[12.5px] font-medium text-[#334155] hover:bg-[#f8fafc] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    Sessions
                  </Link>
                )}
                {canAdd && (
                  <Link
                    href={`/clients/${r.id}/edit`}
                    aria-label={`Edit ${r.name}`}
                    className="inline-flex size-7 items-center justify-center rounded-[6px] border border-[#e5e7eb] bg-white text-[#475569] hover:bg-[#f8fafc] hover:text-[#0f172a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <SquarePen className="size-3.5" aria-hidden="true" />
                  </Link>
                )}
                <Link
                  href={`/clients/${r.id}`}
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] bg-[#0f172a] px-2.5 text-[12.5px] font-medium text-white hover:bg-[#1e293b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span>Open</span>
                  <ArrowRight className="size-3" aria-hidden="true" />
                </Link>
              </div>
              <Link
                href={`/clients/${r.id}`}
                aria-label={`Open ${r.name}`}
                tabIndex={-1}
                className="pointer-events-none flex size-7 items-center justify-center text-[#94a3b8] transition-opacity group-hover:opacity-0 group-focus-within:opacity-0"
              >
                <ChevronRight className="size-4" aria-hidden="true" />
              </Link>
            </div>
          );
        },
      },
    ],
    [canAdd, canEditVisits],
  );

  return (
    <div className="ux-scope ux-canvas">
      <DirectoryHeader
        title={title}
        summary={
          <>
            <span className="tabular-nums">{counts.active} active</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {counts.activeAuthTotal} active {counts.activeAuthTotal === 1 ? "authorization" : "authorizations"}
            </span>
          </>
        }
        actions={
          canAdd && (
            <Link
              href="/clients/new"
              className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-primary px-3 text-[13px] font-medium text-primary-foreground transition hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>Add client</span>
            </Link>
          )
        }
      />

      <SortableTable
        columns={columns}
        data={data}
        getRowId={(r) => r.id}
        searchPlaceholder="Filter clients…"
        searchValue={search}
        onSearchChange={setSearch}
        searchFilterFn={(r, q) =>
          r.name.toLowerCase().includes(q) ||
          r.pmi.toLowerCase().includes(q) ||
          r.county.toLowerCase().includes(q) ||
          r.waiverProgram.toLowerCase().includes(q)
        }
        filters={<InlineFilters options={filterOptions} value={filter} onChange={setFilter} label="Client status filter" />}
        initialSorting={[{ id: "name", desc: false }]}
        emptyTitle={rows.length === 0 ? "No clients added yet" : "No clients match these filters"}
        emptyHint={
          rows.length === 0
            ? "Add your first client to set up authorizations, care team, and signing codes."
            : "Try clearing your search or switching back to all clients."
        }
        emptyAction={
          rows.length === 0 && canAdd ? (
            <Link
              href="/clients/new"
              className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-primary px-3 text-[13px] font-medium text-primary-foreground hover:bg-primary-hover"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              Add client
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => {
                setFilter("all");
                setSearch("");
              }}
              className="inline-flex h-8 items-center rounded-[8px] border border-[#e5e7eb] bg-white px-3 text-[13px] font-medium text-[#0f172a] hover:bg-[#f8fafc]"
            >
              Reset filters
            </button>
          )
        }
      />
    </div>
  );
}
