"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowRight, Plus } from "@keyline-icons/react";
import { toast } from "sonner";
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
  SoftPill,
  SortableTable,
  UnitMeter,
} from "@/components/directory/directory-ui";
import { cn } from "@/lib/utils";
import { fmtMoney } from "@/lib/format";
import { setClientCode } from "./actions";

/**
 * The client directory (Dec 13, 2026), the sibling of Team: the same toolbar and table from
 * `directory-ui`. Each row says what a coordinator needs before opening the chart: the service and
 * how much of the authorization is burned, who is on the care team (the same stacked monograms
 * Team uses for a caseload, in each caregiver's signature colour), and the one thing holding the
 * client up. Columns run Client, PMI, Care team, Authorizations, Status (Dec 17, 2026) so the
 * authorization meter sits in the same lane as Team's compliance meter. Row actions stay out of
 * the way until the row is hovered or focused.
 */

export type ClientStatus = "intake" | "active" | "discharged";

export interface ClientRow {
  id: string;
  name: string;
  pmi: string;
  status: ClientStatus;
  waiver: string;
  county: string;
  service: { label: string; code: string } | null;
  auth: { left: number; authorized: number; low: boolean; endDate: string } | null;
  dsps: { id: string; name: string; role: string | null; oriented: boolean }[];
  unoriented: number;
  holds: { n: number; cents: number } | null;
  live: boolean;
  unsigned: number;
  noCode: boolean;
  canText: boolean;
}

type Tab = "active" | "intake" | "attention" | "discharged" | "all";

const NUM = "[font-variant-numeric:tabular-nums]";

/** Share of the authorization left, 0 to 1. */
const share = (a: NonNullable<ClientRow["auth"]>) => a.left / Math.max(1, a.authorized);
/** Red under 4 units or at 15% or less; amber (low runway) at 30% or less. */
const burnTone = (a: NonNullable<ClientRow["auth"]>) => (a.left < 4 || share(a) <= 0.15 ? "danger" : share(a) <= 0.3 ? "warn" : "ok");

/** Needs attention: not discharged, and no active authorization, a low one, someone not oriented, or no signing code. */
export const needsAttention = (r: ClientRow) =>
  r.status !== "discharged" && (!r.auth || r.auth.low || r.unoriented > 0 || r.noCode);

const thru = (iso: string) => `thru ${new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${iso}T12:00:00Z`))}`;

export function ClientsTable({ title, rows: initialRows, canAdd, canSchedule = false }: { title: string; rows: ClientRow[]; canAdd: boolean; canSchedule?: boolean }) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("active");
  const [q, setQ] = useState("");
  // Clients who were just given a code on this screen, so the row updates before the server answers.
  const [coded, setCoded] = useState<Set<string>>(() => new Set());
  const rows = useMemo(() => initialRows.map((r) => (coded.has(r.id) ? { ...r, noCode: false } : r)), [initialRows, coded]);

  const options: FilterOption<Tab>[] = [
    { key: "active", label: "Active", count: rows.filter((r) => r.status === "active").length },
    { key: "intake", label: "Intake", count: rows.filter((r) => r.status === "intake").length },
    { key: "attention", label: "Needs attention", count: rows.filter(needsAttention).length, tone: "warn" },
    { key: "discharged", label: "Discharged", count: rows.filter((r) => r.status === "discharged").length },
    { key: "all", label: "All", count: rows.length },
  ];

  // What needs someone first, then by name. Sorting a column from the header overrides this.
  const data = useMemo(() => {
    const base = tab === "attention" ? rows.filter(needsAttention) : tab === "all" ? rows : rows.filter((r) => r.status === tab);
    return [...base].sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)) || a.name.localeCompare(b.name));
  }, [rows, tab]);

  const columns = useMemo<ColumnDef<ClientRow, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Client",
        meta: { width: "26%" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => {
          const r = row.original;
          const sub = [r.waiver, r.county && `${r.county} County`].filter(Boolean).join(", ");
          return (
            <div className="flex min-w-0 items-center gap-3">
              <PersonAvatar name={r.name} toneKey={r.id} size={34} />
              <div className="min-w-0">
                <Link href={`/clients/${r.id}`} className="block truncate text-[14.5px] font-semibold text-[#1A1816] hover:underline">{r.name}</Link>
                {sub && <span className="block truncate text-[12.5px] text-[#68625A]">{sub}</span>}
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: "pmi",
        header: "PMI",
        meta: { width: "9%", hideBelow: "md" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => <span className={cn(NUM, "text-[14px] text-[#1A1816]")}>{row.original.pmi}</span>,
      },
      {
        id: "team",
        accessorFn: (r) => r.dsps.length,
        header: "Care team",
        enableSorting: false,
        meta: { width: "17%", hideBelow: "md" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div className="min-w-0">
              <PeopleChips heading="Assigned care team" people={r.dsps.map((d) => ({ id: d.id, name: d.name, detail: d.role, warning: !d.oriented }))} />
              {r.unoriented > 0 && (
                <span className={cn(NUM, "mt-1 block text-[12px] font-medium text-[#9A5B13]")}>
                  {r.unoriented} orientation{r.unoriented === 1 ? "" : "s"} pending
                </span>
              )}
            </div>
          );
        },
      },
      {
        id: "auth",
        accessorFn: (r) => (r.auth ? share(r.auth) : -1),
        header: "Authorizations",
        meta: { width: "24%" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => <AuthCell r={row.original} />,
      },
      {
        id: "status",
        accessorFn: (r) => r.status,
        header: "Status",
        enableSorting: false,
        meta: { width: "16%" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => <StatusCell r={row.original} />,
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
              {r.noCode && canAdd ? (
                <TextCodeButton row={r} onCoded={() => setCoded((s) => new Set(s).add(r.id))} />
              ) : canSchedule && r.status !== "discharged" ? (
                <Link href={`/scheduling/new?personId=${r.id}`} className={rowButton()}>Schedule</Link>
              ) : null}
              <Link href={`/clients/${r.id}`} className={rowButton(true)}>
                Open <ArrowRight className="size-3" aria-hidden="true" />
              </Link>
            </RowActions>
          );
        },
      },
    ],
    [canAdd, canSchedule],
  );

  const toolbar = (
    <DirectoryToolbar
      title={title}
      filters={<InlineFilters options={options} value={tab} onChange={setTab} label="Filter clients" />}
      search={<DirectorySearch value={q} onChange={setQ} placeholder="Search clients, PMI..." />}
      actions={
        canAdd && (
          <>
            <DirectoryButton href="/clients/migrate">Switch to EVVora</DirectoryButton>
            <DirectoryButton href="/clients/new" primary>
              <Plus className="size-3.5" aria-hidden="true" />Add client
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
        query={q}
        searchFilterFn={(r, query) => {
          const hay = `${r.name} ${r.pmi} ${r.waiver} ${r.county} ${r.service?.label ?? ""} ${r.service?.code ?? ""} ${r.dsps.map((d) => d.name).join(" ")}`.toLowerCase();
          return query.split(/\s+/).every((w) => hay.includes(w));
        }}
        onRowClick={(r) => router.push(`/clients/${r.id}`)}
        minWidth={1000}
        emptyTitle={q ? "Nobody matches that search" : tab === "attention" ? "Nothing needs attention" : "No clients here"}
        emptyHint={q ? "Try a name, a PMI or a county." : undefined}
      />
    </div>
  );
}

function AuthCell({ r }: { r: ClientRow }) {
  if (!r.auth) return <span className="text-[13px] font-medium text-[#A62B2B]">No active authorization</span>;
  const tone = burnTone(r.auth);
  const pct = Math.round(share(r.auth) * 100);
  const empty = r.auth.left === 0;
  const badge = empty ? "Exhausted" : tone === "warn" ? `Low (${pct}%)` : `${pct}% left`;
  const left = r.auth.left.toLocaleString("en-US");
  const authorized = r.auth.authorized.toLocaleString("en-US");
  return (
    <div className="min-w-0 space-y-[5px]">
      <div className="flex min-w-0 items-center gap-[7px]">
        <span title={r.service?.code} className="min-w-0 truncate text-[13px] font-semibold text-[#1A1816]">
          {r.service?.label ?? "Authorization"}
        </span>
        <SoftPill tone={empty ? "danger" : tone} className="shrink-0">{badge}</SoftPill>
      </div>
      <UnitMeter pct={pct} tone={empty ? "empty" : tone} label={`${left} of ${authorized} units left`} />
      <span className={cn(NUM, "block truncate text-[12px]", tone === "danger" ? "font-medium text-[#A62B2B]" : "text-[#68625A]")}>
        {left} / {authorized}u left, {thru(r.auth.endDate)}
      </span>
    </div>
  );
}

/** The client's status beside a dot, then the one thing holding them up as a small bordered pill. */
function StatusCell({ r }: { r: ClientRow }) {
  const dot = r.status === "active" ? "bg-[#2F6B4F]" : r.status === "intake" ? "bg-[#B85A3F]" : "bg-[#B3ADA5]";
  const label = r.status === "active" ? "Active" : r.status === "intake" ? "Intake" : "Discharged";
  let note: { tone: "danger" | "warn" | "clay"; text: string } | null = null;
  if (r.status !== "discharged") {
    if (r.holds?.n) note = { tone: "danger", text: `${r.holds.n} hold${r.holds.n === 1 ? "" : "s"} (${fmtMoney(r.holds.cents / 100)})` };
    else if (!r.auth) note = { tone: "danger", text: "No active auth" };
    else if (r.noCode) note = { tone: "danger", text: "No signing code" };
    else if (r.auth.low) note = { tone: "warn", text: `${r.auth.left.toLocaleString("en-US")}u left` };
    else if (r.unsigned > 0) note = { tone: "warn", text: `${r.unsigned} unsigned note${r.unsigned === 1 ? "" : "s"}` };
    else if (r.live) note = { tone: "clay", text: "On shift now" };
  }
  return (
    <div className="flex flex-col items-start gap-[5px]">
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] font-medium text-[#1A1816]"><span aria-hidden className={cn("size-1.5 rounded-full", dot)} />{label}</span>
      {note && (note.tone === "clay"
        ? <span className="ux-soft-pill border-[#F1D5CB] bg-[#FDF2EE] text-[#8F3F29]">{note.text}</span>
        : <SoftPill tone={note.tone}>{note.text}</SoftPill>)}
    </div>
  );
}

/** One click gives the client a new signing code and texts it when texting is set up for them. */
function TextCodeButton({ row, onCoded }: { row: ClientRow; onCoded: () => void }) {
  const [pending, start] = useTransition();
  const first = row.name.split(" ")[0];
  return (
    <button type="button" disabled={pending} className={rowButton()}
      onClick={() => {
        onCoded();
        start(async () => {
          const r = await setClientCode(row.id);
          if (!r.code) { toast.error(r.message ?? "The code could not be created."); return; }
          if (r.texted) toast.success(`New signing code texted to ${first}.`);
          else toast.message(`Signing code ${r.code} for ${first}`, { description: `Read it to ${first} now. ${r.message ?? ""}`.trim(), duration: 20_000 });
          if (r.referenceError) toast.error("The code works, but it could not be saved for later reference.");
        });
      }}>
      {pending ? "Sending…" : row.canText ? "Text code" : "New code"}
    </button>
  );
}
