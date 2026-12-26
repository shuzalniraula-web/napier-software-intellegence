/**
 * Sandbox agent host (napier-worker/server) helpers.
 *
 * The sandbox is optional infrastructure: it runs coding agents in git
 * worktrees and native CLI workspaces. It is configured with
 * NAPIER_SANDBOX_URL / NAPIER_SANDBOX_KEY secrets and may be stopped,
 * redeploying, or misconfigured (dead DNS / Cloudflare 530 error 1016).
 *
 * These helpers keep routes honest: never call response.json() before
 * reading text, never leak the sandbox key, and always return a
 * structured error with a stage the UI can act on.
 */

export type SandboxStage =
  | "not_configured"
  | "dns_or_proxy"
  | "auth"
  | "cli_missing"
  | "upstream_error"
  | "network"
  | "unknown";

export type SandboxConfig = { url: string; key: string };

export function sandboxConfig(): SandboxConfig | null {
  const url = normalizeSandboxUrl(process.env["NAPIER_SANDBOX_URL"] ?? "");
  const key = (process.env["NAPIER_SANDBOX_KEY"] ?? "").trim();
  return url && key ? { url, key } : null;
}

export function normalizeSandboxUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  // Reject obvious non-URL values; keep http(s) only.
  if (!/^https?:\/\//i.test(trimmed)) return "";
  return trimmed;
}

/** Hostname only, safe to return to clients/logs (never includes key). */
export function sandboxHost(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).host;
  } catch {
    return undefined;
  }
}

export function isSandboxNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error instanceof TypeError) return true; // undici: "fetch failed"
  return /fetch failed|network|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|handshake|SSL|socket|dns/i.test(
    error.message,
  );
}

/** Detect Cloudflare origin errors (530/1016 DNS, 52x) from a non-JSON body. */
export function classifyUpstreamFailure(status: number, bodyText: string): {
  stage: SandboxStage;
  errorCode?: string;
  message: string;
} {
  const text = bodyText.trim().replace(/\s+/g, " ").slice(0, 400);
  const lower = text.toLowerCase();
  const codeMatch = text.match(/error code:\s*(\d{3,5})/i);
  const errorCode = codeMatch?.[1];

  // Cloudflare 1016 = Origin DNS error (host doesn't resolve). 530 is the
  // HTTP status Cloudflare uses for that class of failure.
  if (status === 530 || errorCode === "1016" || lower.includes("origin dns error")) {
    return {
      stage: "dns_or_proxy",
      ...(errorCode ? { errorCode } : { errorCode: "1016" }),
      message:
        "The sandbox host name can't be found (Cloudflare error 1016). The sandbox URL is missing or points to a dead host. Set NAPIER_SANDBOX_URL to a reachable sandbox/bridge URL, then retry.",
    };
  }
  if (status === 522 || status === 523 || status === 524 || status === 502 || status === 503 || status === 504) {
    if (lower.includes("cloudflare") || lower.includes("error code")) {
      return {
        stage: "dns_or_proxy",
        ...(errorCode ? { errorCode } : {}),
        message:
          `The sandbox host is not reachable (HTTP ${status}${errorCode ? `, error ${errorCode}` : ""}). Check that the sandbox server is running and NAPIER_SANDBOX_URL points to it.`,
      };
    }
  }
  if (status === 401 || status === 403) {
    return {
      stage: "auth",
      ...(errorCode ? { errorCode } : {}),
      message:
        "The sandbox rejected the request (auth failed). Check that NAPIER_SANDBOX_KEY matches the sandbox server's SANDBOX_SHARED_SECRET.",
    };
  }
  if (lower.includes("not found") && lower.includes("cursor-agent")) {
    return { stage: "cli_missing", message: "The cursor-agent CLI is not installed on the sandbox host." };
  }
  if (lower.includes("command not found") || lower.includes("not installed")) {
    return { stage: "cli_missing", ...(errorCode ? { errorCode } : {}), message: text || "A required CLI is not installed on the sandbox host." };
  }
  if (/could not start .* cli|install .* in the image|cursor\.com\/install|binary not found/.test(lower)) {
    return {
      stage: "cli_missing",
      ...(errorCode ? { errorCode } : {}),
      message:
        "The requested agent CLI is not installed on the sandbox host, so this agent cannot start yet. This is a sandbox-host setup issue (not your login) — reconnect the sandbox and retry.",
    };
  }
  return {
    stage: "upstream_error",
    ...(errorCode ? { errorCode } : {}),
    message: text
      ? `Sandbox returned HTTP ${status} without a JSON body. Upstream said: ${text}`
      : `Sandbox returned HTTP ${status} without a JSON body.`,
  };
}

export type UpstreamRead =
  | { ok: true; status: number; data: unknown }
  | { ok: false; status: number; error: Record<string, unknown> };

/**
 * Read an upstream sandbox/bridge response safely. NEVER calls .json()
 * directly; reads text first. Returns a structured error when the body is
 * not JSON or the status is not ok.
 */
export async function readSandboxJson(
  response: Response,
  opts?: { source?: string; targetUrl?: string },
): Promise<UpstreamRead> {
  const contentType = response.headers.get("content-type") ?? "";
  const text = await response.text();
  const targetHost = sandboxHost(opts?.targetUrl);
  let parsed: unknown = null;
  let isJson = false;
  try {
    parsed = JSON.parse(text);
    isJson = true;
  } catch {
    parsed = null;
  }

  if (response.ok && isJson) {
    return { ok: true, status: response.status, data: parsed };
  }

  if (!isJson) {
    const classified = classifyUpstreamFailure(response.status, text);
    return {
      ok: false,
      status: response.status,
      error: {
        ok: false,
        error: classified.message,
        stage: classified.stage,
        status: response.status,
        ...(classified.errorCode ? { errorCode: classified.errorCode } : {}),
        ...(targetHost ? { targetHost } : {}),
        ...(opts?.source ? { source: opts.source } : {}),
        contentType: contentType || "(none)",
        bodyTail: text.slice(-2000),
      },
    };
  }

  // JSON but not ok: pass through, but attach stage/host hints.
  const obj = (parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : { value: parsed }) as Record<string, unknown>;
  const message =
    typeof obj["error"] === "string"
      ? obj["error"]
      : typeof obj["message"] === "string"
        ? obj["message"]
        : `Sandbox request failed (HTTP ${response.status}).`;
  // Bridge JSON errors often carry raw host-admin install instructions
  // ("install @anthropic-ai/claude-code in the image", "curl https://
  // cursor.com/install | bash"). End users cannot act on those — they
  // describe the SANDBOX HOST's setup, not the user's login. Classify
  // them as cli_missing with a friendly message and keep the upstream
  // text in a separate field for diagnosis.
  const cliMissing =
    /not installed|command not found|cli_missing|could not start .* cli|install .* in the image|cursor\.com\/install|was not found at|binary not found/i.test(
      message,
    );
  const stage: SandboxStage =
    response.status === 401 || response.status === 403
      ? "auth"
      : cliMissing
        ? "cli_missing"
        : "upstream_error";
  return {
    ok: false,
    status: response.status,
    error: {
      ...obj,
      ok: false,
      error: cliMissing
        ? "The requested agent CLI is not installed on the sandbox host, so this agent cannot start yet. This is a sandbox-host setup issue (not your login) — reconnect the sandbox and retry."
        : message,
      ...(cliMissing ? { upstreamError: message } : {}),
      stage: cliMissing ? "cli_missing" : (obj["stage"] as string) || stage,
      status: response.status,
      ...(targetHost ? { targetHost } : {}),
      ...(opts?.source ? { source: opts.source } : {}),
    },
  };
}

export function sandboxNotConfiguredPayload(source?: string) {
  return {
    ok: false,
    error:
      "The agent sandbox is not configured on this deployment (missing NAPIER_SANDBOX_URL or NAPIER_SANDBOX_KEY). Set both secrets to a reachable sandbox/bridge server, then retry.",
    code: "sandbox_not_configured",
    stage: "not_configured" as const,
    configured: false,
    ...(source ? { source } : {}),
  };
}

/** Structured 502 for a network-unreachable host (never leaks secrets). */
export function sandboxUnreachablePayload(url?: string, source?: string) {
  const targetHost = sandboxHost(url);
  return {
    ok: false,
    error:
      "The agent host isn't responding, so the agent can't start right now. It may be stopped, redeploying, or the URL is wrong. Check NAPIER_SANDBOX_URL and that the sandbox server is running, then retry.",
    code: "sandbox_unreachable",
    stage: "network" as const,
    status: 502,
    ...(targetHost ? { targetHost } : {}),
    ...(source ? { source } : {}),
  };
}

/** Back-compat Response form used by existing routes. */
export function sandboxUnreachable(url?: string, source?: string) {
  return Response.json(sandboxUnreachablePayload(url, source), { status: 502 });
}

export async function sandboxFetchJson(
  targetUrl: string,
  init: RequestInit & { timeoutMs?: number },
  source?: string,
): Promise<UpstreamRead> {
  const { timeoutMs, ...rest } = init;
  try {
    const signal = rest.signal ?? (timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined);
    const response = await fetch(targetUrl, {
      ...rest,
      ...(signal ? { signal } : {}),
    });
    return await readSandboxJson(response, { ...(source ? { source } : {}), targetUrl });
  } catch (error) {
    if (isSandboxNetworkError(error)) {
      return { ok: false, status: 502, error: sandboxUnreachablePayload(targetUrl, source) };
    }
    const message = error instanceof Error ? error.message : "Sandbox request failed.";
    return {
      ok: false,
      status: 502,
      error: {
        ok: false,
        error: message,
        stage: "network" as const,
        status: 502,
        ...(sandboxHost(targetUrl) ? { targetHost: sandboxHost(targetUrl) } : {}),
        ...(source ? { source } : {}),
      },
    };
  }
}
