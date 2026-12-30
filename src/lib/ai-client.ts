import {
  buildChatRequest,
  buildListRequest,
  getProvider,
  parseChatResponse,
  parseModelList,
  type ProviderProtocol,
} from "@/lib/providers";
import { systemForMode } from "@/lib/ai-prompts";

export type AskResult =
  | { ok: true; answer: string; provider: string; platformFallback: boolean }
  | { ok: false; error: string; needsKey: boolean };

export type KeyStatus = {
  configured: boolean;
  provider: string | null;
  last4: string | null;
  /** Present once the catalog-backed status endpoint is reached. */
  label?: string | null;
  baseUrl?: string | null;
  model?: string | null;
  local?: boolean;
  protocol?: ProviderProtocol | null;
};

// Must match the names ApiSettings dispatches/listens for ("Napier:…") —
// a previous "nykst:" prefix here meant key-status invalidation and the
// settings-dialog opener silently never fired.
const STATUS_EVENT = "Napier:api-key-updated";
const localKeyStore = (id: string) => `nykst.local.key.${id}`;

/**
 * Keys for local runtimes are kept in this browser only. A key typed for
 * Ollama or a self-hosted gateway has no reason to travel to our servers, and
 * the browser is the process that talks to it anyway.
 */
export function readLocalKey(providerId: string): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(localKeyStore(providerId)) ?? "";
  } catch {
    return "";
  }
}

export function writeLocalKey(providerId: string, key: string) {
  if (typeof window === "undefined") return;
  try {
    if (key) window.localStorage.setItem(localKeyStore(providerId), key);
    else window.localStorage.removeItem(localKeyStore(providerId));
  } catch {
    // Storage can be blocked by the browser; the runtime still works keyless.
  }
}

export function clearLocalKey(providerId: string) {
  writeLocalKey(providerId, "");
}

let cachedStatus: KeyStatus | null = null;
let statusInflight: Promise<KeyStatus> | null = null;

export async function fetchKeyStatus(options?: { force?: boolean }): Promise<KeyStatus> {
  if (options?.force) cachedStatus = null;
  if (cachedStatus) return cachedStatus;
  if (!statusInflight) {
    statusInflight = (async () => {
      try {
        const res = await fetch("/api/ai/key");
        if (!res.ok) return { configured: false, provider: null, last4: null };
        return (await res.json()) as KeyStatus;
      } catch {
        return { configured: false, provider: null, last4: null };
      } finally {
        statusInflight = null;
      }
    })();
  }
  const status = await statusInflight;
  cachedStatus = status;
  return status;
}

export function invalidateKeyStatus() {
  cachedStatus = null;
}

if (typeof window !== "undefined") {
  window.addEventListener(STATUS_EVENT, () => invalidateKeyStatus());
}

/**
 * Calls a runtime on the user's own machine straight from the page.
 *
 * A Cloudflare Worker cannot dial loopback or a LAN address, so local
 * providers are the one case where the browser has to make the request itself.
 */
async function localChat(
  status: KeyStatus,
  prompt: string,
  context: string,
  mode: "navigator" | "code",
  signal?: AbortSignal,
): Promise<AskResult> {
  const definition = status.provider ? getProvider(status.provider) : null;
  if (!definition)
    return { ok: false, error: "Choose an AI provider in API settings first.", needsKey: true };

  const baseUrl = status.baseUrl || definition.baseUrl;
  const model = status.model || definition.defaultModel;
  const request = buildChatRequest({
    baseUrl,
    protocol: definition.protocol,
    model,
    system: systemForMode(mode),
    prompt: context ? `Graph context:\n${context}\n\nQuestion: ${prompt}` : prompt,
    apiKey: readLocalKey(definition.id),
  });

  let response: Response;
  try {
    response = await fetch(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
      ...(signal ? { signal } : {}),
    });
  } catch {
    if (signal?.aborted) return { ok: false, error: "The request was stopped.", needsKey: false };
    return {
      ok: false,
      error: `${definition.label} is not reachable. Check that it is running, then retry.`,
      needsKey: false,
    };
  }

  if (!response.ok) {
    const detail = await response
      .json()
      .catch(() => null)
      .then((data) => {
        const record = data as { error?: unknown; message?: unknown } | null;
        const error = record?.error;
        if (typeof error === "string") return error;
        if (error && typeof error === "object" && "message" in error)
          return String((error as { message?: unknown }).message ?? "");
        return typeof record?.message === "string" ? record.message : "";
      });
    return {
      ok: false,
      error:
        detail ||
        `${definition.label} refused the request (HTTP ${response.status}). Check the model name and try again.`,
      needsKey: response.status === 401 || response.status === 403,
    };
  }

  const answer = parseChatResponse(definition.protocol, await response.json());
  if (!answer)
    return { ok: false, error: `${definition.label} returned an empty response.`, needsKey: false };
  return { ok: true, answer, provider: definition.label, platformFallback: false };
}

/** Calls Napier AI using the signed-in user's own provider key (BYOK). */
export async function askNapierAi(
  prompt: string,
  context?: string,
  options?: { mode?: "navigator" | "code"; signal?: AbortSignal },
): Promise<AskResult> {
  const mode = options?.mode ?? "navigator";
  try {
    const status = await fetchKeyStatus();
    if (status.local) {
      if (!status.configured)
        return {
          ok: false,
          error: "Connect your local runtime in API settings first.",
          needsKey: true,
        };
      return localChat(status, prompt, context ?? "", mode, options?.signal);
    }

    const res = await fetch("/api/ai/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt, context: context ?? "", mode }),
      ...(options?.signal ? { signal: options.signal } : {}),
    });
    const data = (await res.json()) as {
      answer?: string;
      provider?: string;
      error?: string;
      needsKey?: boolean;
      platformFallback?: boolean;
      local?: boolean;
    };
    if (data.local) return localChat(status, prompt, context ?? "", mode, options?.signal);
    if (!res.ok || !data.answer) {
      return {
        ok: false,
        error: data.error ?? "Napier AI is unavailable right now.",
        needsKey: Boolean(data.needsKey) || res.status === 428,
      };
    }
    return {
      ok: true,
      answer: data.answer,
      provider: data.provider ?? "",
      platformFallback: Boolean(data.platformFallback),
    };
  } catch {
    return { ok: false, error: "Network error while contacting Napier AI.", needsKey: false };
  }
}

/** Legacy alias kept for imports written before the Napier rename. */
export const askNykstAi = askNapierAi;

/** Discovers the models an endpoint actually serves, from the browser. */
export async function localListModels(
  providerId: string,
  baseUrl: string,
  apiKey?: string,
): Promise<string[]> {
  const definition = getProvider(providerId);
  if (!definition) throw new Error("Unknown provider.");
  const listed = buildListRequest({
    baseUrl: baseUrl || definition.baseUrl,
    protocol: definition.protocol,
    apiKey: apiKey ?? readLocalKey(providerId),
  });
  let response: Response;
  try {
    response = await fetch(listed.url, { headers: listed.headers });
  } catch {
    throw new Error(`${definition.label} is not reachable. Check that it is running.`);
  }
  if (!response.ok)
    throw new Error(`${definition.label} could not list models (HTTP ${response.status}).`);
  return parseModelList(definition.protocol, await response.json());
}

/** Verifies a local endpoint with one tiny real completion. */
export async function localTestProvider(
  providerId: string,
  baseUrl: string,
  apiKey?: string,
  model?: string,
): Promise<void> {
  const definition = getProvider(providerId);
  if (!definition) throw new Error("Unknown provider.");
  const request = buildChatRequest({
    baseUrl: baseUrl || definition.baseUrl,
    protocol: definition.protocol,
    model: model || definition.defaultModel,
    system: "Reply with the single word: ok",
    prompt: "ping",
    apiKey: apiKey ?? readLocalKey(providerId),
  });
  let response: Response;
  try {
    response = await fetch(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
    });
  } catch {
    throw new Error(`${definition.label} is not reachable. Check that it is running.`);
  }
  if (!response.ok)
    throw new Error(`${definition.label} refused the connection (HTTP ${response.status}).`);
}

export type CoworkStreamEvent = {
  type: string;
  id?: unknown;
  files?: unknown;
  unavailable?: unknown;
  answer?: unknown;
  error?: unknown;
  ok?: unknown;
  provider?: unknown;
  skipped?: unknown;
  [key: string]: unknown;
};

export class CoworkRequestError extends Error {
  needsKey: boolean;

  constructor(message: string, needsKey = false) {
    super(message);
    this.name = "CoworkRequestError";
    this.needsKey = needsKey;
  }
}

/** Streams bounded, server-side BYOK agent runs and their cross-agent synthesis. */
export async function runCoworkRequest(
  payload: Record<string, unknown>,
  onEvent: (event: CoworkStreamEvent) => void,
  signal: AbortSignal,
  endpoint = "/api/ai/cowork",
) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify(payload),
    signal,
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
      needsKey?: boolean;
    };
    throw new CoworkRequestError(data.error ?? "Co Work could not start.", Boolean(data.needsKey));
  }
  if (!response.body)
    throw new CoworkRequestError("The browser could not read the Co Work result stream.");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const deliver = (block: string) => {
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data) return;
    try {
      const event = JSON.parse(data) as CoworkStreamEvent;
      if (typeof event.type === "string") onEvent(event);
    } catch {
      // Ignore malformed/heartbeat frames; the next valid event still completes the run.
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      buffer = buffer.replace(/\r\n/g, "\n");
      let boundary = buffer.indexOf("\n\n");
      while (boundary >= 0) {
        deliver(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf("\n\n");
      }
      if (done) break;
    }
    if (buffer.trim()) deliver(buffer);
  } finally {
    reader.releaseLock();
  }
}

/** Opens the API Settings dialog from anywhere in the app. */
export function openApiSettings() {
  if (typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent("Napier:open-api-settings"));
}
