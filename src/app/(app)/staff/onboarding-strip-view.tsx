import { ChevronDown, Plus } from "lucide-react";
import { stripSummary, type StripRow } from "@/lib/onboarding-strip";

/**
 * The strip's two halves as plain components (no hooks), so the client wrapper owns the state and a
 * test can render them on the server.
 */

export function StripSummary({ rows }: { rows: StripRow[] }) {
  const s = stripSummary(rows);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-[0.8125rem]" data-strip-summary="">
      <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ background: s.dot }} />
      <span className="font-medium text-[#1A1816]">Mobile self-onboarding</span>
      {s.count === 0 ? (
        <span className="onbx-muted tabular-nums text-[#8C857D]">0 in progress</span>
      ) : (
        <>
          <span className="rounded-full bg-[#FDF2EE] px-2 py-0.5 text-[12px] font-medium tabular-nums text-[#8F3F29]">{s.label}</span>
          <span className="onbx-muted hidden min-w-0 truncate text-[#68625A] md:inline">{s.preview}</span>
        </>
      )}
    </div>
  );
}

/** A crisp QR glyph, 1.9px strokes. */
export function QrGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      <rect x="3.5" y="3.5" width="6" height="6" rx="1.4" /><rect x="14.5" y="3.5" width="6" height="6" rx="1.4" /><rect x="3.5" y="14.5" width="6" height="6" rx="1.4" />
      <path d="M14.5 14.5h2.5v2.5M20.5 14.5v.01M14.5 20.5h.01M17.5 20.5h3v-3" />
    </svg>
  );
}

export type StripPanel = "invite" | "review" | null;

export function StripActions({ count, panel, qrOpen, onInvite, onScan, onReview }: {
  count: number;
  panel: StripPanel;
  qrOpen: boolean;
  onInvite?: () => void;
  onScan?: () => void;
  onReview?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2" data-strip-actions="">
      <button type="button" onClick={onInvite} aria-expanded={panel === "invite"} aria-controls="onbx-invite"
        className="onbx-btn inline-flex h-7 items-center gap-1 rounded-[7px] border border-[#ECEBE9] bg-white px-2.5 text-[0.8125rem] font-medium text-[#1A1816]">
        <Plus className="size-3.5" strokeWidth={2} />Send invite
      </button>
      <button type="button" onClick={onScan} aria-expanded={qrOpen} aria-controls="onbx-pass" aria-haspopup="dialog" data-scan-to-join=""
        className="onbx-scan inline-flex h-7 items-center gap-1.5 rounded-[7px] border px-2.5 text-[0.8125rem] font-semibold">
        <QrGlyph className="size-3.5" />Scan to join
      </button>
      {count > 0 && (
        <button type="button" onClick={onReview} aria-expanded={panel === "review"} aria-controls="onbx-review"
          className="onbx-btn inline-flex h-7 items-center gap-1 rounded-[7px] px-2.5 text-[0.8125rem] font-medium tabular-nums text-[#8F3F29]">
          Review {count}<ChevronDown className="size-3.5 transition-transform duration-200" style={{ transform: panel === "review" ? "rotate(180deg)" : undefined }} />
        </button>
      )}
    </div>
  );
}
