/**
 * OTLP → ClickHouse row normalization.
 *
 * Accepts both the JSON encoding (ExportTraceServiceRequest as JSON) and
 * the protobuf-decoded object (proto-loader, keepCase + longs-as-string),
 * which differ in key casing, id encoding (hex string vs bytes), and enum
 * representation (number vs name). Everything collapses to one SpanRow
 * shape matching observability/schema.sql columns.
 */

export type SpanRow = {
  TenantId: string;
  Timestamp: string;
  TraceId: string;
  SpanId: string;
  ParentSpanId: string;
  TraceFlags: number;
  ServiceName: string;
  SpanName: string;
  SpanKind: string;
  DurationMs: number;
  StatusCode: number;
  StatusMessage: string;
  HttpMethod: string;
  HttpRoute: string;
  HttpStatusCode: number;
  RpcSystem: string;
  RpcService: string;
  RpcMethod: string;
  MessagingSystem: string;
  MessagingDestination: string;
  PeerServiceName: string;
  ResourceAttributes: Record<string, string>;
  SpanAttributes: Record<string, string>;
};

type Obj = Record<string, unknown>;

const pick = (obj: Obj, camel: string, snake?: string): unknown => obj[camel] ?? (snake ? obj[snake] : undefined);
const arr = (value: unknown): Obj[] => (Array.isArray(value) ? (value as Obj[]) : []);
const str = (value: unknown): string => (typeof value === "string" ? value : value == null ? "" : String(value));

function flattenValue(value: unknown): string {
  if (value == null) return "";
  if (typeof value !== "object") return String(value);
  const v = value as Obj;
  const direct =
    v["string_value"] ?? v["stringValue"] ??
    v["bool_value"] ?? v["boolValue"] ??
    v["int_value"] ?? v["intValue"] ??
    v["double_value"] ?? v["doubleValue"];
  if (direct !== undefined && direct !== null) return String(direct);
  const array = v["array_value"] ?? v["arrayValue"];
  if (array && typeof array === "object") {
    return arr((array as Obj)["values"]).map((item) => flattenValue(item)).join(",");
  }
  const kvlist = v["kvlist_value"] ?? v["kvlistValue"];
  if (kvlist && typeof kvlist === "object") {
    return arr((kvlist as Obj)["values"])
      .map((item) => `${str(item["key"])}=${flattenValue(item["value"])}`)
      .join(",");
  }
  return "";
}

export function attributesToMap(list: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of arr(list)) {
    const key = str(item["key"]);
    if (key) out[key] = flattenValue(item["value"]);
  }
  return out;
}

function idToHex(value: unknown): string {
  if (typeof value === "string") return value.toLowerCase();
  if (value instanceof Uint8Array) return Buffer.from(value).toString("hex");
  if (Array.isArray(value)) return Buffer.from(value as number[]).toString("hex");
  return "";
}

const KIND_BY_NUMBER: Record<number, string> = {
  1: "INTERNAL",
  2: "SERVER",
  3: "CLIENT",
  4: "PRODUCER",
  5: "CONSUMER",
};

export function normalizeKind(raw: unknown): string {
  if (typeof raw === "number") return KIND_BY_NUMBER[raw] ?? "INTERNAL";
  if (typeof raw === "string") {
    const cleaned = raw.replace(/^SPAN_KIND_/, "").toUpperCase();
    return ["SERVER", "CLIENT", "PRODUCER", "CONSUMER", "INTERNAL"].includes(cleaned)
      ? cleaned
      : "INTERNAL";
  }
  return "INTERNAL";
}

export function normalizeStatusCode(raw: unknown): number {
  if (typeof raw === "number") return raw === 2 ? 2 : raw === 1 ? 1 : 0;
  if (typeof raw === "string") {
    const cleaned = raw.replace(/^STATUS_CODE_/, "").toUpperCase();
    return cleaned === "ERROR" ? 2 : cleaned === "OK" ? 1 : 0;
  }
  return 0;
}

function nanoToIso(raw: unknown): { iso: string; ns: bigint } {
  let ns = 0n;
  try {
    ns = BigInt(typeof raw === "string" || typeof raw === "number" ? String(raw) : "0");
  } catch {
    ns = 0n;
  }
  const ms = Number(ns / 1_000_000n);
  return { iso: new Date(ms).toISOString(), ns };
}

export function normalizeExportRequest(input: unknown, tenantId: string): SpanRow[] {
  if (!input || typeof input !== "object") return [];
  const root = input as Obj;
  const rows: SpanRow[] = [];
  for (const resourceSpan of arr(pick(root, "resourceSpans", "resource_spans"))) {
    const resource = (pick(resourceSpan, "resource") as Obj | undefined) ?? {};
    const resourceAttrs = attributesToMap(resource["attributes"]);
    const serviceName =
      resourceAttrs["service.name"] || resourceAttrs["service_name"] || "unknown_service";
    for (const scopeSpan of arr(pick(resourceSpan, "scopeSpans", "scope_spans"))) {
      for (const span of arr(scopeSpan["spans"])) {
        const attrs = attributesToMap(span["attributes"]);
        const start = nanoToIso(pick(span, "startTimeUnixNano", "start_time_unix_nano"));
        const end = nanoToIso(pick(span, "endTimeUnixNano", "end_time_unix_nano"));
        const status = (span["status"] as Obj | undefined) ?? {};
        const httpStatus = Number.parseInt(
          attrs["http.status_code"] ?? attrs["http.response.status_code"] ?? "0",
          10,
        );
        const durationMs =
          end.ns > start.ns ? Number(end.ns - start.ns) / 1_000_000 : 0;
        rows.push({
          TenantId: tenantId,
          Timestamp: start.iso,
          TraceId: idToHex(pick(span, "traceId", "trace_id")),
          SpanId: idToHex(pick(span, "spanId", "span_id")),
          ParentSpanId: idToHex(pick(span, "parentSpanId", "parent_span_id")),
          TraceFlags: Number(pick(span, "traceFlags", "trace_flags") ?? 0) || 0,
          ServiceName: serviceName,
          SpanName: str(span["name"]),
          SpanKind: normalizeKind(span["kind"]),
          DurationMs: durationMs,
          StatusCode: normalizeStatusCode(status["code"]),
          StatusMessage: str(status["message"]),
          HttpMethod: attrs["http.method"] ?? attrs["http.request.method"] ?? "",
          HttpRoute: attrs["http.route"] ?? attrs["url.path"] ?? "",
          HttpStatusCode: Number.isFinite(httpStatus) ? httpStatus : 0,
          RpcSystem: attrs["rpc.system"] ?? "",
          RpcService: attrs["rpc.service"] ?? "",
          RpcMethod: attrs["rpc.method"] ?? "",
          MessagingSystem: attrs["messaging.system"] ?? "",
          MessagingDestination:
            attrs["messaging.destination.name"] ?? attrs["messaging.destination"] ?? "",
          PeerServiceName:
            attrs["peer.service.name"] ?? attrs["net.peer.name"] ?? attrs["server.address"] ?? "",
          ResourceAttributes: resourceAttrs,
          SpanAttributes: attrs,
        });
      }
    }
  }
  return rows;
}
