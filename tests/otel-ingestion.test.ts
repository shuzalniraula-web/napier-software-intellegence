import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  ingestConfigured,
  isWeeklyCleanupWindow,
  parseTenantKeys,
  spanRowToDbRow,
  tenantForIngestKey,
} from "../src/lib/otel-ingestion.server";
import { telemetryBackend } from "../src/lib/observability.server";
import type { SpanRow } from "../observability/gateway/src/otlp";

describe("tenant key parsing", () => {
  test("maps key:tenant pairs and the single-key fallback", () => {
    const env = { OTEL_API_KEYS: "k1:tenant-a, k2", OTEL_TENANT_ID: "fallback-tenant" };
    const keys = parseTenantKeys(env);
    expect(keys.get("k1")).toBe("tenant-a");
    expect(keys.get("k2")).toBe("fallback-tenant");
    expect(tenantForIngestKey("k1", env)).toBe("tenant-a");
    expect(tenantForIngestKey("wrong", env)).toBeNull();
    expect(tenantForIngestKey(undefined, env)).toBeNull();
    expect(ingestConfigured(env)).toBe(true);
    expect(ingestConfigured({})).toBe(false);
  });

  test("unauthenticated mode is explicit-only", () => {
    const env = { OTEL_ALLOW_UNAUTHENTICATED: "1", OTEL_TENANT_ID: "dev" };
    expect(tenantForIngestKey(undefined, env)).toBe("dev");
    expect(ingestConfigured(env)).toBe(true);
  });
});

describe("span row mapping", () => {
  test("maps every column the otel_traces table expects", () => {
    const row = {
      TenantId: "tenant-a",
      Timestamp: "2026-12-29T10:00:00.000Z",
      TraceId: "aa",
      SpanId: "bb",
      ParentSpanId: "cc",
      TraceFlags: 1,
      ServiceName: "api",
      SpanName: "GET /x",
      SpanKind: "SERVER",
      DurationMs: 42,
      StatusCode: 2,
      StatusMessage: "boom",
      HttpMethod: "GET",
      HttpRoute: "/x",
      HttpStatusCode: 500,
      RpcSystem: "",
      RpcService: "",
      RpcMethod: "",
      MessagingSystem: "",
      MessagingDestination: "",
      PeerServiceName: "",
      ResourceAttributes: { "service.name": "api" },
      SpanAttributes: {},
    } satisfies SpanRow;
    const db = spanRowToDbRow(row);
    expect(db.tenant_id).toBe("tenant-a");
    expect(db.service_name).toBe("api");
    expect(db.http_status_code).toBe(500);
    expect(db.duration_ms).toBe(42);
    expect(db.resource_attributes).toEqual({ "service.name": "api" });
  });
});

describe("backend selection + weekly retention window", () => {
  test("ClickHouse only when CLICKHOUSE_URL is set, Supabase otherwise", () => {
    expect(telemetryBackend({})).toBe("supabase");
    expect(telemetryBackend({ CLICKHOUSE_URL: "  " })).toBe("supabase");
    expect(telemetryBackend({ CLICKHOUSE_URL: "http://ch:8123" })).toBe("clickhouse");
  });

  test("cleanup window is Mondays 03:00-03:09 UTC only", () => {
    // 2026-12-28 is a Monday; 2026-12-29 is a Tuesday.
    expect(isWeeklyCleanupWindow(new Date("2026-12-28T03:00:00Z"))).toBe(true);
    expect(isWeeklyCleanupWindow(new Date("2026-12-28T03:09:59Z"))).toBe(true);
    expect(isWeeklyCleanupWindow(new Date("2026-12-28T03:10:00Z"))).toBe(false);
    expect(isWeeklyCleanupWindow(new Date("2026-12-28T04:00:00Z"))).toBe(false);
    expect(isWeeklyCleanupWindow(new Date("2026-12-29T03:05:00Z"))).toBe(false);
    expect(isWeeklyCleanupWindow(new Date("2026-12-27T03:05:00Z"))).toBe(false);
  });
});

describe("zero-hosting migration", () => {
  test("creates otel_traces, dedupe index and both aggregate functions", () => {
    const sql = readFileSync("supabase/migrations/20261229140000_otel_traces.sql", "utf8");
    expect(sql).toContain("create table if not exists public.otel_traces");
    expect(sql).toContain("otel_traces_dedupe_idx");
    expect(sql).toContain("function public.otel_service_stats");
    expect(sql).toContain("function public.otel_service_edges");
    expect(sql).toContain("service_role");
  });
});
