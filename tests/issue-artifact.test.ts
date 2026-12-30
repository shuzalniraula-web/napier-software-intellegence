import { describe, expect, test } from "bun:test";
import { encodeIssueArtifactId, parseIssueArtifactId } from "../src/lib/issue-artifact";

describe("issue artifact id", () => {
  test("round-trips workspace/repo/number (multi-tenant scoped)", () => {
    const id = encodeIssueArtifactId({ workspaceId: "ws_123", repo: "acme/api", number: "42" });
    expect(id.startsWith("issue_")).toBe(true);
    expect(parseIssueArtifactId(id)).toEqual({ workspaceId: "ws_123", repo: "acme/api", number: "42" });
  });

  test("rejects malformed or cross-scope-missing ids", () => {
    expect(parseIssueArtifactId("not-issue")).toBeNull();
    expect(parseIssueArtifactId("issue_")).toBeNull();
    expect(parseIssueArtifactId("issue_bad")).toBeNull();
    expect(parseIssueArtifactId(encodeIssueArtifactId({ workspaceId: "", repo: "acme/api", number: "1" }))).toBeNull();
  });
});
