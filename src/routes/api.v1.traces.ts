import { createFileRoute } from "@tanstack/react-router";
import { handleOtlpTracesPost } from "@/lib/otel-http.server";

// Alias of POST /v1/traces (see src/routes/v1.traces.ts) for clients
// configured with an /api-prefixed base URL.
export const Route = createFileRoute("/api/v1/traces")({
  server: {
    handlers: {
      POST: ({ request }) => handleOtlpTracesPost(request),
    },
  },
});
