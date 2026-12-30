import { describe, expect, test } from "bun:test";
import { TOOLS } from "../src/lib/mcp-guides";
import { canonicalMcpToolName } from "../src/lib/mcp.server";
import { readFileSync } from "node:fs";

/**
 * The tool a person reads about must be the tool their agent can call. This
 * test keeps the guide and the server honest: a tool added to one and not the
 * other fails here instead of confusing someone mid-session.
 */
describe("MCP tool surface", () => {
  test("the guide documents napier_begin, the first call an agent makes", () => {
    const begin = TOOLS.find((tool) => tool.name === "napier_begin");
    expect(begin).toBeDefined();
    expect(begin!.summary).toContain("starting position");
    expect(begin!.group).toBe("understand");
  });

  test("every tool named in the guide exists in the server", () => {
    const server = readFileSync("src/lib/mcp.server.ts", "utf8");
    const analysisTools = readFileSync("src/lib/analysis/tools.ts", "utf8");
    const surface = [
      ...server.matchAll(/name:\s*"([a-z_]+)"/g),
      ...analysisTools.matchAll(/name:\s*"([a-z_]+)"/g),
    ].map((match) => match[1]!);
    for (const tool of TOOLS) expect(surface).toContain(tool.name);
  });

  test("legacy nykst_* names canonicalize to napier_* so old agent configs keep working", () => {
    expect(canonicalMcpToolName("nykst_verify_fit")).toBe("napier_verify_fit");
    expect(canonicalMcpToolName("nykst_blast_radius")).toBe("napier_blast_radius");
    expect(canonicalMcpToolName("nykst_begin")).toBe("napier_begin");
    expect(canonicalMcpToolName("napier_begin")).toBe("napier_begin");
    expect(canonicalMcpToolName("get_impact")).toBe("get_impact");
  });

  test("the server exposes exactly eighteen tools", () => {
    const server = readFileSync("src/lib/mcp.server.ts", "utf8");
    const analysis = readFileSync("src/lib/analysis/tools.ts", "utf8");
    // Tool names all contain an underscore; "nykst" on its own is the server
    // identity, not a tool.
    const names = new Set([
      ...[...server.matchAll(/name:\s*"([a-z][a-z_]*_[a-z_]+)"/g)].map((m) => m[1]!),
      ...[...analysis.matchAll(/name:\s*"([a-z][a-z_]*_[a-z_]+)"/g)].map((m) => m[1]!),
    ]);
    expect([...names].sort()).toEqual([
      "find_usages",
      "get_architecture",
      "get_impact",
      "get_monitoring_status",
      "list_incidents",
      "list_repositories",
      "napier_begin",
      "napier_blast_radius",
      "napier_consequence",
      "napier_latest_artifact",
      "napier_pre_write",
      "napier_promote_what_if",
      "napier_propose_change",
      "napier_repair_fit",
      "napier_share_finding",
      "napier_verify_fit",
      "search_files",
      "trigger_health_check",
    ]);
  });
});