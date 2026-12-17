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
  PersonAvatar,
  PersonChips,
  RowActions,
  rowButton,
  SoftPill,
  SortableTable,
} from "@/components/directory/directory-ui";
import { cn } from "@/lib/utils";
import { fmtMoney } from "@/lib/format";
import { setClientCode } from "./actions";

/**
 * The client directory (Dec 13, 2026), the sibling of Team: the same toolbar and table from
 * `directory-ui`. Each row says what a coordinator needs before opening the chart: the service and
 * how much of the authorization is burned, who is on the care team (named chips in each
 * caregiver's signature colour, the same colour they wear on Team), and the one thing holding the
 * client up. Row actions stay out of the way until the row is hovered or focused.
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
  dsps: { id: string; name: string; oriented: boolean }[];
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
/** Red under 4 units or at 15% or less; amber at 25% or less. */
const burnTone = (a: NonNullable<ClientRow["auth"]>) => (a.left < 4 || share(a) <= 0.15 ? "danger" : share(a) <= 0.25 ? "warn" : "ok");

/** Needs attention: not discharged, and no active authorization, a low one, someone not oriented, or no signing code. */
export const needsAttention = (r: ClientRow) =>
  r.status !== "discharged" && (!r.auth || r.auth.low || r.unoriented > 0 || r.noCode);

const thru = (iso: string) => `Thru ${new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${iso}T12:00:00Z`))}`;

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
        meta: { width: "22%" } satisfies DirectoryColumnMeta,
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
        meta: { width: "10%", hideBelow: "md" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => <span className={cn(NUM, "text-[14px] text-[#1A1816]")}>{row.original.pmi}</span>,
      },
      {
        id: "auth",
        accessorFn: (r) => (r.auth ? share(r.auth) : -1),
        header: "Authorizations",
        meta: { width: "22%" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => <AuthCell r={row.original} />,
      },
      {
        id: "team",
        accessorFn: (r) => r.dsps.length,
        header: "Care team",
        enableSorting: false,
        meta: { width: "20%", hideBelow: "lg" } satisfies DirectoryColumnMeta,
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div>
              <PersonChips people={r.dsps.map((d) => ({ id: d.id, name: d.name, warning: !d.oriented }))} />
              {r.unoriented > 0 && (
                <span className={cn(NUM, "mt-1 block text-[12px] font-medium text-[#B45309]")}>
                  {r.unoriented} orientation{r.unoriented === 1 ? "" : "s"} pending
                </span>
              )}
            </div>
          );
        },
      },
      {
        id: "status",
        accessorFn: (r) => r.status,
        header: "Status",
        enableSorting: false,
        meta: { width: "14%" } satisfies DirectoryColumnMeta,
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
  if (!r.auth) return <span className="text-[13px] font-medium text-[#B91C1C]">No active authorization</span>;
  const tone = burnTone(r.auth);
  const pct = Math.round(share(r.auth) * 100);
  const empty = r.auth.left === 0;
  const color = tone === "danger" ? "#B91C1C" : tone === "warn" ? "#B45309" : "#231F1D";
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-[7px]">
        {r.service && (
          <span title={r.service.code} className="truncate rounded-[6px] border border-[#EAE6E1] bg-[#F4F1EC] px-[7px] py-[2px] text-[12px] font-medium text-[#1A1816]">
            {r.service.label}
          </span>
        )}
        <span className={cn(NUM, "shrink-0 whitespace-nowrap text-[13px] font-semibold text-[#1A1816]")}>{thru(r.auth.endDate)}</span>
      </div>
      <div className="mb-1 mt-[7px] h-1 w-full max-w-[186px] overflow-hidden rounded-full bg-[#E5E0D9]">
        <div className="h-full rounded-full" style={empty ? { width: "100%", backgroundColor: "#FCA5A5" } : { width: `${Math.max(2, pct)}%`, backgroundColor: color }} />
      </div>
      <span className={cn(NUM, "block whitespace-nowrap text-[12.5px]", tone === "danger" ? "font-medium text-[#B91C1C]" : tone === "warn" ? "text-[#B45309]" : "text-[#68625A]")}>
        {r.auth.left.toLocaleString("en-US")} / {r.auth.authorized.toLocaleString("en-US")}u left ({pct}%)
      </span>
    </div>
  );
}

/** The client's status beside a dot, then the one thing holding them up as a small bordered pill. */
function StatusCell({ r }: { r: ClientRow }) {
  const dot = r.status === "active" ? "bg-[#156B45]" : r.status === "intake" ? "bg-[#B85A3F]" : "bg-[#B3ADA5]";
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
