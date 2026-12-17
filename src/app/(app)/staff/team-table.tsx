"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowRight, Plus, Upload } from "@keyline-icons/react";
import { toast } from "sonner";
import { complianceSignal, teamFilterPass, teamNeedsAttention, type TeamFilter, type TeamRow } from "@/lib/team-directory";
import {
  type DirectoryColumnMeta,
  DirectoryButton,
  DirectorySearch,
  DirectoryToolbar,
  type FilterOption,
  InlineFilters,
  MonogramStack,
  PersonAvatar,
  RowActions,
  rowButton,
  SignalBar,
  SoftPill,
  SortableTable,
  StatusPill,
} from "@/components/directory/directory-ui";
import { sendLoginReset } from "./actions";

export type { TeamRow } from "@/lib/team-directory";

/**
 * The Team directory (Dec 13, 2026), the sibling of Clients: same toolbar, same table. Three
 * columns say what a coordinator acts on: who the person is (and only if their invite is still
 * waiting, a quiet amber pill with Resend), their caseload, and the split compliance signal.
 */

export function TeamTable({ rows, canAdd, today }: { rows: TeamRow[]; canAdd: boolean; today: string }) {
  const [filter, setFilter] = useState<TeamFilter>("active");
  const [search, setSearch] = useState("");
  const router = useRouter();

  const data = useMemo(() => rows.filter((r) => teamFilterPass(r, filter)), [rows, filter]);

  const filterOptions: FilterOption<TeamFilter>[] = [
    { key: "active", label: "Active", count: rows.filter((r) => r.active).length },
    { key: "attention", label: "Needs attention", count: rows.filter(teamNeedsAttention).length, tone: "warn" },
    { key: "inactive", label: "Inactive", count: rows.filter((r) => !r.active).length },
    { key: "all", label: "All", count: rows.length },
  ];

  const columns = useMemo<ColumnDef<TeamRow, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Team member",
        meta: { width: "40%" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => {
          const r = row.original;
          const sub = r.title ?? "Caregiver";
          return (
            <div className="flex min-w-0 items-center gap-3">
              <PersonAvatar name={r.name} toneKey={r.id} size={34} />
              <div className="min-w-0">
                <div className="flex min-w-0 flex-nowrap items-center gap-2">
                  <Link href={`/staff/${r.id}`} className="truncate text-[14.5px] font-semibold text-[#1A1816] hover:underline">
                    {r.name}
                  </Link>
                  {!r.active && <StatusPill tone="neutral">Inactive</StatusPill>}
                  <InviteNote r={r} canAdd={canAdd} />
                </div>
                <div className="truncate text-[12.5px] text-[#68625A]" title={sub}>{sub}</div>
              </div>
            </div>
          );
        },
      },
      {
        id: "caseload",
        accessorFn: (r) => r.assignedClients.length,
        header: "Caseload",
        meta: { width: "22%", hideBelow: "md" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div className="min-w-0">
              <MonogramStack people={r.assignedClients.map((c) => ({ id: c.id, name: c.name, warning: !c.oriented }))} />
              {r.unorientedCount > 0 && (
                <div className="mt-1 text-[12px] font-medium text-[#B45309] [font-variant-numeric:tabular-nums]">
                  {r.unorientedCount} orientation{r.unorientedCount === 1 ? "" : "s"} pending
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "compliance",
        accessorFn: (r) => (r.overdue > 0 ? 0 : r.dueSoon > 0 ? 1 : 2),
        header: "Compliance",
        meta: { width: "26%" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => <ComplianceCell r={row.original} today={today} />,
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        enableSorting: false,
        meta: { align: "right", width: 176, hideBelow: "sm" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => {
          const r = row.original;
          return (
            <RowActions label={`Actions for ${r.name}`}>
              <Link href={`/staff/${r.id}?tab=compliance`} className={rowButton()}>Trainings</Link>
              <Link href={`/staff/${r.id}`} className={rowButton(true)}>
                Open <ArrowRight className="size-3" aria-hidden="true" />
              </Link>
            </RowActions>
          );
        },
      },
    ],
    [canAdd, today],
  );

  const toolbar = (
    <DirectoryToolbar
      title="Team"
      filters={<InlineFilters options={filterOptions} value={filter} onChange={setFilter} label="Filter team" />}
      search={<DirectorySearch value={search} onChange={setSearch} placeholder="Search team…" />}
      actions={
        canAdd && (
          <>
            <DirectoryButton href="/clients/migrate">
              <Upload className="size-3.5" aria-hidden="true" />Import team
            </DirectoryButton>
            <DirectoryButton href="/staff/new" primary>
              <Plus className="size-3.5" aria-hidden="true" />Add team member
            </DirectoryButton>
          </>
        )
      }
    />
  );

  return (
    <div className="ux-scope pb-20">
      <SortableTable
        toolbar={toolbar}
        columns={columns}
        data={data}
        getRowId={(r) => r.id}
        query={search}
        searchFilterFn={(r, q) =>
          q.split(/\s+/).every((w) =>
            `${r.name} ${r.title ?? ""} ${r.email ?? ""} ${r.nextIssue?.label ?? ""} ${r.assignedClients.map((c) => c.name).join(" ")}`.toLowerCase().includes(w),
          )
        }
        initialSorting={[{ id: "name", desc: false }]}
        onRowClick={(r) => router.push(`/staff/${r.id}`)}
        emptyTitle={rows.length === 0 ? "No team members added yet" : search ? "Nobody matches that search" : "No team members here"}
        emptyHint={
          rows.length === 0
            ? "Add your first caregiver or supervisor to track trainings and client assignments."
            : "Clear the search or switch back to All."
        }
        emptyAction={
          rows.length === 0 && canAdd ? (
            <DirectoryButton href="/staff/new" primary><Plus className="size-3.5" aria-hidden="true" />Add team member</DirectoryButton>
          ) : (
            <button type="button" onClick={() => { setFilter("all"); setSearch(""); }} className={rowButton()}>
              Reset filters
            </button>
          )
        }
      />
    </div>
  );
}

/** Only an exception shows: an invite nobody has used, or no login at all. A working login says nothing. */
function InviteNote({ r, canAdd }: { r: TeamRow; canAdd: boolean }) {
  const [pending, start] = useTransition();
  if (r.invite === null) return null;
  if (r.invite === "none") {
    return (
      <>
        <SoftPill tone="warn" dot>No login yet</SoftPill>
        {canAdd && <Link href={`/staff/${r.id}?tab=login`} className="whitespace-nowrap text-[12px] font-semibold text-[#B85A3F] hover:underline">Set up →</Link>}
      </>
    );
  }
  return (
    <>
      <SoftPill tone="warn" dot>Invite pending</SoftPill>
      {canAdd && (
        <button
          type="button"
          disabled={pending}
          onClick={(e) => {
            e.stopPropagation();
            start(async () => {
              const res = await sendLoginReset(r.id);
              if (res.ok) toast.success(res.message);
              else toast.error(res.message);
            });
          }}
          className="whitespace-nowrap text-[12px] font-semibold text-[#B85A3F] hover:underline disabled:opacity-60"
        >
          {pending ? "Sending…" : "Resend →"}
        </button>
      )}
    </>
  );
}

function ComplianceCell({ r, today }: { r: TeamRow; today: string }) {
  const s = complianceSignal(r, today);
  return (
    <Link
      href={`/staff/${r.id}?tab=compliance`}
      onClick={(e) => e.stopPropagation()}
      aria-label={`${r.name}: compliance, ${r.compliantCount} of ${r.totalRequired} on file`}
      className="block min-w-0 space-y-[5px] rounded-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <div className="flex items-center gap-[7px]">
        <span className="text-[13px] font-semibold text-[#1A1816] [font-variant-numeric:tabular-nums]">
          {r.compliantCount}/{r.totalRequired}
        </span>
        <SoftPill tone={s.tone}>{s.badge}</SoftPill>
      </div>
      <SignalBar ok={r.compliantCount} total={r.totalRequired} tone={s.tone} />
      {s.detail && (
        <div className={s.tone === "danger" ? "truncate text-[12px] font-medium text-[#B91C1C]" : "truncate text-[12px] text-[#68625A]"} title={s.detail}>
          {s.detail}
        </div>
      )}
    </Link>
  );
}
