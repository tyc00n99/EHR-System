import type { SVGProps } from "react";

/**
 * The pipeline spine's own glyphs (Dec 12, 2026): duotone, a tinted back layer at 13–24% under a
 * crisp 1.65px stroke, drawn on a 24-unit grid. They inherit `currentColor`, so each stage tints
 * them; `accent` (Schedule's live block) stays clay whatever the stage colour.
 */

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 16, children, ...rest }: P) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.65} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...rest}>
      {children}
    </svg>
  );
}

const TINT = { fill: "currentColor", stroke: "none" } as const;

/** A person served, with the companion heart of the caregiver beside them. */
export function ClientsIcon(p: P) {
  return (
    <Svg {...p}>
      <circle cx="9" cy="8" r="3.6" {...TINT} fillOpacity={0.2} />
      <path d="M2.8 19.5c.6-3.4 3.2-5.5 6.2-5.5s5.6 2.1 6.2 5.5Z" {...TINT} fillOpacity={0.14} />
      <circle cx="9" cy="8" r="3.6" />
      <path d="M2.8 19.5c.6-3.4 3.2-5.5 6.2-5.5s5.6 2.1 6.2 5.5" />
      <path d="M18.3 13.6c-.9-.9-2.4-.9-2.4.7 0 1.3 2.4 2.7 2.4 2.7s2.4-1.4 2.4-2.7c0-1.6-1.5-1.6-2.4-.7Z" {...TINT} fillOpacity={0.24} />
      <path d="M18.3 13.6c-.9-.9-2.4-.9-2.4.7 0 1.3 2.4 2.7 2.4 2.7s2.4-1.4 2.4-2.7c0-1.6-1.5-1.6-2.4-.7Z" />
    </Svg>
  );
}

/** A staff ID badge: lanyard clip on top, photo inset, two credential lines. */
export function TeamIcon(p: P) {
  return (
    <Svg {...p}>
      <rect x="4" y="6" width="16" height="14" rx="2.6" {...TINT} fillOpacity={0.13} />
      <rect x="4" y="6" width="16" height="14" rx="2.6" />
      <path d="M10 6V3.6h4V6" />
      <rect x="7" y="10" width="4.4" height="5" rx="1.2" {...TINT} fillOpacity={0.24} />
      <rect x="7" y="10" width="4.4" height="5" rx="1.2" />
      <path d="M13.8 11h3.4M13.8 14h2.4M7 17.4h10.2" />
    </Svg>
  );
}

/** A calendar sheet with a tinted header band and two shift blocks; the live one in clay. */
export function ScheduleIcon({ accent = "#B85A3F", ...p }: P & { accent?: string }) {
  return (
    <Svg {...p}>
      <path d="M3.5 7.6A2.6 2.6 0 0 1 6.1 5h11.8a2.6 2.6 0 0 1 2.6 2.6V10h-17Z" {...TINT} fillOpacity={0.2} />
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.6" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
      <rect x="6.4" y="12.6" width="5" height="2.6" rx=".9" {...TINT} fillOpacity={0.24} />
      <rect x="12.6" y="16" width="5" height="2.6" rx=".9" fill={accent} stroke="none" />
    </Svg>
  );
}

/** A 245D note: folded corner, ruled lines and a cursive signature wave. */
export function NotesIcon(p: P) {
  return (
    <Svg {...p}>
      <path d="M6.2 3h8.3L19 7.5v11.3A2.2 2.2 0 0 1 16.8 21H6.2A2.2 2.2 0 0 1 4 18.8V5.2A2.2 2.2 0 0 1 6.2 3Z" {...TINT} fillOpacity={0.13} />
      <path d="M14.5 3H6.2A2.2 2.2 0 0 0 4 5.2v13.6A2.2 2.2 0 0 0 6.2 21h10.6a2.2 2.2 0 0 0 2.2-2.2V7.5Z" />
      <path d="M14.5 3v3.3a1.2 1.2 0 0 0 1.2 1.2H19" {...TINT} fillOpacity={0.24} />
      <path d="M14.5 3v3.3a1.2 1.2 0 0 0 1.2 1.2H19M7.5 9.5h4.5M7.5 12.5h8" />
      <path d="M7.3 17.2c.9-1.6 1.6-1.6 1.9-.4.3 1.3 1 1.3 1.8-.2.7-1.2 1.4-1 1.6.2.2.9.9.9 1.6.4" />
    </Svg>
  );
}

/** A verification shield around a GPS pinpoint with its centre dot. */
export function EvvIcon(p: P) {
  return (
    <Svg {...p}>
      <path d="M12 2.8 19.5 5.6v5.6c0 4.7-3.2 8.3-7.5 9.9-4.3-1.6-7.5-5.2-7.5-9.9V5.6Z" {...TINT} fillOpacity={0.13} />
      <path d="M12 2.8 19.5 5.6v5.6c0 4.7-3.2 8.3-7.5 9.9-4.3-1.6-7.5-5.2-7.5-9.9V5.6Z" />
      <path d="M12 16.4s-3.2-2.9-3.2-5.4a3.2 3.2 0 0 1 6.4 0c0 2.5-3.2 5.4-3.2 5.4Z" {...TINT} fillOpacity={0.24} />
      <path d="M12 16.4s-3.2-2.9-3.2-5.4a3.2 3.2 0 0 1 6.4 0c0 2.5-3.2 5.4-3.2 5.4Z" />
      <circle cx="12" cy="11" r=".95" fill="currentColor" stroke="none" />
    </Svg>
  );
}

/** A stack of claims in a batch, with an outbound transmit arrow at the top right. */
export function WaystarIcon(p: P) {
  return (
    <Svg {...p}>
      <rect x="3.5" y="8" width="12.5" height="12.5" rx="2.2" {...TINT} fillOpacity={0.14} />
      <rect x="3.5" y="8" width="12.5" height="12.5" rx="2.2" />
      <path d="M6.4 5.2h10.2a2.2 2.2 0 0 1 2.2 2.2v8.2" />
      <path d="M6.6 12h6.3M6.6 15h4.2" />
      <path d="M15.8 3h5.2v5.2M21 3l-5 5" />
    </Svg>
  );
}

/** A clock face over a paper sheet: hours closed for payroll. */
export function PayrollIcon(p: P) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="8.5" {...TINT} fillOpacity={0.14} />
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.4V12l3 2" />
      <path d="M8.6 18.2h6.8" />
    </Svg>
  );
}

/** A remittance receipt with a notched foot and an alert mark at its centre. */
export function DenialsIcon(p: P) {
  return (
    <Svg {...p}>
      <path d="M5 3.5h14v17.2l-2.3-1.5-2.4 1.5-2.3-1.5-2.4 1.5-2.3-1.5L5 20.7Z" {...TINT} fillOpacity={0.14} />
      <path d="M5 3.5h14v17.2l-2.3-1.5-2.4 1.5-2.3-1.5-2.4 1.5-2.3-1.5L5 20.7Z" />
      <path d="M12 7.6v5.2" strokeWidth={1.9} />
      <circle cx="12" cy="15.6" r="1.05" fill="currentColor" stroke="none" />
    </Svg>
  );
}

/** Two overlapping speech bubbles: a clay-tinted one behind, a solid white one in front with three dots. */
export function MessagesBubbleIcon({ size = 20, ...p }: P) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden {...p}>
      <path d="M14.8 3.2H6.6A3.6 3.6 0 0 0 3 6.8v4.6a3.6 3.6 0 0 0 2.2 3.3v2.4l2.7-2.1" fill="#B85A3F" fillOpacity={0.22} stroke="#B85A3F" strokeWidth={1.65} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M17.6 7.6H10.8a3.4 3.4 0 0 0-3.4 3.4v4.3a3.4 3.4 0 0 0 3.4 3.4h4.1l3.4 2.6v-2.8a3.4 3.4 0 0 0 2.7-3.3V11a3.4 3.4 0 0 0-3.4-3.4Z" fill="#FFFFFF" stroke="#B85A3F" strokeWidth={1.65} strokeLinejoin="round" />
      <circle cx="11.6" cy="13.15" r="1" fill="#B85A3F" />
      <circle cx="14.2" cy="13.15" r="1" fill="#B85A3F" />
      <circle cx="16.8" cy="13.15" r="1" fill="#B85A3F" />
    </svg>
  );
}

/** A clipboard with a tick: the 245D compliance matrix (1A, Dec 14, 2026). */
export function ComplianceIcon(p: P) {
  return (
    <Svg {...p}>
      <rect x="5" y="4.2" width="14" height="17" rx="2.4" {...TINT} fillOpacity={0.14} />
      <rect x="5" y="4.2" width="14" height="17" rx="2.4" />
      <path d="M9 3h6v3H9Z" {...TINT} fillOpacity={0.24} />
      <path d="M9 3h6v3H9Z" />
      <path d="m9 13.2 2.1 2.1L15.3 11" />
    </Svg>
  );
}
