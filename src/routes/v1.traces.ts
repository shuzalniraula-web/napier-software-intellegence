import { createFileRoute } from "@tanstack/react-router";
import { handleOtlpTracesPost } from "@/lib/otel-http.server";

/**
 * POST /v1/traces — standard OTLP/HTTP ingestion endpoint on the Napier
 * Worker (zero-hosting path). Point collectors/SDKs at
 * https://napier-software-intelligence.shuzalniraula.workers.dev/v1/traces
 * with header X-API-Key (or Authorization: Bearer) from OTEL_API_KEYS.
 */
export const Route = createFileRoute("/v1/traces")({
  server: {
    handlers: {
      POST: ({ request }) => handleOtlpTracesPost(request),
    },
  },
});
