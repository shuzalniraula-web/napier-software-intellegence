import { describe, expect, test } from "bun:test";
import {
  GithubRateLimitError,
  githubRateLimitInfo,
  githubRateLimitMessage,
  withGithubRateLimitRetry,
} from "../src/lib/integrations/github-rate-limit";

function githubResponse(
  status: number,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const SECONDARY_BODY = {
  message: "You have exceeded a secondary rate limit. Please wait a few minutes.",
};

describe("GitHub rate-limit detection", () => {
  test("a primary limit reports the reset time and never suggests retrying now", () => {
    const resetSeconds = Math.floor(Date.now() / 1000) + 120;
    const info = githubRateLimitInfo(
      githubResponse(403, { message: "API rate limit exceeded" }, {
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(resetSeconds),
      }),
      "API rate limit exceeded",
    );
    expect(info).not.toBeNull();
    expect(info!.primary).toBe(true);
    expect(info!.resetAt).toBe(new Date(resetSeconds * 1000).toISOString());
    expect(githubRateLimitMessage(info!)).toContain("hourly API limit is reached");
    expect(githubRateLimitMessage(info!)).toContain(info!.resetAt!);
  });

  test("a secondary limit is retryable and shows a short wait", () => {
    const info = githubRateLimitInfo(
      githubResponse(403, SECONDARY_BODY, { "retry-after": "10" }),
      SECONDARY_BODY.message,
    );
    expect(info).not.toBeNull();
    expect(info!.primary).toBe(false);
    expect(githubRateLimitMessage(info!)).toContain("Retry in");
  });

  test("429 responses honour retry-after", () => {
    const info = githubRateLimitInfo(
      githubResponse(429, { message: "too many requests" }, { "retry-after": "7" }),
      "too many requests",
    );
    expect(info).not.toBeNull();
    expect(info!.retryAfterMs).toBe(7000);
    expect(githubRateLimitMessage(info!)).toContain("7 second");
  });

  test("unrelated 403s and successes are not treated as rate limits", () => {
    expect(
      githubRateLimitInfo(
        githubResponse(403, { message: "Resource not accessible by integration" }),
        "Resource not accessible by integration",
      ),
    ).toBeNull();
    expect(githubRateLimitInfo(githubResponse(200, {}), "")).toBeNull();
  });
});

describe("bounded retry", () => {
  test("retries a secondary limit and returns the successful response intact", async () => {
    let calls = 0;
    const response = await withGithubRateLimitRetry(async () => {
      calls += 1;
      return calls === 1
        ? githubResponse(403, SECONDARY_BODY, { "retry-after": "0" })
        : githubResponse(200, { ok: true });
    });
    expect(calls).toBe(2);
    expect(response.status).toBe(200);
    expect((await response.json()) as { ok: boolean }).toEqual({ ok: true });
  });

  test("a primary limit fails immediately with an actionable error", async () => {
    let calls = 0;
    const attempt = withGithubRateLimitRetry(async () => {
      calls += 1;
      return githubResponse(403, { message: "API rate limit exceeded" }, {
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 60),
      });
    });
    await expect(attempt).rejects.toBeInstanceOf(GithubRateLimitError);
    expect(calls).toBe(1);
  });

  test("non-limit 403 responses keep their body for existing error handling", async () => {
    const response = await withGithubRateLimitRetry(async () =>
      githubResponse(403, { message: "Resource not accessible by integration" }),
    );
    expect(response.status).toBe(403);
    expect((await response.json()) as { message: string }).toEqual({
      message: "Resource not accessible by integration",
    });
  });

  test("a too-long retry hint is not waited on", async () => {
    let calls = 0;
    const attempt = withGithubRateLimitRetry(async () => {
      calls += 1;
      return githubResponse(429, { message: "slow down" }, { "retry-after": "600" });
    }, { maxWaitMs: 5000 });
    await expect(attempt).rejects.toBeInstanceOf(GithubRateLimitError);
    expect(calls).toBe(1);
  });
});
