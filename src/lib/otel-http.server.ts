import protobuf from "protobufjs";
import { normalizeExportRequest } from "../../observability/gateway/src/otlp";
import {
  ingestConfigured,
  insertSpansToSupabase,
  tenantForIngestKey,
} from "@/lib/otel-ingestion.server";
import commonProto from "../../observability/gateway/proto/common.proto?raw";
import resourceProto from "../../observability/gateway/proto/resource.proto?raw";
import traceProto from "../../observability/gateway/proto/trace.proto?raw";
import collectorProto from "../../observability/gateway/proto/collector.proto?raw";

/**
 * Shared OTLP/HTTP handler served at both /v1/traces (standard collector
 * path) and /api/v1/traces. Authenticates by tenant API key, accepts
 * OTLP/JSON and OTLP/protobuf, bulk-inserts into Supabase otel_traces.
 */

const MAX_BODY_BYTES = 10 * 1024 * 1024;

let cached: { req: protobuf.Type; res: protobuf.Type } | null = null;
function loadTypes() {
  if (cached) return cached;
  const root = new protobuf.Root();
  root.resolvePath = (_origin: string, target: string) => target;
  const files: Record<string, string> = {
    "common.proto": commonProto,
    "resource.proto": resourceProto,
    "trace.proto": traceProto,
    "collector.proto": collectorProto,
  };
  for (const name of ["common.proto", "resource.proto", "trace.proto", "collector.proto"])
    protobuf.parse(files[name]!, root, { keepCase: true });
  cached = {
    req: root.lookupType("opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest"),
    res: root.lookupType("opentelemetry.proto.collector.trace.v1.ExportTraceServiceResponse"),
  };
  return cached;
}

export async function handleOtlpTracesPost(request: Request): Promise<Response> {
  if (!ingestConfigured())
    return Response.json(
      { error: "OTLP ingestion is not configured (set OTEL_API_KEYS on the deployment)." },
      { status: 503 },
    );
  const apiKey =
    request.headers.get("x-api-key") ??
    /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  const tenant = tenantForIngestKey(apiKey?.trim() || null);
  if (!tenant) return Response.json({ error: "unauthorized" }, { status: 401 });

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_BODY_BYTES)
    return Response.json({ error: "payload too large" }, { status: 413 });
  const buffer = await request.arrayBuffer();
  if (buffer.byteLength > MAX_BODY_BYTES)
    return Response.json({ error: "payload too large" }, { status: 413 });

  const contentType = request.headers.get("content-type") ?? "";
  const isProto = contentType.includes("protobuf") || contentType.includes("octet-stream");
  try {
    let rows;
    if (buffer.byteLength === 0) {
      rows = [];
    } else if (isProto) {
      const { req } = loadTypes();
      const decoded = req.decode(new Uint8Array(buffer));
      const obj = req.toObject(decoded, { longs: String, enums: String, defaults: true });
      rows = normalizeExportRequest(obj, tenant);
    } else {
      rows = normalizeExportRequest(JSON.parse(new TextDecoder().decode(buffer)), tenant);
    }
    await insertSpansToSupabase(rows);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "invalid OTLP payload";
    const status = /table is missing|Could not store spans/.test(message) ? 503 : 400;
    return Response.json({ error: message }, { status });
  }

  if (isProto) {
    const { res } = loadTypes();
    const bytes = res.encode(res.create({})).finish();
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: { "content-type": "application/x-protobuf" },
    });
  }
  return Response.json({}, { status: 200 });
}
