/**
 * Which cloud serves Claude (Dec 13, 2026). Pure and client-safe, so the routing is tested without
 * an SDK. `AI_PROVIDER`:
 *
 * - `anthropic` (default): the Claude API directly, `ANTHROPIC_API_KEY`. Production today.
 * - `bedrock`: Amazon Bedrock under an AWS HIPAA BAA, through the Bedrock "Mantle" Messages
 *   endpoint, signed with the instance's IAM role (or AWS_* keys) in `AWS_REGION`.
 * - `vertex`: Google Cloud Vertex AI under a Google Cloud HIPAA BAA, `GOOGLE_CLOUD_PROJECT` +
 *   `CLOUD_ML_REGION` (default `global`), signed with Application Default Credentials.
 *
 * Model ids: the code always names the first-party id (`claude-sonnet-5-5`). Bedrock takes it
 * with an `anthropic.` prefix (override with `AI_BEDROCK_MODEL_PREFIX`), Vertex takes it bare, and
 * `AI_MODEL_OVERRIDES` (JSON, first-party id → provider id) covers anything else, such as an
 * inference profile ARN.
 */
export type AiProvider = "anthropic" | "bedrock" | "vertex";
type Env = Record<string, string | undefined>;

export function aiProvider(env: Env = process.env): AiProvider {
  const v = env.AI_PROVIDER?.trim().toLowerCase();
  return v === "bedrock" || v === "vertex" ? v : "anthropic";
}

/** Whether the chosen provider has the credentials it needs to be called. */
export function aiProviderConfigured(env: Env = process.env): boolean {
  switch (aiProvider(env)) {
    case "bedrock":
      return Boolean(env.AWS_REGION || env.AWS_DEFAULT_REGION);
    case "vertex":
      return Boolean(env.GOOGLE_CLOUD_PROJECT || env.ANTHROPIC_VERTEX_PROJECT_ID);
    default:
      return Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
  }
}

function overrides(env: Env): Record<string, string> {
  try {
    const parsed = JSON.parse(env.AI_MODEL_OVERRIDES || "{}") as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, v]) => typeof v === "string")) as Record<string, string>;
    }
  } catch {
    // A malformed override is ignored rather than breaking every AI call.
  }
  return {};
}

/** The id the provider expects for a first-party model id. */
export function providerModelId(model: string, env: Env = process.env): string {
  const o = overrides(env)[model];
  if (o) return o;
  if (aiProvider(env) === "bedrock") {
    const prefix = env.AI_BEDROCK_MODEL_PREFIX ?? "anthropic.";
    return model.startsWith(prefix) ? model : `${prefix}${model}`;
  }
  return model;
}

/** Server-side refusal fallbacks are a Claude API beta; Bedrock and Vertex do not take them. */
export function supportsServerFallback(env: Env = process.env): boolean {
  return aiProvider(env) === "anthropic";
}

/** The first-party model id again, from whatever id the provider reported (for audit labels). */
export function firstPartyModelId(reported: string): string {
  return reported.replace(/^(global\.|us\.|eu\.|apac\.)?anthropic\./, "").replace(/@.*$/, "");
}
