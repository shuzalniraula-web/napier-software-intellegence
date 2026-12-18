import { afterEach, describe, expect, test } from "bun:test";
import { fetchRustWorker, rustWorkerBinding } from "../src/lib/rust-worker.server";

const originalFetch = globalThis.fetch;
const originalEnvUrl = process.env["NAPIER_RUST_URL"];

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalEnvUrl === undefined) delete process.env["NAPIER_RUST_URL"];
  else process.env["NAPIER_RUST_URL"] = originalEnvUrl;
});

describe("rust worker service binding", () => {
  test("prefers the binding and preserves method/body/path", async () => {
    let seen: Request | null = null;
    const binding = {
      fetch: async (input: string | Request) => {
        seen = input as Request;
        return new Response(JSON.stringify({ depths: [] }), {
          headers: { "content-type": "application/json" },
        });
      },
    };
    const response = await fetchRustWorker({ env: { NAPIER_RUST: binding } }, "/depth", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repository: "octo/shop" }),
    });
    expect(response.status).toBe(200);
    expect(seen).not.toBeNull();
    const req = seen as unknown as Request;
    expect(new URL(req.url).origin).toBe("https://napier-issues.internal");
    expect(new URL(req.url).pathname).toBe("/depth");
    expect(req.method).toBe("POST");
    expect(await req.clone().text()).toContain("octo/shop");
  });

  test("falls back to NAPIER_RUST_URL fetch when no binding is present", async () => {
    process.env["NAPIER_RUST_URL"] = "https://rust.example.test/";
    let seenUrl = "";
    globalThis.fetch = async (input: string | Request | URL) => {
      seenUrl = String(input);
      return new Response(JSON.stringify({ ok: true }), {
        headers: { "content-type": "application/json" },
      });
    };
    await fetchRustWorker({}, "/closed", { method: "POST", body: "{}" });
    expect(seenUrl).toBe("https://rust.example.test/closed");
    await fetchRustWorker(undefined, "collisions", { method: "POST", body: "{}" });
    expect(seenUrl).toBe("https://rust.example.test/collisions");
  });

  test("binding detection requires a callable fetch", () => {
    expect(rustWorkerBinding(undefined)).toBeNull();
    expect(rustWorkerBinding({ env: {} })).toBeNull();
    expect(rustWorkerBinding({ env: { NAPIER_RUST: {} } })).toBeNull();
    expect(
      rustWorkerBinding({ env: { NAPIER_RUST: { fetch: async () => new Response() } } }),
    ).not.toBeNull();
  });
});
