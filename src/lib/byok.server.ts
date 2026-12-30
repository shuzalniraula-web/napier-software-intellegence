import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { githubToken, githubUser } from "@/lib/integrations/github";
import {
  PROVIDER_CATALOG,
  buildChatRequest,
  buildListRequest,
  getProvider,
  parseChatResponse,
  parseChatUsage,
  parseModelList,
  resolveProviderId,
  type ProviderDefinition,
  type ProviderProtocol,
} from "@/lib/providers";

/** Any catalog id, plus the legacy ids written before the catalog existed. */
export type AiProvider = string;

export const AI_PROVIDERS: ProviderDefinition[] = PROVIDER_CATALOG;

export function isAiProvider(value: unknown): value is string {
  return typeof value === "string" && resolveProviderId(value) !== null;
}

export function definitionFor(provider: AiProvider): ProviderDefinition {
  const id = resolveProviderId(provider);
  const definition = id ? getProvider(id) : null;
  if (!definition) throw new AiKeyError("Choose a supported AI provider.", 400);
  return definition;
}

function encryptionKey(): Buffer {
  const raw = (process.env["NAPIER_BYOK_SECRET"] ?? process.env["NYKST_BYOK_SECRET"]);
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
  provider: string;
  protocol: ProviderProtocol;
  /** True when the browser, not the Worker, has to reach this endpoint. */
  local: boolean;
  last4: string;
  apiKey: string;
  apiBaseUrl: string | null;
  model: string;
};

export function platformGeminiKey(): StoredKey | null {
  const apiKey = process.env["GEMINI_API_KEY"]?.trim();
  if (!apiKey) return null;
  return {
    provider: "google-gemini",
    protocol: "gemini",
    local: false,
    last4: apiKey.slice(-4),
    apiKey,
    apiBaseUrl: "https://generativelanguage.googleapis.com",
    model: "gemini-3.5-flash-lite",
  };
}

const PRIVATE_HOST = /^(?:localhost|.*\.localhost|.*\.local|.*\.internal|.*\.test|.*\.example)$/i;

function isPrivateHost(hostname: string): boolean {
  if (PRIVATE_HOST.test(hostname)) return true;
  // IPv4 literals in the loopback, link-local and private ranges.
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) {
    const [a, b] = hostname.split(".").map(Number);
    return (
      a === 127 ||
      a === 10 ||
      a === 0 ||
      (a === 172 && b! >= 16 && b! <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  // IPv6 literals and anything with a port are refused for hosted providers.
  return hostname.includes(":");
}

/**
 * Validates a provider endpoint.
 *
 * Hosted providers are called by the Worker, which can only reach the public
 * internet over TLS, so anything private is refused outright. Local runtimes are
 * called from the user's own browser, so loopback and LAN addresses are exactly
 * what we want there — and they are never fetched server-side.
 */
export function resolveBaseUrl(provider: AiProvider, value: unknown): string {
  const definition = definitionFor(provider);
  const raw = typeof value === "string" ? value.trim().replace(/\/+$/, "") : "";
  const candidate = raw || definition.baseUrl;
  if (!candidate) throw new AiKeyError("Enter a provider endpoint.", 400);

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new AiKeyError("Enter a valid provider endpoint.", 400);
  }
  if (url.username || url.password || url.search || url.hash)
    throw new AiKeyError(
      "The endpoint must not contain credentials, a query string, or a fragment.",
      400,
    );

  if (definition.local) {
    if (url.protocol !== "https:" && url.protocol !== "http:")
      throw new AiKeyError("Local endpoints must start with http:// or https://.", 400);
    return url.toString().replace(/\/+$/, "");
  }

  if (url.protocol !== "https:")
    throw new AiKeyError("Hosted providers must use an https:// endpoint.", 400);
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostname || isPrivateHost(hostname) || (url.port && url.port !== "443"))
    throw new AiKeyError("Enter a valid public HTTPS provider endpoint.", 400);
  return url.toString().replace(/\/+$/, "");
}

function safeModel(provider: AiProvider, value: unknown): string {
  const definition = definitionFor(provider);
  const model = typeof value === "string" ? value.trim() : "";
  if (model.length > 200 || /[\r\n]/.test(model))
    throw new AiKeyError("Enter a valid model name.", 400);
  return model || definition.defaultModel;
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
  const definition = definitionFor(data.ai_provider);
  try {
    return {
      provider: definition.id,
      protocol: definition.protocol,
      local: definition.local,
      last4: data.key_last4,
      apiKey: decryptKey(data.key_ciphertext),
      apiBaseUrl: data.api_base_url ?? (definition.baseUrl || null),
      model: safeModel(definition.id, data.model_name),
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
  const definition = definitionFor(provider);
  const baseUrl = resolveBaseUrl(definition.id, apiBaseUrl);
  const modelName = safeModel(definition.id, model);
  const key = apiKey.trim();
  const { error } = await supabaseAdmin.from("user_ai_keys").upsert(
    {
      provider_user_id: userId,
      auth_provider: "github",
      ai_provider: definition.id,
      // Local runtimes need no key; the column is NOT NULL, so store a sealed
      // empty value rather than a placeholder that could be mistaken for one.
      key_ciphertext: encryptKey(key),
      key_last4: key ? key.slice(-4) : "local",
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
    return "Your API key was rejected by the provider. Update it in API settings.";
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
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof data.error === "string") return data.error;
    return data.error?.message || data.message;
  } catch {
    return undefined;
  }
}

/** Extra routing headers some aggregators expect. */
function routingHeaders(baseUrl: string, protocol: ProviderProtocol): Record<string, string> {
  if (protocol === "openai" && baseUrl.includes("openrouter.ai"))
    return {
      "HTTP-Referer": "https://napier-software-intelligence.shuzalniraula.workers.dev",
      "X-OpenRouter-Title": "Napier",
    };
  return {};
}

async function sendChat(
  key: StoredKey,
  system: string,
  prompt: string,
  signal?: AbortSignal,
): Promise<Response> {
  const baseUrl = key.apiBaseUrl || definitionFor(key.provider).baseUrl;
  const request = buildChatRequest({
    baseUrl,
    protocol: key.protocol,
    model: key.model,
    system,
    prompt,
    apiKey: key.apiKey,
  });
  return fetch(request.url, {
    method: "POST",
    redirect: "error",
    headers: { ...request.headers, ...routingHeaders(baseUrl, key.protocol) },
    ...(signal ? { signal } : {}),
    body: JSON.stringify(request.body),
  });
}

export async function testProviderKey(
  provider: AiProvider,
  apiKey: string,
  apiBaseUrl?: unknown,
  model?: unknown,
): Promise<void> {
  const definition = definitionFor(provider);
  if (definition.local)
    throw new AiKeyError(
      "Local endpoints are tested from your browser, not from Napier's servers.",
      400,
    );

  const baseUrl = resolveBaseUrl(definition.id, apiBaseUrl);
  const modelName = safeModel(definition.id, model);
  const listed = buildListRequest({ baseUrl, protocol: definition.protocol, apiKey });

  let response: Response;
  try {
    response = await fetch(listed.url, {
      redirect: "error",
      headers: { ...listed.headers, ...routingHeaders(baseUrl, definition.protocol) },
    });
  } catch {
    throw new AiKeyError("Could not reach the provider. Check the endpoint and try again.", 502);
  }

  // Not every provider exposes a model list; fall back to a minimal real call
  // so an otherwise valid key is not reported as broken.
  if (response.status === 404 || response.status === 405) {
    const probe = await sendChat(
      {
        provider: definition.id,
        protocol: definition.protocol,
        local: false,
        last4: apiKey.slice(-4),
        apiKey,
        apiBaseUrl: baseUrl,
        model: modelName,
      },
      "Reply with the single word: ok",
      "ping",
    );
    if (!probe.ok)
      throw new AiKeyError(friendly(probe.status, await providerErrorMessage(probe)), probe.status);
    return;
  }

  if (!response.ok)
    throw new AiKeyError(
      friendly(response.status, await providerErrorMessage(response)),
      response.status,
    );
}

/** Lists the models an endpoint serves, used by the settings dialog. */
export async function listProviderModels(
  provider: AiProvider,
  apiKey: string,
  apiBaseUrl?: unknown,
): Promise<string[]> {
  const definition = definitionFor(provider);
  const baseUrl = resolveBaseUrl(definition.id, apiBaseUrl);
  const listed = buildListRequest({ baseUrl, protocol: definition.protocol, apiKey });
  let response: Response;
  try {
    response = await fetch(listed.url, {
      redirect: "error",
      headers: { ...listed.headers, ...routingHeaders(baseUrl, definition.protocol) },
    });
  } catch {
    throw new AiKeyError("Could not reach the provider to list its models.", 502);
  }
  if (!response.ok)
    throw new AiKeyError(
      friendly(response.status, await providerErrorMessage(response)),
      response.status,
    );
  return parseModelList(definition.protocol, await response.json());
}

export async function chatWithUserKeyDetailed(
  key: StoredKey,
  system: string,
  prompt: string,
  signal?: AbortSignal,
): Promise<{ answer: string; usage: { inputTokens: number; outputTokens: number } }> {
  // Safety net for every route: a loopback or LAN endpoint can only be
  // reached from the user's own browser, never from the Worker.
  if (key.local)
    throw new AiKeyError(
      "This provider runs on your own machine, so server-side AI runs cannot reach it. Switch to a hosted provider in API settings.",
      409,
    );

  let response: Response;
  try {
    response = await sendChat(key, system, prompt, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new AiKeyError("Could not reach your AI provider. Please try again.", 502);
  }
  if (!response.ok)
    throw new AiKeyError(
      friendly(response.status, await providerErrorMessage(response)),
      response.status,
    );
  const data = (await response.json()) as unknown;
  return {
    answer: parseChatResponse(key.protocol, data) || "No answer returned.",
    usage: parseChatUsage(key.protocol, data),
  };
}

export async function chatWithUserKey(
  key: StoredKey,
  system: string,
  prompt: string,
  signal?: AbortSignal,
): Promise<string> {
  const detailed = await chatWithUserKeyDetailed(key, system, prompt, signal);
  return detailed.answer;
}
