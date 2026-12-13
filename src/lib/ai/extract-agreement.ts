import Anthropic from "@anthropic-ai/sdk";
import { aiProviderConfigured, getAnthropicClient, providerModelId } from "./client";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

/**
 * Shape of a Minnesota DHS "Service Agreement" notice (the MMIS letter counties
 * send providers). Header block, then one or more numbered service lines.
 */
export const ExtractedLine = z.object({
  lineNumber: z.number().nullable().describe("LINE NBR"),
  status: z.string().nullable().describe("APPROVED, DENIED, PENDING, or CLOSED as printed"),
  procedureCode: z.string().nullable().describe("HCPCS procedure code, e.g. S5135"),
  modifiers: z.array(z.string()).describe("MOD1-4 values, e.g. ['UC']; empty if none"),
  description: z.string().nullable().describe("PROCEDURE DESCRIPTION as printed"),
  quantity: z.number().nullable().describe("Quantity of units authorized on this line"),
  ratePerUnit: z.number().nullable().describe("Rate/Unit in dollars"),
  totalAmount: z.number().nullable().describe("Total Amount in dollars"),
  startDate: z.string().nullable().describe("Line Start Date, YYYY-MM-DD"),
  endDate: z.string().nullable().describe("Line End Date, YYYY-MM-DD"),
});

/**
 * Where a value sits on the page, and which values the reader was unsure of (Dec 12, 2026). These are
 * plain strings and numbers, never nullable: structured outputs cap the number of nullable fields,
 * and this schema is already near it. An empty array means "nothing to say".
 */
export const FieldHighlight = z.object({
  field: z.string().describe("The field key, e.g. pmi, agreementNumber, line:0"),
  text: z.string().describe("The exact characters printed on the page for that value, a short span copied character for character"),
  page: z.number().describe("1-based page the text is on"),
});
export const LowConfidenceField = z.object({
  field: z.string().describe("The field key"),
  reason: z.string().describe("A few words a reviewer understands, e.g. 'faint modifier', 'smudged digit', 'two dates printed'"),
});
export type FieldHighlight = z.infer<typeof FieldHighlight>;
export type LowConfidenceField = z.infer<typeof LowConfidenceField>;

const AgreementSchema = z.object({
  agreementNumber: z.string().nullable().describe("SERVICE AGREEMENT# as printed, digits only"),
  pmi: z.string().nullable().describe("RECIPIENT ID, 8 digits"),
  recipientName: z.string().nullable().describe("RECIPIENT NAME exactly as printed, usually LAST, FIRST"),
  effectiveDate: z.string().nullable().describe("Agreement EFFECTIVE DATE, YYYY-MM-DD"),
  throughDate: z.string().nullable().describe("Agreement THROUGH DATE, YYYY-MM-DD"),
  icd10: z.string().nullable().describe("ICD-10 DIAGNOSIS CODE if printed"),
  caseManagerName: z.string().nullable(),
  caseManagerPhone: z.string().nullable(),
  providerId: z.string().nullable().describe("Provider ID (UMPI/NPI) the agreement is issued to"),
  providerName: z.string().nullable().describe("Provider organization the letter is addressed to"),
  letterDate: z.string().nullable().describe("Date printed at the top of the letter, YYYY-MM-DD"),
  lines: z.array(ExtractedLine).describe("Every service line on the agreement, in printed order"),
  notes: z.string().nullable().describe("Anything ambiguous or that a reviewer should double-check"),
  county: z.string().describe("Authorizing or residence county as printed, without the word County; empty if not printed"),
  waiverProgram: z.string().describe("Waiver program named on the letter (CADI, BI, DD, EW, CAC); empty if not printed"),
  fieldHighlights: z.array(FieldHighlight).describe("For each value you returned, where it is printed"),
  lowConfidenceFields: z.array(LowConfidenceField).describe("Only the values you were genuinely unsure of; empty when everything printed clearly"),
});

/** The API schema. */
export const ExtractedAgreement = AgreementSchema;
type Full = z.infer<typeof AgreementSchema>;
/** Older reads (and callers that build one by hand) carry none of the review metadata, so it is optional here. */
export type ExtractedAgreement = Omit<Full, "county" | "waiverProgram" | "fieldHighlights" | "lowConfidenceFields"> & Partial<Pick<Full, "county" | "waiverProgram" | "fieldHighlights" | "lowConfidenceFields">>;
export type ExtractedLine = z.infer<typeof ExtractedLine>;

/** Shared with the intake reader: how to report where a value is and when to doubt it. */
export const HIGHLIGHT_RULES = `For the reviewer's side-by-side view, fill fieldHighlights: one entry per field you returned, with the text exactly as printed (same capitals, punctuation and spacing, a short span, never reformatted) and the page it is on.
Fill lowConfidenceFields only for values that were faint, smudged, cut off, handwritten, partly covered, printed twice with different values, or that you had to infer. Say why in a few words. Leave it empty when the print is clear; do not flag a value just because it is important.`;

const SYSTEM = `You extract billing details from Minnesota DHS Home and Community Based Services "Service Agreement" notices sent to 245D-licensed providers.
The letter has a header (SERVICE AGREEMENT#, RECIPIENT ID, RECIPIENT NAME, EFFECTIVE DATE, THROUGH DATE, an ICD-10 code, Case Manager Name and Number, Provider ID) and then service lines, each with LINE NBR, STATUS, PROCEDURE CODE, MOD1-4, PROCEDURE DESCRIPTION, Total Amount, Rate/Unit, Quantity, Start Date, and End Date.
Return every line. Convert dates like 07/01/26 to 2026-07-01. Quantity is an integer. Money is dollars without symbols. Never invent values: use null when something is not printed.

${HIGHLIGHT_RULES}
Field keys for this letter: recipientName, pmi, agreementNumber, county, period (the agreement effective date), caseManager, and line:0, line:1, … for each service line in printed order (point at that line's procedure code and modifiers, e.g. "S5130 TG").`;

/** The shared client: Claude API, Bedrock or Vertex by AI_PROVIDER (src/lib/ai/client.ts). */
const client = getAnthropicClient;

export async function extractAgreementFromPdf(pdf: Buffer): Promise<ExtractedAgreement> {
  const response = await (await client()).messages.parse({
    model: providerModelId("claude-opus-5"),
    max_tokens: 4096,
    system: SYSTEM,
    messages: [{ role: "user", content: [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf.toString("base64") } }, { type: "text", text: "Extract the service agreement header and every service line from this notice." }] }],
    output_config: { format: zodOutputFormat(ExtractedAgreement) },
  });
  if (!response.parsed_output) throw new Error("The document could not be read as a service agreement.");
  return response.parsed_output;
}

/** Turns SDK errors into a sentence a supervisor can act on. */
export function explainAiError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "The Anthropic API key was rejected. An admin should check ANTHROPIC_API_KEY in the app's environment settings.";
  if (e instanceof Anthropic.BadRequestError && /workspace/i.test(e.message)) return "This API key is tied to a workspace. Add ANTHROPIC_WORKSPACE_ID to .env.local (Console → Settings → Workspaces).";
  if (e instanceof Anthropic.RateLimitError) return "The AI service is busy. Try again in a minute.";
  if (e instanceof Anthropic.APIError) return `The AI service returned an error (${e.status}). Fill the fields in by hand or try again.`;
  return e instanceof Error ? e.message : "Extraction failed.";
}

/** Whether reading and drafting can run: the chosen provider (AI_PROVIDER) has its credentials. */
export function aiConfigured(): boolean {
  return aiProviderConfigured();
}
