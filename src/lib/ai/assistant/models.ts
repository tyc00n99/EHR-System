/**
 * Smart routing for EVVora AI (Dec 10, 2026, Tycoon's spec). The person never picks a model and
 * never sees one named: the server routes each question.
 *
 * - Fast path, Sonnet: lookups, morning briefings, chart questions. Thinking is left to the model
 *   (omitted) at low effort, so a lookup answers in a second or two.
 * - Opus at medium effort (Dec 12, 2026; was low): structured clinical writing (progress reviews, incident summaries, 245D
 *   summaries) and 835 denial appeals, where the extra care is worth a few seconds.
 * - `EVVORA_AI_MODE=opus` sends everything to Opus.
 *
 * Client-safe: no SDK, no database. The route alone decides; any model named by a request is
 * ignored unless an admin uses the debug override (`EVVORA_AI_DEBUG=1`).
 */
export interface RoutedModel {
  id: string;
  /** Why this model, for the audit log only. */
  route: "fast" | "clinical" | "forced" | "debug";
  effort: "low" | "medium";
  /** Whether the model takes the API's server-side refusal fallback. */
  fallback: boolean;
}

export const FAST_MODEL = "claude-sonnet-5-5";
export const CLINICAL_MODEL = "claude-opus-5-5";

/** Models an admin may force through the debug override. Nothing else ever reaches the API. */
export const DEBUG_MODELS = [FAST_MODEL, CLINICAL_MODEL, "claude-haiku-5-5"] as const;

const CLINICAL = [
  /\bprogress (review|report|summary)\b/i,
  /\b(quarterly|semi-?annual|annual|90-day) review\b/i,
  /\bincident (summary|report)\b/i,
  /\b245d summary\b/i,
  /\bclinical summary\b/i,
  /\bappeal\b/i,
  /\bdenial\b.*\b(letter|appeal|draft|write)\b/i,
  /\b(draft|write)\b.*\b(summary|review|report|letter)\b/i,
];

/** True when the question asks for structured clinical or appeal writing. */
export function isClinicalIntent(question: string): boolean {
  return CLINICAL.some((r) => r.test(question));
}

/** Effort per model (Dec 12, 2026): the fast models stay at low, Opus and Fable think at medium. */
export function effortFor(model: string): "low" | "medium" {
  return /^claude-(opus|fable)-/.test(model) ? "medium" : "low";
}

export function routeModel(question: string, opts: { mode?: string | null; debugModel?: string | null } = {}): RoutedModel {
  if (opts.debugModel && (DEBUG_MODELS as readonly string[]).includes(opts.debugModel)) {
    return { id: opts.debugModel, route: "debug", effort: effortFor(opts.debugModel), fallback: opts.debugModel !== "claude-haiku-5-5" };
  }
  if (opts.mode?.trim().toLowerCase() === "opus") return { id: CLINICAL_MODEL, route: "forced", effort: effortFor(CLINICAL_MODEL), fallback: true };
  if (isClinicalIntent(question)) return { id: CLINICAL_MODEL, route: "clinical", effort: effortFor(CLINICAL_MODEL), fallback: true };
  return { id: FAST_MODEL, route: "fast", effort: effortFor(FAST_MODEL), fallback: true };
}

/**
 * Model ids per cloud (Dec 13, 2026): routing above always names the first-party id; the provider
 * mapping (Bedrock `anthropic.` prefix, Vertex bare, `AI_MODEL_OVERRIDES`) lives in `../provider.ts`.
 */
export { providerModelId, supportsServerFallback, firstPartyModelId } from "../provider";
