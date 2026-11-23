import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { githubToken, githubUser } from "@/lib/integrations/github";

export type AiProvider =
  | "openai"
  | "anthropic"
  | "gemini"
  | "deepseek"
  | "openrouter"
  | "nvidia"
  | "qwen"
  | "kimi"
  | "mistral"
  | "meta"
  | "zhipu"
  | "compatible"
  | "custom";

type ProviderDefinition = {
  id: AiProvider;
  label: string;
  hint: string;
  model: string;
  baseUrl?: string;
};

export const AI_PROVIDERS: ProviderDefinition[] = [
  {
    id: "openai",
    label: "OpenAI",
    hint: "sk-...",
    model: "gpt-4o-mini",
    baseUrl: "https://api.openai.com/v1",
  },
  { id: "anthropic", label: "Anthropic", hint: "sk-ant-...", model: "claude-3-5-haiku-latest" },
  {
    id: "gemini",
    label: "Google Gemini",
    hint: "AIza...",
    model: "gemini-3.5-flash-lite",
    baseUrl: "https://generativelanguage.googleapis.com",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    hint: "sk-...",
    model: "deepseek-chat",
    baseUrl: "https://api.deepseek.com/v1",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    hint: "sk-or-v1-...",
    model: "openrouter/free",
    baseUrl: "https://openrouter.ai/api/v1",
  },
  {
    id: "nvidia",
    label: "NVIDIA NIM",
    hint: "nvapi-...",
    model: "meta/llama-3.1-8b-instruct",
    baseUrl: "https://integrate.api.nvidia.com/v1",
  },
  {
    id: "qwen",
    label: "Qwen / Alibaba DashScope",
    hint: "sk-...",
    model: "qwen-plus",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  },
  {
    id: "kimi",
    label: "Kimi / Moonshot",
    hint: "sk-...",
    model: "moonshot-v1-8k",
    baseUrl: "https://api.moonshot.cn/v1",
  },
  {
    id: "mistral",
    label: "Mistral",
    hint: "Mistral API key",
    model: "mistral-small-latest",
    baseUrl: "https://api.mistral.ai/v1",
  },
  {
    id: "meta",
    label: "Meta / Llama hosted API",
    hint: "Provider API key",
    model: "meta-llama/llama-3.1-8b-instruct",
    baseUrl: "",
  },
  {
    id: "zhipu",
    label: "Zhipu / GLM",
    hint: "Provider API key",
    model: "glm-4-flash",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
  },
  {
    id: "compatible",
    label: "OpenAI-compatible",
    hint: "Provider API key",
    model: "provider-model",
    baseUrl: "",
  },
  {
    id: "custom",
    label: "Custom provider",
    hint: "Provider API key",
    model: "provider-model",
    baseUrl: "",
  },
];

export function isAiProvider(value: unknown): value is AiProvider {
  return AI_PROVIDERS.some((provider) => provider.id === value);
}

function encryptionKey(): Buffer {
  const raw = process.env["NYKST_BYOK_SECRET"];
  if (!raw) throw new Error("Key storage is not configured.");
  return Buffer.from(raw.padEnd(32, "0").slice(0, 32), "utf8");
}

export function encryptKey(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64");
}

export function decryptKey(stored: string): string {
  const buf = Buffer.from(stored, "base64");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf8");
}

export async function currentUserId(request: Request): Promise<string | null> {
  const token = githubToken(request);
  if (!token) return null;
  try {
    const user = await githubUser(token);
    return String(user.id);
  } catch {
    return null;
  }
}

export type StoredKey = {
  provider: AiProvider;
  last4: string;
  apiKey: string;
  apiBaseUrl: string | null;
  model: string;
};

export function platformGeminiKey(): StoredKey | null {
  const apiKey = process.env["GEMINI_API_KEY"]?.trim();
  if (!apiKey) return null;
  return {
    provider: "gemini",
    last4: apiKey.slice(-4),
    apiKey,
    apiBaseUrl: "https://generativelanguage.googleapis.com",
    model: "gemini-3.5-flash-lite",
  };
}

function providerDefinition(provider: AiProvider) {
  return (
    AI_PROVIDERS.find((item) => item.id === provider) ??
    AI_PROVIDERS.find((item) => item.id === "compatible")!
  );
}

function hostFor(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    return new URL(value.trim()).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return "";
  }
}

export function detectProvider(apiKey: string, apiBaseUrl?: unknown): AiProvider {
  const host = hostFor(apiBaseUrl);
  if (apiKey.startsWith("sk-ant-")) return "anthropic";
  if (apiKey.startsWith("AIza")) return "gemini";
  if (apiKey.startsWith("sk-or-v1-")) return "openrouter";
  if (apiKey.startsWith("nvapi-")) return "nvidia";
  if (host.includes("anthropic.com")) return "anthropic";
  if (host.includes("googleapis.com") || host.includes("generativelanguage")) return "gemini";
  if (host.includes("openrouter.ai")) return "openrouter";
  if (host.includes("deepseek.com")) return "deepseek";
  if (host.includes("nvidia.com")) return "nvidia";
  if (host.includes("dashscope.aliyuncs.com")) return "qwen";
  if (host.includes("moonshot.cn")) return "kimi";
  if (host.includes("mistral.ai")) return "mistral";
  if (host.includes("bigmodel.cn") || host.includes("zhipuai.cn")) return "zhipu";
  if (host.includes("openai.com")) return "openai";
  if (
    host.includes("groq.com") ||
    host.includes("together.xyz") ||
    host.includes("fireworks.ai") ||
    host.includes("cerebras.ai") ||
    host.includes("x.ai")
  )
    return "compatible";
  return apiBaseUrl ? "compatible" : "openai";
}

export function providerLabel(provider: string | null | undefined): string {
  return AI_PROVIDERS.find((item) => item.id === provider)?.label ?? "OpenAI-compatible provider";
}

function safeBaseUrl(value: unknown, provider: AiProvider): string | null {
  const raw = typeof value === "string" ? value.trim().replace(/\/$/, "") : "";
  const defaultUrl = providerDefinition(provider).baseUrl ?? "";
  if (!raw) return defaultUrl || null;
  try {
    const url = new URL(raw);
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.port && url.port !== "443") ||
      !hostname ||
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal") ||
      hostname.endsWith(".test") ||
      hostname.endsWith(".example") ||
      /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) ||
      hostname.includes(":")
    )
      throw new Error("Unsafe provider endpoint");
    return url.toString().replace(/\/$/, "");
  } catch {
    throw new AiKeyError("Enter a valid HTTPS provider endpoint.", 400);
  }
}

function safeModel(value: unknown, provider: AiProvider): string {
  const model = typeof value === "string" ? value.trim() : "";
  if (model.length > 120 || /[\r\n]/.test(model))
    throw new AiKeyError("Enter a valid model name.", 400);
  if (
    provider === "gemini" &&
    (!model ||
      model === "gemini-2.0-flash" ||
      model === "gemini-1.5-flash" ||
      model === "gemini-2.5-flash-lite")
  )
    return providerDefinition(provider).model;
  return model || providerDefinition(provider).model;
}

export async function loadUserKey(userId: string): Promise<StoredKey | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("user_ai_keys")
    .select("ai_provider, key_ciphertext, key_last4, api_base_url, model_name")
    .eq("auth_provider", "github")
    .eq("provider_user_id", userId)
    .maybeSingle();
  if (error || !data || !isAiProvider(data.ai_provider)) return null;
  try {
    return {
      provider: data.ai_provider,
      last4: data.key_last4,
      apiKey: decryptKey(data.key_ciphertext),
      apiBaseUrl: data.api_base_url ?? providerDefinition(data.ai_provider).baseUrl ?? null,
      model: safeModel(data.model_name, data.ai_provider),
    };
  } catch {
    return null;
  }
}

export async function saveUserKey(
  userId: string,
  provider: AiProvider,
  apiKey: string,
  apiBaseUrl?: unknown,
  model?: unknown,
) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const baseUrl = safeBaseUrl(apiBaseUrl, provider);
  const modelName = safeModel(model, provider);
  const { error } = await supabaseAdmin.from("user_ai_keys").upsert(
    {
      provider_user_id: userId,
      auth_provider: "github",
      ai_provider: provider,
      key_ciphertext: encryptKey(apiKey),
      key_last4: apiKey.slice(-4),
      api_base_url: baseUrl,
      model_name: modelName,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "auth_provider,provider_user_id" },
  );
  if (error) throw new Error("Could not save your key. Please try again.");
}

export async function deleteUserKey(userId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  await supabaseAdmin
    .from("user_ai_keys")
    .delete()
    .eq("auth_provider", "github")
    .eq("provider_user_id", userId);
}

export class AiKeyError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}

function friendly(status: number, providerMessage?: string): string {
  if (status === 401 || status === 403)
    return "Your API key was rejected by the provider. Update it in Connect API.";
  if (status === 429)
    return "Your provider account is rate limited or out of quota. Check your plan, then retry.";
  if (status === 400 || status === 404)
    return (
      providerMessage ||
      "The provider rejected this model or request. Check the provider settings and try again."
    );
  return "Your AI provider could not be reached right now. Please try again.";
}

async function providerErrorMessage(response: Response) {
  try {
    const data = (await response.clone().json()) as {
      error?: { message?: string };
      message?: string;
    };
    return data.error?.message || data.message;
  } catch {
    return undefined;
  }
}

function textFromCompatibleResponse(data: Record<string, unknown>): string {
  const choices = data["choices"] as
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

function openAiBase(key: { provider: AiProvider; apiBaseUrl: string | null }): string {
  const validatedBaseUrl = safeBaseUrl(key.apiBaseUrl, key.provider);
  return (
    validatedBaseUrl || providerDefinition(key.provider).baseUrl || "https://api.openai.com/v1"
  );
}

async function providerRequest(
  key: { provider: AiProvider; apiKey: string; apiBaseUrl: string | null; model: string },
  system: string,
  prompt: string,
  signal?: AbortSignal,
) {
  if (key.provider === "anthropic") {
    return fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      redirect: "error",
      headers: {
        "x-api-key": key.apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      ...(signal ? { signal } : {}),
      body: JSON.stringify({
        model: key.model,
        max_tokens: 900,
        system,
        messages: [{ role: "user", content: prompt }],
      }),
    });
  }
  if (key.provider === "gemini") {
    const endpoint = `${safeBaseUrl(key.apiBaseUrl, key.provider) || "https://generativelanguage.googleapis.com"}/v1beta/models/${encodeURIComponent(key.model)}:generateContent`;
    return fetch(endpoint, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json", "x-goog-api-key": key.apiKey },
      ...(signal ? { signal } : {}),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 900 },
      }),
    });
  }
  const baseUrl = openAiBase(key);
  const openRouterHeaders = baseUrl.includes("openrouter.ai")
    ? {
        "HTTP-Referer": "https://nykst-software-intellegence.vercel.app",
        "X-OpenRouter-Title": "Nykst",
      }
    : {};
  return fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    redirect: "error",
    headers: {
      Authorization: `Bearer ${key.apiKey}`,
      "content-type": "application/json",
      ...openRouterHeaders,
    },
    ...(signal ? { signal } : {}),
    body: JSON.stringify({
      model: key.model,
      max_tokens: 900,
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
    }),
  });
}

export async function testProviderKey(
  provider: AiProvider,
  apiKey: string,
  apiBaseUrl?: unknown,
  model?: unknown,
): Promise<void> {
  const baseUrl = safeBaseUrl(apiBaseUrl, provider);
  const modelName = safeModel(model, provider);
  const signal = AbortSignal.timeout(12_000);
  let response: Response;
  try {
    if (provider === "gemini") {
      response = await fetch(
        `${baseUrl || "https://generativelanguage.googleapis.com"}/v1beta/models/${encodeURIComponent(modelName)}:generateContent`,
        {
          method: "POST",
          redirect: "error",
          signal,
          headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "ping" }] }] }),
        },
      );
    } else if (provider === "anthropic") {
      response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        redirect: "error",
        signal,
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: modelName,
          max_tokens: 8,
          messages: [{ role: "user", content: "ping" }],
        }),
      });
    } else {
      const base = baseUrl || "https://api.openai.com/v1";
      response = await fetch(`${base}/models`, {
        redirect: "error",
        signal,
        headers: { Authorization: `Bearer ${apiKey}` },
      });
    }
  } catch {
    throw new AiKeyError("Could not reach the provider. Check the endpoint and try again.", 502);
  }
  if (!response.ok)
    throw new AiKeyError(
      friendly(response.status, await providerErrorMessage(response)),
      response.status,
    );
}

export type DetectionResult = {
  provider: AiProvider;
  label: string;
  apiBaseUrl: string | null;
  model: string;
  last4: string;
};

/** Validate a pasted key against only known, safe provider endpoints. */
export async function detectAndTestProvider(
  apiKey: string,
  apiBaseUrl?: unknown,
  model?: unknown,
  requestedProvider?: unknown,
): Promise<DetectionResult> {
  const explicit = isAiProvider(requestedProvider) ? requestedProvider : null;
  const hinted = detectProvider(apiKey, apiBaseUrl);
  const candidates: AiProvider[] = explicit
    ? [explicit]
    : Array.from(
        new Set<AiProvider>([
          hinted,
          ...(apiKey.startsWith("sk-") && !apiKey.startsWith("sk-or-v1-")
            ? (["deepseek", "openai", "qwen", "kimi"] as AiProvider[])
            : []),
          ...(apiBaseUrl ? (["compatible"] as AiProvider[]) : []),
        ]),
      );
  let lastError: unknown = null;
  for (const provider of candidates) {
    try {
      const baseUrl = safeBaseUrl(apiBaseUrl, provider);
      const modelName = safeModel(model, provider);
      await testProviderKey(provider, apiKey, baseUrl, modelName);
      return {
        provider,
        label: providerLabel(provider),
        apiBaseUrl: baseUrl,
        model: modelName,
        last4: apiKey.slice(-4),
      };
    } catch (error) {
      lastError = error;
      if (
        explicit ||
        apiKey.startsWith("sk-ant-") ||
        apiKey.startsWith("AIza") ||
        apiKey.startsWith("sk-or-v1-") ||
        apiKey.startsWith("nvapi-")
      )
        break;
    }
  }
  if (lastError instanceof AiKeyError) throw lastError;
  throw new AiKeyError(
    "That key could not be validated. Add the provider's HTTPS endpoint under Advanced settings if it is a custom API.",
    400,
  );
}

export async function chatWithUserKey(
  key: StoredKey,
  system: string,
  prompt: string,
  signal?: AbortSignal,
): Promise<string> {
  let response: Response;
  try {
    response = await providerRequest(key, system, prompt, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new AiKeyError("Could not reach your AI provider. Please try again.", 502);
  }
  if (!response.ok)
    throw new AiKeyError(
      friendly(response.status, await providerErrorMessage(response)),
      response.status,
    );
  const data = (await response.json()) as Record<string, unknown>;
  if (key.provider === "anthropic") {
    const content = data["content"] as { text?: string }[] | undefined;
    return (
      content
        ?.map((part) => part.text ?? "")
        .join("")
        .trim() || "No answer returned."
    );
  }
  if (key.provider === "gemini") {
    const candidates = data["candidates"] as
      { content?: { parts?: { text?: string }[] } }[] | undefined;
    return (
      candidates?.[0]?.content?.parts
        ?.map((part) => part.text ?? "")
        .join("")
        .trim() || "No answer returned."
    );
  }
  return textFromCompatibleResponse(data) || "No answer returned.";
}
