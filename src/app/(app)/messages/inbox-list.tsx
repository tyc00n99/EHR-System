"use client";

/**
 * The conversation list shared by the floating sheet and the full screen (Dec 10, 2026):
 * borderless rows, the open one on a sky tint, unread ones with a crisp blue dot and a bold
 * preview. Above it, up to three pinned circles.
 */
import { cx } from "@/components/kit";
import type { InboxRow } from "@/db/message-queries";
import { languageBadge } from "@/lib/care-terms";
import { Face } from "./chat-bits";

const ZONE = "America/Chicago";
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: ZONE, ...o });

/** "11:43a" today, "Yest", a weekday this week, else "Dec 8". */
export function when(iso: string | null, now: number) {
  if (!iso) return "";
  const d = new Date(iso);
  const k = (x: Date) => fmt({ year: "numeric", month: "2-digit", day: "2-digit" }).format(x);
  if (k(d) === k(new Date(now))) return fmt({ hour: "numeric", minute: "2-digit" }).format(d).replace(/ ([AP])M$/, (_, m: string) => m.toLowerCase());
  if (k(d) === k(new Date(now - 86_400_000))) return "Yest";
  if (now - d.getTime() < 6 * 86_400_000) return fmt({ weekday: "short" }).format(d);
  return fmt({ month: "short", day: "numeric" }).format(d);
}

export function InboxList({ rows, now, activeKey, onPick, onWarm, compact, empty }: {
  rows: InboxRow[];
  now: number;
  activeKey: string | null;
  onPick: (r: InboxRow) => void;
  /** Read the conversation ahead, on hover or focus, so picking it is instant. */
  onWarm?: (r: InboxRow) => void;
  compact?: boolean;
  empty: string;
}) {
  if (rows.length === 0) return <p className="px-3 py-8 text-center text-[13px] text-[var(--imsg-muted)]">{empty}</p>;
  return (
    <ul className="space-y-0.5">
      {rows.map((r) => {
        const active = r.key === activeKey;
        const unread = r.unread > 0 && !active;
        return (
          <li key={r.key}>
            <button type="button" onClick={() => onPick(r)} onPointerEnter={onWarm ? () => onWarm(r) : undefined} onFocus={onWarm ? () => onWarm(r) : undefined} aria-current={active ? "true" : undefined}
              className={cx("relative flex w-full items-center gap-2.5 rounded-[12px] text-left transition-colors", compact ? "py-2 pl-4 pr-2.5" : "py-2.5 pl-5 pr-3", active ? "bg-[var(--imsg-sky)]" : "hover:bg-black/[0.035]")}>
              {unread && <span aria-label="Unread" className={cx("absolute top-1/2 size-2 -translate-y-1/2 rounded-full bg-[var(--imsg-blue)]", compact ? "left-1" : "left-1.5")} />}
              <Face initials={r.initials} size={compact ? 34 : 38} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className={cx("truncate text-[13.5px] text-[var(--imsg-ink)]", unread ? "font-bold" : "font-semibold")}>{r.title}</span>
                    <LanguageBadge code={r.language} />
                  </span>
                  <span className={cx("shrink-0 font-[family-name:var(--font-plex-mono)] text-[11px]", unread ? "font-semibold text-[var(--imsg-blue)]" : "text-[var(--imsg-muted)]")}>{when(r.lastAt, now)}</span>
                </span>
                <span className={cx("block truncate text-[12.5px]", unread ? "font-semibold text-[var(--imsg-ink)]" : "text-[var(--imsg-muted)]")}>
                  {r.context ? `${r.context}: ` : ""}{r.preview}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Up to three pinned conversations as 48px circles, the open one ringed in blue. */
export function PinnedCircles({ pins, activeKey, onPick }: { pins: InboxRow[]; activeKey: string | null; onPick: (r: InboxRow) => void }) {
  if (pins.length === 0) return null;
  return (
    <div className="flex justify-around gap-2 px-2 pb-3 pt-1" aria-label="Pinned">
      {pins.slice(0, 3).map((p) => {
        const active = p.key === activeKey;
        const short = p.team ? p.title : p.title.split(" ")[0];
        return (
          <button key={p.key} type="button" onClick={() => onPick(p)} aria-current={active ? "true" : undefined} title={p.title} className="flex w-[76px] flex-col items-center gap-1.5">
            <span className={cx("relative rounded-full", active && "ring-2 ring-[var(--imsg-blue)] ring-offset-2 ring-offset-white")}>
              <Face initials={p.initials} size={48} />
              {p.unread > 0 && !active && <span aria-label="Unread" className="absolute right-0 top-0 size-3 rounded-full bg-[var(--imsg-blue)] ring-2 ring-white" />}
            </span>
            <span className={cx("max-w-full truncate text-[11.5px]", active ? "font-semibold text-[var(--imsg-blue)]" : "text-[var(--imsg-ink)]")}>{short}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Match a row against the search box: its name, the channel, the last line. */
export const matchesRow = (r: InboxRow, q: string) => {
  const n = q.trim().toLowerCase();
  return !n || [r.title, r.context, r.preview].some((x) => x?.toLowerCase().includes(n));
};

/** Unread first, then newest. */
export const unreadFirst = (rows: InboxRow[]) => [...rows].sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || (b.lastAt ?? "").localeCompare(a.lastAt ?? ""));

/** A small "SO", "HMN" or "ES" chip for someone who reads another language first. English shows nothing. */
export function LanguageBadge({ code }: { code: string | null | undefined }) {
  const badge = languageBadge(code);
  if (!badge) return null;
  return <span className="shrink-0 rounded-[5px] bg-[var(--imsg-stone)] px-1 py-px text-[10px] font-semibold tracking-[0.04em] text-[var(--imsg-muted)]">{badge}</span>;
}
