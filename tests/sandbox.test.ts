import { describe, expect, test } from "bun:test";
import { classifyUpstreamFailure, readSandboxJson } from "../src/lib/sandbox";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("readSandboxJson CLI-missing classification", () => {
  test("Claude bridge install message becomes a friendly cli_missing error", async () => {
    const upstream =
      "could not start claude CLI (No such file or directory) — install @anthropic-ai/claude-code in the image";
    const read = await readSandboxJson(jsonResponse(503, { error: upstream }), {
      targetUrl: "https://sandbox.example.com/claude/session",
      source: "claude.session.create",
    });
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.error["stage"]).toBe("cli_missing");
    expect(String(read.error["error"])).toContain("not installed on the sandbox host");
    expect(String(read.error["error"])).not.toContain("install @anthropic-ai");
    expect(String(read.error["upstreamError"])).toContain("install @anthropic-ai/claude-code");
    expect(read.error["targetHost"]).toBe("sandbox.example.com");
  });

  test("Cursor installer instructions become cli_missing, not raw curl output", async () => {
    const upstream =
      "cursor-agent was not found at CURSOR_AGENT_BIN=/opt/cursor/cursor-agent. Install it with `curl -fsSL https://cursor.com/install | bash`, or point CURSOR_AGENT_BIN at the real executable.";
    const read = await readSandboxJson(jsonResponse(503, { error: upstream }), {
      targetUrl: "https://sandbox.example.com/cursor/session",
    });
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.error["stage"]).toBe("cli_missing");
    expect(String(read.error["error"])).not.toContain("cursor.com/install");
    expect(String(read.error["upstreamError"])).toContain("cursor.com/install");
  });

  test("auth errors keep the auth stage and message", async () => {
    const read = await readSandboxJson(jsonResponse(401, { error: "invalid or missing sandbox key" }), {
      targetUrl: "https://sandbox.example.com/agent/run",
    });
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.error["stage"]).toBe("auth");
    expect(read.error["error"]).toBe("invalid or missing sandbox key");
  });

  test("successful JSON passes through untouched", async () => {
    const read = await readSandboxJson(jsonResponse(200, { sessionId: "s-1", authenticated: false }), {
      targetUrl: "https://sandbox.example.com/claude/session",
    });
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect((read.data as { sessionId: string }).sessionId).toBe("s-1");
  });

  test("non-JSON Cloudflare 1016 still classifies as dns_or_proxy", () => {
    const classified = classifyUpstreamFailure(530, "error code: 1016 Origin DNS error");
    expect(classified.stage).toBe("dns_or_proxy");
    expect(classified.errorCode).toBe("1016");
  });
});
