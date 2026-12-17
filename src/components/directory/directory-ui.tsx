"use client";

import "./directory.css";
import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  type ColumnDef,
  type SortingState,
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Search,
  X,
} from "@keyline-icons/react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { personTone, initialsOf } from "@/lib/person-palette";
import { cn } from "@/lib/utils";

/*
 * The shared directory kit for Clients and Team (Dec 13, 2026). Both pages draw the same toolbar
 * (Newsreader title, segmented filters, rounded search, outline + espresso buttons on one row),
 * the same uppercase table header and the same hover-reveal row actions, so the two screens line up
 * to the pixel. People carry their signature colour from `person-palette.ts`.
 */

/* ---------- status pills ---------- */

export type PillTone = "ok" | "warn" | "danger" | "accent" | "neutral";

const PILL_TONES: Record<PillTone, string> = {
  // Healthy rows stay quiet: muted text and (with `dot`) a 6px green dot, never a green pill.
  ok: "bg-transparent !px-0 text-[#68625A]",
  warn: "bg-[#FCF6EC] text-[#9A5B13]",
  danger: "bg-[#FBF1F1] text-[#A62B2B]",
  accent: "bg-[#FDF2EE] text-[#8F3F29]",
  neutral: "border border-[#ECEBE9] bg-white text-[#46413C]",
};

const DOT_TONES: Record<PillTone, string> = {
  ok: "bg-[#2F6B4F]",
  warn: "bg-[#9A5B13]",
  danger: "bg-[#A62B2B]",
  accent: "bg-[#B85A3F]",
  neutral: "bg-[#8C857D]",
};

/** Optically centered status pill with optional leading dot. */
export function StatusPill({
  tone = "neutral",
  dot,
  children,
  className,
}: {
  tone?: PillTone;
  dot?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("ux-pill", PILL_TONES[tone], className)}>
      {dot && <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", DOT_TONES[tone])} />}
      <span>{children}</span>
    </span>
  );
}

/** A small bordered pill on a soft tint: "Invite pending", "1 hold ($216.00)", "All current". */
export function SoftPill({ tone, dot, children, className }: { tone: "ok" | "warn" | "danger"; dot?: boolean; children: ReactNode; className?: string }) {
  return (
    <span className={cn("ux-soft-pill", `ux-soft-${tone}`, className)}>
      {dot && <span aria-hidden="true" className="ux-soft-dot" />}
      {children}
    </span>
  );
}

/* ---------- people: signature-colour monograms, chips and stacks ---------- */

/** A round monogram in the person's signature colour (or their photo). Key it by staff or person id. */
export function PersonAvatar({
  name,
  toneKey,
  photo,
  size = 34,
  className,
}: {
  name: string;
  /** The staff or person id the colour is keyed on; the name is the fallback. */
  toneKey?: string | null;
  photo?: string | null;
  size?: number;
  className?: string;
}) {
  const t = personTone(toneKey, name);
  return (
    <span
      style={{
        width: size,
        height: size,
        fontSize: Math.max(11, Math.round(size * 0.35)),
        ...(photo ? {} : { background: t.bg, color: t.ink, borderColor: t.border }),
      }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold tracking-tight",
        !photo && "border",
        className,
      )}
    >
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- auth-gated route
        <img src={photo} alt="" width={size} height={size} className="size-full object-cover" />
      ) : (
        initialsOf(name) || "?"
      )}
    </span>
  );
}

/** One person in a `PeopleChips` stack: a caregiver on a care team, or a client on a caseload. */
export interface ChipPerson {
  id: string;
  name: string;
  /** Role for a caregiver, "CADI, Hennepin" for a client. */
  detail?: string | null;
  /** Not yet oriented: marked in the popover. */
  warning?: boolean;
}

/**
 * The shared people cell for Clients (Care team) and Team (Caseload), Dec 17, 2026: up to three
 * overlapping 24px monograms in each person's signature colour, the lead name, a muted "+N", and a
 * hover or focus popover naming everyone with their role or county. A click opens it too and never
 * reaches the row, so touch screens get the list without leaving the page.
 */
export function PeopleChips({
  people,
  heading,
  max = 3,
  empty = "Unassigned",
}: {
  people: ChipPerson[];
  /** The popover's small caps label, e.g. "Assigned care team". */
  heading: string;
  max?: number;
  empty?: string;
}) {
  if (people.length === 0) return <span className="text-[13px] text-[#8C857D]">{empty}</span>;
  const lead = people[0];
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={120}
        closeDelay={80}
        onClick={(e) => e.stopPropagation()}
        aria-label={`${heading}: ${people.map((p) => p.name).join(", ")}`}
        className="ux-people own-focus"
      >
        <span className="inline-flex shrink-0 items-center" aria-hidden="true">
          {people.slice(0, max).map((p) => {
            const t = personTone(p.id, p.name);
            return (
              <span key={p.id} className="ux-stack-av" style={{ background: t.bg, color: t.ink }}>
                {initialsOf(p.name)}
              </span>
            );
          })}
        </span>
        <span className="min-w-0 truncate text-[13px] text-[#68625A]">{lead.name}</span>
        {people.length > 1 && <span className="-ml-1 shrink-0 text-[13px] text-[#8C857D] [font-variant-numeric:tabular-nums]">+{people.length - 1}</span>}
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={6} className="ux-people-pop" onClick={(e) => e.stopPropagation()}>
        <div className="ux-people-head">{heading}</div>
        <ul className="flex flex-col">
          {people.map((p) => {
            const t = personTone(p.id, p.name);
            return (
              <li key={p.id} className="flex items-center gap-2 py-1">
                <span className="ux-stack-av !ml-0 !border-0" style={{ background: t.bg, color: t.ink }} aria-hidden="true">
                  {initialsOf(p.name)}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[12.5px] font-medium text-[#1A1816]">{p.name}</span>
                  {(p.detail || p.warning) && (
                    <span className="block truncate text-[12px] text-[#8C857D]">
                      {p.detail}
                      {p.warning && <span className="text-[#9A5B13]">{p.detail ? ", " : ""}orientation pending</span>}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/* ---------- 4px semantic meters ---------- */

/**
 * The one meter both directories draw (Dec 17, 2026): a 4px track where full is healthy and empty
 * means act. Green when healthy, amber when running low, red when critical, and a diagonal red
 * stripe across the whole track once nothing is left, so an exhausted authorization never reads
 * as a full bar.
 */
export function UnitMeter({ pct, tone, label }: { pct: number; tone: "ok" | "warn" | "danger" | "empty"; label?: string }) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div className="ux-meter" role="img" aria-label={label}>
      {tone === "empty" ? (
        <span className="ux-meter-fill ux-stripe-danger" style={{ width: "100%" }} />
      ) : (
        <span className={cn("ux-meter-fill", `ux-meter-${tone}`)} style={{ width: `${Math.max(3, clamped)}%` }} />
      )}
    </div>
  );
}

/**
 * Compliance on the same 4px track: a green run for what is current, then a striped amber or red
 * tail that never shrinks below 34px, so "12/13" never hides as a sliver.
 */
export function SignalBar({ ok, total, tone }: { ok: number; total: number; tone: "ok" | "warn" | "danger" }) {
  const issueShare = total > 0 ? (total - ok) / total : 0;
  return (
    <div className="ux-meter" role="img" aria-label={`${ok} of ${total} current`}>
      {(tone === "ok" || ok > 0) && <span className="ux-meter-fill ux-meter-ok flex-1 !rounded-none" />}
      {tone !== "ok" && (
        <span
          className={cn("ux-meter-fill shrink-0 !rounded-none", tone === "danger" ? "ux-stripe-danger" : "ux-stripe-warn")}
          style={ok > 0 ? { width: `max(34px, ${Math.round(issueShare * 100)}%)` } : { flex: 1 }}
        />
      )}
    </div>
  );
}

/* ---------- the shared one-row toolbar ---------- */

/** Title + filters on the left, search and actions on the right, one row, both pages identical. */
export function DirectoryToolbar({
  title,
  filters,
  search,
  actions,
}: {
  title: string;
  filters?: ReactNode;
  search?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="ux-toolbar">
      <div className="flex min-w-0 flex-wrap items-center gap-4">
        <h1 className="ux-dir-title">{title}</h1>
        {filters}
      </div>
      <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
        {search}
        {actions}
      </div>
    </div>
  );
}

/** Rounded search pill. "/" focuses it from anywhere on the page; Esc clears, then leaves. */
export function DirectorySearch({
  value,
  onChange,
  placeholder,
  count,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  count?: number;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t?.isContentEditable) return;
      e.preventDefault();
      ref.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  return (
    <label className="ux-search">
      <span className="sr-only">{placeholder}</span>
      <Search aria-hidden="true" className="ux-search-ico size-3.5" />
      <input
        ref={ref}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          if (value) {
            e.preventDefault();
            onChange("");
          } else ref.current?.blur();
        }}
        placeholder={placeholder}
        className="own-focus"
      />
      {value && (
        <span className="ux-search-end">
          {count != null && <span aria-live="polite" className="text-[12px] text-[#8C857D] [font-variant-numeric:tabular-nums]">{count}</span>}
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              onChange("");
              ref.current?.focus();
            }}
            className="flex size-5 items-center justify-center rounded-full text-[#68625A] hover:bg-[#F2F1F0] hover:text-[#1A1816]"
          >
            <X className="size-3" />
          </button>
        </span>
      )}
    </label>
  );
}

/** Outline secondary button and the espresso primary, as links. */
export function DirectoryButton({ href, primary, children }: { href: string; primary?: boolean; children: ReactNode }) {
  return (
    <Link href={href} className={cn("ux-btn", primary && "ux-btn-primary")}>
      {children}
    </Link>
  );
}

/* ---------- segmented filter capsule with a sliding white indicator ---------- */

export interface FilterOption<K extends string> {
  key: K;
  label: string;
  count: number;
  tone?: "neutral" | "warn" | "danger";
  /** Printed in place of the count, e.g. a dollar figure. */
  display?: string;
}

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function InlineFilters<K extends string>({
  options,
  value,
  onChange,
  label = "Filter list",
}: {
  options: FilterOption<K>[];
  value: K;
  onChange: (key: K) => void;
  label?: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  // The indicator is placed by writing its style from refs: measuring a segment is a layout read, not state.
  useIsoLayoutEffect(() => {
    const place = () => {
      const el = wrap.current?.querySelector<HTMLButtonElement>(`[data-seg="${value}"]`);
      if (!el || !thumb.current) return;
      thumb.current.style.width = `${el.offsetWidth}px`;
      thumb.current.style.transform = `translateX(${el.offsetLeft}px)`;
      thumb.current.style.opacity = "1";
    };
    place();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : null;
    if (wrap.current) ro?.observe(wrap.current);
    window.addEventListener("resize", place);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [value, options.length]);
  return (
    <div ref={wrap} role="tablist" aria-label={label} className="ux-seg">
      <span ref={thumb} aria-hidden="true" className="ux-seg-thumb" />
      {options.map((o) => {
        const active = o.key === value;
        const hot = o.count > 0 && (o.tone === "danger" || o.tone === "warn");
        return (
          <button
            key={o.key}
            data-seg={o.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(o.key)}
            className="ux-seg-btn"
          >
            {hot && <span aria-hidden="true" className={cn("size-1.5 rounded-full", o.tone === "danger" ? "bg-[#B91C1C]" : "bg-[#D97706]")} />}
            <span>{o.label}</span>
            <span className="ux-seg-count">{o.display ?? o.count}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ---------- hover-reveal row actions ---------- */

/** A quiet chevron at rest; on row hover, keyboard focus or touch, the buttons slide in over it. */
export function RowActions({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="ux-row-actions" onClick={(e) => e.stopPropagation()}>
      <span aria-hidden="true" className="ux-row-chevron">
        <ChevronRight className="size-4" />
      </span>
      <div className="ux-row-bar" aria-label={label}>{children}</div>
    </div>
  );
}

/** Small buttons for the hover bar: outline, or espresso with `primary`. */
export const rowButton = (primary?: boolean) => cn("ux-btn ux-btn-sm", primary && "ux-btn-primary");

/* ---------- the shared table ---------- */

export interface DirectoryColumnMeta {
  align?: "left" | "right";
  hideBelow?: "sm" | "md" | "lg";
  /** A pixel number or any CSS width ("40%"). */
  width?: number | string;
}

const PAGE_SIZES = [10, 25, 50, 100];

export function SortableTable<T>({
  columns,
  data,
  getRowId,
  toolbar,
  query = "",
  searchFilterFn,
  initialSorting = [],
  pageSize = 25,
  minWidth = 960,
  emptyTitle = "No records found",
  emptyHint,
  emptyAction,
  onRowClick,
}: {
  columns: ColumnDef<T, unknown>[];
  data: T[];
  getRowId: (row: T) => string;
  /** The `DirectoryToolbar` drawn above the table. */
  toolbar?: ReactNode;
  /** The search text, lowercased words matched by `searchFilterFn`. */
  query?: string;
  searchFilterFn?: (row: T, query: string) => boolean;
  initialSorting?: SortingState;
  pageSize?: number;
  minWidth?: number;
  emptyTitle?: string;
  emptyHint?: string;
  emptyAction?: ReactNode;
  /** Called when a row is clicked outside its own links, buttons and inputs. */
  onRowClick?: (row: T) => void;
}) {
  const [sorting, setSorting] = useState<SortingState>(initialSorting);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !searchFilterFn) return data;
    return data.filter((r) => searchFilterFn(r, q));
  }, [data, query, searchFilterFn]);

  // TanStack Table returns fresh functions each render; the compiler skips this component on purpose.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: filtered,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getRowId,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize } },
    autoResetPageIndex: true,
  });

  const rows = table.getRowModel().rows;
  const total = filtered.length;
  const { pageIndex, pageSize: size } = table.getState().pagination;
  const pageCount = Math.max(1, table.getPageCount());

  const responsiveHide = (hide?: "sm" | "md" | "lg") =>
    hide === "sm" ? "hidden sm:table-cell" : hide === "md" ? "hidden md:table-cell" : hide === "lg" ? "hidden lg:table-cell" : "";

  return (
    <div className="ux-dir">
      {toolbar}
      <div className="mt-[18px] overflow-x-auto">
        <table className="ux-table" style={{ minWidth }}>
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((h) => {
                  const meta = h.column.columnDef.meta as DirectoryColumnMeta | undefined;
                  const canSort = h.column.getCanSort();
                  const sorted = h.column.getIsSorted();
                  return (
                    <th
                      key={h.id}
                      aria-sort={!canSort ? undefined : sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none"}
                      style={{ width: meta?.width }}
                      className={cn(meta?.align === "right" && "text-right", responsiveHide(meta?.hideBelow))}
                    >
                      {h.isPlaceholder ? null : canSort ? (
                        <button type="button" onClick={h.column.getToggleSortingHandler()} className={cn("ux-th-sort", sorted && "text-[#1A1816]")}>
                          <span>{flexRender(h.column.columnDef.header, h.getContext())}</span>
                          {sorted === "asc" ? (
                            <ArrowUp className="size-3" aria-hidden="true" />
                          ) : sorted === "desc" ? (
                            <ArrowDown className="size-3" aria-hidden="true" />
                          ) : (
                            <ArrowUpDown className="size-3 text-[#C9C4BD]" aria-hidden="true" />
                          )}
                        </button>
                      ) : (
                        flexRender(h.column.columnDef.header, h.getContext())
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr className="ux-empty-row">
                <td colSpan={columns.length} className="px-4 py-14 text-center">
                  <div className="mx-auto max-w-sm space-y-2">
                    <div className="text-[14.5px] font-medium text-[#1A1816]">{emptyTitle}</div>
                    {emptyHint && <p className="text-[13px] text-[#68625A]">{emptyHint}</p>}
                    {emptyAction && <div className="pt-2">{emptyAction}</div>}
                  </div>
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr
                  key={row.id}
                  onClick={
                    onRowClick
                      ? (e) => {
                          if ((e.target as HTMLElement).closest("a,button,input,select,textarea,label")) return;
                          onRowClick(row.original);
                        }
                      : undefined
                  }
                  className={cn(onRowClick && "cursor-pointer")}
                >
                  {row.getVisibleCells().map((cell) => {
                    const meta = cell.column.columnDef.meta as DirectoryColumnMeta | undefined;
                    return (
                      <td key={cell.id} className={cn(meta?.align === "right" && "text-right", responsiveHide(meta?.hideBelow))}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Whisper-quiet pager footer */}
      {(total > PAGE_SIZES[0] || pageCount > 1) && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-[12.5px] text-[#8C857D]">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  aria-label="Rows per page"
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-[12.5px] text-[#68625A] hover:bg-[#F2F1F0] hover:text-[#1A1816] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                />
              }
            >
              <span className="[font-variant-numeric:tabular-nums]">{size} per page</span>
              <ChevronDown className="size-3 text-[#68625A]" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-auto min-w-28">
              <DropdownMenuRadioGroup value={String(size)} onValueChange={(v) => table.setPageSize(Number(v))}>
                {PAGE_SIZES.map((n) => (
                  <DropdownMenuRadioItem key={n} value={String(n)} className="py-1.5 pr-8 pl-2.5 text-[13px]">
                    {n} per page
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          <div className="flex items-center gap-1.5">
            <span className="[font-variant-numeric:tabular-nums]">
              Page {pageIndex + 1} of {pageCount}
            </span>
            <button
              type="button"
              aria-label="Previous page"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
              className="flex size-7 items-center justify-center rounded-[6px] text-[#46413C] hover:bg-[#F2F1F0] hover:text-[#1A1816] disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              type="button"
              aria-label="Next page"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
              className="flex size-7 items-center justify-center rounded-[6px] text-[#46413C] hover:bg-[#F2F1F0] hover:text-[#1A1816] disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- unified sticky detail header + integrated underline tabs ---------- */

export interface DetailTab {
  key: string;
  label: string;
  count?: number;
  icon?: ReactNode;
}

export function StickyDetailHeader({
  crumbs,
  avatar,
  name,
  badges,
  facts,
  actions,
  tabs,
  currentTab,
  tabBase,
  titleClassName,
}: {
  crumbs: ReactNode;
  avatar: ReactNode;
  name: string;
  /** Extra classes for the name, e.g. the client chart's Newsreader display size. */
  titleClassName?: string;
  badges?: ReactNode;
  facts?: ReactNode;
  actions?: ReactNode;
  tabs?: DetailTab[];
  currentTab?: string;
  tabBase?: string;
}) {
  return (
    <div className="z-20 -mx-4 -mt-5 mb-6 border-b border-[#eaecf0] bg-white/95 px-4 pt-3.5 backdrop-blur-md md:sticky md:-top-6 md:-mx-8 md:-mt-6 md:px-8 md:pt-4">
      <div className="mb-2 flex items-center gap-1.5 text-[12.5px] ux-subtle">{crumbs}</div>
      <div className={cn("flex flex-col gap-3 md:flex-row md:items-center md:justify-between md:gap-4", !tabs && "pb-3.5")}>
        <div className="flex min-w-0 items-start gap-3 md:items-center">
          {avatar}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className={cn("ux-detail-title", titleClassName)}>{name}</h1>
              {badges}
            </div>
            {facts && (
              <div className="ux-muted mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
                {facts}
              </div>
            )}
          </div>
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>

      {tabs && tabBase && (
        <nav aria-label="Record sections" className="mt-3 flex items-center gap-1 overflow-x-auto">
          {tabs.map((t, i) => {
            const active = currentTab === t.key;
            const href = i === 0 ? tabBase : `${tabBase}?tab=${t.key}`;
            return (
              <Link
                key={t.key}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "-mb-px inline-flex h-10 shrink-0 items-center gap-1.5 border-b-2 px-3 text-[13.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary",
                  active
                    ? "border-[#1A1816] font-medium text-[#1A1816]"
                    : "ux-muted border-transparent hover:border-[#D9D6D2] hover:text-[#1A1816]",
                )}
              >
                {t.icon}
                <span>{t.label}</span>
                {t.count != null && (
                  <span className={cn("text-[12px] tabular-nums", active ? "text-[#1A1816]" : "ux-subtle")}>
                    {t.count}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      )}
    </div>
  );
}

/* ---------- borderless Linear/Attio-style right inspector ---------- */

export function InspectorRail({ children }: { children: ReactNode }) {
  return (
    <aside
      aria-label="Record actions and details"
      className="w-full shrink-0 space-y-6 border-t border-[#eaecf0] pt-6 pb-16 lg:sticky lg:top-[140px] lg:w-[272px] lg:self-start lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0"
    >
      {children}
    </aside>
  );
}

export function InspectorSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="ux-section-label">{title}</div>
        {action && <div className="text-[12.5px] font-medium">{action}</div>}
      </div>
      <div>{children}</div>
    </section>
  );
}

export function InspectorAction({
  href,
  icon,
  label,
  meta,
}: {
  href: string;
  icon: ReactNode;
  label: string;
  meta?: ReactNode;
}) {
  return (
    <Link
      href={href}
      className="-mx-2 flex h-8 items-center justify-between gap-2 rounded-[6px] px-2 text-[13.5px] font-medium text-[#1A1816] transition-colors hover:bg-[#F2F1F0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="shrink-0 text-[#68625A]">{icon}</span>
        <span className="truncate">{label}</span>
      </span>
      {meta && <span className="ux-subtle shrink-0 text-[12.5px] font-normal tabular-nums">{meta}</span>}
    </Link>
  );
}

export function InspectorRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[84px_minmax(0,1fr)] items-baseline gap-2 py-1 text-[13px]">
      <dt className="ux-subtle truncate">{label}</dt>
      <dd className="min-w-0 break-words text-[#1A1816]">{children}</dd>
    </div>
  );
}
