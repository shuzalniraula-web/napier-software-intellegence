import { describe, expect, test } from "bun:test";
import { DEFAULT_COWORK_AGENTS, validateCoworkRequest, validateTeamCoworkRequest } from "../src/lib/cowork";
import {
  batchedPrompt,
  economySynthesis,
  parseBatchedReports,
} from "../src/lib/cowork-batched";

const base = {
  question: "Find cross-repo risk",
  repositoryFullName: "acme/api",
  nodeId: "root",
  relatedNodeIds: [],
  memoryTurns: [],
  agents: DEFAULT_COWORK_AGENTS,
};

describe("Economy batched agents", () => {
  test("validates economy mode for single and team runs", () => {
    const single = validateCoworkRequest({ ...base, mode: "economy" });
    const team = validateTeamCoworkRequest({
      question: base.question,
      repositoryNames: ["acme/api"],
      agents: DEFAULT_COWORK_AGENTS,
      mode: "economy",
    });
    expect(single.ok && single.value.mode).toBe("economy");
    expect(team.ok && team.value.mode).toBe("economy");
    expect(validateCoworkRequest({ ...base, mode: "unknown" }).ok && true).toBe(true);
  });

  test("builds one prompt containing every agent and shared evidence once", () => {
    const prompt = batchedPrompt({
      question: base.question,
      scope: "acme/api",
      agents: DEFAULT_COWORK_AGENTS,
      pillarContexts: { impact: "importers: src/app.ts" },
      sourceFiles: [{ path: "src/orders.ts", text: "export const x = 1;" }],
    });
    expect(prompt.match(/src\/app\.ts/g)).toHaveLength(1);
    for (const agent of DEFAULT_COWORK_AGENTS) expect(prompt).toContain(`id=${agent.id}`);
  });

  test("parses labeled reports and builds a deterministic synthesis", () => {
    const text = [
      "<<<AGENT:system-archaeologist>>>",
      "Architecture boundary is stable.",
      "<<<END>>>",
      "<<<AGENT:defect-hunter>>>",
      "Risk: unbounded retry.",
      "<<<END>>>",
    ].join("\n");
    const reports = parseBatchedReports(text, DEFAULT_COWORK_AGENTS);
    expect(reports.get("defect-hunter")).toContain("unbounded retry");
    const synthesis = economySynthesis(DEFAULT_COWORK_AGENTS, reports);
    expect(synthesis).toContain("No additional model call was used");
    expect(synthesis).toContain("Defect Hunter");
  });
});
