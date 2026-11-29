import { config } from "@/lib/config";
import type { Tier } from "@/lib/types";
import { OpenAICompatibleProvider } from "./openai-compatible";

/**
 * LiteLLM gateway. When LiteLLM is configured, every model call in the
 * platform goes through it: both tiers, tool loops and streaming. Which vendor
 * and model sit behind each name is decided in the LiteLLM configuration, so
 * models can be swapped, budgeted, logged and given fallbacks without touching
 * this application.
 *
 * Both tiers use LITELLM_CHEAP_MODEL unless LITELLM_USE_SMART_MODEL=true, and
 * every call's output is capped at LITELLM_MAX_TOKENS.
 */
export const litellmProvider = new OpenAICompatibleProvider({
  name: "litellm",
  baseUrl: () => config.litellmBaseUrl,
  apiKey: () => config.litellmApiKey,
  model: (tier: Tier) => (tier === "smart" ? config.litellmSmartModel : config.litellmCheapModel),
  temperature: () => config.litellmTemperature,
  minTokens: { json: 256, text: 256 },
  maxTokens: () => config.litellmMaxTokens,
  maxToolRounds: 4,
  sendReasoningEffort: config.litellmSendReasoningEffort,
  tools: true,
});

/** The model LiteLLM routes private code to, for projects in "local" privacy mode. */
export const litellmLocalProvider = new OpenAICompatibleProvider({
  name: "litellm-local",
  baseUrl: () => config.litellmBaseUrl,
  apiKey: () => config.litellmApiKey,
  model: () => config.litellmLocalModel ?? "",
  temperature: 0.2,
  minTokens: { json: 2000, text: 2000 },
  tools: false,
});
