import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

/** Compliance guards for the Build Space sandbox: official CLIs only, no
    credential handling in Napier code, per-user persistent homes. */
describe("Build Space sandbox", () => {
  const dockerfile = readFileSync("sandbox/Dockerfile", "utf8");
  const bridge = readFileSync("sandbox/pty-server.mjs", "utf8");

  test("installs only the official, unmodified CLIs", () => {
    expect(dockerfile).toContain("npm install -g @anthropic-ai/claude-code @openai/codex");
    expect(dockerfile).not.toContain("claude-code@");
    expect(dockerfile).toContain("USER napier");
    expect(dockerfile).toContain('VOLUME ["/home/napier/users"]');
  });

  test("bridge authenticates Napier session tokens and never logs terminal content", () => {
    expect(bridge).toContain("PTY_SHARED_SECRET");
    expect(bridge).toContain("pty.connect");
    // No data path may reach a logger: lifecycle events only.
    expect(bridge).not.toMatch(/console\.log\([^)]*data/);
    expect(bridge).not.toMatch(/console\.log\([^)]*message\.data/);
    expect(bridge).toContain("NEVER written to stdout");
  });

  test("per-user home skeleton seeds skill, AGENTS.md and MCP template without overwriting", () => {
    expect(bridge).toContain(".claude");
    expect(bridge).toContain(".codex");
    expect(bridge).toContain("mcp.template.json");
    expect(existsSync("sandbox/templates/AGENTS.md")).toBe(true);
    expect(existsSync("sandbox/templates/mcp.template.json")).toBe(true);
    const template = readFileSync("sandbox/templates/mcp.template.json", "utf8");
    // Napier token by env reference only — never a baked-in credential.
    expect(template).toContain("${NAPIER_TOKEN}");
    expect(template).not.toMatch(/nyk_[A-Za-z0-9_-]{10,}/);
  });

  test("frontend token route requires a GitHub session and signs only Napier identity", () => {
    const route = readFileSync("src/routes/api.buildspace.pty-token.ts", "utf8");
    expect(route).toContain("githubUser");
    expect(route).toContain('t: "pty"');
    // No provider credential is read, forwarded, or stored by this route.
    expect(route).not.toContain("ANTHROPIC_API_KEY");
    expect(route).not.toContain("OPENAI_API_KEY");
    expect(route).not.toContain("api.anthropic.com");
    expect(route).not.toContain("api.openai.com");
  });
});
