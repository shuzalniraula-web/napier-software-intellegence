import { afterEach, describe, expect, test } from "bun:test";
import { makeVectorPoint, qdrantEnabled, qdrantSearch } from "../src/lib/vector-stores.server";

const originalUrl = process.env["QDRANT_URL"];
const originalFetch = globalThis.fetch;

afterEach(() => {
  if (originalUrl === undefined) delete process.env["QDRANT_URL"];
  else process.env["QDRANT_URL"] = originalUrl;
  globalThis.fetch = originalFetch;
});

describe("Qdrant adapter", () => {
  test("disabled without QDRANT_URL", () => {
    delete process.env["QDRANT_URL"];
    expect(qdrantEnabled()).toBe(false);
  });

  test("point ids are stable per workspace/source/ref", () => {
    const row = {
      source: "github",
      ref_id: "abc",
      vector: [1, 0],
      title: "t",
      detail: "d",
      repository_full_name: null,
      path: null,
    };
    expect(makeVectorPoint("w1", row).id).toBe(makeVectorPoint("w1", row).id);
    expect(makeVectorPoint("w1", row).id).not.toBe(makeVectorPoint("w2", row).id);
  });

  test("queries and maps points", async () => {
    process.env["QDRANT_URL"] = "http://localhost:6333";
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      const url = String(_input);
      if (url.includes("/points/query")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        expect(body.filter.must[0].match.value).toBe("w1");
        return new Response(
          JSON.stringify({
            result: {
              points: [
                {
                  score: 0.91,
                  payload: { source: "github", title: "Retry", detail: "backoff", ref_id: "r1" },
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const results = await qdrantSearch("w1", [0.1, 0.2], 5);
    expect(results).toHaveLength(1);
    expect(results[0]?.similarity).toBe(0.91);
  });
});
