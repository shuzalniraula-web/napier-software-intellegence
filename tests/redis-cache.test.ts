import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  cacheGet,
  cacheGetOrSet,
  cacheSet,
  redisEnabled,
  redisStatus,
  resetRedisError,
} from "../src/lib/redis.server";

/**
 * Contract: Redis is a real cache when configured, a clean miss when not.
 * A cache failure must never break the underlying PostgreSQL result.
 */
describe("Redis cache adapter", () => {
  const originalFetch = globalThis.fetch;
  const url = process.env["UPSTASH_REDIS_REST_URL"];
  const token = process.env["UPSTASH_REDIS_REST_TOKEN"];

  const enable = () => {
    process.env["UPSTASH_REDIS_REST_URL"] = "https://example.upstash.io";
    process.env["UPSTASH_REDIS_REST_TOKEN"] = "test-token";
  };

  beforeEach(() => {
    delete process.env["UPSTASH_REDIS_REST_URL"];
    delete process.env["UPSTASH_REDIS_REST_TOKEN"];
    resetRedisError();
    globalThis.fetch = originalFetch;
  });

  afterEach(() => {
    if (url === undefined) delete process.env["UPSTASH_REDIS_REST_URL"];
    else process.env["UPSTASH_REDIS_REST_URL"] = url;
    if (token === undefined) delete process.env["UPSTASH_REDIS_REST_TOKEN"];
    else process.env["UPSTASH_REDIS_REST_TOKEN"] = token;
    globalThis.fetch = originalFetch;
    resetRedisError();
  });

  test("unconfigured Redis is reported honestly and is a clean miss", async () => {
    expect(redisEnabled()).toBe(false);
    expect(redisStatus().backend).toBe("none");
    expect(await cacheGet("x")).toBeNull();
    expect(await cacheSet("x", 1)).toBe(false);

    let loaded = false;
    const result = await cacheGetOrSet("x", 60, async () => {
      loaded = true;
      return { value: 7 };
    });
    expect(loaded).toBe(true);
    expect(result).toEqual({ value: { value: 7 }, source: "none" });
  });

  test("configured Redis reads a cached value with bearer auth", async () => {
    enable();
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(String(input));
      expect((init?.headers as Record<string, string>)?.Authorization).toBe("Bearer test-token");
      return new Response(JSON.stringify({ result: JSON.stringify({ reviews: 3 }) }), {
        status: 200,
      });
    }) as typeof fetch;

    expect(redisEnabled()).toBe(true);
    expect(await cacheGet<{ reviews: number }>("company:metrics:42")).toEqual({ reviews: 3 });
    expect(calls[0]).toContain("/get/company%3Ametrics%3A42");
    expect(redisStatus().lastError).toBeNull();
  });

  test("a cache miss runs the loader and writes a TTL-keyed value", async () => {
    enable();
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      const result = calls.length === 1 ? null : "OK";
      return new Response(JSON.stringify({ result }), { status: 200 });
    }) as typeof fetch;

    const result = await cacheGetOrSet("metrics", 60, async () => ({ reviews: 9 }));
    expect(result).toEqual({ value: { reviews: 9 }, source: "redis" });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain("/set/metrics/");
    expect(calls[1]).toContain("/EX/60");
  });

  test("a Redis failure is recorded but never thrown to the caller", async () => {
    enable();
    globalThis.fetch = (async () => new Response("down", { status: 503 })) as typeof fetch;

    expect(await cacheGet("metrics")).toBeNull();
    expect(await cacheSet("metrics", 1)).toBe(false);
    expect(redisStatus().lastError).toContain("503");
    expect(
      await cacheGetOrSet("metrics", 60, async () => ({ reviews: 1 })),
    ).toEqual({ value: { reviews: 1 }, source: "redis" });
  });
});
