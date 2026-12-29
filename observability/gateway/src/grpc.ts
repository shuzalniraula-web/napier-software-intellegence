import * as grpc from "@grpc/grpc-js";
import { tenantForHeaders } from "./auth";
import type { SpanBatcher } from "./batcher";
import type { GatewayConfig } from "./config";
import { normalizeExportRequest } from "./otlp";
import type { LoadedProto } from "./proto";

export function startGrpcServer(
  config: GatewayConfig,
  batcher: SpanBatcher,
  proto: LoadedProto,
): grpc.Server {
  const server = new grpc.Server();
  const serviceDef = proto.traceService as unknown as grpc.ServiceDefinition;
  server.addService(serviceDef, {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Export: (call: any, callback: any) => {
      const tenant = tenantForHeaders(call.metadata.getMap(), config);
      if (!tenant) {
        const err = new Error("unauthenticated") as Error & { code?: number };
        err.code = grpc.status.UNAUTHENTICATED;
        callback(err, null as never);
        return;
      }
      const rows = normalizeExportRequest(call.request, tenant);
      if (!batcher.push(rows)) {
        const err = new Error("ingestion overloaded") as Error & { code?: number };
        err.code = grpc.status.RESOURCE_EXHAUSTED;
        callback(err, null as never);
        return;
      }
      callback(null, {});
    },
  });
  server.bindAsync(
    `0.0.0.0:${config.grpcPort}`,
    grpc.ServerCredentials.createInsecure(),
    (err) => {
      if (err) {
        console.error(JSON.stringify({ event: "otel.grpc_bind_failed", error: err.message }));
        process.exit(1);
      }
      console.log(JSON.stringify({ event: "otel.grpc_listening", port: config.grpcPort }));
    },
  );
  return server;
}
