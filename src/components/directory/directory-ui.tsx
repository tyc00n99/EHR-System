"use client";

import "./directory.css";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  type ColumnDef,
  type SortingState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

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

/* ---------- deterministic named avatar & facepile ---------- */

const AVATAR_TONES = [
  "bg-[#F6F6F7] text-[#46413C]",
  "bg-[#FDF2EE] text-[#8F3F29]",
  "bg-[#EEEEEF] text-[#1A1816]",
  "bg-[#F4EEE9] text-[#68625A]",
] as const;

function avatarToneFor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i += 1) {
    h = (h * 31 + name.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[h % AVATAR_TONES.length];
}

function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}

export function PersonAvatar({
  name,
  photo,
  size = 34,
  className,
}: {
  name: string;
  photo?: string | null;
  size?: number;
  className?: string;
}) {
  const tone = avatarToneFor(name);
  return (
    <span
      style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.36)) }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold tracking-tight",
        !photo && tone,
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

export function Facepile({
  people,
  max = 3,
}: {
  people: { id: string; name: string; warning?: boolean }[];
  max?: number;
}) {
  const shown = people.slice(0, max);
  const extra = Math.max(0, people.length - max);
  if (people.length === 0) {
    return <span className="ux-subtle text-[13px]">Unassigned</span>;
  }
  return (
    <div className="flex items-center -space-x-1" title={people.map((p) => p.name).join(", ")}>
      {shown.map((p) => (
        <span
          key={p.id}
          title={p.name}
          className={cn(
            "inline-flex size-[28px] items-center justify-center rounded-full text-[11px] font-semibold ring-2 ring-white",
            avatarToneFor(p.name),
            p.warning && "ring-[#f59e0b]",
          )}
        >
          {initialsOf(p.name)}
        </span>
      ))}
      {extra > 0 && (
        <span className="inline-flex size-[28px] items-center justify-center rounded-full bg-[#F2F1F0] text-[11px] font-semibold text-[#46413C] ring-2 ring-white tabular-nums">
          +{extra}
        </span>
      )}
    </div>
  );
}

/* ---------- mini progress bar ---------- */

export function MiniProgressBar({
  pct,
  tone = "accent",
}: {
  pct: number;
  tone?: "ok" | "warn" | "danger" | "accent";
}) {
  const clamped = Math.max(0, Math.min(100, pct));
  const fill =
    tone === "ok"
      ? "bg-[#2F6B4F]"
      : tone === "warn"
        ? "bg-[#9A5B13]"
        : tone === "danger"
          ? "bg-[#A62B2B]"
          : "bg-primary";
  return (
    <div className="h-[4px] w-full overflow-hidden rounded-full bg-[#F2F1F0]">
      <div className={cn("h-full rounded-full transition-[width] duration-300", fill)} style={{ width: `${clamped}%` }} />
    </div>
  );
}

/* ---------- sleek directory page header (no KPI stat-card strips) ---------- */

export function DirectoryHeader({
  title,
  summary,
  alertPill,
  actions,
}: {
  title: string;
  summary: ReactNode;
  alertPill?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="ux-page-title [text-wrap:balance]">{title}</h1>
          {alertPill}
        </div>
        <div className="ux-muted mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px]">
          {summary}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/* ---------- sleek underline filter tabs ---------- */

export interface FilterOption<K extends string> {
  key: K;
  label: string;
  count: number;
  tone?: "neutral" | "warn" | "danger";
}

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
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1">
      {options.map((o) => {
        const active = o.key === value;
        const hot = o.count > 0 && (o.tone === "danger" || o.tone === "warn");
        return (
          <button
            key={o.key}
            type="button"
            onClick={() => onChange(o.key)}
            aria-pressed={active}
            className={cn(
              "-mb-px inline-flex h-10 items-center gap-1.5 border-b-2 px-2.5 text-[13.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
              active
                ? "border-[#1A1816] font-medium text-[#1A1816]"
                : "ux-muted border-transparent hover:border-[#D9D6D2] hover:text-[#1A1816]",
            )}
          >
            {hot && (
              <span
                aria-hidden="true"
                className={cn("size-1.5 rounded-full", o.tone === "danger" ? "bg-[#A62B2B]" : "bg-[#9A5B13]")}
              />
            )}
            <span>{o.label}</span>
            {o.count > 0 && (
              <span className={cn("text-[12px] tabular-nums", active ? "text-[#1A1816]" : "ux-subtle")}>
                {o.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ---------- unboxed Linear/Attio-style table ---------- */

export interface DirectoryColumnMeta {
  align?: "left" | "right";
  hideBelow?: "sm" | "md" | "lg";
  width?: number;
}

const PAGE_SIZES = [10, 25, 50, 100];

export function SortableTable<T>({
  columns,
  data,
  getRowId,
  searchPlaceholder = "Search…",
  searchValue,
  onSearchChange,
  filters,
  initialSorting = [],
  pageSize = 25,
  rowTone,
  emptyTitle = "No records found",
  emptyHint,
  emptyAction,
  searchFilterFn,
  onRowClick,
}: {
  columns: ColumnDef<T, unknown>[];
  data: T[];
  getRowId: (row: T) => string;
  searchPlaceholder?: string;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  filters?: ReactNode;
  initialSorting?: SortingState;
  pageSize?: number;
  rowTone?: (row: T) => "normal" | "warn" | "danger";
  emptyTitle?: string;
  emptyHint?: string;
  emptyAction?: ReactNode;
  searchFilterFn?: (row: T, query: string) => boolean;
  /** Called when a row is clicked outside its own links, buttons and inputs. */
  onRowClick?: (row: T) => void;
}) {
  const [internalSearch, setInternalSearch] = useState("");
  const query = searchValue !== undefined ? searchValue : internalSearch;
  const setQuery = onSearchChange ?? setInternalSearch;
  const [sorting, setSorting] = useState<SortingState>(initialSorting);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t?.isContentEditable) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const filteredBySearch = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !searchFilterFn) return data;
    return data.filter((r) => searchFilterFn(r, q));
  }, [data, query, searchFilterFn]);

  // TanStack Table returns fresh functions each render; the compiler skips this component on purpose.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: filteredBySearch,
    columns,
    state: {
      sorting,
      ...(searchFilterFn ? {} : { globalFilter: query }),
    },
    onSortingChange: setSorting,
    onGlobalFilterChange: searchFilterFn ? undefined : setQuery,
    getRowId,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize } },
  });

  const rows = table.getRowModel().rows;
  const total = table.getFilteredRowModel().rows.length;
  const { pageIndex, pageSize: size } = table.getState().pagination;
  const pageCount = Math.max(1, table.getPageCount());

  const responsiveHide = (hide?: "sm" | "md" | "lg") =>
    hide === "sm"
      ? "hidden sm:table-cell"
      : hide === "md"
        ? "hidden md:table-cell"
        : hide === "lg"
          ? "hidden lg:table-cell"
          : "";

  return (
    <div>
      {/* Clean hairline toolbar: underline filter tabs left, flush inline search right */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-[#eaecf0]">
        <div className="min-w-0 overflow-x-auto">{filters}</div>
        <div className="group -mb-px flex h-10 w-full items-center gap-2 border-b-2 border-transparent transition-colors focus-within:border-[#1A1816] sm:w-64">
          <Search
            aria-hidden="true"
            className="size-3.5 shrink-0 text-[#8C857D] transition-colors group-focus-within:text-[#1A1816]"
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                if (query) {
                  e.preventDefault();
                  setQuery("");
                }
                inputRef.current?.blur();
              }
            }}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="w-full min-w-0 bg-transparent text-[13.5px] text-[#1A1816] placeholder:text-[#8C857D] focus:outline-none"
          />
          {query ? (
            <div className="flex shrink-0 items-center gap-1.5">
              <span aria-live="polite" className="ux-subtle text-[12px] tabular-nums">
                {total}
              </span>
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  inputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="flex size-5 items-center justify-center rounded text-[#68625A] hover:bg-[#F2F1F0] hover:text-[#1A1816] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <X className="size-3" />
              </button>
            </div>
          ) : (
            <kbd className="hidden shrink-0 rounded-[4px] border border-[#ECEBE9] px-1.5 py-0.5 text-[11px] font-medium leading-none text-[#8C857D] group-focus-within:hidden sm:inline-block">
              /
            </kbd>
          )}
        </div>
      </div>

      {/* Borderless table with crisp hairlines */}
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            {table.getHeaderGroups().map((hg) => (
              <TableRow key={hg.id} className="border-b border-[#eaecf0] hover:bg-transparent">
                {hg.headers.map((h) => {
                  const meta = h.column.columnDef.meta as DirectoryColumnMeta | undefined;
                  const canSort = h.column.getCanSort();
                  const sorted = h.column.getIsSorted();
                  const ariaSort = !canSort
                    ? undefined
                    : sorted === "asc"
                      ? "ascending"
                      : sorted === "desc"
                        ? "descending"
                        : "none";
                  return (
                    <TableHead
                      key={h.id}
                      aria-sort={ariaSort}
                      style={{ width: meta?.width }}
                      className={cn(
                        "h-10 whitespace-nowrap px-3 text-[12px] font-medium text-[#68625A] first:pl-1 last:pr-1",
                        meta?.align === "right" && "text-right",
                        responsiveHide(meta?.hideBelow),
                      )}
                    >
                      {h.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          onClick={h.column.getToggleSortingHandler()}
                          className={cn(
                            "inline-flex items-center gap-1 rounded py-1 text-left transition-colors hover:text-[#1A1816] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                            sorted && "font-semibold text-[#1A1816]",
                            meta?.align === "right" && "ml-auto",
                          )}
                        >
                          <span>{flexRender(h.column.columnDef.header, h.getContext())}</span>
                          {sorted === "asc" ? (
                            <ArrowUp className="size-3 text-[#1A1816]" aria-hidden="true" />
                          ) : sorted === "desc" ? (
                            <ArrowDown className="size-3 text-[#1A1816]" aria-hidden="true" />
                          ) : (
                            <ArrowUpDown className="size-3 text-[#D9D6D2]" aria-hidden="true" />
                          )}
                        </button>
                      ) : (
                        flexRender(h.column.columnDef.header, h.getContext())
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={columns.length} className="px-4 py-14 text-center">
                  <div className="mx-auto max-w-sm space-y-2">
                    <div className="text-[14.5px] font-medium text-[#1A1816]">{emptyTitle}</div>
                    {emptyHint && <p className="ux-muted text-[13px]">{emptyHint}</p>}
                    {emptyAction && <div className="pt-2">{emptyAction}</div>}
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => {
                const tone = rowTone?.(row.original) ?? "normal";
                return (
                  <TableRow
                    key={row.id}
                    onClick={
                      onRowClick
                        ? (e) => {
                            if ((e.target as HTMLElement).closest("a,button,input,select,textarea,label")) return;
                            onRowClick(row.original);
                          }
                        : undefined
                    }
                    className={cn(
                      "group border-b border-[#F2F1F0]",
                      onRowClick && "cursor-pointer",
                      tone === "danger"
                        ? "ux-row-flagged"
                        : tone === "warn"
                          ? "ux-row-warn"
                          : "ux-row",
                    )}
                  >
                    {row.getVisibleCells().map((cell) => {
                      const meta = cell.column.columnDef.meta as DirectoryColumnMeta | undefined;
                      return (
                        <TableCell
                          key={cell.id}
                          className={cn(
                            "px-3 py-3.5 align-middle text-[13.5px] text-[#1A1816] first:pl-1 last:pr-1",
                            meta?.align === "right" && "text-right tabular-nums",
                            responsiveHide(meta?.hideBelow),
                          )}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {/* Whisper-quiet pager footer */}
      {(total > PAGE_SIZES[0] || pageCount > 1) && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-[12.5px] ux-subtle">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  aria-label="Rows per page"
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-[12.5px] text-[#526071] hover:bg-[#F2F1F0] hover:text-[#1A1816] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                />
              }
            >
              <span>{size} / page</span>
              <ChevronDown className="size-3 text-[#68625A]" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-auto min-w-28">
              <DropdownMenuRadioGroup value={String(size)} onValueChange={(v) => table.setPageSize(Number(v))}>
                {PAGE_SIZES.map((n) => (
                  <DropdownMenuRadioItem key={n} value={String(n)} className="py-1.5 pr-8 pl-2.5 text-[13px]">
                    {n} / page
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          <div className="flex items-center gap-1.5">
            <span className="tabular-nums">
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
