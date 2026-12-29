import { SpanBatcher } from "./batcher";
import { insertSpans } from "./clickhouse";
import { loadConfig } from "./config";
import { startGrpcServer } from "./grpc";
import { loadProto } from "./proto";
import { createGatewayHttpServer } from "./server";

async function main() {
  const config = loadConfig();
  const proto = loadProto(config);
  const batcher = new SpanBatcher((rows) => insertSpans(rows, config), {
    maxSize: config.batchMaxSize,
    flushMs: config.flushMs,
    maxBuffered: config.maxBuffered,
  });
  const httpServer = createGatewayHttpServer(config, batcher, proto);
  const grpcServer = startGrpcServer(config, batcher, proto);

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(config.httpPort, "0.0.0.0", resolve);
  });
  console.log(
    JSON.stringify({
      event: "otel.gateway_listening",
      httpPort: config.httpPort,
      grpcPort: config.grpcPort,
      tenants: config.tenants.size,
      unauthenticated: config.allowUnauthenticated,
    }),
  );

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(JSON.stringify({ event: "otel.gateway_shutdown", signal }));
    grpcServer.tryShutdown(() => undefined);
    httpServer.close(async () => {
      await batcher.close();
      process.exit(0);
    });
    // Never hang a rolling deploy: force-exit after the flush deadline.
    setTimeout(() => process.exit(0), 10_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((cause) => {
  console.error(
    JSON.stringify({
      event: "otel.gateway_failed",
      error: cause instanceof Error ? cause.message : "unknown startup error",
    }),
  );
  process.exit(1);
});
