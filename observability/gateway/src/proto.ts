import { existsSync } from "node:fs";
import path from "node:path";
import * as grpcProtoLoader from "@grpc/proto-loader";
import protobuf from "protobufjs";
import type { GatewayConfig } from "./config";

export type LoadedProto = {
  grpcPackageDef: grpcProtoLoader.PackageDefinition;
  traceService: never;
  exportRequestType: protobuf.Type;
  exportResponseType: protobuf.Type;
};

function resolveProtoFile(config: GatewayConfig): string {
  const candidates = [
    path.join(config.protoDir, "collector.proto"),
    path.join(__dirname, "..", "proto", "collector.proto"),
    path.join(__dirname, "..", "..", "proto", "collector.proto"),
    path.join(process.cwd(), "proto", "collector.proto"),
    path.join(process.cwd(), "observability", "gateway", "proto", "collector.proto"),
  ];
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error(`collector.proto not found (looked in: ${candidates.join(", ")})`);
  return found;
}

export function loadProto(config: GatewayConfig): LoadedProto {
  const file = resolveProtoFile(config);
  const dir = path.dirname(file);
  const root = protobuf.loadSync(file);
  const grpcPackageDef = grpcProtoLoader.loadSync(file, {
    keepCase: true,
    longs: String,
    enums: String,
    defaults: true,
    includeDirs: [dir],
  });
  const key = "opentelemetry.proto.collector.trace.v1.TraceService";
  const traceService = (grpcPackageDef as Record<string, unknown>)[key];
  if (!traceService) throw new Error(`TraceService not found in proto definition`);
  return {
    grpcPackageDef,
    traceService: traceService as never,
    exportRequestType: root.lookupType("opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest"),
    exportResponseType: root.lookupType("opentelemetry.proto.collector.trace.v1.ExportTraceServiceResponse"),
  };
}
