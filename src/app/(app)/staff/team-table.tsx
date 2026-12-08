"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowRight, ChevronRight, Plus, SquarePen } from "@keyline-icons/react";
import type { PersonnelStatus } from "@/lib/personnel-file";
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

export interface TeamRow {
  id: string;
  name: string;
  title: string | null;
  email: string | null;
  active: boolean;
  overdue: number;
  dueSoon: number;
  compliantCount: number;
  totalRequired: number;
  nextIssue: {
    label: string;
    due: string | null;
    status: PersonnelStatus;
  } | null;
  assignedClients: { id: string; name: string; oriented: boolean }[];
  unorientedCount: number;
}

type FilterKey = "active" | "inactive" | "all";

export function TeamTable({ rows, canAdd }: { rows: TeamRow[]; canAdd: boolean }) {
  const [filter, setFilter] = useState<FilterKey>("active");
  const [search, setSearch] = useState("");

  const pass = (r: TeamRow, f: FilterKey) => {
    if (f === "all") return true;
    return f === "active" ? r.active : !r.active;
  };

  const data = useMemo(() => rows.filter((r) => pass(r, filter)), [rows, filter]);

  const counts = useMemo(() => {
    const activeRows = rows.filter((r) => r.active);
    return {
      active: activeRows.length,
      compliant: activeRows.filter((r) => r.overdue === 0).length,
      inactive: rows.filter((r) => !r.active).length,
      all: rows.length,
    };
  }, [rows]);

  const filterOptions: FilterOption<FilterKey>[] = [
    { key: "active", label: "Active", count: counts.active },
    { key: "inactive", label: "Inactive", count: counts.inactive },
    { key: "all", label: "All", count: counts.all },
  ];

  const columns = useMemo<ColumnDef<TeamRow, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Team member",
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div className="flex items-center gap-3">
              <PersonAvatar name={r.name} size={34} />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Link
                    href={`/staff/${r.id}`}
                    className="truncate font-medium text-[#0f172a] hover:text-primary hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    {r.name}
                  </Link>
                  {!r.active && <StatusPill tone="neutral">Inactive</StatusPill>}
                </div>
                <div className="ux-subtle flex flex-wrap items-center gap-x-1.5 text-[12.5px]">
                  <span>{r.title ?? "Caregiver"}</span>
                  {r.email && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{r.email}</span>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        },
      },
      {
        id: "caseload",
        accessorFn: (r) => r.assignedClients.length,
        header: "Caseload",
        meta: { hideBelow: "md" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => {
          const r = row.original;
          const firstClient = r.assignedClients[0];
          const extraCount = r.assignedClients.length - 1;
          return (
            <div className="space-y-1">
              <div className="flex items-center gap-2.5">
                <Facepile
                  people={r.assignedClients.map((c) => ({
                    id: c.id,
                    name: c.name,
                    warning: !c.oriented,
                  }))}
                />
                {firstClient && (
                  <span className="ux-muted truncate text-[12.5px]">
                    {firstClient.name}
                    {extraCount > 0 ? ` +${extraCount}` : ""}
                  </span>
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
        id: "trainings",
        accessorFn: (r) => (r.overdue > 0 ? 0 : r.dueSoon > 0 ? 1 : 2),
        header: "245D compliance",
        cell: ({ row }) => {
          const r = row.original;
          return (
            <Link
              href={`/staff/${r.id}?tab=compliance`}
              className="group/comp block min-w-0 max-w-[228px] space-y-0.5 focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <div className="text-[13px] tabular-nums">
                <span className="font-medium text-[#0f172a] group-hover/comp:text-primary group-hover/comp:underline">
                  {r.compliantCount}/{r.totalRequired} on file
                </span>
                {r.overdue > 0 && (
                  <span className="ml-2 text-[12px] font-medium text-[#b42318]">
                    · {r.overdue} open
                  </span>
                )}
              </div>
              {r.nextIssue && (
                <div className="ux-subtle truncate text-[12px]">
                  {r.nextIssue.label}
                  {r.nextIssue.due ? ` · due ${r.nextIssue.due}` : ""}
                </div>
              )}
            </Link>
          );
        },
      },
      {
        accessorKey: "active",
        header: "Status",
        meta: { hideBelow: "sm" } satisfies DirectoryColumnMeta,
        cell: ({ row }) =>
          row.original.active ? (
            <StatusPill tone="ok" dot>
              Active
            </StatusPill>
          ) : (
            <StatusPill tone="neutral" dot>
              Inactive
            </StatusPill>
          ),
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
                <Link
                  href={`/staff/${r.id}?tab=compliance`}
                  className="inline-flex h-7 items-center rounded-[6px] border border-[#e5e7eb] bg-white px-2.5 text-[12.5px] font-medium text-[#334155] hover:bg-[#f8fafc] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  Trainings
                </Link>
                {canAdd && (
                  <Link
                    href={`/staff/${r.id}/edit`}
                    aria-label={`Edit ${r.name}`}
                    className="inline-flex size-7 items-center justify-center rounded-[6px] border border-[#e5e7eb] bg-white text-[#475569] hover:bg-[#f8fafc] hover:text-[#0f172a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <SquarePen className="size-3.5" aria-hidden="true" />
                  </Link>
                )}
                <Link
                  href={`/staff/${r.id}`}
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] bg-[#0f172a] px-2.5 text-[12.5px] font-medium text-white hover:bg-[#1e293b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span>Open</span>
                  <ArrowRight className="size-3" aria-hidden="true" />
                </Link>
              </div>
              <Link
                href={`/staff/${r.id}`}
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
    [canAdd],
  );

  return (
    <div className="ux-scope ux-canvas">
      <DirectoryHeader
        title="Team"
        summary={
          <>
            <span className="tabular-nums">{counts.active} active</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{counts.compliant} compliant</span>
          </>
        }
        actions={
          canAdd && (
            <Link
              href="/staff/new"
              className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-primary px-3 text-[13px] font-medium text-primary-foreground transition hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>Add team member</span>
            </Link>
          )
        }
      />

      <SortableTable
        columns={columns}
        data={data}
        getRowId={(r) => r.id}
        searchPlaceholder="Filter team…"
        searchValue={search}
        onSearchChange={setSearch}
        searchFilterFn={(r, q) =>
          r.name.toLowerCase().includes(q) ||
          (r.title ?? "").toLowerCase().includes(q) ||
          (r.email ?? "").toLowerCase().includes(q) ||
          (r.nextIssue?.label ?? "").toLowerCase().includes(q)
        }
        filters={<InlineFilters options={filterOptions} value={filter} onChange={setFilter} label="Team filter" />}
        initialSorting={[{ id: "name", desc: false }]}
        emptyTitle={rows.length === 0 ? "No team members added yet" : "No team members match these filters"}
        emptyHint={
          rows.length === 0
            ? "Add your first caregiver or supervisor to track 245D trainings and client assignments."
            : "Try clearing your search or switching back to all team members."
        }
        emptyAction={
          rows.length === 0 && canAdd ? (
            <Link
              href="/staff/new"
              className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-primary px-3 text-[13px] font-medium text-primary-foreground hover:bg-primary-hover"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              Add team member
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
