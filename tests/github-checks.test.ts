import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { createAppJwt, normalizePrivateKey } from "../src/lib/github-app-auth";
import { annotationsForReport, checkForReport, conclusionForVerdict } from "../src/lib/github-checks";
import { prSourceFiles, readPrEvent } from "../src/lib/pr-gate";
import type { BlastReport } from "../src/lib/blast-radius";

function report(overrides: Partial<BlastReport> = {}): BlastReport {
  return {
    verdict: "clear",
    reasons: ["CLEAR · nothing breaks"],
    changes: [],
    breaks: [],
    impact: { level: "Low", runtimeDependents: 0, typeOnlyDependents: 0, entrypoints: [], tests: [] },
    crossRepo: {
      importers: [],
      contractsTouched: 0,
      crossRepoConsumers: [],
      services: [],
      resources: [],
    },
    consequence: null,
    verification: { tests: [], expectedFailures: [], entrypoints: [], notChecked: [] },
    needsReanalysis: false,
    limitations: [],
    ...overrides,
  };
}

describe("check run mapping", () => {
  test("only a block fails the required check", () => {
    expect(conclusionForVerdict("block")).toBe("failure");
    expect(conclusionForVerdict("warn")).toBe("neutral");
    expect(conclusionForVerdict("clear")).toBe("success");
  });

  test("a blocked report becomes a failing check with line annotations", () => {
    const check = checkForReport(
      report({
        verdict: "block",
        summary: "Do not commit yet: a dependent imports formatTotal",
        reasons: ["BLOCK · src/routes/api/checkout.ts:2 imports formatTotal"],
        breaks: [
          {
            path: "src/routes/api/checkout.ts",
            role: "api",
            importing: "src/lib/util.ts",
            line: 2,
            certainty: "certain",
            exports: ["formatTotal"],
            note: "imports formatTotal from src/lib/util.ts; no longer exported",
          },
        ],
        verification: { tests: ["tests/billing.test.ts"], expectedFailures: [], entrypoints: [], notChecked: [] },
      }),
    );
    expect(check.conclusion).toBe("failure");
    expect(check.title).toContain("block");
    expect(check.annotations[0]?.path).toBe("src/routes/api/checkout.ts");
    expect(check.annotations[0]?.start_line).toBe(2);
    expect(check.annotations[0]?.annotation_level).toBe("failure");
    expect(check.summary).toContain("tests/billing.test.ts");
    expect(check.summary).toContain("did not run tests");
  });

  test("an unproven break is a warning annotation, not a failure", () => {
    const annotations = annotationsForReport(
      report({
        breaks: [
          {
            path: "src/routes/api/refund.ts",
            role: "api",
            importing: "src/lib/util.ts",
            line: 5,
            certainty: "possible",
            exports: ["formatTotal"],
            note: "imports at runtime",
          },
        ],
      }),
    );
    expect(annotations[0]?.annotation_level).toBe("warning");
  });
});

describe("app jwt", () => {
  test("accepts an escaped PEM and signs a three-part RS256 token", () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
    const escaped = pem.replace(/\n/g, "\\n");
    expect(normalizePrivateKey(escaped).trim()).toBe(String(pem).trim());
    process.env["GITHUB_APP_ID"] = "123456";
    process.env["GITHUB_APP_PRIVATE_KEY"] = escaped;
    const jwt = createAppJwt();
    const parts = jwt.split(".");
    expect(parts).toHaveLength(3);
    const header = JSON.parse(Buffer.from(parts[0]!, "base64url").toString());
    const payload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString());
    expect(header).toEqual({ alg: "RS256", typ: "JWT" });
    expect(payload.iss).toBe("123456");
    expect(payload.exp - payload.iat).toBe(9 * 60);
    delete process.env["GITHUB_APP_ID"];
    delete process.env["GITHUB_APP_PRIVATE_KEY"];
  });
});

describe("pull request event", () => {
  test("reads the parts the gate needs", () => {
    const event = readPrEvent({
      action: "opened",
      repository: { full_name: "acme/shop" },
      installation: { id: 42 },
      pull_request: { number: 7, head: { sha: "head1" }, base: { sha: "base1" } },
    });
    expect(event).toEqual({
      action: "opened",
      repositoryFullName: "acme/shop",
      installationId: "42",
      pullNumber: 7,
      headSha: "head1",
      baseSha: "base1",
    });
  });

  test("gates only changed source files, capped", () => {
    const files = [
      { filename: "src/a.ts", status: "modified" },
      { filename: "README.md", status: "modified" },
      { filename: "src/deleted.ts", status: "removed" },
      { filename: "src/app.tsx", status: "added" },
    ];
    expect(prSourceFiles(files)).toEqual(["src/a.ts", "src/app.tsx"]);
    expect(prSourceFiles(Array.from({ length: 40 }, (_, i) => ({ filename: `f${i}.ts` })))).toHaveLength(
      18,
    );
  });
});