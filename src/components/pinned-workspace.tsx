"use client";

/**
 * Pin-to-side (Dec 14, 2026): a client, caregiver or visit pinned into a resizable right-hand pane
 * that stays put while the office moves through Scheduling, EVV, Notes and Billing on the left.
 *
 * Desktop (lg and up): a split beside <main>, its own scroll, a divider you drag 1:1 that snaps to
 * 34 / 42 / 50% of the workspace (the window less the sidebar), resists past its bounds and lets go when flicked off the right edge.
 * Below lg: a slim frosted bar on top of the page that opens the same card as a bottom sheet.
 *
 * Only `{ type, id }` and a width are remembered (sessionStorage, `pinned-store.ts`); the card's
 * facts are fetched from `/api/pinned` each time and live in memory.
 */
import { ArrowUpRight, Pin, RotateCw, X } from "lucide-react";
import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  clampPinWidth, defaultPinWidth, dragWidth, samePin, settlePin, widthVelocity,
  type PinRef, type PinType, type PinnedSnapshot,
} from "@/lib/pinned";
import { pinStore } from "./pinned-store";

/* ---------- state ---------- */

interface PinnedApi {
  pinned: PinRef | null;
  closing: boolean;
  instant: boolean;
  widthPx: number;
  pin: (ref: PinRef, opts?: { instant?: boolean }) => void;
  unpin: (opts?: { instant?: boolean; undo?: boolean }) => void;
  togglePin: (ref: PinRef, opts?: { instant?: boolean }) => void;
  isPinned: (type: PinType, id: string) => boolean;
  setWidth: (px: number) => void;
  /** A record page offers its reference to the P / Shift+P shortcuts while it is on screen. */
  registerPage: (ref: PinRef) => () => void;
  snapshot: PinnedSnapshot | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

const Ctx = createContext<PinnedApi | null>(null);

/** The pin API, or null outside the office shell (caregivers never get the pane). */
export function usePinnedWorkspace(): PinnedApi | null { return useContext(Ctx); }

/**
 * The width the pane's percentages are taken of: the window less the sidebar (docked, rail or none),
 * which is everything the pane and the page share. Measured at the main column's left edge, which
 * does not move when the pane does.
 */
export function workspaceWidth(): number {
  const col = document.getElementById("main-content")?.parentElement;
  return Math.round(window.innerWidth - (col?.getBoundingClientRect().left ?? 0));
}
function subscribeViewport(cb: () => void) {
  window.addEventListener("resize", cb);
  const col = document.getElementById("main-content")?.parentElement;
  const ro = col && typeof ResizeObserver !== "undefined" ? new ResizeObserver(cb) : null;
  if (col) ro?.observe(col);
  return () => { window.removeEventListener("resize", cb); ro?.disconnect(); };
}
const viewportServer = () => 1192;

const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
};
const modalOpen = () => Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]'));
const EXIT_MS = 150;

export function PinnedWorkspaceProvider({ children }: { children: ReactNode }) {
  const st = useSyncExternalStore(pinStore.subscribe, pinStore.get, pinStore.server);
  const viewport = useSyncExternalStore(subscribeViewport, workspaceWidth, viewportServer);
  const widthPx = st.widthPx ? clampPinWidth(st.widthPx, viewport) : defaultPinWidth(viewport);
  const pages = useRef<PinRef[]>([]);
  const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [nonce, setNonce] = useState(0);

  const pin = useCallback((ref: PinRef, opts: { instant?: boolean } = {}) => {
    if (exitTimer.current) clearTimeout(exitTimer.current);
    pinStore.set({ ref: { type: ref.type, id: ref.id }, closing: false, instant: Boolean(opts.instant) });
  }, []);

  const unpin = useCallback((opts: { instant?: boolean; undo?: boolean } = {}) => {
    const prev = pinStore.get().ref;
    if (!prev) return;
    if (exitTimer.current) clearTimeout(exitTimer.current);
    if (opts.instant) pinStore.set({ ref: null, closing: false, instant: true });
    else {
      pinStore.set({ closing: true, instant: false });
      exitTimer.current = setTimeout(() => { if (pinStore.get().closing) pinStore.set({ ref: null, closing: false }); }, EXIT_MS + 20);
    }
    if (opts.undo) toast("Unpinned", { action: { label: "Undo", onClick: () => pin(prev) } });
  }, [pin]);

  const togglePin = useCallback((ref: PinRef, opts: { instant?: boolean } = {}) => {
    const s = pinStore.get();
    if (samePin(s.ref, ref) && !s.closing) unpin(opts); else pin(ref, opts);
  }, [pin, unpin]);

  // P toggles this page's record, Shift+P pins it or lets go of whatever is pinned, Esc inside the
  // pane lets go. Keyboard changes never animate: power users press them repeatedly.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (e.key === "Escape") {
        const inside = (document.activeElement as HTMLElement | null)?.closest("[data-pinned-pane]");
        if (inside && pinStore.get().ref) { e.preventDefault(); unpin({ instant: true }); }
        return;
      }
      if (e.key.toLowerCase() !== "p" || typing(e.target) || modalOpen()) return;
      const page = pages.current[pages.current.length - 1] ?? null;
      const s = pinStore.get();
      if (e.shiftKey) {
        if (s.ref && !s.closing) unpin({ instant: true });
        else if (page) pin(page, { instant: true });
        else return;
      } else if (page) togglePin(page, { instant: true });
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pin, unpin, togglePin]);

  // The Messages pill and the toasts step left of the pane (globals.css reads these).
  const open = Boolean(st.ref) && !st.closing;
  useEffect(() => {
    const el = document.documentElement;
    if (open) { el.dataset.pinOpen = "true"; el.style.setProperty("--pin-w", `${widthPx}px`); }
    else { delete el.dataset.pinOpen; }
  }, [open, widthPx]);
  useEffect(() => () => { delete document.documentElement.dataset.pinOpen; }, []);

  // The card's facts: fetched, never stored. Loading is derived, so nothing sets state in the effect body.
  const refKey = st.ref ? `${st.ref.type}:${st.ref.id}` : null;
  const fetchKey = refKey ? `${refKey}#${nonce}` : null;
  const [result, setResult] = useState<{ key: string; refKey: string; data: PinnedSnapshot | null; error: string | null } | null>(null);
  useEffect(() => {
    if (!fetchKey || !refKey) return;
    const [type, id] = refKey.split(":");
    const ac = new AbortController();
    fetch(`/api/pinned?type=${encodeURIComponent(type)}&id=${encodeURIComponent(id)}`, { signal: ac.signal, cache: "no-store", credentials: "same-origin" })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        setResult({ key: fetchKey, refKey, data: r.ok ? (body as PinnedSnapshot) : null, error: r.ok ? null : (body as { error?: string }).error ?? "Could not load this record." });
      })
      .catch((e: unknown) => { if ((e as Error)?.name !== "AbortError") setResult({ key: fetchKey, refKey, data: null, error: "Could not reach EVVora. Try Refresh." }); });
    return () => ac.abort();
  }, [fetchKey, refKey]);
  // A refresh keeps the old card on screen until the new one arrives.
  const current = result && result.refKey === refKey ? result : null;

  const api = useMemo<PinnedApi>(() => ({
    pinned: st.ref, closing: st.closing, instant: st.instant, widthPx,
    pin, unpin, togglePin,
    isPinned: (type, id) => samePin(st.ref, { type, id }) && !st.closing,
    setWidth: (px) => pinStore.set({ widthPx: Math.round(px), instant: false }),
    registerPage: (ref) => { pages.current.push(ref); return () => { pages.current = pages.current.filter((r) => r !== ref); }; },
    snapshot: current?.data ?? null,
    loading: Boolean(fetchKey) && result?.key !== fetchKey,
    error: current?.error ?? null,
    refresh: () => setNonce((n) => n + 1),
  }), [st, widthPx, pin, unpin, togglePin, current, fetchKey, result]);

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

/* ---------- the desktop split ---------- */

const KICKER: Record<PinType, string> = { client: "Pinned client", staff: "Pinned caregiver", visit: "Pinned visit", claim: "Pinned claim" };
const iconBtn = "pin-press inline-flex size-8 items-center justify-center rounded-[8px] text-muted-foreground transition-[background-color,color,transform] duration-150 hover:bg-panel hover:text-text disabled:opacity-40";

/** The right-hand pane, beside the main column. Hidden below lg, where `PinnedMobileBar` takes over. */
export function PinnedWorkspacePane() {
  const p = usePinnedWorkspace();
  const slot = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; offset: number; right: number; samples: { t: number; w: number }[]; raw: number } | null>(null);
  if (!p || !p.pinned) return null;
  const { pinned, closing, instant, widthPx } = p;

  const setLive = (w: number) => {
    slot.current?.style.setProperty("--pin-w", `${w}px`);
    document.documentElement.style.setProperty("--pin-w", `${w}px`);
  };
  const endDrag = (el: HTMLElement, pointerId: number) => {
    if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
    document.documentElement.style.removeProperty("user-select");
    document.documentElement.style.removeProperty("-webkit-user-select");
    if (slot.current) slot.current.dataset.dragging = "false";
    drag.current = null;
  };

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !slot.current) return;
    const r = slot.current.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    // Keep the exact point that was grabbed under the pointer.
    drag.current = { id: e.pointerId, offset: e.clientX - r.left, right: r.right, samples: [{ t: e.timeStamp, w: r.width }], raw: r.width };
    slot.current.dataset.dragging = "true";
    document.documentElement.style.setProperty("user-select", "none");
    document.documentElement.style.setProperty("-webkit-user-select", "none");
    e.preventDefault();
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    d.raw = d.right - (e.clientX - d.offset);
    d.samples.push({ t: e.timeStamp, w: d.raw });
    if (d.samples.length > 8) d.samples.shift();
    setLive(dragWidth(d.raw, workspaceWidth()));
  };
  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const v = widthVelocity(d.samples);
    const raw = d.raw;
    endDrag(e.currentTarget, e.pointerId);
    const settle = settlePin(raw, v, workspaceWidth());
    if (slot.current) slot.current.dataset.settling = "true";
    if (settle.kind === "unpin") { p.unpin({ undo: true }); return; }
    setLive(settle.widthPx);
    p.setWidth(settle.widthPx);
  };
  const onKeyDivider = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 24;
    if (e.key === "ArrowLeft") p.setWidth(clampPinWidth(widthPx + step, workspaceWidth()));
    else if (e.key === "ArrowRight") p.setWidth(clampPinWidth(widthPx - step, workspaceWidth()));
    else return;
    if (slot.current) slot.current.dataset.instant = "true";
    e.preventDefault();
  };

  return (
    <div
      ref={slot}
      className="pin-slot relative hidden h-full shrink-0 justify-end overflow-hidden lg:flex"
      data-phase={closing ? "closing" : "open"}
      data-instant={instant ? "true" : "false"}
      onTransitionEnd={(e) => { if (e.target === slot.current && slot.current) slot.current.dataset.settling = "false"; }}
      style={{ "--pin-w": `${widthPx}px` } as React.CSSProperties}
    >
      <div
        role="separator" aria-orientation="vertical" aria-label="Resize pinned pane. Drag past the right edge to unpin."
        aria-valuemin={320} aria-valuemax={Math.round(widthPx * 2)} aria-valuenow={widthPx} tabIndex={0}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKeyDivider}
        className="pin-divider group absolute inset-y-0 left-0 z-10 w-3 cursor-col-resize touch-none outline-none"
      >
        <span aria-hidden className="pin-lip absolute left-[3px] top-1/2 h-9 w-[3px] -translate-y-1/2 rounded-full bg-line opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100" />
      </div>
      <aside data-pinned-pane aria-label={KICKER[pinned.type]} className="pin-panel flex h-full shrink-0 flex-col border-l border-line-soft bg-white">
        <PinnedCard api={p} onUnpin={() => p.unpin()} />
      </aside>
    </div>
  );
}

/* ---------- below lg: a frosted bar and a bottom sheet ---------- */

export function PinnedMobileBar() {
  const p = usePinnedWorkspace();
  const [open, setOpen] = useState(false);
  if (!p || !p.pinned || p.closing) return null;
  const title = p.snapshot?.title ?? (p.loading ? "Loading…" : KICKER[p.pinned.type]);
  return (
    <>
      <div className="pin-bar sticky top-0 z-20 flex h-11 shrink-0 items-center gap-2 border-b border-line-soft bg-white/70 px-4 backdrop-blur-[16px] lg:hidden">
        <Pin className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="shrink-0 text-[12px] font-medium uppercase tracking-[0.08em] text-muted-foreground">{KICKER[p.pinned.type].replace("Pinned ", "")}</span>
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-text-strong">{title}</span>
        <button type="button" onClick={() => setOpen(true)} className="pin-press h-8 rounded-[8px] px-2.5 text-[13px] font-medium text-text hover:bg-panel">Expand</button>
        <button type="button" onClick={() => p.unpin({ instant: true })} aria-label="Unpin" className={iconBtn}><X className="size-4" /></button>
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" showCloseButton={false} className="gap-0 rounded-t-[16px] p-0 data-[side=bottom]:h-[88dvh]">
          <SheetTitle className="sr-only">{KICKER[p.pinned.type]}</SheetTitle>
          <PinnedCard api={p} onUnpin={() => { setOpen(false); p.unpin({ instant: true }); }} onClose={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
    </>
  );
}

/* ---------- the card ---------- */

const TZ = "America/Chicago";
const fmtDay = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T12:00:00Z`)) : "Not recorded");
const fmtTime = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).format(new Date(iso)) : "--");
const fmtDayOf = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: TZ }).format(new Date(iso)) : "Not clocked in");
const words = (s: string | null | undefined) => (s ? s.toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "None yet");
const IDENT = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
const NUM = "[font-variant-numeric:tabular-nums]";

function jumps(s: PinnedSnapshot): { href: string; label: string }[] {
  if (s.type === "client") return [{ href: `${s.href}?tab=overview`, label: "Overview" }, { href: `${s.href}?tab=lifeplan`, label: "Outcomes" }, { href: `${s.href}?tab=files`, label: "Documents" }, { href: `${s.href}?tab=profile`, label: "Profile" }];
  if (s.type === "staff") return [{ href: `${s.href}?tab=overview`, label: "Overview" }, { href: `${s.href}?tab=compliance`, label: "Compliance" }, { href: `${s.href}?tab=visits`, label: "Notes" }];
  if (s.type === "claim") return [{ href: s.href, label: "Waystar" }, { href: `/clients/${s.personId}?tab=overview`, label: "Client" }, ...(s.lines[0] ? [{ href: `/visits?open=${s.lines[0].visitId}`, label: "Note" }] : [])];
  return [{ href: s.href, label: "Note" }, { href: `/clients/${s.personId}?tab=overview`, label: "Client" }, { href: `/staff/${s.staffId}?tab=overview`, label: "Caregiver" }];
}

function PinnedCard({ api, onUnpin, onClose }: { api: PinnedApi; onUnpin: () => void; onClose?: () => void }) {
  const ref = api.pinned!;
  const s = api.snapshot && api.snapshot.type === ref.type && api.snapshot.id ? api.snapshot : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="shrink-0 border-b border-line-soft px-5 pb-3 pt-4">
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[12px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
            <Pin className="size-3.5" aria-hidden />{KICKER[ref.type]}
          </div>
          <button type="button" onClick={api.refresh} disabled={api.loading} aria-label="Refresh" title="Refresh" className={iconBtn}>
            <RotateCw className={cx("size-[15px]", api.loading && s && "animate-spin")} />
          </button>
          {s && <Link href={s.href} onClick={onClose} className="pin-press inline-flex h-8 items-center gap-1 rounded-[8px] px-2 text-[13px] font-medium text-text hover:bg-panel">Open full page <ArrowUpRight className="size-3.5" aria-hidden /></Link>}
          <button type="button" onClick={onUnpin} aria-label="Unpin (Shift+P)" title="Unpin (Shift+P)" className={iconBtn}><X className="size-4" /></button>
        </div>
        {s ? (
          <>
            <div className="mt-1.5 truncate font-display text-[22px] leading-[1.2] tracking-[-0.01em] text-text-strong">{s.title}</div>
            <nav aria-label="Jump to" className="mt-2 flex flex-wrap gap-1">
              {jumps(s).map((j) => <Link key={j.label} href={j.href} onClick={onClose} className="pin-press rounded-full bg-panel px-2.5 py-1 text-[12.5px] font-medium text-text hover:bg-well">{j.label}</Link>)}
            </nav>
          </>
        ) : (
          <div aria-hidden className="mt-2.5 space-y-2.5"><div className="h-[22px] w-2/3 animate-pulse rounded bg-panel" /><div className="h-6 w-1/2 animate-pulse rounded-full bg-panel" /></div>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-28 pt-4">
        {api.error && !s ? <p className="text-[13.5px] text-danger">{api.error}</p>
          : !s ? <CardSkeleton />
          : s.type === "client" ? <ClientCard s={s} />
          : s.type === "staff" ? <StaffCard s={s} />
          : s.type === "claim" ? <ClaimCard s={s} />
          : <VisitCard s={s} />}
      </div>
    </div>
  );
}

function CardSkeleton() {
  return (
    <div aria-label="Loading" className="space-y-6">
      {[0, 1, 2].map((i) => (
        <div key={i} className="space-y-2.5">
          <div className="h-3 w-24 animate-pulse rounded bg-panel" />
          <div className="h-12 animate-pulse rounded-[10px] bg-panel" />
          <div className="h-12 animate-pulse rounded-[10px] bg-panel" />
        </div>
      ))}
    </div>
  );
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-6">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <div role="heading" aria-level={3} className="text-[12px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{title}</div>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13.5px]">
      {rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0 break-words text-text">{v}</dd></div>)}
    </dl>
  );
}

function Dot({ tone }: { tone: "ok" | "warn" | "danger" | "neutral" }) {
  return <span aria-hidden className={cx("inline-block size-1.5 shrink-0 rounded-full", tone === "ok" ? "bg-ok" : tone === "warn" ? "bg-warn" : tone === "danger" ? "bg-danger" : "bg-line")} />;
}

function ClientCard({ s }: { s: Extract<PinnedSnapshot, { type: "client" }> }) {
  return (
    <>
      {s.alerts.length > 0 && (
        <Section title="Alerts">
          <ul className="space-y-1.5">
            {s.alerts.map((a, i) => (
              <li key={i}>
                <Link href={a.href} className={cx("block rounded-[10px] px-3 py-2 text-[13.5px] leading-snug", a.severity === "danger" ? "bg-danger-soft text-danger" : a.severity === "warn" ? "bg-warn-soft text-warn" : "bg-panel text-text")}>
                  <span className="font-medium">{a.title}</span>{a.detail && <span className="opacity-80">, {a.detail}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title="Authorizations" aside={<span className={cx("text-[12.5px] text-muted-foreground", NUM)}>{s.agreements.length} active</span>}>
        {s.agreements.length === 0 ? <p className="text-[13.5px] text-danger">No active authorization. Nothing can be billed until one is added.</p> : (
          <ul className="space-y-3">
            {s.agreements.map((a) => {
              const tone = a.paceTone === "hot" ? "danger" : a.paceTone === "low" ? "warn" : "neutral";
              return (
                <li key={a.id}>
                  <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
                    <span className={cx("text-text-strong", IDENT)}>{a.code}</span>
                    <span className={cx("text-text", NUM)}><b className="font-semibold">{a.unitsLeft.toLocaleString()}</b> units left <span className="text-muted-foreground">(~{Math.floor(a.unitsLeft / 4)} h)</span></span>
                  </div>
                  <div className="relative mt-1.5 h-[5px] overflow-hidden rounded-full bg-panel" aria-label={`${Math.round(a.used * 100)}% used`}>
                    <div className={cx("h-full rounded-full", tone === "danger" ? "bg-danger" : tone === "warn" ? "bg-warn" : "bg-text")} style={{ width: `${Math.min(100, Math.round(a.used * 100))}%` }} />
                    <span aria-hidden className="absolute inset-y-0 w-px bg-muted-foreground/60" style={{ left: `${Math.min(100, Math.round(a.elapsed * 100))}%` }} />
                  </div>
                  <div className="mt-1 flex justify-between gap-3 text-[12.5px] text-muted-foreground">
                    <span className={cx(tone === "danger" && "text-danger", tone === "warn" && "text-warn")}>{a.paceLabel}</span>
                    <span className={NUM}>Thru {fmtDay(a.endDate)}, SA <span className={IDENT}>{a.agreementNumber}</span></span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Section>
      <Section title="Support plan outcomes" aside={<span className={cx("text-[12.5px] text-muted-foreground", NUM)}>{s.goals.length} active</span>}>
        {s.goals.length === 0 ? <p className="text-[13.5px] text-muted-foreground">No active outcomes.</p> : (
          <ul className="space-y-1.5 text-[13.5px]">
            {s.goals.map((g) => <li key={g.id} className="flex items-baseline justify-between gap-3"><span className="min-w-0 text-text">{g.title}</span><span className="shrink-0 text-[12.5px] text-muted-foreground">{g.area}</span></li>)}
          </ul>
        )}
      </Section>
      <Section title="Coverage">
        {s.coverage ? <Facts rows={[["Payer", s.coverage.payer], ["Member ID", s.coverage.memberId ? <span className={IDENT}>{s.coverage.memberId}</span> : "Not recorded"], ["Waiver", s.coverage.waiver ?? "None"]]} />
          : <p className="text-[13.5px] text-warn">No coverage in force today.</p>}
      </Section>
      <Section title="Client">
        <Facts rows={[["PMI", <span key="p" className={IDENT}>{s.pmi}</span>], ["Born", <span key="d" className={NUM}>{fmtDay(s.dob)}</span>], ["Waiver", s.waiver ?? "None"], ["County", s.county ?? "Not recorded"], ["Status", <span key="s" className="inline-flex items-center gap-1.5"><Dot tone={s.status === "active" ? "ok" : "neutral"} />{words(s.status)}</span>]]} />
      </Section>
    </>
  );
}

const CRED_TONE: Record<string, "ok" | "warn" | "danger" | "neutral"> = { ok: "ok", due_soon: "warn", pending: "warn", overdue: "danger", missing: "danger", undocumented: "danger", optional: "neutral" };
const CRED_WORD: Record<string, string> = { ok: "Current", due_soon: "Due soon", pending: "Pending", overdue: "Overdue", missing: "Missing", undocumented: "No document", optional: "Not recorded" };

function StaffCard({ s }: { s: Extract<PinnedSnapshot, { type: "staff" }> }) {
  const pct = s.evvPercent;
  return (
    <>
      <Section title={`EVV this ${s.evvMonth ? "month" : "period"}`}>
        <div className="flex items-baseline gap-3">
          <span className={cx("font-display text-[34px] leading-none", NUM, pct == null ? "text-muted-foreground" : pct < 80 ? "text-danger" : "text-text-strong")}>{pct == null ? "--" : `${pct}%`}</span>
          <span className={cx("text-[13px] text-muted-foreground", NUM)}>{s.evvVisits} EVV visits in {s.evvMonth}{pct != null && pct < 80 ? ", under the 80% floor" : ""}</span>
        </div>
      </Section>
      <Section title="245D credentials" aside={s.openItems > 0 ? <span className={cx("text-[12.5px] text-danger", NUM)}>{s.openItems} need attention</span> : undefined}>
        <ul className="space-y-1.5 text-[13.5px]">
          {s.credentials.map((c) => {
            const tone = CRED_TONE[c.status] ?? "neutral";
            return (
              <li key={c.key} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 text-text">{c.label}</span>
                <span className={cx("inline-flex shrink-0 items-center gap-1.5", tone === "danger" ? "text-danger" : tone === "warn" ? "text-warn" : "text-muted-foreground")}>
                  <Dot tone={tone} />{CRED_WORD[c.status] ?? words(c.status)}{c.due && tone !== "ok" ? <span className={NUM}>, {fmtDay(c.due)}</span> : null}
                </span>
              </li>
            );
          })}
        </ul>
      </Section>
      <Section title="Today" aside={<span className={cx("text-[12.5px] text-muted-foreground", NUM)}>{s.shifts.length} shifts</span>}>
        {s.shifts.length === 0 ? <p className="text-[13.5px] text-muted-foreground">Nothing scheduled today.</p> : (
          <ul className="space-y-2 text-[13.5px]">
            {s.shifts.map((sh) => (
              <li key={sh.id} className="flex items-baseline gap-3">
                <span className={cx("w-[118px] shrink-0 text-text", NUM)}>{fmtTime(sh.startAt)} to {fmtTime(sh.endAt)}</span>
                <span className="min-w-0 flex-1 truncate text-text">{sh.client}</span>
                <span className={cx("shrink-0 text-[12.5px]", sh.status === "cancelled" ? "text-danger" : "text-muted-foreground")}>{words(sh.status)}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Caregiver">
        <Facts rows={[["Title", s.jobTitle], ["Rendering ID", s.renderingId ? <span className={IDENT}>{s.renderingId}</span> : "Not recorded"], ["Status", <span key="s" className="inline-flex items-center gap-1.5"><Dot tone={s.active ? "ok" : "neutral"} />{s.active ? "Active" : "Inactive"}</span>]]} />
      </Section>
    </>
  );
}

function VisitCard({ s }: { s: Extract<PinnedSnapshot, { type: "visit" }> }) {
  const blocks = s.billing?.checks.filter((c) => c.severity === "block") ?? [];
  const warns = s.billing?.checks.filter((c) => c.severity !== "block") ?? [];
  const rejected = ["rejected", "correction_required", "permanently_failed"].includes(s.evv?.submission ?? "");
  return (
    <>
      <Section title="Visit">
        <Facts rows={[
          ["Client", <span key="c">{s.title}, PMI <span className={IDENT}>{s.pmi}</span></span>],
          ["Caregiver", s.caregiver],
          ["Service", <span key="sv" className={IDENT}>{[s.code, ...s.modifiers].join(" ")}</span>],
          ["Date", <span key="d" className={NUM}>{fmtDayOf(s.clockInAt)}</span>],
          ["Times", <span key="t" className={NUM}>{fmtTime(s.clockInAt)} to {s.clockOutAt ? fmtTime(s.clockOutAt) : "still clocked in"}</span>],
          ["Units", <span key="u" className={NUM}>{s.units} ({(s.units / 4).toFixed(2).replace(/\.?0+$/, "")} h)</span>],
        ]} />
      </Section>
      <Section title="EVV">
        {s.evv ? (
          <Facts rows={[
            ["Compliance", <span key="c" className={cx("inline-flex items-center gap-1.5", s.evv.compliance === "NONCOMPLIANT" ? "text-danger" : s.evv.compliance === "COMPLIANT" ? "text-text" : "text-warn")}><Dot tone={s.evv.compliance === "COMPLIANT" ? "ok" : s.evv.compliance === "NONCOMPLIANT" ? "danger" : "warn"} />{words(s.evv.compliance)}</span>],
            ["HHAX", <span key="h" className={rejected ? "text-danger" : "text-text"}>{words(s.evv.submission)}</span>],
            ["EVVMSID", s.evv.evvmsid ? <span className={IDENT}>{s.evv.evvmsid}</span> : <span className="text-muted-foreground">Not assigned yet</span>],
          ]} />
        ) : <p className="text-[13.5px] text-muted-foreground">No EVV record for this visit.</p>}
      </Section>
      <Section title="Billing readiness">
        {!s.billing ? <p className="text-[13.5px] text-muted-foreground">{s.status === "completed" ? "Not in a billing window yet." : "Checked once the visit is completed."}</p>
          : blocks.length === 0 && warns.length === 0 ? <p className="inline-flex items-center gap-1.5 text-[13.5px] text-text"><Dot tone="ok" />{s.billing.state === "claimed" ? "On a claim" : "Ready to bill"}</p>
          : (
            <ul className="space-y-1.5">
              {[...blocks, ...warns].map((c, i) => (
                <li key={i} className={cx("rounded-[10px] px-3 py-2 text-[13.5px] leading-snug", c.severity === "block" ? "bg-danger-soft text-danger" : "bg-warn-soft text-warn")}>{c.message}</li>
              ))}
            </ul>
          )}
      </Section>
      <Section title="Note" aside={s.similarityPct != null ? <span className={cx("text-[12.5px]", NUM, s.similarityPct >= 80 ? "text-warn" : "text-muted-foreground")}>{s.similarityPct}% like recent notes</span> : undefined}>
        {s.narrative ? <p className="max-w-[65ch] text-[14px] leading-[1.6] text-text">{s.narrative}</p> : <p className="text-[13.5px] text-muted-foreground">No narrative written yet.</p>}
      </Section>
    </>
  );
}

const CLAIM_WORD: Record<string, string> = { sent: "Sent to Waystar", accepted: "Accepted by payer", paid: "Paid", denied: "Denied", rejected: "Rejected", void: "Voided" };
const FREQ: Record<string, string> = { "1": "Original", "7": "Corrected (Freq 7)", "8": "Void (Freq 8)" };
const usd = (v: string | null) => (v == null ? "--" : Number(v).toLocaleString("en-US", { style: "currency", currency: "USD" }));

function ClaimCard({ s }: { s: Extract<PinnedSnapshot, { type: "claim" }> }) {
  const tone = s.status === "denied" || s.status === "rejected" ? "danger" : s.status === "paid" ? "ok" : s.ackStage?.endsWith("rejected") ? "danger" : "neutral";
  return (
    <>
      <Section title="Claim">
        <Facts rows={[
          ["Status", <span key="s" className={cx("inline-flex items-center gap-1.5", tone === "danger" ? "text-danger" : "text-text")}><Dot tone={tone} />{CLAIM_WORD[s.status] ?? words(s.status)}</span>],
          ["Payer", s.payer ?? "Not routed"],
          ["Billed", <span key="b" className={NUM}>{usd(s.total)}</span>],
          ["Paid", <span key="p" className={NUM}>{s.paid == null ? "Not yet" : usd(s.paid)}</span>],
          ["Frequency", FREQ[s.frequency] ?? s.frequency],
          ["Claim no.", <span key="c" className={IDENT}>{s.pcn}</span>],
          ["Payer ICN", s.payerClaimNumber ? <span className={IDENT}>{s.payerClaimNumber}</span> : <span className="text-muted-foreground">Not assigned yet</span>],
          ["Sent", <span key="t" className={NUM}>{fmtDayOf(s.sentAt)}</span>],
        ]} />
        {s.statusMessage && <p className={cx("mt-2 rounded-[10px] px-3 py-2 text-[13.5px] leading-snug", tone === "danger" ? "bg-danger-soft text-danger" : "bg-panel text-text")}>{s.statusMessage}</p>}
      </Section>
      <Section title="Lines" aside={<span className={cx("text-[12.5px] text-muted-foreground", NUM)}>{s.lines.length}</span>}>
        <ul className="space-y-1.5 text-[13.5px]">
          {s.lines.map((l) => (
            <li key={l.lineNumber} className="flex items-baseline gap-3">
              <span className={cx("w-[52px] shrink-0 text-muted-foreground", NUM)}>{fmtDay(l.serviceDate).replace(/, \d{4}$/, "")}</span>
              <span className={cx("min-w-0 flex-1 truncate text-text", IDENT)}>{l.code}</span>
              <span className={cx("shrink-0 text-muted-foreground", NUM)}>{l.units} u</span>
              <span className={cx("w-[72px] shrink-0 text-right text-text", NUM)}>{usd(l.amount)}</span>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Client">
        <Facts rows={[["Name", s.title], ["PMI", <span key="p" className={IDENT}>{s.pmi}</span>]]} />
      </Section>
    </>
  );
}
