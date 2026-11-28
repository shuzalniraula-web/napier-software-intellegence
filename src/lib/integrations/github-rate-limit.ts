/**
 * Rate-limit handling shared by the repository mapping request group.
 *
 * GitHub returns two different limits:
 * - primary: 403/429 with `x-ratelimit-remaining: 0` and a reset timestamp;
 *   retrying before that timestamp can never succeed, so we fail with a clear
 *   message instead of burning more requests.
 * - secondary: 403/429 with an abuse-detection message (or 429 retry-after);
 *   short waits are effective, so we retry a bounded number of times.
 *
 * Nothing here changes request URLs, response data, filtering or payload shapes.
 */

const SECONDARY_LIMIT = /secondary rate limit|abuse detection|too many requests/i;

export type GithubLimitInfo = {
  status: number;
  message: string;
  primary: boolean;
  retryAfterMs: number | null;
  resetAt: string | null;
};

export class GithubRateLimitError extends Error {
  readonly status: number;
  readonly primary: boolean;
  readonly retryAfterMs: number | null;
  readonly resetAt: string | null;

  constructor(info: GithubLimitInfo) {
    super(githubRateLimitMessage(info));
    this.name = "GithubRateLimitError";
    this.status = info.status;
    this.primary = info.primary;
    this.retryAfterMs = info.retryAfterMs;
    this.resetAt = info.resetAt;
  }
}

/** Returns limit details only when a 403/429 is genuinely a rate limit. */
export function githubRateLimitInfo(response: Response, message: string): GithubLimitInfo | null {
  if (response.status !== 403 && response.status !== 429) return null;
  const remaining = response.headers.get("x-ratelimit-remaining");
  const resetSeconds = Number(response.headers.get("x-ratelimit-reset"));
  const retrySeconds = Number(response.headers.get("retry-after"));
  const secondary = SECONDARY_LIMIT.test(message);
  if (response.status !== 429 && remaining !== "0" && !secondary) return null;

  const now = Date.now();
  const resetMs = Number.isFinite(resetSeconds) && resetSeconds > 0 ? resetSeconds * 1000 : null;
  const explicitRetryMs = Number.isFinite(retrySeconds) && retrySeconds > 0 ? retrySeconds * 1000 : null;
  const retryAfterMs = explicitRetryMs ?? (resetMs === null ? null : Math.max(0, resetMs - now));
  return {
    status: response.status,
    message,
    primary: !secondary && remaining === "0",
    retryAfterMs,
    resetAt: resetMs === null ? null : new Date(resetMs).toISOString(),
  };
}

/** Human-readable, actionable copy shown by the existing error surface. */
export function githubRateLimitMessage(info: GithubLimitInfo): string {
  if (info.primary) {
    return `GitHub's hourly API limit is reached${info.resetAt ? ` and resets at ${info.resetAt}` : ""}. Wait until it resets, then connect the repository again. No mapped data was lost.`;
  }
  if (info.retryAfterMs !== null && info.retryAfterMs <= 120_000) {
    return `GitHub is temporarily rate limiting requests. Retry in ${Math.ceil(info.retryAfterMs / 1000)} second(s), or wait a minute and connect again.`;
  }
  return "GitHub is temporarily rate limiting requests. Wait a minute and connect the repository again.";
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

export type GithubRetryOptions = {
  /** total attempts, including the original request */
  attempts?: number;
  /** never wait longer than this for a single retry */
  maxWaitMs?: number;
  /** fallback wait when GitHub supplies no retry hint */
  fallbackWaitMs?: number;
};

/**
 * Retries only retryable GitHub limits, leaving every successful response and
 * every non-limit error untouched.
 */
export async function withGithubRateLimitRetry(
  request: () => Promise<Response>,
  options: GithubRetryOptions = {},
): Promise<Response> {
  const attempts = Math.max(1, options.attempts ?? 3);
  const maxWaitMs = options.maxWaitMs ?? 5_000;
  const fallbackWaitMs = options.fallbackWaitMs ?? 1_000;
  let lastInfo: GithubLimitInfo | null = null;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const response = await request();
    if (response.status !== 403 && response.status !== 429) return response;

    // Clone first so the caller still receives the original body for non-limit 403s.
    let message = "";
    try {
      const data = (await response.clone().json()) as { message?: string };
      message = typeof data.message === "string" ? data.message : "";
    } catch {
      message = "";
    }
    const info = githubRateLimitInfo(response, message);
    if (!info) return response;

    lastInfo = info;
    const canRetry =
      !info.primary &&
      attempt < attempts - 1 &&
      (info.retryAfterMs === null || info.retryAfterMs <= maxWaitMs);
    if (!canRetry) throw new GithubRateLimitError(info);
    await sleep(Math.max(0, Math.min(maxWaitMs, info.retryAfterMs ?? fallbackWaitMs)));
  }

  throw new GithubRateLimitError(
    lastInfo ?? {
      status: 429,
      message: "",
      primary: false,
      retryAfterMs: null,
      resetAt: null,
    },
  );
}
