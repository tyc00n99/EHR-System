"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowRight, ChevronRight, Download, Plus, SquarePen } from "@keyline-icons/react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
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
  hireDate: string | null;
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
  /** Every open required item, then everything due soon, for the quick view. */
  issues: { label: string; due: string | null; status: PersonnelStatus }[];
  assignedClients: { id: string; name: string; oriented: boolean }[];
  unorientedCount: number;
  /** Null when the staff record has no login at all. */
  login: { active: boolean; lastLogin: string | null } | null;
}

type FilterKey = "active" | "attention" | "no_login" | "inactive" | "all";

/** An active member with anything overdue, coming due, or a client they are not yet oriented to. */
const needsAttention = (r: TeamRow) => r.active && (r.overdue > 0 || r.dueSoon > 0 || r.unorientedCount > 0);

const DUE_SOON_PILL = "bg-[#fff7e6] text-[#9A5B13]";

export function TeamTable({ rows, canAdd }: { rows: TeamRow[]; canAdd: boolean }) {
  const [filter, setFilter] = useState<FilterKey>("active");
  const [search, setSearch] = useState("");
  const [quickId, setQuickId] = useState<string | null>(null);
  const quick = quickId ? rows.find((r) => r.id === quickId) ?? null : null;

  const data = useMemo(() => {
    const pass = (r: TeamRow) => {
      switch (filter) {
        case "all": return true;
        case "active": return r.active;
        case "inactive": return !r.active;
        case "attention": return needsAttention(r);
        case "no_login": return r.active && !r.login;
      }
    };
    return rows.filter(pass);
  }, [rows, filter]);

  const counts = useMemo(() => {
    const activeRows = rows.filter((r) => r.active);
    return {
      active: activeRows.length,
      compliant: activeRows.filter((r) => r.overdue === 0).length,
      attention: rows.filter(needsAttention).length,
      noLogin: activeRows.filter((r) => !r.login).length,
      inactive: rows.filter((r) => !r.active).length,
      all: rows.length,
    };
  }, [rows]);

  const filterOptions: FilterOption<FilterKey>[] = [
    { key: "active", label: "Active", count: counts.active },
    { key: "attention", label: "Needs attention", count: counts.attention, tone: "warn" },
    { key: "no_login", label: "No login yet", count: counts.noLogin, tone: "warn" },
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
                    className="truncate font-medium text-[#1A1816] hover:text-primary hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    {r.name}
                  </Link>
                  {!r.active && <StatusPill tone="neutral">Inactive</StatusPill>}
                </div>
                <div className="ux-subtle flex flex-wrap items-center gap-x-1.5 text-[12.5px]">
                  <span>{r.title ?? "Caregiver"}</span>
                  {r.email && (
                    <>
                      <span aria-hidden="true">|</span>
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
          if (r.assignedClients.length === 0) {
            return <span className="text-[12.5px] text-[#8C857D]">Unassigned</span>;
          }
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
                <div className="text-[12px] font-medium text-[#92400e]">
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
                <span className="font-medium text-[#1A1816] group-hover/comp:text-primary group-hover/comp:underline">
                  {r.compliantCount}/{r.totalRequired} on file
                </span>
                {r.overdue > 0 && (
                  <span className="text-[12px] font-medium text-[#b42318]">
                    ,<span className="ml-1.5">{r.overdue} open</span>
                  </span>
                )}
                {r.overdue === 0 && r.dueSoon > 0 && (
                  <span className={`ux-pill ml-1.5 ${DUE_SOON_PILL}`}>Due soon</span>
                )}
              </div>
              {r.nextIssue && (
                <div className="ux-subtle truncate text-[12px]">
                  {r.nextIssue.label}
                  {r.nextIssue.due ? `, due ${r.nextIssue.due}` : ""}
                </div>
              )}
            </Link>
          );
        },
      },
      {
        id: "login",
        accessorFn: (r) => (!r.login ? 0 : r.login.active ? 2 : 1),
        header: "Access & login",
        meta: { hideBelow: "sm" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => <LoginCell r={row.original} canAdd={canAdd} />,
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
              <div className="flex items-center gap-1.5 transition-opacity [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
                <Link
                  href={`/staff/${r.id}?tab=compliance`}
                  className="inline-flex h-7 items-center rounded-[6px] border border-[#ECEBE9] bg-white px-2.5 text-[12.5px] font-medium text-[#46413C] hover:bg-[#F6F6F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  Trainings
                </Link>
                {canAdd && (
                  <Link
                    href={`/staff/${r.id}/edit`}
                    aria-label={`Edit ${r.name}`}
                    className="inline-flex size-7 items-center justify-center rounded-[6px] border border-[#ECEBE9] bg-white text-[#46413C] hover:bg-[#F6F6F7] hover:text-[#1A1816] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <SquarePen className="size-3.5" aria-hidden="true" />
                  </Link>
                )}
                <Link
                  href={`/staff/${r.id}`}
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] bg-[#231F1D] px-2.5 text-[12.5px] font-medium text-white hover:bg-[#352F2C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span>Open</span>
                  <ArrowRight className="size-3" aria-hidden="true" />
                </Link>
              </div>
              <Link
                href={`/staff/${r.id}`}
                aria-label={`Open ${r.name}`}
                tabIndex={-1}
                className="pointer-events-none hidden size-7 items-center justify-center text-[#8C857D] transition-opacity group-hover:opacity-0 group-focus-within:opacity-0 [@media(hover:hover)]:flex"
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
            <span aria-hidden="true">|</span>
            <span className="tabular-nums">{counts.compliant} compliant</span>
            {counts.attention > 0 && (
              <>
                <span aria-hidden="true">|</span>
                <button
                  type="button"
                  onClick={() => setFilter("attention")}
                  className="tabular-nums font-medium text-[#9A5B13] hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {counts.attention} need{counts.attention === 1 ? "s" : ""} attention
                </button>
              </>
            )}
          </>
        }
        actions={
          <>
            <a
              href={`/staff/export.csv${filter === "all" || filter === "inactive" ? "?filter=all" : ""}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[#ECEBE9] bg-white px-3 text-[13px] font-medium text-[#1A1816] transition hover:bg-[#F6F6F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Download className="size-3.5" aria-hidden="true" />
              <span>Export 245D roster</span>
            </a>
            {canAdd && (
            <Link
              href="/staff/new"
              className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-primary px-3 text-[13px] font-medium text-primary-foreground transition hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>Add team member</span>
            </Link>
            )}
          </>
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
        onRowClick={(r) => setQuickId(r.id)}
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
              className="inline-flex h-8 items-center rounded-[8px] border border-[#ECEBE9] bg-white px-3 text-[13px] font-medium text-[#1A1816] hover:bg-[#F6F6F7]"
            >
              Reset filters
            </button>
          )
        }
      />

      <QuickView row={quick} canAdd={canAdd} onClose={() => setQuickId(null)} />
    </div>
  );
}

function LoginCell({ r, canAdd }: { r: TeamRow; canAdd: boolean }) {
  if (!r.login) {
    const pill = <StatusPill tone="warn">No login yet</StatusPill>;
    return canAdd ? (
      <Link
        href={`/staff/${r.id}?tab=login`}
        className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        title="Set up a login"
      >
        {pill}
      </Link>
    ) : (
      pill
    );
  }
  if (!r.login.active) return <span className="text-[12.5px] text-[#8C857D]">Login turned off</span>;
  return (
    <StatusPill tone="ok" dot>
      {r.login.lastLogin ? `Signed in ${r.login.lastLogin}` : "Login active"}
    </StatusPill>
  );
}

const ISSUE_WORD: Partial<Record<PersonnelStatus, string>> = {
  overdue: "Overdue",
  missing: "Missing",
  undocumented: "No document",
  pending: "Pending",
  due_soon: "Due soon",
};

function QuickView({ row, canAdd, onClose }: { row: TeamRow | null; canAdd: boolean; onClose: () => void }) {
  const unoriented = row?.assignedClients.filter((c) => !c.oriented) ?? [];
  return (
    <Sheet open={Boolean(row)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full gap-0 bg-white data-[side=right]:sm:max-w-[340px]">
        {row && (
          <>
            <SheetHeader className="flex-row items-center gap-3 border-b border-[#F2F1F0] p-5 pr-12">
              <PersonAvatar name={row.name} size={40} />
              <div className="min-w-0">
                <SheetTitle className="truncate text-[16px] font-semibold text-[#1A1816]">{row.name}</SheetTitle>
                <SheetDescription className="truncate text-[13px] text-[#68625A]">
                  {row.title ?? "Caregiver"}
                  {!row.active && ", inactive"}
                </SheetDescription>
              </div>
            </SheetHeader>

            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-5">
              <section>
                <div className="mb-2 flex items-baseline justify-between">
                  <h3 className="text-[13px] font-semibold text-[#1A1816]">245D compliance</h3>
                  <span className="text-[12.5px] tabular-nums text-[#68625A]">
                    {row.compliantCount}/{row.totalRequired} on file
                  </span>
                </div>
                {row.issues.length === 0 ? (
                  <p className="text-[13px] text-[#68625A]">Everything required is on file and current.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {row.issues.map((i) => (
                      <li key={i.label} className="flex items-start justify-between gap-3 rounded-[10px] bg-[#F6F6F7] px-3 py-2">
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-[#1A1816]">{i.label}</div>
                          {i.due && <div className="text-[12px] text-[#68625A]">Due {i.due}</div>}
                        </div>
                        <span
                          className={`ux-pill shrink-0 ${i.status === "due_soon" ? DUE_SOON_PILL : "bg-[#FBF1F1] text-[#A62B2B]"}`}
                        >
                          {ISSUE_WORD[i.status] ?? "Open"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section>
                <h3 className="mb-2 text-[13px] font-semibold text-[#1A1816]">Orientation</h3>
                {row.assignedClients.length === 0 ? (
                  <p className="text-[13px] text-[#8C857D]">Unassigned. No clients on this caseload.</p>
                ) : unoriented.length === 0 ? (
                  <p className="text-[13px] text-[#68625A]">
                    Oriented to all {row.assignedClients.length} assigned client{row.assignedClients.length === 1 ? "" : "s"}.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {unoriented.map((c) => (
                      <li key={c.id} className="flex items-center justify-between gap-3 rounded-[10px] bg-[#F6F6F7] px-3 py-2">
                        <Link href={`/clients/${c.id}`} className="truncate text-[13px] font-medium text-[#1A1816] hover:text-[#8F3F29] hover:underline">
                          {c.name}
                        </Link>
                        <span className={`ux-pill shrink-0 ${DUE_SOON_PILL}`}>Not oriented</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section>
                <h3 className="mb-2 text-[13px] font-semibold text-[#1A1816]">Access &amp; login</h3>
                <LoginCell r={row} canAdd={canAdd} />
              </section>
            </div>

            <div className="flex gap-2 border-t border-[#F2F1F0] p-4">
              <Link
                href={`/staff/${row.id}?tab=compliance`}
                className="inline-flex h-9 flex-1 items-center justify-center rounded-[8px] border border-[#ECEBE9] bg-white text-[13px] font-medium text-[#1A1816] hover:bg-[#F6F6F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Compliance
              </Link>
              <Link
                href={`/staff/${row.id}`}
                className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-[8px] bg-[#231F1D] text-[13px] font-medium text-white hover:bg-[#352F2C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Open record
                <ArrowRight className="size-3" aria-hidden="true" />
              </Link>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
