/**
 * All configuration comes from environment variables. Nothing secret is ever
 * written to the database or the repository. See .env.example for the list.
 */

function env(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() !== "" ? value.trim() : undefined;
}

export const config = {
  get appName() {
    return "Project Aid";
  },
  get isProduction() {
    return process.env.NODE_ENV === "production";
  },
  /** Public base URL, used in reply links sent to team members. */
  get baseUrl(): string {
    const explicit = env("APP_BASE_URL");
    if (explicit) return explicit.replace(/\/$/, "");
    const vercel = env("VERCEL_PROJECT_PRODUCTION_URL") ?? env("VERCEL_URL");
    if (vercel) return `https://${vercel}`;
    return "http://localhost:3000";
  },

  // --- auth -----------------------------------------------------------------
  get authSecret(): string {
    const secret = env("AUTH_SECRET");
    if (secret) return secret;
    if (process.env.NODE_ENV === "production") {
      // Fail closed: without a secret nobody can hold a valid session.
      return "";
    }
    return "dev-only-secret-change-me";
  },
  /** Password for the seeded demo accounts. Required in production. */
  get demoPassword(): string | undefined {
    const password = env("DEMO_PASSWORD");
    if (password) return password;
    return process.env.NODE_ENV === "production" ? undefined : "demo1234";
  },
  get cronSecret() {
    return env("CRON_SECRET");
  },

  // --- models ---------------------------------------------------------------
  /** "off" forces the deterministic heuristics even when a key is present. */
  get llmMode(): "auto" | "off" {
    return env("PROJECT_AID_LLM") === "off" ? "off" : "auto";
  },
  get anthropicConfigured(): boolean {
    return Boolean(env("ANTHROPIC_API_KEY") || env("ANTHROPIC_AUTH_TOKEN"));
  },
  /** Direct Anthropic only. Both tiers default to Haiku; set SMART_MODEL to pay for a larger model. */
  get smartModel() {
    return env("SMART_MODEL") ?? this.cheapModel;
  },
  get cheapModel() {
    return env("CHEAP_MODEL") ?? "claude-haiku-5-5";
  },
  // LiteLLM gateway: when any LITELLM_* connection variable is set, every model call goes through it.
  get litellmBaseUrl() {
    return env("LITELLM_BASE_URL")?.replace(/\/$/, "");
  },
  get litellmApiKey() {
    return env("LITELLM_API_KEY");
  },
  /** True when the gateway is intended, even if only partly configured. */
  get litellmRequested(): boolean {
    return Boolean(env("LITELLM_BASE_URL") || env("LITELLM_API_KEY") || env("LITELLM_CHEAP_MODEL"));
  },
  /** What is missing from the gateway configuration, or undefined when it is complete. */
  get litellmConfigError(): string | undefined {
    const missing = ["LITELLM_BASE_URL", "LITELLM_API_KEY", "LITELLM_CHEAP_MODEL"].filter((name) => !env(name));
    return missing.length ? `LiteLLM is partly configured: set ${missing.join(", ")}.` : undefined;
  },
  /** Model names as defined in the LiteLLM configuration (aliases or "provider/model"). */
  get litellmCheapModel(): string {
    return env("LITELLM_CHEAP_MODEL") ?? "";
  },
  /** The reasoning tier runs on the cheap model unless LITELLM_USE_SMART_MODEL=true. */
  get litellmSmartModel(): string {
    return env("LITELLM_USE_SMART_MODEL") === "true" ? (env("LITELLM_SMART_MODEL") ?? this.litellmCheapModel) : this.litellmCheapModel;
  },
  /** A model that LiteLLM serves from your own hardware, for projects in "local" privacy mode. */
  get litellmLocalModel() {
    return env("LITELLM_LOCAL_MODEL");
  },
  /** Ceiling on max_tokens for any single call; each agent asks for less. */
  get litellmMaxTokens(): number {
    const value = Number(env("LITELLM_MAX_TOKENS"));
    return Number.isFinite(value) && value >= 128 ? Math.floor(value) : 2500;
  },
  /** Sampling temperature sent to the gateway; LITELLM_TEMPERATURE=off omits it. */
  get litellmTemperature(): number | undefined {
    const raw = env("LITELLM_TEMPERATURE");
    if (raw === "off") return undefined;
    const value = Number(raw ?? "0.2");
    return Number.isFinite(value) && value >= 0 && value <= 1 ? value : 0.2;
  },
  get litellmSendReasoningEffort(): boolean {
    return env("LITELLM_SEND_REASONING_EFFORT") === "true";
  },
  /** OpenAI-compatible endpoint of a local model server (Ollama, LM Studio, vLLM). */
  get localLlmBaseUrl() {
    return env("LOCAL_LLM_BASE_URL")?.replace(/\/$/, "");
  },
  get localLlmModel() {
    return env("LOCAL_LLM_MODEL") ?? "qwen2.5-coder:7b";
  },
  get localLlmApiKey() {
    return env("LOCAL_LLM_API_KEY");
  },

  // --- storage --------------------------------------------------------------
  get redisUrl() {
    return env("UPSTASH_REDIS_REST_URL") ?? env("KV_REST_API_URL");
  },
  get redisToken() {
    return env("UPSTASH_REDIS_REST_TOKEN") ?? env("KV_REST_API_TOKEN");
  },
  get storeKind(): "memory" | "redis" {
    const forced = env("PROJECT_AID_STORE");
    if (forced === "memory") return "memory";
    return this.redisUrl && this.redisToken ? "redis" : "memory";
  },
  /** Directory for the JSON snapshot of the in-memory store. Empty disables persistence. */
  get dataDir(): string {
    const dir = process.env.PROJECT_AID_DATA_DIR;
    if (dir !== undefined) return dir;
    if (env("VERCEL")) return "/tmp/project-aid";
    return ".data";
  },
  /** Seed the demo portfolio into an empty store. */
  get seedDemo(): boolean {
    return env("PROJECT_AID_SEED") !== "off";
  },

  // --- integrations ---------------------------------------------------------
  get githubWebhookSecret() {
    return env("GITHUB_WEBHOOK_SECRET");
  },
  get teamsWebhookUrl() {
    return env("TEAMS_WEBHOOK_URL");
  },
  get teamsOutgoingWebhookSecret() {
    return env("TEAMS_OUTGOING_WEBHOOK_SECRET");
  },
  get slackWebhookUrl() {
    return env("SLACK_WEBHOOK_URL");
  },
  get slackSigningSecret() {
    return env("SLACK_SIGNING_SECRET");
  },
  get resendApiKey() {
    return env("RESEND_API_KEY");
  },
  get emailFrom() {
    return env("EMAIL_FROM") ?? "Project Aid <onboarding@resend.dev>";
  },
  /** Read any environment variable by name (used for per-source credentials). */
  secret(name?: string): string | undefined {
    return name ? env(name) : undefined;
  },
};

export type AppConfig = typeof config;
