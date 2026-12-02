import { describe, expect, test } from "bun:test";
import {
  aggregateLessons,
  blendWithIndustry,
  bucketFor,
  domainOfPath,
  industryPrior,
  MIN_COHORT,
  roleOfPath,
} from "../src/lib/industry-memory";

describe("bucket derivation keeps a company anonymous", () => {
  test("a company-specific directory never becomes a bucket word", () => {
    expect(domainOfPath("acme-internal/checkout/handler.ts")).toBe("checkout");
    expect(domainOfPath("src/internal-widget-core/x.ts")).toBe("other");
    expect(domainOfPath("lib/widget.ts")).toBe("other");
    expect(domainOfPath("src/billing/invoices/index.ts")).toBe("billing");
  });

  test("the role comes from the path shape, not the company", () => {
    expect(roleOfPath("src/routes/api.billing.ts")).toBe("api");
    expect(roleOfPath("src/routes/checkout.tsx")).toBe("route");
    expect(roleOfPath("src/components/Form.tsx")).toBe("component");
    expect(roleOfPath("src/hooks/useBilling.ts")).toBe("hook");
    expect(roleOfPath("src/billing/x.test.ts")).toBe("test");
    expect(roleOfPath("src/lib/format.ts")).toBe("lib");
    expect(roleOfPath("src/acme/thing.ts")).toBe("other");
  });

  test("no bucket key ever contains a repository or an absolute path", () => {
    const bucket = bucketFor("acme/shop/src/billing/invoice.ts", "protected-path");
    expect(bucket.key).toBe("other|billing|protected-path");
    expect(bucket.key).not.toContain("acme");
    expect(bucket.key).not.toContain("shop");
    expect(bucket.key).not.toContain("/");
  });
});

describe("aggregation and publication", () => {
  const lesson = (path: string, overrides: Record<string, number> = {}) => ({
    path,
    kind: "protected-path",
    reviews: 6,
    resolved: 4,
    breaks: 2,
    caught: 1,
    misses: 1,
    falseAlarms: 0,
    ...overrides,
  });

  test("lessons merge into one aggregate per bucket", () => {
    const aggregates = aggregateLessons([
      lesson("src/billing/a.ts"),
      lesson("src/billing/b.ts"),
      lesson("src/checkout/c.ts"),
    ]);
    expect(aggregates).toHaveLength(2);
    const billing = aggregates.find((item) => item.bucket.domain === "billing")!;
    expect(billing.lessons).toBe(2);
    expect(billing.reviews).toBe(12);
    expect(billing.breaks).toBe(4);
  });

  test("a bucket with too few companies is never published", () => {
    const aggregates = aggregateLessons([lesson("src/billing/a.ts")]);
    aggregates[0]!.contributors = ["one", "two"];
    expect(industryPrior(aggregates[0]!)).toBeNull();
    aggregates[0]!.contributors = ["one", "two", "three"];
    expect(industryPrior(aggregates[0]!)).not.toBeNull();
  });

  test("the published prior carries no identifying fields", () => {
    const aggregates = aggregateLessons([lesson("acme-shop/src/billing/a.ts")]);
    aggregates[0]!.contributors = ["a", "b", "c"];
    const prior = industryPrior(aggregates[0]!);
    expect(prior).not.toBeNull();
    expect(prior!.companies).toBe(3);
    expect(prior!.breakRatePercent).toBe(50);
    expect(prior!.catchRatePercent).toBe(50);
    expect(prior!.headline).toContain("3 companies");
    expect(JSON.stringify(prior)).not.toContain("acme");
  });

  test("a cohort of exactly the minimum is publishable, one below it is not", () => {
    const aggregates = aggregateLessons([lesson("src/billing/a.ts")]);
    aggregates[0]!.contributors = Array.from({ length: MIN_COHORT }, (_, i) => `c${i}`);
    expect(industryPrior(aggregates[0]!)).not.toBeNull();
    aggregates[0]!.contributors = aggregates[0]!.contributors.slice(0, MIN_COHORT - 1);
    expect(industryPrior(aggregates[0]!)).toBeNull();
  });
});

describe("blending", () => {
  test("the company's own evidence always wins", () => {
    const own = { matched: true };
    const prior = industryPrior({
      bucket: { role: "lib", domain: "billing", kind: "protected-path", key: "lib|billing|protected-path" },
      lessons: 9,
      reviews: 9,
      resolved: 6,
      breaks: 3,
      caught: 2,
      misses: 1,
      falseAlarms: 0,
      contributors: ["a", "b", "c"],
    })!;
    const blended = blendWithIndustry(own, prior);
    expect(blended.industryOnly).toBe(false);
    expect(blended.own).toBe(own);
  });

  test("the industry layer speaks only when the company has nothing to say", () => {
    const own = { matched: false };
    const prior = industryPrior({
      bucket: { role: "lib", domain: "billing", kind: "protected-path", key: "lib|billing|protected-path" },
      lessons: 30,
      reviews: 30,
      resolved: 20,
      breaks: 6,
      caught: 4,
      misses: 2,
      falseAlarms: 1,
      contributors: ["a", "b", "c", "d", "e", "f", "g"],
    })!;
    const blended = blendWithIndustry(own, prior);
    expect(blended.industryOnly).toBe(true);
    expect(blended.industry!.companies).toBe(7);
    expect(blended.industry!.headline).toContain("30%");
  });

  test("a new company with no prior hears nothing invented", () => {
    const blended = blendWithIndustry({ matched: false }, null);
    expect(blended.industry).toBeNull();
    expect(blended.industryOnly).toBe(false);
  });
});