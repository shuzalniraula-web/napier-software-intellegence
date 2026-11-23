export type AskResult =
  | { ok: true; answer: string; provider: string; platformFallback: boolean }
  | { ok: false; error: string; needsKey: boolean };

/** Calls Nykst AI using the signed-in user's own provider key (BYOK). */
export async function askNykstAi(
  prompt: string,
  context?: string,
  options?: { mode?: "navigator" | "code"; signal?: AbortSignal },
): Promise<AskResult> {
  try {
    const res = await fetch("/api/ai/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt, context: context ?? "", mode: options?.mode ?? "navigator" }),
      ...(options?.signal ? { signal: options.signal } : {}),
    });
    const data = (await res.json()) as {
      answer?: string;
      provider?: string;
      error?: string;
      needsKey?: boolean;
      platformFallback?: boolean;
    };
    if (!res.ok || !data.answer) {
      return {
        ok: false,
        error: data.error ?? "Nykst AI is unavailable right now.",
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
    return { ok: false, error: "Network error while contacting Nykst AI.", needsKey: false };
  }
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

export type KeyStatus = { configured: boolean; provider: string | null; last4: string | null };

export async function fetchKeyStatus(): Promise<KeyStatus> {
  try {
    const res = await fetch("/api/ai/key");
    if (!res.ok) return { configured: false, provider: null, last4: null };
    return (await res.json()) as KeyStatus;
  } catch {
    return { configured: false, provider: null, last4: null };
  }
}

/** Opens the API Settings dialog from anywhere in the app. */
export function openApiSettings() {
  if (typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent("nykst:open-api-settings"));
}
