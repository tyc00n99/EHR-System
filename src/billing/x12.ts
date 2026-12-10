/**
 * Splits an X12 interchange into segments and elements. Delimiters come from the ISA header, so
 * files ending segments with `~`, a newline or any other terminator all read the same. Pure.
 */
export type Segment = string[];

export function segmentsOf(text: string): Segment[] {
  const raw = text.replace(/^﻿/, "");
  const isa = raw.indexOf("ISA");
  if (isa < 0) throw new Error("This is not an X12 file: no ISA header.");
  const body = raw.slice(isa);
  const element = body[3];
  // The segment terminator is the character after ISA16 (the 106th character of a standard ISA).
  let terminator = body[105];
  if (!terminator || /[A-Za-z0-9]/.test(terminator)) terminator = "~";
  return body.split(terminator).map((s) => s.replace(/^[\r\n]+/, "").trim()).filter(Boolean).map((s) => s.split(element));
}

/** The transaction set the file carries (ST01): "835", "999", "277" and so on, or null. */
export function transactionSetOf(text: string): string | null {
  try { return segmentsOf(text).find((s) => s[0] === "ST")?.[1] ?? null; } catch { return null; }
}

export const ymd = (s: string | undefined) => (s && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null);
