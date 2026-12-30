import { describe, expect, test } from "bun:test";
import { buildIssueFeed, causalWhyText, dedupeIssues, hasLinkedTraceEvidence } from "../src/lib/issue-feed";

const base = {
  tenant_id: "ws-1",
  repository_full_name: "acme/api",
  source_kind: "github_issue" as const,
  external_id: "42",
  issue_number: "42",
  title: "Bug",
  body: "broken",
  state: "open" as const,
  url: "https://github.com/acme/api/issues/42",
  issue_updated_at: "2026-01-02T00:00:00Z",
  created_at: "2026-01-01T00:00:00Z",
  labels: [],
  author_login: "alice",
  author_type: "User",
  is_pull_request: false,
  comments: 0,
  touchedPaths: [],
  evidence: "broken",
};

describe("issue feed hygiene", () => {
  test("collapses duplicate/fan-out rows by tenant+repo+source_kind+external_id", () => {
    const { issues, duplicatesDropped } = dedupeIssues([
      { ...base, body: "short" },
      { ...base, body: "longer body with more evidence", issue_updated_at: "2026-01-03T00:00:00Z" },
      { ...base, external_id: "99", issue_number: "99" },
    ]);
    expect(issues.length).toBe(2);
    expect(duplicatesDropped).toBe(1);
    expect(issues.find((i) => i.external_id === "42")?.body).toContain("longer");
  });

  test("excludes PR/bot/closed artifacts from default open issues across arbitrary repos", () => {
    const feed = buildIssueFeed([
      { ...base, repository_full_name: "octo/one" },
      { ...base, repository_full_name: "octo/two", external_id: "7", issue_number: "7", is_pull_request: true, source_kind: "github_pull_request" as const },
      { ...base, repository_full_name: "octo/three", external_id: "8", issue_number: "8", state: "closed" as const },
      { ...base, repository_full_name: "octo/four", external_id: "9", issue_number: "9", author_login: "dependabot[bot]" },
    ]);
    expect(feed.issues.map((i) => i.repository_full_name)).toEqual(["octo/one"]);
    expect(feed.openCount).toBe(1);
    expect(feed.excluded).toBe(3);
  });

  test("automated artifacts remain accessible behind explicit include flag", () => {
    const feed = buildIssueFeed([
      { ...base, is_pull_request: true, source_kind: "github_pull_request" as const },
    ], { includePullRequests: true, includeClosed: true, includeBots: true });
    expect(feed.issues.length).toBe(1);
  });

  test("missing trace evidence is reported as unverified (no fabricated why)", () => {
    expect(hasLinkedTraceEvidence({})).toBe(false);
    expect(causalWhyText({ verified: false })).toBe("Unverified — no linked commit/CI trace yet.");
    expect(causalWhyText({ verified: true, linkedCommitShas: ["abc1234"] })).toContain("commit abc1234");
  });
});
