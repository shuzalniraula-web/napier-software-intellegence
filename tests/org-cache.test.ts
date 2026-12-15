import { describe, expect, test } from "bun:test";
import { clearOrgCache, fetchOrgCached } from "../src/lib/org-cache";

describe("org payload cache (one fetch per workspace per TTL)", () => {
  test("concurrent + repeat calls share one fetch", async () => {
    clearOrgCache();
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return { ok: true };
    };
    const [a, b] = await Promise.all([
      fetchOrgCached("ws-1", fetcher, 60_000),
      fetchOrgCached("ws-1", fetcher, 60_000),
    ]);
    const c = await fetchOrgCached("ws-1", fetcher, 60_000);
    expect(a).toEqual({ ok: true });
    expect(b).toEqual({ ok: true });
    expect(c).toEqual({ ok: true });
    expect(calls).toBe(1);
  });

  test("expired entries refetch; different workspaces are independent", async () => {
    clearOrgCache();
    let calls = 0;
    const fetcher = async () => ++calls;
    await fetchOrgCached("ws-ttl", fetcher, 1);
    await new Promise((r) => setTimeout(r, 5));
    await fetchOrgCached("ws-ttl", fetcher, 1);
    expect(calls).toBe(2);
    await fetchOrgCached("ws-other", fetcher, 60_000);
    expect(calls).toBe(3);
  });

  test("clearOrgCache forces the next call to refetch", async () => {
    clearOrgCache();
    let calls = 0;
    const fetcher = async () => ++calls;
    await fetchOrgCached("ws-clear", fetcher, 60_000);
    clearOrgCache("ws-clear");
    await fetchOrgCached("ws-clear", fetcher, 60_000);
    expect(calls).toBe(2);
  });

  test("null results are not cached (failures may retry immediately)", async () => {
    clearOrgCache();
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return null;
    };
    await fetchOrgCached("ws-null", fetcher, 60_000);
    await fetchOrgCached("ws-null", fetcher, 60_000);
    expect(calls).toBe(2);
  });
});
