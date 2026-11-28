import { describe, expect, test } from "bun:test";
import { buildIntentBrief, type BriefSignal } from "../src/lib/workspace-intent";

const now = Date.parse("2026-01-10T12:00:00Z");
const signal = (overrides: Partial<BriefSignal> = {}): BriefSignal => ({
  id: "x",
  source: "github",
  severity: "info",
  title: "PR #11 updated checkout retry policy",
  summary: "retry policy changed in checkout",
  repository_full_name: "octo/shop",
  path: "src/checkout/retry.ts",
  actor: "dev",
  occurred_at: "2026-01-10T11:00:00Z",
  ...overrides,
});

const base = {
  role: "cto",
  perspectiveId: "cto",
  perspectiveName: "CTO",
  perspectiveFocus: "System health and highest-impact work",
  questions: [] as { question: string; created_at: string }[],
  now,
};

describe("ambient intent brief", () => {
  test("promotes signals matching past questions above unrelated activity", () => {
    const brief = buildIntentBrief({
      ...base,
      questions: [
        { question: "Why does checkout retry payments?", created_at: "2026-01-09T10:00:00Z" },
      ],
      signals: [
        signal({ id: "unrelated", title: "Docs typo fixed", summary: "typo", severity: "info" }),
        signal({ id: "relevant", title: "Checkout retry PR", summary: "retry payments", severity: "warning" }),
      ],
    });
    expect(brief.items[0]?.id).toBe("S1");
    expect(brief.items[0]?.title).toContain("Checkout retry");
    expect(brief.items[0]?.why).toContain("asked before");
    expect(brief.topics).toContain("checkout");
    expect(brief.questionsRead).toBe(1);
  });

  test("prioritizes critical deploys for a company lens", () => {
    const brief = buildIntentBrief({
      ...base,
      signals: [
        signal({ id: "pr", source: "github", severity: "info" }),
        signal({ id: "deploy", source: "deploy", severity: "critical", title: "Deploy failed", summary: "production deploy failed" }),
      ],
    });
    expect(brief.items[0]?.source).toBe("deploy");
    expect(brief.items[0]?.why).toContain("CTO lens");
  });

  test("never feeds saved answers back as new intent", () => {
    const brief = buildIntentBrief({
      ...base,
      signals: [signal({ id: "answer", source: "system", kind: "answer", severity: "critical" })],
    });
    expect(brief.items).toEqual([]);
  });

  test("stays bounded and cites every item", () => {
    const brief = buildIntentBrief({
      ...base,
      signals: Array.from({ length: 12 }, (_, index) =>
        signal({ id: `s${index}`, severity: "critical", source: "deploy" }),
      ),
      limit: 5,
    });
    expect(brief.items).toHaveLength(5);
    expect(brief.items.map((item) => item.id)).toEqual(["S1", "S2", "S3", "S4", "S5"]);
  });
});
