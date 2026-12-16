import QRCode from "qrcode";

/**
 * The rounded-dot QR (Dec 16, 2026, Tycoon's "Scan to join" spec). Pure: the real QR matrix from
 * `qrcode`, split into the three finder eyes and every other dark module. Nothing is ever cut out of
 * the middle; a logo there would cost error correction on a code people scan at a desk.
 */

/** Modules of white around the code. Four is the QR standard; cameras lock on faster with it. */
export const QR_QUIET = 4;

export interface QrModel {
  /** Modules per side of the code itself, without the quiet zone. */
  size: number;
  /** viewBox side, quiet zone included. */
  box: number;
  /** Top-left corner of each 7x7 finder eye, in viewBox units. */
  finders: [number, number][];
  /** Top-left corner of each 5x5 alignment pattern, in viewBox units. Drawn solid like the eyes. */
  aligns: [number, number][];
  /** Every other dark module, in viewBox units. */
  dots: [number, number][];
}

/** True when (x, y) lies in a finder eye or its one-module separator. */
export function inFinder(size: number, x: number, y: number): boolean {
  const near = (v: number) => v < 8;
  const far = (v: number) => v >= size - 8;
  return (near(x) && near(y)) || (far(x) && near(y)) || (near(x) && far(y));
}

/** Centres of the alignment patterns for a QR version (ISO 18004 table E.1, as `qrcode` computes it). */
export function alignmentCentres(version: number): [number, number][] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const size = version * 4 + 17;
  const step = size === 145 ? 26 : Math.ceil((size - 13) / (2 * count - 2)) * 2;
  const pos = [size - 7];
  for (let i = 1; i < count - 1; i++) pos[i] = pos[i - 1] - step;
  pos.push(6);
  pos.reverse();
  const out: [number, number][] = [];
  for (let i = 0; i < pos.length; i++) for (let j = 0; j < pos.length; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) continue;
    out.push([pos[j], pos[i]]);
  }
  return out;
}

export function qrModel(value: string): QrModel {
  const qr = QRCode.create(value, { errorCorrectionLevel: "M" });
  const m = qr.modules;
  const size = m.size;
  const centres = alignmentCentres(qr.version);
  // Phone cameras lock on the eyes and the small alignment squares; dotting them slows that down.
  const inAlign = (x: number, y: number) => centres.some(([cx, cy]) => Math.abs(x - cx) <= 2 && Math.abs(y - cy) <= 2);
  const dots: [number, number][] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (m.get(x, y) && !inFinder(size, x, y) && !inAlign(x, y)) dots.push([x + QR_QUIET, y + QR_QUIET]);
    }
  }
  const q = QR_QUIET;
  return {
    size, box: size + q * 2, finders: [[q, q], [q + size - 7, q], [q, q + size - 7]],
    aligns: centres.map(([x, y]) => [x - 2 + q, y - 2 + q]), dots,
  };
}
