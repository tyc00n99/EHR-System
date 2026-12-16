import { qrModel } from "@/lib/rounded-qr";

/**
 * A scannable QR drawn as rounded dots with squircle finder eyes, edge to edge, nothing in the
 * centre. Renders on the server or the client; the matrix is the real one, so any camera reads it.
 */

const INK = "#1A1816";
const DOT = 0.72;
const PAD = (1 - DOT) / 2;

export function RoundedQr({ value, label, className, size }: { value: string; label: string; className?: string; size?: number }) {
  const { box, finders, aligns, dots } = qrModel(value);
  return (
    <svg viewBox={`0 0 ${box} ${box}`} width={size} height={size} role="img" aria-label={label} className={className} data-qr="rounded">
      <rect width={box} height={box} fill="#FFFFFF" />
      {finders.map(([x, y]) => (
        <g key={`${x}-${y}`} data-qr-finder="">
          <path fill={INK} fillRule="evenodd"
            d={`${roundRect(x, y, 7, 7, 2.1)} ${roundRect(x + 1, y + 1, 5, 5, 1.45)}`} />
          <rect x={x + 2} y={y + 2} width={3} height={3} rx={1.05} fill={INK} />
        </g>
      ))}
      {aligns.map(([x, y]) => (
        <g key={`a${x}-${y}`} data-qr-align="">
          <path fill={INK} fillRule="evenodd" d={`${roundRect(x, y, 5, 5, 1.5)} ${roundRect(x + 1, y + 1, 3, 3, 0.9)}`} />
          <rect x={x + 2} y={y + 2} width={1} height={1} rx={0.3} fill={INK} />
        </g>
      ))}
      {dots.map(([x, y]) => (
        <rect key={`${x}.${y}`} x={x + PAD} y={y + PAD} width={DOT} height={DOT} rx={0.34} fill={INK} />
      ))}
    </svg>
  );
}

/** A closed rounded-rectangle sub-path, so an outer and an inner one cut a ring with evenodd. */
function roundRect(x: number, y: number, w: number, h: number, r: number) {
  return `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
}
