"use client";

/**
 * A QR code that assembles itself: the three corner finders lock in first, then the pixels fly
 * in from a loose scatter and settle outward from the centre, and one soft light passes across
 * the finished code. About 1.6 seconds, drawn as SVG so it is crisp at any size and needs no
 * image. Plays once per `value`; with reduced motion it simply appears.
 */
import { useId, useMemo } from "react";
import QRCode from "qrcode";

const INK = "#111111";
const QUIET = 2; // modules of white margin

/** Deterministic noise per module, so the scatter is the same on server and client. */
function noise(i: number, salt: number) {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function inFinder(r: number, c: number, n: number) {
  return (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
}

export function AnimatedQr({ value, size = 200, className, label = "QR code" }: { value: string; size?: number; className?: string; label?: string }) {
  const { n, cells } = useMemo(() => {
    const q = QRCode.create(value, { errorCorrectionLevel: "M" });
    const n = q.modules.size;
    const mid = (n - 1) / 2;
    const maxD = Math.hypot(mid, mid);
    const cells: { x: number; y: number; delay: number; dx: number; dy: number }[] = [];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!q.modules.data[r * n + c] || inFinder(r, c, n)) continue;
        const i = r * n + c;
        const d = Math.hypot(r - mid, c - mid) / maxD; // 0 centre … 1 corner
        const ang = Math.atan2(r - mid, c - mid) + (noise(i, 1) - 0.5) * 1.2;
        const reach = 3 + noise(i, 2) * 5; // in modules
        cells.push({
          x: c + QUIET,
          y: r + QUIET,
          delay: 0.32 + d * 0.62 + noise(i, 3) * 0.22,
          dx: Math.cos(ang) * reach,
          dy: Math.sin(ang) * reach,
        });
      }
    }
    return { n, cells };
  }, [value]);

  const uid = "aq" + useId().replace(/[^a-zA-Z0-9]/g, "");
  const total = n + QUIET * 2;
  const finders = [
    { x: QUIET, y: QUIET, delay: 0 },
    { x: QUIET + n - 7, y: QUIET, delay: 0.08 },
    { x: QUIET, y: QUIET + n - 7, delay: 0.16 },
  ];

  return (
    <svg
      key={value}
      role="img"
      aria-label={label}
      viewBox={`0 0 ${total} ${total}`}
      width={size}
      height={size}
      className={className}
      shapeRendering="geometricPrecision"
    >
      <style>{`
        .aq-px { transform-box: fill-box; transform-origin: center; opacity: 0;
          animation: aq-in .58s cubic-bezier(.2,.9,.25,1.15) forwards; }
        @keyframes aq-in {
          0% { opacity: 0; transform: translate(var(--dx), var(--dy)) scale(.2) rotate(35deg); }
          55% { opacity: 1; }
          100% { opacity: 1; transform: translate(0,0) scale(1) rotate(0); }
        }
        .aq-ring { transform-box: fill-box; transform-origin: center; opacity: 0;
          animation: aq-ring .55s cubic-bezier(.2,.9,.25,1.2) forwards; }
        @keyframes aq-ring { 0% { opacity: 0; transform: scale(1.6) rotate(-45deg); } 100% { opacity: 1; transform: none; } }
        .aq-eye { transform-box: fill-box; transform-origin: center; transform: scale(0);
          animation: aq-eye .4s cubic-bezier(.3,1.6,.5,1) forwards; }
        @keyframes aq-eye { to { transform: scale(1); } }
        .aq-sheen { transform: translateX(-120%); animation: aq-sheen .9s ease-in-out 1.45s forwards; }
        @keyframes aq-sheen { to { transform: translateX(120%); } }
        @media (prefers-reduced-motion: reduce) {
          .aq-px, .aq-ring, .aq-eye { animation: none; opacity: 1; transform: none; }
          .aq-sheen { display: none; }
        }
      `}</style>
      <defs>
        <linearGradient id={`${uid}g`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset=".5" stopColor="#fff" stopOpacity=".55" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`${uid}c`}><rect x="0" y="0" width={total} height={total} /></clipPath>
      </defs>
      <rect width={total} height={total} fill="#fff" rx="1.2" />
      {finders.map((f) => (
        <g key={`${f.x}-${f.y}`}>
          <path
            className="aq-ring"
            style={{ animationDelay: `${f.delay}s` }}
            fillRule="evenodd"
            fill={INK}
            d={`M${f.x + 1.6} ${f.y}h3.8a1.6 1.6 0 0 1 1.6 1.6v3.8a1.6 1.6 0 0 1-1.6 1.6h-3.8a1.6 1.6 0 0 1-1.6-1.6v-3.8a1.6 1.6 0 0 1 1.6-1.6z
                M${f.x + 1.9} ${f.y + 1}h3.2a.9.9 0 0 1 .9.9v3.2a.9.9 0 0 1-.9.9h-3.2a.9.9 0 0 1-.9-.9v-3.2a.9.9 0 0 1 .9-.9z`}
          />
          <rect className="aq-eye" style={{ animationDelay: `${f.delay + 0.28}s` }} x={f.x + 2} y={f.y + 2} width="3" height="3" rx=".9" fill={INK} />
        </g>
      ))}
      {cells.map((p) => (
        <rect
          key={`${p.x}-${p.y}`}
          className="aq-px"
          x={p.x + 0.06}
          y={p.y + 0.06}
          width=".88"
          height=".88"
          rx=".3"
          fill={INK}
          style={{ animationDelay: `${p.delay.toFixed(3)}s`, ["--dx" as string]: `${p.dx.toFixed(2)}px`, ["--dy" as string]: `${p.dy.toFixed(2)}px` }}
        />
      ))}
      <g clipPath={`url(#${uid}c)`} pointerEvents="none">
        <rect className="aq-sheen" x="0" y="0" width={total} height={total} fill={`url(#${uid}g)`} />
      </g>
    </svg>
  );
}
