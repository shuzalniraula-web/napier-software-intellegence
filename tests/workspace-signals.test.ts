import { describe, expect, test } from "bun:test";
import { fallbackSignals } from "../src/lib/workspace-signals.server";

describe("workspace signal bus", () => {
  test("derives a unified feed from compact repository context before the RPC exists", () => {
    const rows = [
      {
        repository_full_name: "acme/api",
        contributor_github_login: "sam",
        context: {
          commits: [
            { sha: "abc123", message: "Add retry policy", date: "2026-11-27T10:00:00Z" },
            { sha: "def456", message: "Fix auth check", date: "2026-11-26T10:00:00Z" },
          ],
          pull_requests: [{ number: 12, title: "Harden checkout", merged_at: "2026-11-27T09:00:00Z" }],
        },
      },
    ];
    const signals = fallbackSignals(rows);
    expect(signals).toHaveLength(3);
    expect(signals[0]?.title).toBe("Add retry policy");
    expect(signals.every((signal) => signal.source === "github")).toBe(true);
    expect(signals.every((signal) => signal.repository_full_name === "acme/api")).toBe(true);
    expect(signals.some((signal) => signal.title === "Harden checkout")).toBe(true);
    expect(signals.some((signal) => signal.actor === "sam")).toBe(true);
  });

  test("ignores malformed context rows", () => {
    expect(fallbackSignals([null, {}, { context: { commits: "not-an-array" } }])).toEqual([]);
  });
});
