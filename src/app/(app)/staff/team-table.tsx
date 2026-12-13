"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowRight, Plus, Upload } from "@keyline-icons/react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { PersonnelStatus } from "@/lib/personnel-file";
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

const DUE_SOON_PILL = "bg-[#fff7e6] text-[#9A5B13]";

export function TeamTable({ rows, canAdd, today }: { rows: TeamRow[]; canAdd: boolean; today: string }) {
  const [filter, setFilter] = useState<TeamFilter>("active");
  const [search, setSearch] = useState("");
  const [quickId, setQuickId] = useState<string | null>(null);
  const quick = quickId ? rows.find((r) => r.id === quickId) ?? null : null;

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
          const sub = [r.title ?? "Caregiver", r.email].filter(Boolean).join(", ");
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
        header: "Actions",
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
      search={<DirectorySearch value={search} onChange={setSearch} placeholder="Search team, email..." />}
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
        onRowClick={(r) => setQuickId(r.id)}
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

      <QuickView row={quick} canAdd={canAdd} onClose={() => setQuickId(null)} />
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
          onClick={() =>
            start(async () => {
              const res = await sendLoginReset(r.id);
              if (res.ok) toast.success(res.message);
              else toast.error(res.message);
            })
          }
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
    <Link href={`/staff/${r.id}?tab=compliance`} className="block min-w-0 space-y-[5px]">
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

function LoginCell({ r, canAdd }: { r: TeamRow; canAdd: boolean }) {
  if (!r.login) {
    const pill = <StatusPill tone="warn">No login yet</StatusPill>;
    return canAdd ? <Link href={`/staff/${r.id}?tab=login`} title="Set up a login">{pill}</Link> : pill;
  }
  if (!r.login.active) return <span className="text-[12.5px] text-[#8C857D]">Login turned off</span>;
  return (
    <StatusPill tone="ok" dot>
      {r.login.lastLogin ? `Signed in ${r.login.lastLogin}` : "Invite pending, never signed in"}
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
              <PersonAvatar name={row.name} toneKey={row.id} size={40} />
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
                  <h3 className="text-[13px] font-semibold text-[#1A1816]">Compliance</h3>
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
