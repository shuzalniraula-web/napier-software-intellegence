import { describe, expect, test } from "bun:test";
import {
  buildAgentWorkArtifact,
  plainEnglish,
  workFileText,
} from "../src/lib/agent-work";

const answer = [
  "## Finding",
  "Checkout retry has no backoff. See src/checkout/retry.ts.",
  "",
  "```ts",
  "const retry = () => fetch('/pay');",
  "```",
].join("\n");

describe("agent work files", () => {
  test("turns a model report into plain English", () => {
    const text = plainEnglish(answer);
    expect(text).not.toContain("##");
    expect(text).not.toContain("```");
    expect(text).toContain("Checkout retry has no backoff");
  });

  test("builds a bounded artifact from real evidence only", () => {
    const artifact = buildAgentWorkArtifact({
      agentId: "a1",
      agentName: "Defect Hunter",
      pillars: ["code_analysis", "impact"],
      answer,
      pillarContexts: {
        code_analysis: JSON.stringify({ verified_scope_files: 4, packages: [1, 2, 3] }),
      },
      sourcePaths: ["src/checkout/retry.ts", "src/ads/banner.ts"],
    });
    expect(artifact.agentName).toBe("Defect Hunter");
    expect(artifact.pillars).toEqual(["Code", "Impact"]);
    expect(artifact.evidence).toHaveLength(1);
    expect(artifact.evidence[0]?.summary).toContain("verified_scope_files: 4");
    expect(artifact.sources).toEqual(["src/checkout/retry.ts", "src/ads/banner.ts"]);
    expect(artifact.code).toHaveLength(1);
    expect(artifact.note).toContain("No repository file was written");
  });

  test("writes a copyable work file with answer and evidence", () => {
    const artifact = buildAgentWorkArtifact({
      agentId: "a1",
      agentName: "Agent 1",
      pillars: ["history"],
      answer,
    });
    const file = workFileText(artifact, answer);
    expect(file).toContain("Agent 1 — work file");
    expect(file).toContain("ANSWER");
    expect(file).toContain("WHAT THIS AGENT USED");
    expect(file).toContain("SOURCE FILES");
    expect(file).toContain("CODE");
  });
});
