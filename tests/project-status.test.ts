import { describe, expect, test } from "bun:test";
import { deriveProjectStatus, type StatusSignal } from "../src/lib/project-status";
import { classifyBoundaries, signalContractImpact } from "../src/lib/org-boundary";
import type { RepositorySnapshot } from "../src/lib/repository-graph";

const NOW = new Date("2026-12-14T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

const signal = (over: Partial<StatusSignal>): StatusSignal => ({
  source: "github",
  occurredAt: daysAgo(1),
  ...over,
});

describe("zero-manual-entry project status", () => {
  test("counts shipped/feedback/attention from the feed alone", () => {
    const status = deriveProjectStatus({
      now: NOW,
      openThreads: 2,
      pendingBundles: 1,
      signals: [
        signal({ occurredAt: daysAgo(1) }),
        signal({ occurredAt: daysAgo(3) }),
        signal({ occurredAt: daysAgo(20) }), // outside the 7-day window
        signal({ source: "gmail", occurredAt: daysAgo(2) }),
        signal({ source: "jira", severity: "error", occurredAt: daysAgo(1) }),
        signal({
          source: "github",
          severity: "critical",
          path: "src/payments/charge.ts",
          occurredAt: daysAgo(0),
        }),
        signal({ path: "src/payments/refund.ts", occurredAt: daysAgo(1) }),
      ],
    });
    expect(status.shippedLast7Days).toBe(3);
    expect(status.feedbackSignals).toBe(2);
    expect(status.attentionSignals).toBe(2);
    expect(status.openThreads).toBe(2);
    expect(status.pendingBundles).toBe(1);
    expect(status.lastActivityAt).toBe(daysAgo(0));
    expect(status.topAreas[0]).toEqual({ area: "payments", count: 2 });
  });

  test("empty feed reads as zeros, never guesses", () => {
    const status = deriveProjectStatus({
      signals: [],
      openThreads: 0,
      pendingBundles: 0,
      now: NOW,
    });
    expect(status.shippedLast7Days).toBe(0);
    expect(status.lastActivityAt).toBeNull();
    expect(status.topAreas).toEqual([]);
  });
});

describe("signal architectural awareness", () => {
  const snap = (repo: string, files: Array<Record<string, unknown>>): RepositorySnapshot => ({
    repository: { full_name: repo },
    analysis: { files } as RepositorySnapshot["analysis"],
  });
  const boundary = classifyBoundaries(
    [
      snap("acme/billing", [{ path: "src/charge.ts", exports: ["chargeCard"], imports: [] }]),
      snap("acme/store", [
        { path: "src/checkout.ts", exports: ["checkout"], imports: [{ target: "src/charge.ts" }] },
      ]),
    ],
    (repo) => (repo === "acme/billing" ? "pod:payments" : "pod:checkout"),
  );

  test("a signal on a public contract file names the downstream pod", () => {
    const impact = signalContractImpact(boundary, {
      repositoryFullName: "acme/billing",
      path: "src/charge.ts",
    });
    expect(impact.length).toBe(1);
    expect(impact[0]!.name).toBe("chargeCard");
    expect(impact[0]!.externalConsumers.map((c) => c.unitId)).toContain("pod:checkout");
  });

  test("signals on internal files or unknown repos show nothing", () => {
    expect(
      signalContractImpact(boundary, { repositoryFullName: "acme/store", path: "src/checkout.ts" }),
    ).toEqual([]);
    expect(
      signalContractImpact(boundary, { repositoryFullName: null, path: "src/charge.ts" }),
    ).toEqual([]);
    expect(
      signalContractImpact(boundary, { repositoryFullName: "acme/billing", path: null }),
    ).toEqual([]);
  });
});
