import { createFileRoute } from "@tanstack/react-router";

/** One-off runtime probe: what execution context does a handler receive? */
export const Route = createFileRoute("/api/internal/context-probe")({
  server: {
    handlers: {
      GET: async ({ context }: { context?: Record<string, unknown> }) => {
        const keys = context ? Object.keys(context) : [];
        const cloudflare = (context?.["cloudflare"] ?? {}) as Record<string, unknown>;
        const inner = (cloudflare["context"] ?? {}) as Record<string, unknown>;
        return Response.json({
          contextKeys: keys,
          cloudflareKeys: Object.keys(cloudflare),
          innerKeys: Object.keys(inner),
          hasWaitUntil: typeof inner["waitUntil"] === "function",
          hasCtx: Boolean(cloudflare["ctx"]),
          ctxKeys: cloudflare["ctx"] ? Object.keys(cloudflare["ctx"] as Record<string, unknown>) : [],
        });
      },
    },
  },
});