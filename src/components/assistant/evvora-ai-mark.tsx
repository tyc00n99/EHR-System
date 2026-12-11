import { cx } from "@/components/kit";

/**
 * The EVVora AI symbol (Dec 10, 2026): a clay-tinted 20px tile holding a geometric prism with a
 * beacon at its centre. It stands in for every model or vendor label; nothing on screen names the
 * model behind EVVora AI. Never a sparkle.
 */
export function EvvoraAiMark({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <span aria-hidden className={cx("inline-flex shrink-0 items-center justify-center rounded-[6px] bg-[#FDF2EE] text-[#B85A3F]", className)} style={{ width: size, height: size }}>
      <svg viewBox="0 0 16 16" width={Math.round(size * 0.7)} height={Math.round(size * 0.7)} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round">
        <path d="M8 2 13.5 7.5 8 14 2.5 7.5 8 2Z" />
        <circle cx="8" cy="8" r="1.75" fill="currentColor" stroke="none" />
      </svg>
    </span>
  );
}
