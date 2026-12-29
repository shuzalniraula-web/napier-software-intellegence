import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

/** The shipped Agent Skill must stay a valid, trigger-rich Claude Code skill. */
describe("Napier Agent Skill", () => {
  const path = ".claude/skills/napier/SKILL.md";
  const md = readFileSync(path, "utf8");

  test("has YAML frontmatter with name napier", () => {
    expect(md.startsWith("---\n")).toBe(true);
    const end = md.indexOf("\n---", 4);
    expect(end).toBeGreaterThan(0);
    const frontmatter = md.slice(4, end);
    expect(frontmatter).toContain("name: napier");
    expect(frontmatter).toMatch(/^description:\s*\S/m);
  });

  test("description is trigger-rich and under 1024 chars", () => {
    const match = /^description:\s*(.+)$/m.exec(md);
    expect(match).toBeTruthy();
    const description = match![1]!.trim();
    expect(description.length).toBeLessThan(1024);
    expect(description.length).toBeGreaterThan(120);
    for (const trigger of ["monitoring", "incident", "GitHub"])
      expect(description.toLowerCase()).toContain(trigger.toLowerCase());
  });

  test("stays under 500 lines and covers the required workflows", () => {
    expect(md.split("\n").length).toBeLessThan(500);
    for (const required of [
      "get_monitoring_status",
      "list_incidents",
      "trigger_health_check",
      "napier monitoring",
      "webhook",
      "incident",
    ])
      expect(md).toContain(required);
  });

  test("supporting references exist and the download route serves this file", () => {
    expect(existsSync(".claude/skills/napier/references/monitoring-tools.md")).toBe(true);
    expect(existsSync(".claude/skills/napier/references/auth-and-endpoints.md")).toBe(true);
    const route = readFileSync("src/routes/api.skills.napier.ts", "utf8");
    expect(route).toContain(".claude/skills/napier/SKILL.md?raw");
  });
});
