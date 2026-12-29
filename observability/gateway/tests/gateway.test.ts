import { describe, expect, test } from "bun:test";
import { tenantForHeaders, tenantForKey } from "../src/auth";
import { SpanBatcher } from "../src/batcher";
import { loadConfig } from "../src/config";
import { normalizeExportRequest, type SpanRow } from "../src/otlp";

const row = (name: string): SpanRow =>
  ({
    TenantId: "default",
    Timestamp: new Date().toISOString(),
    TraceId: "t",
    SpanId: name,
    ParentSpanId: "",
    TraceFlags: 1,
    ServiceName: "svc",
    SpanName: name,
    SpanKind: "SERVER",
    DurationMs: 1,
    StatusCode: 0,
    StatusMessage: "",
    HttpMethod: "",
    HttpRoute: "",
    HttpStatusCode: 0,
    RpcSystem: "",
    RpcService: "",
    RpcMethod: "",
    MessagingSystem: "",
    MessagingDestination: "",
    PeerServiceName: "",
    ResourceAttributes: {},
    SpanAttributes: {},
  }) as SpanRow;

describe("tenant auth", () => {
  test("maps keys to tenants and rejects unknown keys", () => {
    process.env["OTEL_API_KEYS"] = "key-a:tenant-a,key-b:tenant-b";
    delete process.env["OTEL_API_KEY"];
    delete process.env["OTEL_ALLOW_UNAUTHENTICATED"];
    const config = loadConfig();
    expect(tenantForKey("key-a", config)).toBe("tenant-a");
    expect(tenantForHeaders({ authorization: "Bearer key-b" }, config)).toBe("tenant-b");
    expect(tenantForHeaders({ "x-api-key": "key-a" }, config)).toBe("tenant-a");
    expect(tenantForKey("wrong", config)).toBeNull();
    expect(tenantForKey(undefined, config)).toBeNull();
  });

  test("fails closed without any keys unless explicitly unauthenticated", () => {
    delete process.env["OTEL_API_KEYS"];
    delete process.env["OTEL_API_KEY"];
    delete process.env["OTEL_ALLOW_UNAUTHENTICATED"];
    expect(() => loadConfig()).toThrow(/No tenant API keys/);
    process.env["OTEL_ALLOW_UNAUTHENTICATED"] = "1";
    expect(tenantForKey(undefined, loadConfig())).toBe("default");
    delete process.env["OTEL_ALLOW_UNAUTHENTICATED"];
  });
});

describe("SpanBatcher", () => {
  test("flushes on size, on close, and refuses beyond the buffer cap", async () => {
    const batches: number[] = [];
    const batcher = new SpanBatcher(
      async (rows) => {
        batches.push(rows.length);
      },
      { maxSize: 2, flushMs: 60_000, maxBuffered: 5 },
    );
    expect(batcher.push([row("a")])).toBe(true);
    expect(batcher.push([row("b")])).toBe(true); // size trigger
    await batcher.close();
    expect(batches).toEqual([2]);

    const capped = new SpanBatcher(async () => {}, { maxSize: 100, flushMs: 60_000, maxBuffered: 2 });
    expect(capped.push([row("a"), row("b")])).toBe(true);
    expect(capped.push([row("c")])).toBe(false);
    expect(capped.dropped).toBe(1);
    await capped.close();
  });
});

const jsonSample = {
  resourceSpans: [
    {
      resource: {
        attributes: [{ key: "service.name", value: { stringValue: "checkout-api" } }],
      },
      scopeSpans: [
        {
          spans: [
            {
              traceId: "AA11BB22CC33DD44EE55FF66AA77BB88",
              spanId: "1111222233334444",
              name: "POST /checkout",
              kind: 2,
              startTimeUnixNano: "1767000000000000000",
              endTimeUnixNano: "1767000000120000000",
              attributes: [
                { key: "http.route", value: { stringValue: "/checkout" } },
                { key: "http.status_code", value: { intValue: "502" } },
              ],
              status: { code: 2, message: "boom" },
            },
          ],
        },
      ],
    },
  ],
};

describe("OTLP JSON normalization", () => {
  test("maps resource, kind, duration, http and status fields", () => {
    const rows = normalizeExportRequest(jsonSample, "tenant-a");
    expect(rows.length).toBe(1);
    const [r] = rows;
    expect(r!.TenantId).toBe("tenant-a");
    expect(r!.ServiceName).toBe("checkout-api");
    expect(r!.SpanKind).toBe("SERVER");
    expect(r!.TraceId).toBe("aa11bb22cc33dd44ee55ff66aa77bb88");
    expect(r!.DurationMs).toBeCloseTo(120, 3);
    expect(r!.HttpRoute).toBe("/checkout");
    expect(r!.HttpStatusCode).toBe(502);
    expect(r!.StatusCode).toBe(2);
  });
});

describe("OTLP protobuf-decoded normalization", () => {
  test("handles snake_case keys, byte ids and enum names", () => {
    const hex = "aa11bb22cc33dd44ee55ff66aa77bb88";
    const bytes = Uint8Array.from(Buffer.from(hex, "hex"));
    const protoSample = {
      resource_spans: [
        {
          resource: {
            attributes: [{ key: "service.name", value: { string_value: "payments" } }],
          },
          scope_spans: [
            {
              spans: [
                {
                  trace_id: bytes,
                  span_id: bytes.subarray(0, 8),
                  parent_span_id: bytes.subarray(8, 16),
                  name: "charge",
                  kind: "SPAN_KIND_CLIENT",
                  start_time_unix_nano: "1767000000000000000",
                  end_time_unix_nano: "1767000000050000000",
                  attributes: [
                    { key: "messaging.system", value: { string_value: "kafka" } },
                    { key: "messaging.destination.name", value: { string_value: "orders" } },
                    { key: "peer.service.name", value: { string_value: "billing" } },
                  ],
                  status: { code: "STATUS_CODE_ERROR", message: "nope" },
                },
              ],
            },
          ],
        },
      ],
    };
    const rows = normalizeExportRequest(protoSample, "default");
    expect(rows.length).toBe(1);
    expect(rows[0]!.ServiceName).toBe("payments");
    expect(rows[0]!.SpanKind).toBe("CLIENT");
    expect(rows[0]!.StatusCode).toBe(2);
    expect(rows[0]!.MessagingSystem).toBe("kafka");
    expect(rows[0]!.MessagingDestination).toBe("orders");
    expect(rows[0]!.PeerServiceName).toBe("billing");
    expect(rows[0]!.TraceId).toBe(hex);
    expect(rows[0]!.DurationMs).toBeCloseTo(50, 3);
  });
});
