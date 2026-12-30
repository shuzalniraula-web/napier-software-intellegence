import { describe, expect, test } from "bun:test";
import { TOOLS } from "../src/lib/mcp-guides";
import { readFileSync } from "node:fs";

/**
 * The tool a person reads about must be the tool their agent can call. This
 * test keeps the guide and the server honest: a tool added to one and not the
 * other fails here instead of confusing someone mid-session.
 */
describe("MCP tool surface", () => {
  test("the guide documents nykst_begin, the first call an agent makes", () => {
    const begin = TOOLS.find((tool) => tool.name === "nykst_begin");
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

  test("the server exposes exactly seventeen tools", () => {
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
      "nykst_begin",
      "nykst_blast_radius",
      "nykst_consequence",
      "nykst_latest_artifact",
      "nykst_pre_write",
      "nykst_propose_change",
      "nykst_repair_fit",
      "nykst_share_finding",
      "nykst_verify_fit",
      "search_files",
      "trigger_health_check",
    ]);
  });
});