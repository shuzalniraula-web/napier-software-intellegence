import { describe, expect, test } from "bun:test";
import { calibrateRisk, calibrationForPaths } from "../src/lib/calibrated-risk";
import type { LedgerEntry } from "../src/lib/consequence-ledger";

const entry = (
  verdict: "safe" | "risk" | "breaking",
  breakOccurred: boolean | null,
  path = "src/checkout/retry.ts",
): LedgerEntry => ({
  at: "2026-11-20T10:00:00Z",
  attribution: "repository",
  prediction: { repository: "octo/shop", path, verdict, score: verdict === "safe" ? 90 : 40 },
  outcome:
    breakOccurred === null
      ? null
      : {
          repository: "octo/shop",
          eventType: "workflow_run",
          severity: breakOccurred ? "error" : "info",
          summary: breakOccurred ? "Workflow failed" : "Deploy passed",
        },
});

describe("calibrated risk", () => {
  test("a correctly predicted break is calibrated", () => {
    const result = calibrateRisk([entry("risk", true), entry("safe", false)]);
    expect(result.overall.accuracy).toBe(100);
    expect(result.areas[0]?.calibration).toBe("calibrated");
    expect(result.areas[0]?.accuracy).toBe(100);
  });

  test("missed breaks are underconfident", () => {
    const result = calibrateRisk([entry("safe", true), entry("safe", true)]);
    expect(result.areas[0]?.calibration).toBe("underconfident");
    expect(result.areas[0]?.predictedRisk).toBe("low");
  });

  test("false alarms are overconfident", () => {
    const result = calibrateRisk([entry("breaking", false), entry("risk", false)]);
    expect(result.areas[0]?.calibration).toBe("overconfident");
  });

  test("outcomes that never arrived stay unresolved, never guessed", () => {
    const result = calibrateRisk([entry("risk", null)]);
    expect(result.areas[0]?.calibration).toBe("unresolved");
    expect(result.areas[0]?.accuracy).toBeNull();
  });

  test("the most specific area wins for a node's paths", () => {
    const result = calibrateRisk([entry("risk", true, "src/checkout/retry.ts")]);
    expect(calibrationForPaths(result, ["src/checkout/retry.ts"])?.path).toBe(
      "src/checkout/retry.ts",
    );
    expect(calibrationForPaths(result, ["src/ads/banner.ts"])).toBeNull();
  });
});
