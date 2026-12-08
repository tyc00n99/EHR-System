/**
 * The Claude models the assistant may run on (Dec 7, 2026, user: "allow them to see which model
 * of Claude it is, also can they choose between different models"). Client-safe: the picker and
 * the server read the same list, and the server refuses any id not on it.
 *
 * `fallback`: whether the model takes the API's server-side refusal fallback. Haiku has none.
 */
export interface AssistantModel {
  id: string;
  name: string;
  /** One short line for the picker. */
  note: string;
  fallback: boolean;
}

export const ASSISTANT_MODELS: readonly AssistantModel[] = [
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", note: "Fast, and strong at everyday work", fallback: true },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", note: "Deeper reasoning, a little slower", fallback: true },
  { id: "claude-fable-5-2", name: "Claude Fable 5.2", note: "Anthropic's most capable, slowest", fallback: true },
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", note: "Quickest, for short lookups", fallback: false },
];

export const DEFAULT_ASSISTANT_MODEL = "claude-sonnet-5-5";

export function assistantModel(id: string | null | undefined): AssistantModel {
  return ASSISTANT_MODELS.find((m) => m.id === id) ?? ASSISTANT_MODELS.find((m) => m.id === DEFAULT_ASSISTANT_MODEL)!;
}

/** "claude-opus-4-8" → "Claude Opus 4.8", for a model the API answered with that is not on the list (a fallback). */
export function modelLabel(id: string): string {
  const known = ASSISTANT_MODELS.find((m) => m.id === id);
  if (known) return known.name;
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(id);
  if (!m) return id;
  return `Claude ${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
}
