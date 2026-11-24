import { describe, expect, test } from "bun:test";
import { buildRepositoryHistory } from "../src/lib/analysis/history.server";

describe("mapping subrequest budget", () => {
  test("history expansion uses at most 16 requests even for a large repository", async () => {
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls += 1;
      const url = String(input);
      const body = url.includes("/pulls/")
        ? [{ filename: "src/app.ts" }]
        : {
            sha: "sha",
            parents: [],
            commit: { message: "change", author: { name: "sam", date: "2026-01-01" } },
            author: { login: "sam" },
            html_url: "https://github.com/acme/shop/commit/sha",
            files: [{ filename: "src/app.ts" }],
          };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    try {
      const commits = Array.from({ length: 100 }, (_, i) => ({ sha: `sha-${i}` }));
      const pulls = Array.from({ length: 50 }, (_, i) => ({
        number: i + 1,
        title: `PR ${i + 1}`,
        body: "",
        state: "closed",
        merged_at: null,
        html_url: "https://github.com/acme/shop/pull/1",
        user: { login: "sam" },
      }));
      const history = await buildRepositoryHistory("token", "acme", "shop", commits, pulls);
      expect(calls).toBe(16);
      expect(history.commits).toHaveLength(10);
      expect(history.pullRequests).toHaveLength(6);
      expect(history.limitations.join(" ")).toContain("latest 10 of 100 commits");
      expect(history.limitations.join(" ")).toContain("latest 6 of 50 pull requests");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
