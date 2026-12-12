"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { findOnPage, type Box, type PlacedText } from "@/lib/extract-review";
import { cx } from "@/components/kit";

/**
 * The left pane of the document review: the real file, drawn by pdf.js, with a box over each printed
 * value the reader filled a field from (Dec 12, 2026). Boxes come from pdf.js text-layer coordinates;
 * on a scan or a photo there is no text layer, so the field gets a page tab at the left edge instead
 * and the connector still has somewhere to land.
 */

export interface SourceTarget { id: string; label: string; needles: string[]; page: number | null }

interface PageMeta { width: number; height: number; items: PlacedText[] }

const ZOOMS = [0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25];
const isPdf = (f: File) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf");

async function loadPdf(file: File): Promise<PDFDocumentProxy> {
  const m = await import("pdfjs-dist");
  m.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  return m.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
}

async function readPages(doc: PDFDocumentProxy): Promise<PageMeta[]> {
  const { Util } = await import("pdfjs-dist");
  const out: PageMeta[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items: PlacedText[] = [];
    for (const it of content.items) {
      if (!("str" in it) || !it.str) continue;
      const tx = Util.transform(vp.transform, it.transform);
      const h = Math.hypot(tx[2], tx[3]) || 10;
      items.push({ str: it.str, x: tx[4], y: tx[5] - h, w: it.width, h });
    }
    out.push({ width: vp.width, height: vp.height, items });
  }
  return out;
}

export function SourceViewer({ file, targets, flagged, active, onPick, onHover, onLayout }: {
  file: File; targets: SourceTarget[]; flagged: string[]; active: string | null;
  onPick: (id: string) => void; onHover: (id: string | null) => void;
  /** Called after anything that moves a box (zoom, a page drawn, the pane resized). */
  onLayout: () => void;
}) {
  const pane = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<{ file: File; pdf: PDFDocumentProxy | null; pages: PageMeta[]; image?: string } | null>(null);
  const [failed, setFailed] = useState<File | null>(null);
  const [zoomIdx, setZoomIdx] = useState(3);
  const [paneW, setPaneW] = useState(0);
  const [current, setCurrent] = useState(1);
  const zoom = ZOOMS[zoomIdx];

  // Load the file once per File object.
  useEffect(() => {
    let gone = false;
    let url: string | undefined;
    (async () => {
      try {
        if (isPdf(file)) {
          const pdf = await loadPdf(file);
          const pages = await readPages(pdf);
          if (!gone) setDoc({ file, pdf, pages });
        } else {
          url = URL.createObjectURL(file);
          const img = new Image();
          img.src = url;
          await img.decode();
          if (!gone) setDoc({ file, pdf: null, pages: [{ width: img.naturalWidth, height: img.naturalHeight, items: [] }], image: url });
        }
      } catch {
        if (!gone) setFailed(file);
      }
    })();
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [file]);

  useEffect(() => {
    const el = pane.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPaneW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const loaded = doc && doc.file === file ? doc : null;
  const widest = loaded ? Math.max(...loaded.pages.map((p) => p.width)) : 612;
  const fit = paneW ? Math.min((paneW - 44) / widest, 1.6) : 0;
  const scale = fit * zoom;

  // Draw each PDF page at the current scale.
  const canvases = useRef<(HTMLCanvasElement | null)[]>([]);
  useEffect(() => {
    if (!loaded?.pdf || !scale) return;
    let gone = false;
    const tasks: { cancel: () => void }[] = [];
    (async () => {
      const r = window.devicePixelRatio || 1;
      for (let n = 1; n <= loaded.pdf!.numPages && !gone; n++) {
        const page = await loaded.pdf!.getPage(n);
        const vp = page.getViewport({ scale });
        const c = canvases.current[n - 1];
        if (!c || gone) continue;
        c.width = Math.floor(vp.width * r);
        c.height = Math.floor(vp.height * r);
        const task = page.render({ canvasContext: c.getContext("2d")!, viewport: vp, transform: r !== 1 ? [r, 0, 0, r, 0, 0] : undefined });
        tasks.push(task);
        await task.promise.catch(() => {});
      }
      if (!gone) onLayout();
    })();
    return () => { gone = true; tasks.forEach((t) => t.cancel()); };
  }, [loaded, scale, onLayout]);

  useEffect(() => { onLayout(); }, [scale, loaded, onLayout]);

  // Where each target sits: text-layer boxes, or a page tab when the text is not on the page.
  const placed = useMemo(() => {
    if (!loaded) return [] as { t: SourceTarget; page: number; boxes: Box[] | null }[];
    return targets.map((t) => {
      const order = loaded.pages.map((_, i) => i + 1);
      if (t.page && t.page <= order.length) order.sort((a, b) => (a === t.page ? -1 : b === t.page ? 1 : 0));
      for (const needle of t.needles) for (const n of order) {
        const boxes = findOnPage(loaded.pages[n - 1].items, needle);
        if (boxes) return { t, page: n, boxes };
      }
      return { t, page: t.page && t.page <= loaded.pages.length ? t.page : 1, boxes: null };
    });
  }, [loaded, targets]);

  const onScroll = () => {
    const el = pane.current;
    if (!el) return;
    const kids = [...el.querySelectorAll<HTMLElement>("[data-page]")];
    const mid = el.scrollTop + el.clientHeight / 3;
    let p = 1;
    for (const k of kids) if (k.offsetTop <= mid) p = Number(k.dataset.page);
    if (p !== current) setCurrent(p);
  };
  const goTo = (n: number) => {
    const el = pane.current?.querySelector<HTMLElement>(`[data-page="${n}"]`);
    if (el && pane.current) pane.current.scrollTo({ top: el.offsetTop - 16, behavior: "smooth" });
  };
  const total = loaded?.pages.length ?? 0;

  return (
    <div className="flex min-h-0 min-w-0 flex-col border-b border-[var(--xr-line)] bg-[var(--xr-desk)] lg:border-b-0 lg:border-r">
      <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-[var(--xr-line)] bg-[var(--xr-rail)]/90 px-4 text-[12px] text-[var(--xr-muted)]">
        <span className="flex min-w-0 items-center gap-2 font-medium text-[var(--xr-ink)]">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#B85A3F" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></svg>
          <span className="xr-ident truncate text-[11.5px]">{file.name}</span>
        </span>
        <span className="xr-num flex shrink-0 items-center gap-1.5">
          {total > 1 && <button type="button" className="xr-zoom" aria-label="Previous page" disabled={current <= 1} onClick={() => goTo(current - 1)}>‹</button>}
          <span>Page {total ? current : 1} of {total || 1}</span>
          {total > 1 && <button type="button" className="xr-zoom" aria-label="Next page" disabled={current >= total} onClick={() => goTo(current + 1)}>›</button>}
          <span className="mx-1 h-4 w-px bg-[var(--xr-line-strong)]" />
          <button type="button" className="xr-zoom" aria-label="Zoom out" disabled={zoomIdx === 0} onClick={() => setZoomIdx((z) => Math.max(0, z - 1))}>−</button>
          <span className="w-10 text-center">{Math.round(zoom * 100)}%</span>
          <button type="button" className="xr-zoom" aria-label="Zoom in" disabled={zoomIdx === ZOOMS.length - 1} onClick={() => setZoomIdx((z) => Math.min(ZOOMS.length - 1, z + 1))}>+</button>
          <button type="button" className="xr-zoom px-2 text-[11px] font-medium text-[var(--xr-muted)]" onClick={() => setZoomIdx(3)}>Fit</button>
        </span>
      </div>
      <div ref={pane} data-xr-pane="source" onScroll={onScroll} className="relative min-h-0 flex-1 overflow-auto px-[22px] pb-6 pt-5">
        {failed === file ? (
          <p className="mx-auto mt-10 max-w-xs text-center text-[13px] text-[var(--xr-muted)]">This file could not be shown here. The fields on the right were still read from it.</p>
        ) : !loaded || !scale ? (
          <div className="xr-sheet mx-auto aspect-[8.5/11] w-full max-w-[560px] animate-pulse" />
        ) : (
          <div className="mx-auto flex w-max flex-col gap-5">
            {loaded.pages.map((p, i) => {
              const n = i + 1;
              const here = placed.filter((x) => x.page === n);
              let tab = 0;
              return (
                <div key={n} data-page={n} className="xr-sheet relative overflow-hidden" style={{ width: p.width * scale, height: p.height * scale }}>
                  {loaded.image
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={loaded.image} alt="" className="block size-full select-none" draggable={false} />
                    : <canvas ref={(c) => { canvases.current[i] = c; }} className="block" style={{ width: p.width * scale, height: p.height * scale }} />}
                  {here.map(({ t, boxes }) => {
                    const common = {
                      "data-src": t.id,
                      onClick: () => onPick(t.id),
                      onMouseEnter: () => onHover(t.id),
                      onMouseLeave: () => onHover(null),
                      title: t.label,
                    };
                    if (!boxes) {
                      const top = 14 + 26 * tab++;
                      return <button key={t.id} type="button" {...common} className={cx("xr-anchor", flagged.includes(t.id) && "is-flag", active === t.id && "is-active")} style={{ top }}>{t.label}</button>;
                    }
                    return boxes.map((b, k) => (
                      <span
                        key={`${t.id}-${k}`}
                        {...(k === 0 ? common : { onClick: common.onClick, onMouseEnter: common.onMouseEnter, onMouseLeave: common.onMouseLeave })}
                        role="button"
                        aria-label={t.label}
                        className={cx("xr-bbox", flagged.includes(t.id) && "is-flag", active === t.id && "is-active")}
                        style={{ left: b.x * scale - 4, top: b.y * scale - 3, width: b.w * scale + 8, height: b.h * scale + 6 }}
                      />
                    ));
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
