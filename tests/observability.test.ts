import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  deriveTelemetryIssues,
  type TelemetryEdge,
  type TelemetryServiceStat,
} from "../src/lib/observability";

const svc = (overrides: Partial<TelemetryServiceStat>): TelemetryServiceStat => ({
  service: "api",
  requests: 1000,
  errors: 0,
  errorRate: 0,
  p95Ms: 120,
  lastSeen: "2026-12-29T09:00:00Z",
  ...overrides,
});

describe("telemetry issue derivation", () => {
  test("high error rate becomes a critical issue; small samples say nothing", () => {
    const issues = deriveTelemetryIssues(
      [
        svc({ service: "api", requests: 1000, errors: 300, errorRate: 0.3 }),
        svc({ service: "quiet", requests: 5, errors: 5, errorRate: 1 }),
      ],
      [],
      24,
    );
    expect(issues.length).toBe(1);
    expect(issues[0]!.severity).toBe("critical");
    expect(issues[0]!.kind).toBe("error-rate");
    expect(issues[0]!.evidence).toContain("300/1000");
  });

  test("latency issues yield to error issues for the same service", () => {
    const issues = deriveTelemetryIssues(
      [
        svc({ service: "api", requests: 500, errors: 100, errorRate: 0.2, p95Ms: 4000 }),
        svc({ service: "slow", requests: 500, errors: 0, errorRate: 0, p95Ms: 2500 }),
      ],
      [],
      24,
    );
    expect(issues.map((i) => i.kind)).toEqual(["error-rate", "latency"]);
  });

  test("failing edges raise issues once the target service itself is clean", () => {
    const edge: TelemetryEdge = {
      source: "web",
      target: "payments",
      protocol: "http",
      endpoint: "/charge",
      requests: 200,
      errors: 60,
      errorRate: 0.3,
      lastSeen: "2026-12-29T09:00:00Z",
    };
    const issues = deriveTelemetryIssues([], [edge], 24);
    expect(issues.length).toBe(1);
    expect(issues[0]!.kind).toBe("edge-errors");
    expect(issues[0]!.title).toContain("web → payments");
  });
});

describe("ClickHouse schema", () => {
  const canonical = readFileSync("observability/schema.sql", "utf8");
  const stack = readFileSync("clickhouse/schema.sql", "utf8");

  test("defines traces, edges MV, partitions and TTL in both copies", () => {
    for (const schema of [canonical, stack]) {
      expect(schema).toContain("napier.otel_traces");
      expect(schema).toContain("ReplacingMergeTree");
      expect(schema).toContain("service_edges_mv");
      expect(schema).toContain("service_dependency_edges");
      expect(schema).toContain("AggregatingMergeTree");
      expect(schema).toContain("INTERVAL 30 DAY");
      expect(schema).toContain("toYYYYMMDD(Timestamp)");
    }
  });

  test("gateway and collector configs exist with tenant auth", () => {
    const collector = readFileSync("observability/collector/otel-collector-config.yaml", "utf8");
    expect(collector).toContain("4317");
    expect(collector).toContain("x-api-key");
    const gateway = readFileSync("observability/gateway/src/index.ts", "utf8");
    expect(gateway).toContain("SIGTERM");
  });
});
