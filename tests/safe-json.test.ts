import { describe, expect, test } from "bun:test";
import { apiErrorMessage, readJsonSafe } from "../src/lib/safe-json";

describe("safe JSON response reading", () => {
  test("parses real JSON bodies", async () => {
    const res = new Response('{"ok":true,"n":1}', { status: 200 });
    expect(await readJsonSafe(res)).toEqual({ ok: true, n: 1 });
  });

  test("HTML error pages become null instead of throwing the DOCTYPE parse error", async () => {
    const res = new Response("<!DOCTYPE html><html><body>oops</body></html>", { status: 500 });
    expect(await readJsonSafe(res)).toBeNull();
    expect(apiErrorMessage(null, 500)).toContain("HTTP 500");
  });

  test("empty bodies become null", async () => {
    const res = new Response("", { status: 204 });
    expect(await readJsonSafe(res)).toBeNull();
  });

  test("apiErrorMessage prefers the server's own error string", () => {
    expect(apiErrorMessage({ error: "Nope." }, 400)).toBe("Nope.");
    expect(apiErrorMessage({ error: "" }, 503)).toContain("HTTP 503");
    expect(apiErrorMessage("weird", 404)).toContain("HTTP 404");
  });
});
