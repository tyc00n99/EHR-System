/**
 * Joins the DHS audit packet's parts into one PDF and Bates-stamps every page (Dec 14, 2026). Only
 * pdf-lib, no React and no database, so the tests drive it with plain bytes.
 *
 * A stored attachment is trusted for nothing: a file that does not start with "%PDF-", will not
 * parse, or is encrypted past what pdf-lib can read gets a fallback page naming it instead, so one
 * bad upload never stops the export. PNG and JPEG are drawn on a Letter page.
 */
import { createHash } from "node:crypto";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

export type PacketPart =
  | { kind: "pdf"; label: string; section: string; bytes: Uint8Array }
  | { kind: "image"; label: string; section: string; bytes: Uint8Array; contentType: string }
  | { kind: "missing"; label: string; section: string; reason: string };

export interface PacketSection { section: string; label: string; firstPage: number; pages: number; fallback: boolean }

export interface AssembledPacket { bytes: Uint8Array; pageCount: number; sha256: string; sections: PacketSection[]; firstBates: string; lastBates: string }

const LETTER: [number, number] = [612, 792];
const INK = rgb(0.2, 0.2, 0.2);

export const batesLabel = (prefix: string, n: number) => `${prefix}-${String(n).padStart(4, "0")}`;
/** The footer every page carries. Commas, never a middot. */
export const footerText = (page: number, total: number, prefix: string) => `Page ${page} of ${total}, Bates ${batesLabel(prefix, page)}`;

export const isPdf = (b: Uint8Array) => b.length >= 5 && String.fromCharCode(...b.subarray(0, 5)) === "%PDF-";

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > width && line) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function fallbackPage(out: PDFDocument, font: PDFFont, bold: PDFFont, label: string, reason: string) {
  const page = out.addPage(LETTER);
  page.drawText("Attachment could not be included", { x: 54, y: 700, size: 14, font: bold, color: INK });
  let y = 672;
  for (const line of [`File: ${label}`, reason, "The original stays on the client record in EVVora and can be produced on request."].flatMap((t) => wrap(t, font, 10.5, 504))) {
    page.drawText(line, { x: 54, y, size: 10.5, font, color: INK });
    y -= 16;
  }
}

async function addImage(out: PDFDocument, font: PDFFont, bytes: Uint8Array, contentType: string, label: string): Promise<void> {
  const img = /png/i.test(contentType) ? await out.embedPng(bytes) : await out.embedJpg(bytes);
  const page = out.addPage(LETTER);
  page.drawText(label, { x: 54, y: LETTER[1] - 48, size: 9, font, color: INK });
  const maxW = LETTER[0] - 108, maxH = LETTER[1] - 120;
  const s = Math.min(maxW / img.width, maxH / img.height, 1);
  const w = img.width * s, h = img.height * s;
  page.drawImage(img, { x: (LETTER[0] - w) / 2, y: LETTER[1] - 64 - h, width: w, height: h });
}

export async function assemblePacket(parts: PacketPart[], opts: { title: string; author: string; batesPrefix?: string; now?: Date }): Promise<AssembledPacket> {
  const prefix = opts.batesPrefix ?? "EVV";
  const out = await PDFDocument.create();
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  const sections: PacketSection[] = [];
  for (const part of parts) {
    const before = out.getPageCount();
    let fallback = false;
    try {
      if (part.kind === "missing") { fallback = true; fallbackPage(out, font, bold, part.label, part.reason); }
      else if (part.kind === "image") await addImage(out, font, part.bytes, part.contentType, part.label);
      else {
        if (!isPdf(part.bytes)) throw new Error("The stored file is not a PDF.");
        const doc = await PDFDocument.load(part.bytes, { ignoreEncryption: true });
        const pages = await out.copyPages(doc, doc.getPageIndices());
        if (!pages.length) throw new Error("The PDF has no pages.");
        for (const p of pages) out.addPage(p);
      }
    } catch (e) {
      // Drop whatever a half-copied part left behind before the fallback goes in its place.
      while (out.getPageCount() > before) out.removePage(out.getPageCount() - 1);
      fallback = true;
      fallbackPage(out, font, bold, part.label, e instanceof Error && /not a PDF|no pages/.test(e.message) ? e.message : "The stored file is damaged or encrypted and could not be read.");
    }
    sections.push({ section: part.section, label: part.label, firstPage: before + 1, pages: out.getPageCount() - before, fallback });
  }
  if (out.getPageCount() === 0) fallbackPage(out, font, bold, "Packet", "Nothing was selected for this packet.");
  const total = out.getPageCount();
  out.getPages().forEach((pg: PDFPage, i) => {
    const text = footerText(i + 1, total, prefix);
    const size = 7;
    // Under the notes' own "Page X of Y" (which sits 14.5pt up), so the two never touch.
    pg.drawText(text, { x: pg.getWidth() - 46 - font.widthOfTextAtSize(text, size), y: 5, size, font, color: INK });
  });
  out.setTitle(opts.title); out.setAuthor(opts.author); out.setProducer("EVVora"); out.setCreator("EVVora");
  if (opts.now) { out.setCreationDate(opts.now); out.setModificationDate(opts.now); }
  const bytes = await out.save();
  return { bytes, pageCount: total, sha256: createHash("sha256").update(bytes).digest("hex"), sections, firstBates: batesLabel(prefix, 1), lastBates: batesLabel(prefix, total) };
}
