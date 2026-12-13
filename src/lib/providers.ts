/**
 * The provider catalog behind "AI Providers".
 *
 * Pure data with no runtime dependencies, so the settings dialog (browser) and
 * the BYOK request layer (Cloudflare Worker) can both import it without pulling
 * server-only code into the client bundle.
 */

/** Wire format a provider speaks. Every request and response is parsed by these. */
export type ProviderProtocol = "openai" | "anthropic" | "gemini" | "ollama";

export type ProviderGroupId =
  "frontier" | "openweight" | "speed" | "router" | "enterprise" | "local" | "custom";

export type ProviderDefinition = {
  id: string;
  label: string;
  group: ProviderGroupId;
  protocol: ProviderProtocol;
  /** Canonical endpoint. OpenAI-style includes `/v1`; the others are origins. */
  baseUrl: string;
  keyHint: string;
  defaultModel: string;
  models: string[];
  /**
   * Runs on the user's own machine. A Cloudflare Worker can never reach a
   * laptop's loopback or LAN address, so these are always called from the
   * browser instead of the server.
   */
  local: boolean;
  /** Local runtimes and self-hosted gateways usually need no key at all. */
  keyOptional: boolean;
  /** The endpoint is a template the user must repoint at their own tenant. */
  editableBaseUrl: boolean;
  note?: string;
};

export const PROVIDER_GROUPS: { id: ProviderGroupId; label: string; hint: string }[] = [
  { id: "frontier", label: "Frontier labs", hint: "The major model providers" },
  { id: "openweight", label: "Open-weight hosts", hint: "Run open models on managed GPUs" },
  { id: "speed", label: "Speed", hint: "Low-latency inference" },
  { id: "router", label: "Routers & gateways", hint: "One key, many models" },
  { id: "enterprise", label: "Cloud & enterprise", hint: "Managed and private deployments" },
  { id: "local", label: "Local & self-hosted", hint: "Ollama and friends, on your machine" },
  { id: "custom", label: "Custom endpoint", hint: "Any compatible server you control" },
];

/** `[id, label, protocol, baseUrl, defaultModel, "model|model|…"]` */
type Row = readonly [string, string, ProviderProtocol, string, string, string?];

const FRONTIER: Row[] = [
  [
    "openai",
    "OpenAI",
    "openai",
    "https://api.openai.com/v1",
    "gpt-4o-mini",
    "gpt-4o-mini|gpt-4o|gpt-4.1-mini|o4-mini",
  ],
  [
    "anthropic",
    "Anthropic",
    "anthropic",
    "https://api.anthropic.com",
    "claude-3-5-haiku-latest",
    "claude-3-5-haiku-latest|claude-sonnet-4-20250514|claude-opus-4-20250514",
  ],
  [
    "google-gemini",
    "Google Gemini",
    "gemini",
    "https://generativelanguage.googleapis.com",
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash-lite|gemini-2.5-flash|gemini-2.5-pro",
  ],
  [
    "mistral",
    "Mistral AI",
    "openai",
    "https://api.mistral.ai/v1",
    "mistral-small-latest",
    "mistral-small-latest|mistral-large-latest|codestral-latest",
  ],
  [
    "xai",
    "xAI Grok",
    "openai",
    "https://api.x.ai/v1",
    "grok-3-mini",
    "grok-3-mini|grok-4|grok-2-1212",
  ],
  [
    "deepseek",
    "DeepSeek",
    "openai",
    "https://api.deepseek.com/v1",
    "deepseek-chat",
    "deepseek-chat|deepseek-reasoner",
  ],
  [
    "moonshot",
    "Moonshot Kimi",
    "openai",
    "https://api.moonshot.ai/v1",
    "kimi-latest",
    "kimi-latest|kimi-k2-0711-preview",
  ],
  ["moonshot-cn", "Moonshot Kimi (China)", "openai", "https://api.moonshot.cn/v1", "kimi-latest"],
  [
    "zai",
    "Z.ai (Zhipu)",
    "openai",
    "https://api.z.ai/api/paas/v4",
    "glm-4-flash",
    "glm-4-flash|glm-4-plus|glm-4-air",
  ],
  ["zhipu", "Zhipu Open Platform", "openai", "https://open.bigmodel.cn/api/paas/v4", "glm-4-flash"],
  [
    "qwen",
    "Alibaba Qwen",
    "openai",
    "https://dashscope.aliyuncs.com/compatible-mode/v1",
    "qwen-plus",
    "qwen-plus|qwen-max|qwen-turbo",
  ],
  ["minimax", "MiniMax", "openai", "https://api.minimax.chat/v1", "MiniMax-M1"],
  [
    "doubao",
    "ByteDance Doubao",
    "openai",
    "https://ark.cn-beijing.volces.com/api/v3",
    "doubao-1-5-lite-32k",
  ],
  ["stepfun", "StepFun", "openai", "https://api.stepfun.com/v1", "step-1-8k"],
  ["01ai", "01.AI Yi", "openai", "https://api.01.ai/v1", "yi-large"],
  [
    "modelscope",
    "ModelScope",
    "openai",
    "https://api-inference.modelscope.cn/v1",
    "Qwen/Qwen2.5-72B-Instruct",
  ],
];

const OPEN_WEIGHT: Row[] = [
  [
    "huggingface",
    "Hugging Face",
    "openai",
    "https://router.huggingface.co/v1",
    "Qwen/Qwen2.5-72B-Instruct",
    "Qwen/Qwen2.5-72B-Instruct|meta-llama/Llama-3.3-70B-Instruct|mistralai/Mistral-7B-Instruct-v0.3",
  ],
  [
    "together",
    "Together AI",
    "openai",
    "https://api.together.xyz/v1",
    "meta-llama/Llama-3.3-70B-Instruct-Turbo",
    "meta-llama/Llama-3.3-70B-Instruct-Turbo|meta-llama/Meta-Llama-3.1-8B-Instruct",
  ],
  [
    "fireworks",
    "Fireworks AI",
    "openai",
    "https://api.fireworks.ai/inference/v1",
    "accounts/fireworks/models/llama-v3p3-70b-instruct",
  ],
  [
    "replicate",
    "Replicate",
    "openai",
    "https://api.replicate.com/v1",
    "meta/meta-llama-3.1-405b-instruct",
  ],
  [
    "deepinfra",
    "DeepInfra",
    "openai",
    "https://api.deepinfra.com/v1/openai",
    "meta-llama/Meta-Llama-3-70B-Instruct",
  ],
  [
    "novita",
    "Novita AI",
    "openai",
    "https://api.novita.ai/v3/openai",
    "meta-llama/llama-3.1-70b-instruct",
  ],
  [
    "hyperbolic",
    "Hyperbolic",
    "openai",
    "https://api.hyperbolic.xyz/v1",
    "meta-llama/Meta-Llama-3.1-405B-Instruct",
  ],
  [
    "chutes",
    "Chutes AI",
    "openai",
    "https://api.chutes.ai/v1",
    "meta-llama/Llama-3.3-70B-Instruct",
  ],
  ["lambda", "Lambda", "openai", "https://api.lambda.ai/v1", "meta-llama/Llama-3.1-70B-Instruct"],
  ["modal", "Modal", "openai", "https://api.modal.com/v1", "meta-llama/Llama-3.1-70B-Instruct"],
  [
    "baseten",
    "Baseten",
    "openai",
    "https://api.baseten.co/v1",
    "meta-llama/Llama-3.1-70B-Instruct",
  ],
  [
    "nebius",
    "Nebius AI Studio",
    "openai",
    "https://api.studio.nebius.ai/v1",
    "meta-llama/Llama-3.1-70B-Instruct",
  ],
];

const SPEED: Row[] = [
  [
    "groq",
    "Groq",
    "openai",
    "https://api.groq.com/openai/v1",
    "llama-3.3-70b-versatile",
    "llama-3.3-70b-versatile|llama-3.1-8b-instant|mixtral-8x7b-32768",
  ],
  [
    "cerebras",
    "Cerebras",
    "openai",
    "https://api.cerebras.ai/v1",
    "llama3.1-8b",
    "llama3.1-8b|llama-3.3-70b",
  ],
  ["sambanova", "SambaNova", "openai", "https://api.sambanova.ai/v1", "Meta-Llama-3.1-8B-Instruct"],
];

const ROUTERS: Row[] = [
  [
    "openrouter",
    "OpenRouter",
    "openai",
    "https://openrouter.ai/api/v1",
    "deepseek/deepseek-chat",
    "deepseek/deepseek-chat|anthropic/claude-3.5-haiku|meta-llama/llama-3.3-70b-instruct:free",
  ],
  ["litellm", "LiteLLM Cloud", "openai", "https://api.litellm.ai/v1", "gpt-4o-mini"],
  ["requesty", "Requesty", "openai", "https://api.requesty.ai/v1", "openai/gpt-4o-mini"],
  ["aimlapi", "AIML API", "openai", "https://api.aimlapi.com/v1", "openai/gpt-4o-mini"],
  ["portkey", "Portkey", "openai", "https://api.portkey.ai/v1", "gpt-4o-mini"],
  [
    "vercel",
    "Vercel AI Gateway",
    "openai",
    "https://ai-gateway.vercel.sh/v1",
    "openai/gpt-4o-mini",
  ],
  ["unify", "Unify", "openai", "https://api.unify.ai/v0", "openai/gpt-4o-mini"],
];

const ENTERPRISE: Row[] = [
  [
    "azure",
    "Azure OpenAI",
    "openai",
    "https://YOUR-RESOURCE.openai.azure.com/openai/v1",
    "gpt-4o-mini",
    "gpt-4o-mini|gpt-4o|gpt-4.1-mini",
  ],
  [
    "databricks",
    "Databricks",
    "openai",
    "https://YOUR-WORKSPACE.serving-endpoints/v1",
    "databricks-dbrx-instruct",
  ],
  [
    "cloudflare",
    "Cloudflare Workers AI",
    "openai",
    "https://gateway.ai.cloudflare.com/v1/YOUR_ACCOUNT_ID",
    "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  ],
  [
    "github-models",
    "GitHub Models",
    "openai",
    "https://models.inference.ai.azure.com",
    "gpt-4o-mini",
  ],
  [
    "nvidia",
    "NVIDIA NIM",
    "openai",
    "https://integrate.api.nvidia.com/v1",
    "meta/llama-3.1-8b-instruct",
  ],
  [
    "perplexity",
    "Perplexity",
    "openai",
    "https://api.perplexity.ai",
    "sonar",
    "sonar|sonar-pro|sonar-reasoning-pro",
  ],
  ["ai21", "AI21 Labs", "openai", "https://api.ai21.com/studio/v1", "jamba-1.5-mini"],
  ["reka", "Reka AI", "openai", "https://api.reka.ai/v1", "reka-flash"],
  [
    "scaleway",
    "Scaleway",
    "openai",
    "https://api.scaleway.com/llama/v1",
    "meta/llama-3.1-8b-instruct",
  ],
  [
    "ovh",
    "OVHcloud AI Endpoints",
    "openai",
    "https://oai.ovhcloud.com/v1",
    "meta/llama-3.3-70b-instruct",
  ],
  ["baidu", "Baidu Qianfan", "openai", "https://qianfan.baidubce.com/v2", "ernie-4.5-turbo"],
  [
    "tencent",
    "Tencent Hunyuan",
    "openai",
    "https://api.hunyuan.cloud.tencent.com/v1",
    "hunyuan-turbos-latest",
  ],
  ["upstage", "Upstage Solar", "openai", "https://api.upstage.ai/v1", "solar-pro2"],
  ["deepgram", "Deepgram Nova", "openai", "https://api.deepgram.com/v1", "nova-3"],
  ["iflytek", "iFlytek Spark", "openai", "https://spark-api-open.xf-yun.com/v1", "generalv3.5"],
];

const LOCAL: Row[] = [
  [
    "ollama",
    "Ollama",
    "ollama",
    "http://localhost:11434",
    "llama3.2",
    "llama3.2|llama3.1|qwen2.5-coder|mistral|phi3",
  ],
  ["lmstudio", "LM Studio", "openai", "http://localhost:1234/v1", "local-model"],
  ["llamacpp", "llama.cpp", "openai", "http://localhost:8080/v1", "local-model"],
  ["vllm", "vLLM", "openai", "http://localhost:8000/v1", "local-model"],
  ["sglang", "SGLang", "openai", "http://localhost:30000/v1", "local-model"],
  ["localai", "LocalAI", "openai", "http://localhost:8080/v1", "local-model"],
  ["jan", "Jan", "openai", "http://localhost:1337/v1", "local-model"],
  ["openwebui", "Open WebUI", "openai", "http://localhost:8080/v1", "local-model"],
  ["textgen", "text-generation-webui", "openai", "http://localhost:5000/v1", "local-model"],
  ["koboldcpp", "KoboldCpp", "openai", "http://localhost:5001/v1", "local-model"],
  ["gpt4all", "GPT4All Server", "openai", "http://localhost:4891/v1", "local-model"],
  ["tgi", "Text Generation Inference", "openai", "http://localhost:8080/v1", "local-model"],
  ["xinference", "Xinference", "openai", "http://localhost:9997/v1", "local-model"],
  [
    "nimgpu",
    "NVIDIA NIM (local)",
    "openai",
    "http://localhost:8000/v1",
    "meta/llama-3.1-8b-instruct",
  ],
  ["litellmproxy", "LiteLLM Proxy", "openai", "http://localhost:4000/v1", "gpt-4o-mini"],
  ["fastchat", "FastChat", "openai", "http://localhost:8000/v1", "fastchat"],
  ["aphrodite", "Aphrodite", "openai", "http://localhost:2345/v1", "local-model"],
  ["lmdeploy", "LMDeploy", "openai", "http://localhost:2346/v1", "local-model"],
  ["exllama", "ExLlamaV2", "openai", "http://localhost:5000/v1", "local-model"],
];

const CUSTOM: Row[] = [
  ["custom", "Custom (OpenAI-compatible)", "openai", "", "provider-model"],
  ["custom-anthropic", "Custom (Anthropic-compatible)", "anthropic", "", "provider-model"],
  ["custom-gemini", "Custom (Gemini-compatible)", "gemini", "", "provider-model"],
  ["custom-ollama", "Custom (Ollama-compatible)", "ollama", "", "local-model"],
];

const KEY_HINTS: Record<string, string> = {
  openai: "sk-...",
  anthropic: "sk-ant-...",
  "google-gemini": "AIza...",
  openrouter: "sk-or-v1-...",
  "github-models": "ghp_... or gho_...",
  cloudflare: "CF API token",
  azure: "Azure API key",
  databricks: "Databricks token",
};

function hintFor(id: string, protocol: ProviderProtocol, group: ProviderGroupId): string {
  if (KEY_HINTS[id]) return KEY_HINTS[id]!;
  if (group === "local" || id.startsWith("custom")) return "Key (usually none)";
  if (protocol === "anthropic") return "sk-ant-...";
  if (protocol === "gemini") return "AIza...";
  return "Provider API key";
}

function build(
  rows: Row[],
  group: ProviderGroupId,
  flags: Partial<Pick<ProviderDefinition, "local" | "keyOptional" | "editableBaseUrl" | "note">>,
): ProviderDefinition[] {
  return rows.map(([id, label, protocol, baseUrl, defaultModel, models]) => ({
    id,
    label,
    group,
    protocol,
    baseUrl,
    keyHint: hintFor(id, protocol, group),
    defaultModel,
    models: models ? models.split("|") : [],
    local: false,
    keyOptional: false,
    editableBaseUrl: false,
    ...flags,
  }));
}

export const PROVIDER_CATALOG: ProviderDefinition[] = [
  ...build(FRONTIER, "frontier", {}),
  ...build(OPEN_WEIGHT, "openweight", {}),
  ...build(SPEED, "speed", {}),
  ...build(ROUTERS, "router", {}),
  ...build(ENTERPRISE, "enterprise", { editableBaseUrl: true }),
  ...build(LOCAL, "local", {
    local: true,
    keyOptional: true,
    note: "Runs on your own machine, so your browser talks to it directly.",
  }),
  ...build(CUSTOM, "custom", {
    local: false,
    editableBaseUrl: true,
    keyOptional: true,
  }),
];

/** The Ollama-shaped custom entry is local even though it lives in `custom`. */
for (const provider of PROVIDER_CATALOG) {
  if (provider.id === "custom-ollama") {
    provider.local = true;
    provider.note = "Runs on your own machine, so your browser talks to it directly.";
  }
}

const BY_ID = new Map(PROVIDER_CATALOG.map((provider) => [provider.id, provider]));

export function getProvider(id: string | null | undefined): ProviderDefinition | null {
  if (!id) return null;
  return BY_ID.get(id) ?? null;
}

export function isProviderId(value: unknown): value is string {
  return typeof value === "string" && BY_ID.has(value);
}

export function isLocalProvider(id: string | null | undefined): boolean {
  return getProvider(id)?.local ?? false;
}

/** Legacy ids saved before the catalog existed still resolve to a definition. */
const LEGACY_ALIASES: Record<string, string> = {
  gemini: "google-gemini",
  custom: "custom",
};

export function resolveProviderId(id: string | null | undefined): string | null {
  if (!id) return null;
  if (BY_ID.has(id)) return id;
  const alias = LEGACY_ALIASES[id];
  return alias && BY_ID.has(alias) ? alias : null;
}

export function searchProviders(query: string): ProviderDefinition[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return PROVIDER_CATALOG;
  return PROVIDER_CATALOG.filter((provider) => {
    if (provider.label.toLowerCase().includes(needle)) return true;
    if (provider.id.includes(needle)) return true;
    return provider.models.some((model) => model.toLowerCase().includes(needle));
  });
}

export function providersInGroup(group: ProviderGroupId): ProviderDefinition[] {
  return PROVIDER_CATALOG.filter((provider) => provider.group === group);
}

/**
 * Wire-level request and response handling.
 *
 * These live here rather than in `byok.server.ts` because a local runtime is
 * called from the browser while a hosted provider is called from the Worker.
 * Sharing one implementation is what keeps both paths behaving identically.
 */

function trimSuffix(base: string, suffix: string): string {
  const without = base.endsWith(suffix) ? base.slice(0, -suffix.length) : base;
  return without.replace(/\/+$/, "");
}

export type ChatRequest = {
  url: string;
  headers: Record<string, string>;
  body: unknown;
};

export function buildChatRequest(args: {
  baseUrl: string;
  protocol: ProviderProtocol;
  model: string;
  system: string;
  prompt: string;
  apiKey?: string;
}): ChatRequest {
  const { baseUrl, protocol, model, system, prompt, apiKey = "" } = args;
  const root = baseUrl.replace(/\/+$/, "");

  if (protocol === "anthropic") {
    return {
      url: `${trimSuffix(root, "/v1")}/v1/messages`,
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: {
        model,
        max_tokens: 900,
        system,
        messages: [{ role: "user", content: prompt }],
      },
    };
  }

  if (protocol === "gemini") {
    return {
      url: `${trimSuffix(root, "/v1beta")}/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 900 },
      },
    };
  }

  if (protocol === "ollama") {
    return {
      url: `${trimSuffix(root, "/v1")}/api/chat`,
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: {
        model,
        stream: false,
        messages: [
          { role: "system", content: system },
          { role: "user", content: prompt },
        ],
      },
    };
  }

  return {
    url: `${root}/chat/completions`,
    headers: {
      "content-type": "application/json",
      ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
    },
    body: {
      model,
      max_tokens: 900,
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
    },
  };
}

export type ChatUsage = { inputTokens: number; outputTokens: number };

function usageNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

/**
 * Reads provider-reported token usage (the REAL counts the provider bills
 * by) from each protocol's response shape. Missing/unrecognized usage is
 * reported as 0 — callers must show 0, never an estimate dressed as real.
 */
export function parseChatUsage(protocol: ProviderProtocol, data: unknown): ChatUsage {
  const record = (data ?? {}) as Record<string, unknown>;
  if (protocol === "anthropic") {
    const usage = (record["usage"] ?? {}) as Record<string, unknown>;
    return {
      inputTokens: usageNumber(usage["input_tokens"]),
      outputTokens: usageNumber(usage["output_tokens"]),
    };
  }
  if (protocol === "gemini") {
    const usage = (record["usageMetadata"] ?? {}) as Record<string, unknown>;
    return {
      inputTokens: usageNumber(usage["promptTokenCount"]),
      outputTokens: usageNumber(usage["candidatesTokenCount"]),
    };
  }
  if (protocol === "ollama") {
    return {
      inputTokens: usageNumber(record["prompt_eval_count"]),
      outputTokens: usageNumber(record["eval_count"]),
    };
  }
  const usage = (record["usage"] ?? {}) as Record<string, unknown>;
  return {
    inputTokens: usageNumber(usage["prompt_tokens"]),
    outputTokens: usageNumber(usage["completion_tokens"]),
  };
}

/** Reads the assistant text out of each protocol's differently shaped reply. */
export function parseChatResponse(protocol: ProviderProtocol, data: unknown): string {
  const record = (data ?? {}) as Record<string, unknown>;

  if (protocol === "anthropic") {
    const content = record["content"] as { text?: string }[] | undefined;
    return (
      content
        ?.map((part) => part.text ?? "")
        .join("")
        .trim() ?? ""
    );
  }

  if (protocol === "gemini") {
    const candidates = record["candidates"] as
      { content?: { parts?: { text?: string }[] } }[] | undefined;
    return (
      candidates?.[0]?.content?.parts
        ?.map((part) => part.text ?? "")
        .join("")
        .trim() ?? ""
    );
  }

  if (protocol === "ollama") {
    const message = record["message"] as { content?: string } | undefined;
    return typeof message?.content === "string" ? message.content.trim() : "";
  }

  const choices = record["choices"] as
    { message?: { content?: unknown }; text?: unknown }[] | undefined;
  const content = choices?.[0]?.message?.content ?? choices?.[0]?.text;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content))
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part)
          return typeof part.text === "string" ? part.text : "";
        return "";
      })
      .join("")
      .trim();
  return "";
}

/** Endpoint used to discover which models an endpoint actually serves. */
export function buildListRequest(args: {
  baseUrl: string;
  protocol: ProviderProtocol;
  apiKey?: string;
}): { url: string; headers: Record<string, string> } {
  const { baseUrl, protocol, apiKey = "" } = args;
  const root = baseUrl.replace(/\/+$/, "");
  const bearer = apiKey ? { authorization: `Bearer ${apiKey}` } : {};

  if (protocol === "anthropic")
    return {
      url: `${trimSuffix(root, "/v1")}/v1/models`,
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", ...bearer },
    };
  if (protocol === "gemini")
    return {
      url: `${trimSuffix(root, "/v1beta")}/v1beta/models`,
      headers: { "x-goog-api-key": apiKey },
    };
  if (protocol === "ollama")
    return { url: `${trimSuffix(root, "/v1")}/api/tags`, headers: { ...bearer } };
  return { url: `${root}/models`, headers: { ...bearer } };
}

/** Pulls model ids out of each protocol's listing payload. */
export function parseModelList(protocol: ProviderProtocol, data: unknown): string[] {
  const record = (data ?? {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === "string" && value.trim()) seen.add(value.trim());
  };

  if (protocol === "ollama") {
    const models = record["models"] as { name?: string; model?: string }[] | undefined;
    for (const model of models ?? []) add(model.name ?? model.model);
  } else if (protocol === "gemini") {
    const models = record["models"] as { name?: string }[] | undefined;
    for (const model of models ?? []) add(model.name?.replace(/^models\//, ""));
  } else {
    const list = record["data"] as { id?: string }[] | undefined;
    for (const model of list ?? []) add(model.id);
  }

  return [...seen].sort((a, b) => a.localeCompare(b));
}
