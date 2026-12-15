import { afterEach, describe, expect, test } from "bun:test";
import { ensureRepositoryWebhook } from "../src/lib/integrations/github";

const URL_UNDER_TEST = "https://napier.example/api/webhooks/github";
const originalFetch = globalThis.fetch;

type Call = { url: string; init?: RequestInit };

function stub(handler: (url: string, init?: RequestInit) => Response) {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return calls;
}

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("ensureRepositoryWebhook (live ingestion, no install needed)", () => {
  test("already-present hook is left untouched (no POST)", async () => {
    const calls = stub(() => jsonResponse(200, [{ id: 1, config: { url: URL_UNDER_TEST } }]));
    const result = await ensureRepositoryWebhook("tok", "acme/billing", URL_UNDER_TEST, "s3cret");
    expect(result).toBe("already-present");
    expect(calls.length).toBe(1);
    expect(calls[0]!.init?.method ?? "GET").toBe("GET");
  });

  test("creates the hook with live events + secret when absent", async () => {
    const calls = stub((_url, init) =>
      init?.method === "POST" ? jsonResponse(201, { id: 9 }) : jsonResponse(200, []),
    );
    const result = await ensureRepositoryWebhook("tok", "acme/billing", URL_UNDER_TEST, "s3cret");
    expect(result).toBe("registered");
    const post = calls.find((c) => c.init?.method === "POST");
    expect(post).toBeTruthy();
    expect(post!.url).toContain("/repos/acme/billing/hooks");
    const body = JSON.parse(String(post!.init!.body)) as {
      name: string;
      active: boolean;
      events: string[];
      config: { url: string; content_type: string; secret: string };
    };
    expect(body.name).toBe("web");
    expect(body.active).toBe(true);
    expect(body.events).toEqual(["pull_request", "push", "check_run"]);
    expect(body.config.url).toBe(URL_UNDER_TEST);
    expect(body.config.content_type).toBe("json");
    expect(body.config.secret).toBe("s3cret");
  });

  test("403 on list means no admin rights — no POST attempted", async () => {
    const calls = stub(() => jsonResponse(403, { message: "Forbidden" }));
    const result = await ensureRepositoryWebhook("tok", "acme/billing", URL_UNDER_TEST, "s3cret");
    expect(result).toBe("no-admin");
    expect(calls.length).toBe(1);
  });

  test("403 on create also reports no-admin", async () => {
    stub((_url, init) =>
      init?.method === "POST" ? jsonResponse(403, { message: "Forbidden" }) : jsonResponse(200, []),
    );
    const result = await ensureRepositoryWebhook("tok", "acme/billing", URL_UNDER_TEST, "s3cret");
    expect(result).toBe("no-admin");
  });

  test("malformed repo name never calls GitHub", async () => {
    const calls = stub(() => jsonResponse(200, []));
    expect(await ensureRepositoryWebhook("tok", "billing", URL_UNDER_TEST, "s3cret")).toBe(
      "unavailable",
    );
    expect(calls.length).toBe(0);
  });
});
