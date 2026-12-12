/**
 * Handwritten signature styles (Dec 12, 2026). A signer picks one; the PDF stamps their name in it.
 * Shared by the PDF (family + optical size) and the pickers on /me and the client signing page.
 * Client-safe: no server imports.
 */
export const SIGNATURE_STYLES = ["classic", "bold", "natural"] as const;
export type SignatureStyle = (typeof SIGNATURE_STYLES)[number];

export const SIGNATURE_STYLE_INFO: Record<SignatureStyle, { label: string; font: string; detail: string; pdfFamily: string; pdfSize: number }> = {
  classic: { label: "Classic Calligraphy", font: "Great Vibes", detail: "Default, graceful cursive", pdfFamily: "Great Vibes", pdfSize: 19 },
  bold: { label: "Bold Pen Script", font: "Dancing Script", detail: "Confident fountain pen", pdfFamily: "Dancing Script", pdfSize: 17.5 },
  natural: { label: "Natural Everyday Pen", font: "Caveat", detail: "Casual ballpoint", pdfFamily: "Caveat", pdfSize: 16.5 },
};

export function isSignatureStyle(v: unknown): v is SignatureStyle {
  return typeof v === "string" && (SIGNATURE_STYLES as readonly string[]).includes(v);
}

/** A stored value (snapshot first, then the signer's current choice) read as a style, defaulting to classic. */
export function signatureStyleOf(...values: (string | null | undefined)[]): SignatureStyle {
  for (const v of values) if (isSignatureStyle(v)) return v;
  return "classic";
}
