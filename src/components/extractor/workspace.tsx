"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cx } from "@/components/kit";
import { SourceViewer, type SourceTarget } from "./source-viewer";

/**
 * The split-pane document review (Dec 12, 2026, Tycoon's mockup): the source file on the left, the
 * EVVora fields it filled on the right, and a curved line from the printed value to its field. Both
 * the DHS service agreement and the county referral open in it; each brings its own right-hand form.
 *
 * Nothing here saves. A read is a draft until the person presses Accept all & save.
 */

interface Review {
  active: string | null;
  focus: (id: string, from: "form" | "source") => void;
  hover: (id: string | null) => void;
  waiting: boolean;
}
const Ctx = createContext<Review>({ active: null, focus: () => {}, hover: () => {}, waiting: false });
export const useReview = () => useContext(Ctx);

const OK = "#156B45", WARN = "#D97706";

/** Scrolls `el` to the middle of its pane without moving the dialog or the page. */
function center(pane: HTMLElement | null, el: Element | null) {
  if (!pane || !el) return;
  const p = pane.getBoundingClientRect(), r = el.getBoundingClientRect();
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  pane.scrollTo({ top: pane.scrollTop + (r.top - p.top) - pane.clientHeight / 2 + r.height / 2, left: pane.scrollLeft + Math.max(0, r.right - p.right + 24), behavior: reduce ? "auto" : "smooth" });
}

export function ExtractWorkspace({
  file, crumb, heading, subheading, targets, flagged, total, waiting, error, saving,
  onReextract, onUpload, onSkip, onSave, onClose, autoFiles = true, children,
}: {
  file: File; crumb: string; heading: string; subheading: string;
  targets: SourceTarget[];
  /** Field ids still to check, in the order Review walks them. */
  flagged: string[];
  total: number; waiting: boolean; error?: string; saving: boolean;
  onReextract: () => void; onUpload: (f: File) => void; onSkip: () => void; onSave: () => void; onClose: () => void;
  autoFiles?: boolean; children: ReactNode;
}) {
  const [active, setActive] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const shell = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const shown = useRef<string | null>(null);
  const flagSet = useRef(new Set<string>());
  const frame = useRef(0);

  // The connector is drawn imperatively on every scroll, resize and zoom; React only says which field.
  const draw = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const s = shell.current, g = svg.current;
      if (!s || !g) return;
      const id = shown.current;
      const left = id ? s.querySelector(`[data-src="${CSS.escape(id)}"]`) : null;
      const right = id ? s.querySelector(`[data-field="${CSS.escape(id)}"]`) : null;
      if (!left || !right) { g.innerHTML = ""; return; }
      const sR = s.getBoundingClientRect(), lR = left.getBoundingClientRect(), rR = right.getBoundingClientRect();
      const srcPane = s.querySelector("[data-xr-pane=source]")?.getBoundingClientRect();
      const formPane = s.querySelector("[data-xr-pane=form]")?.getBoundingClientRect();
      const x1 = Math.min(lR.right, srcPane?.right ?? lR.right) - sR.left + 4;
      const y1 = lR.top + lR.height / 2 - sR.top;
      const x2 = rR.left - sR.left - 3;
      const y2 = rR.top + rR.height / 2 - sR.top;
      const inside = (y: number, pane?: DOMRect) => !pane || (y > pane.top - sR.top + 4 && y < pane.bottom - sR.top - 4);
      if (!inside(y1, srcPane) || !inside(y2, formPane) || lR.right < (srcPane?.left ?? 0)) { g.innerHTML = ""; return; }
      const dx = Math.max(48, (x2 - x1) * 0.48);
      const flat = Math.abs(y2 - y1) < 24;
      const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${(flat ? y1 - 22 : y1).toFixed(1)}, ${(x2 - dx).toFixed(1)} ${(flat ? y2 - 18 : y2).toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      const warn = flagSet.current.has(id!);
      const c = warn ? WARN : OK, glow = warn ? "rgba(217,119,6,0.18)" : "rgba(21,107,69,0.16)";
      g.innerHTML = `<path d="${d}" fill="none" stroke="${glow}" stroke-width="6" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${c}" stroke-width="1.85" stroke-linecap="round"/><circle cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="4.5" fill="${c}" stroke="#fff" stroke-width="1.8"/><circle cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="4.5" fill="${c}" stroke="#fff" stroke-width="1.8"/>`;
    });
  }, []);

  useEffect(() => {
    shown.current = hovered ?? active;
    flagSet.current = new Set(flagged);
    draw();
  }, [hovered, active, flagged, draw]);
  useEffect(() => {
    const s = shell.current;
    if (!s) return;
    const ro = new ResizeObserver(draw);
    ro.observe(s);
    s.addEventListener("scroll", draw, true);
    window.addEventListener("resize", draw);
    return () => { ro.disconnect(); s.removeEventListener("scroll", draw, true); window.removeEventListener("resize", draw); cancelAnimationFrame(frame.current); };
  }, [draw]);

  const focus = useCallback((id: string, from: "form" | "source") => {
    setActive(id);
    const s = shell.current;
    if (!s) return;
    if (from === "form") center(s.querySelector("[data-xr-pane=source]"), s.querySelector(`[data-src="${CSS.escape(id)}"]`));
    else {
      const field = s.querySelector<HTMLElement>(`[data-field="${CSS.escape(id)}"]`);
      center(s.querySelector("[data-xr-pane=form]"), field);
      field?.querySelector<HTMLElement>("input:not([type=checkbox]), textarea, button[data-xr-focus]")?.focus({ preventScroll: true });
    }
  }, []);

  const review = () => { if (flagged[0]) focus(flagged[0], "form"); };
  const upload = useRef<HTMLInputElement>(null);
  const verified = Math.max(0, total - flagged.length);

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent showCloseButton={false} overlayClassName="bg-black/25 supports-backdrop-filter:backdrop-blur-sm" className="flex h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden rounded-[20px] border border-[rgba(35,31,29,0.10)] p-0 shadow-[0_32px_76px_-24px_rgba(35,31,29,0.16)] sm:max-w-[1360px]">
        <DialogTitle className="sr-only">{heading || "Document review"}</DialogTitle>
        <div className="flex h-[54px] shrink-0 items-center justify-between gap-4 border-b border-[var(--xr-line)] bg-white/85 px-[22px] backdrop-blur-xl">
          <span className="truncate text-[13px] text-[var(--xr-muted)]">{crumb.split(" / ").map((c, i, a) => <span key={i}>{i === a.length - 1 ? <b className="font-semibold text-[var(--xr-ink)]">{c}</b> : <>{c} / </>}</span>)}</span>
          <span className="flex shrink-0 items-center gap-2">
            <button type="button" className="xr-ghost" onClick={onReextract} disabled={waiting}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /></svg>
              <span className="hidden sm:inline">{waiting ? "Reading…" : "Re-extract"}</span>
            </button>
            <button type="button" className="xr-ghost" onClick={() => upload.current?.click()} disabled={waiting}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="M17 8l-5-5-5 5" /><path d="M12 3v12" /></svg>
              <span className="hidden sm:inline">Upload PDF</span>
            </button>
            <input ref={upload} type="file" accept={file.type.startsWith("image/") ? ".pdf,image/*" : "application/pdf,.pdf"} className="sr-only" tabIndex={-1} onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) { setActive(null); onUpload(f); } }} />
            <button type="button" onClick={onClose} aria-label="Close" className="xr-ghost w-[31px] justify-center px-0">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </span>
        </div>

        <Ctx.Provider value={{ active, focus, hover: setHovered, waiting }}>
          <div ref={shell} className="relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(240px,40%)_minmax(0,1fr)] overflow-hidden lg:grid-cols-[47%_53%] lg:grid-rows-1">
            <svg ref={svg} className="xr-link pointer-events-none absolute inset-0 z-20 hidden size-full overflow-visible lg:block" aria-hidden="true" />
            <SourceViewer file={file} targets={targets} flagged={flagged} active={hovered ?? active} onPick={(id) => focus(id, "source")} onHover={setHovered} onLayout={draw} />

            <div className="flex min-h-0 min-w-0 flex-col bg-white">
              <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[var(--xr-line)] px-4 py-[15px] sm:px-7">
                <div className="min-w-0">
                  <div role="heading" aria-level={2} className="truncate font-display text-[24px] font-medium leading-[1.15] tracking-[-0.02em] text-[var(--xr-ink)]">{waiting && !heading ? <span className="xr-wait"><span className="xr-shim inline-block w-48">&nbsp;</span></span> : heading || "Unnamed"}</div>
                  <div className="mt-0.5 truncate text-[12.5px] text-[var(--xr-muted)]">{subheading}</div>
                </div>
                {!waiting && (flagged.length ? (
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="xr-num inline-flex h-6 items-center rounded-full bg-[var(--xr-warn-bg)] px-2.5 text-[11.5px] font-semibold text-[var(--xr-warn)]">{flagged.length} field{flagged.length === 1 ? "" : "s"} to check</span>
                    <button type="button" onClick={review} className="inline-flex h-[26px] items-center rounded-[7px] border border-[rgba(180,83,9,0.32)] bg-[#FFF9EE] px-2.5 text-[11.5px] font-semibold text-[var(--xr-warn)] hover:bg-[#FEF2DA]">Review</button>
                  </span>
                ) : (
                  <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full bg-[var(--xr-ok-bg)] px-2.5 text-[11.5px] font-semibold text-[var(--xr-ok)]"><Tick /> All fields verified</span>
                ))}
              </div>
              <div data-xr-pane="form" className={cx("flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pb-5 pt-[18px] sm:px-7", waiting ? "xr-wait" : "xr-reveal")}>
                {children}
              </div>
              {error && <div role="alert" className="shrink-0 border-t border-[rgba(166,43,43,0.18)] bg-[#FBF1F1] px-7 py-2.5 text-[13px] text-[#A62B2B]">{error}</div>}
              <div className="flex min-h-[62px] shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[var(--xr-line)] bg-[var(--xr-rail)]/90 px-4 py-3 sm:px-7">
                <span className="flex min-w-0 items-center gap-2.5 text-[12.5px] text-[var(--xr-muted)]">
                  {autoFiles && <span className="inline-flex items-center gap-1.5 font-medium text-[var(--xr-ink)]"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#156B45" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" /></svg>Auto-files to Documents</span>}
                  {autoFiles && <span className="h-3.5 w-px bg-[var(--xr-line-strong)]" />}
                  <span className="xr-num truncate">{waiting ? "Reading the document…" : `${verified} of ${total} fields verified${flagged.length ? `, ${flagged.length} to check` : ""}`}</span>
                </span>
                <span className="flex items-center gap-2">
                  <button type="button" className="xr-ghost h-9 px-3.5 text-[13px]" onClick={onSkip} disabled={saving}>Skip for now</button>
                  <button type="button" className="xr-primary" onClick={onSave} disabled={saving || waiting}>{saving ? "Saving…" : "Accept all & save"}</button>
                </span>
              </div>
            </div>
          </div>
        </Ctx.Provider>
      </DialogContent>
    </Dialog>
  );
}

export function Tick({ size = 10 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5" /></svg>;
}

/** The green check on a verified field, or the amber reason with a one-click Confirm. */
export function FieldStatus({ flag, onConfirm }: { flag: string | null; onConfirm?: () => void }) {
  if (!flag) return <span className="xr-check" aria-label="Verified"><Tick /></span>;
  return (
    <span className="flex shrink-0 items-center gap-2">
      <span className="text-[11.5px] font-semibold text-[var(--xr-warn)]">{flag}</span>
      {onConfirm && <button type="button" data-xr-focus className="xr-confirm" onClick={(e) => { e.stopPropagation(); onConfirm(); }}>Confirm</button>}
    </span>
  );
}

/** One field card in the 2-column grid. `index` staggers the re-extract shimmer. */
export function ReviewCard({ id, label, flag, onConfirm, full, index = 0, children }: { id: string; label: string; flag: string | null; onConfirm?: () => void; full?: boolean; index?: number; children: ReactNode }) {
  const { active, focus, hover, waiting } = useReview();
  return (
    <div
      data-field={id}
      onClick={() => focus(id, "form")}
      onFocusCapture={() => { if (active !== id) focus(id, "form"); }}
      onMouseEnter={() => hover(id)}
      onMouseLeave={() => hover(null)}
      className={cx("xr-card", !waiting && flag && "is-flag", active === id && "is-active", full && "sm:col-span-2")}
      style={{ "--i": index } as CSSProperties}
    >
      <div className="mb-0.5 flex min-h-5 items-center justify-between gap-2">
        <span className="text-[11.5px] font-medium text-[var(--xr-muted)]">{label}</span>
        {!waiting && <FieldStatus flag={flag} onConfirm={onConfirm} />}
      </div>
      {children}
    </div>
  );
}

export function Kicker({ children }: { children: ReactNode }) {
  return <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--xr-muted)]">{children}</div>;
}
