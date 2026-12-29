import http from "node:http";
import { tenantForHeaders } from "./auth";
import type { SpanBatcher } from "./batcher";
import type { GatewayConfig } from "./config";
import { normalizeExportRequest, type SpanRow } from "./otlp";
import type { LoadedProto } from "./proto";

const MAX_BODY_BYTES = 32 * 1024 * 1024;

export function createGatewayHttpServer(
  config: GatewayConfig,
  batcher: SpanBatcher,
  proto: LoadedProto,
): http.Server {
  return http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && (url.pathname === "/health" || url.pathname === "/")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, service: "napier-otel-gateway" }));
      return;
    }
    if (req.method !== "POST" || url.pathname !== "/v1/traces") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
      return;
    }
    const tenant = tenantForHeaders(req.headers, config);
    if (!tenant) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        res.writeHead(413, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "payload too large" }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const body = Buffer.concat(chunks);
        const contentType = req.headers["content-type"] ?? "";
        const isProto = contentType.includes("protobuf") || contentType.includes("octet-stream");
        let rows: SpanRow[];
        if (!body.length) {
          rows = [];
        } else if (isProto) {
          const decoded = proto.exportRequestType.decode(body);
          const obj = proto.exportRequestType.toObject(decoded, {
            longs: String,
            enums: String,
            defaults: true,
          });
          rows = normalizeExportRequest(obj, tenant);
        } else {
          rows = normalizeExportRequest(JSON.parse(body.toString("utf8")), tenant);
        }
        if (!batcher.push(rows)) {
          res.writeHead(503, { "content-type": "application/json", "retry-after": "1" });
          res.end(JSON.stringify({ error: "ingestion overloaded" }));
          return;
        }
        if (isProto) {
          const bytes = proto.exportResponseType.encode(proto.exportResponseType.create({})).finish();
          res.writeHead(200, { "content-type": "application/x-protobuf" });
          res.end(Buffer.from(bytes));
        } else {
          res.writeHead(200, { "content-type": "application/json" });
          res.end("{}");
        }
      } catch {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "invalid OTLP payload" }));
      }
    });
  });
}
