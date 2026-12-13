import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { aiProvider } from "./provider";

export { aiProvider, aiProviderConfigured, providerModelId, supportsServerFallback } from "./provider";

/**
 * The one place a Claude client is made (Dec 13, 2026). Every caller (the assistant, the document
 * readers, dictation clean-up, progress-review drafts) asks here, so moving the agency to a cloud
 * under a single HIPAA BAA is an environment change, not a code change. See `provider.ts` for the
 * variables. The Bedrock and Vertex SDKs are loaded only when chosen.
 *
 * All three expose the same Messages surface (`messages.create/stream/parse`, `beta.messages`), so
 * the client is typed as the first-party one. Name models through `providerModelId`.
 */
export async function getAnthropicClient(): Promise<Anthropic> {
  const provider = aiProvider();
  if (provider === "bedrock") {
    const { AnthropicBedrockMantle } = await import("@anthropic-ai/bedrock-sdk");
    return new AnthropicBedrockMantle({ awsRegion: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION }) as unknown as Anthropic;
  }
  if (provider === "vertex") {
    const { AnthropicVertex } = await import("@anthropic-ai/vertex-sdk");
    return new AnthropicVertex({
      projectId: process.env.GOOGLE_CLOUD_PROJECT || process.env.ANTHROPIC_VERTEX_PROJECT_ID,
      region: process.env.CLOUD_ML_REGION || "global",
    }) as unknown as Anthropic;
  }
  const workspace = process.env.ANTHROPIC_WORKSPACE_ID?.trim();
  return new Anthropic({ defaultHeaders: workspace ? { "anthropic-workspace-id": workspace } : undefined });
}
