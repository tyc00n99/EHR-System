"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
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
  PeopleChips,
  PersonAvatar,
  RowActions,
  rowButton,
  SignalBar,
  SoftPill,
  SortableTable,
} from "@/components/directory/directory-ui";
import { cn } from "@/lib/utils";
import { sendLoginReset } from "./actions";

export type { TeamRow } from "@/lib/team-directory";

/**
 * The Team directory (Dec 13, 2026), the sibling of Clients: same toolbar, same table. Columns run
 * Team member, Caseload, Compliance, Status (Dec 17, 2026): the first column is only who the
 * person is, the caseload uses the same people cell as a client's care team, compliance sits in
 * the same lane as a client's authorization meter, and Status holds Active, Inactive, an invite
 * still waiting (with Resend) or no login yet, as Clients does.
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
        meta: { width: "34%" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => {
          const r = row.original;
          const sub = r.title ?? "Caregiver";
          return (
            <div className="flex min-w-0 items-center gap-3">
              <PersonAvatar name={r.name} toneKey={r.id} size={34} />
              <div className="min-w-0">
                <Link href={`/staff/${r.id}`} className="block truncate text-[14.5px] font-semibold text-[#1A1816] hover:underline">
                  {r.name}
                </Link>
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
        meta: { width: "18%", hideBelow: "md" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div className="min-w-0">
              <PeopleChips heading="Assigned caseload" people={r.assignedClients.map((c) => ({ id: c.id, name: c.name, detail: c.detail, warning: !c.oriented }))} />
              {r.unorientedCount > 0 && (
                <div className="mt-1 text-[12px] font-medium text-[#9A5B13] [font-variant-numeric:tabular-nums]">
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
        meta: { width: "24%" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => <ComplianceCell r={row.original} today={today} />,
      },
      {
        id: "status",
        accessorFn: (r) => (!r.active ? 3 : r.invite === "none" ? 0 : r.invite === "pending" ? 1 : 2),
        header: "Status",
        enableSorting: false,
        meta: { width: "16%" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => <StatusCell r={row.original} canAdd={canAdd} />,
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
        minWidth={1000}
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

/** Status beside a dot, as on Clients: Active, Inactive, an invite nobody has used (with Resend), or no login yet. */
function StatusCell({ r, canAdd }: { r: TeamRow; canAdd: boolean }) {
  const [pending, start] = useTransition();
  const [sent, setSent] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const line = (dot: string, text: string, label: string) => (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] font-medium", text)}>
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", dot)} />
      {label}
    </span>
  );
  if (!r.active) return line("bg-[#8C857D]", "text-[#68625A]", "Inactive");
  if (r.invite === "none") {
    return (
      <div className="flex flex-col items-start gap-1">
        {line("bg-[#9A5B13]", "text-[#9A5B13]", "No login yet")}
        {canAdd && (
          <Link href={`/staff/${r.id}?tab=login`} onClick={(e) => e.stopPropagation()} className="ux-resend">
            Set up
          </Link>
        )}
      </div>
    );
  }
  if (r.invite === "pending") {
    return (
      <div className="flex flex-col items-start gap-1">
        {line("bg-[#9A5B13]", "text-[#9A5B13]", "Invite pending")}
        {canAdd && (sent ? (
          <span className="ux-sent" role="status">
            <CheckGlyph />
            Sent
          </span>
        ) : (
          <button
            type="button"
            disabled={pending}
            onClick={(e) => {
              e.stopPropagation();
              start(async () => {
                const res = await sendLoginReset(r.id);
                if (!res.ok) {
                  toast.error(res.message);
                  return;
                }
                setSent(true);
                if (timer.current) clearTimeout(timer.current);
                timer.current = setTimeout(() => setSent(false), 1600);
              });
            }}
            className="ux-resend"
          >
            {pending ? "Sending…" : "Resend"}
          </button>
        ))}
      </div>
    );
  }
  return line("bg-[#2F6B4F]", "text-[#1A1816]", "Active");
}

/** A crisp 12px check for "Sent". */
function CheckGlyph() {
  return (
    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none">
      <path d="M2.5 6.25 4.9 8.6 9.5 3.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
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
        <div className={s.tone === "danger" ? "truncate text-[12px] font-medium text-[#A62B2B]" : "truncate text-[12px] text-[#68625A]"} title={s.detail}>
          {s.detail}
        </div>
      )}
    </Link>
  );
}
