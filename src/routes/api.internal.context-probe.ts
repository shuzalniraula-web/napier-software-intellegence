import { createFileRoute } from "@tanstack/react-router";

/** One-off runtime probe: does the request carry the execution context? */
export const Route = createFileRoute("/api/internal/context-probe")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        return Response.json({
          hasWaitUntil: typeof (request as { waitUntil?: unknown }).waitUntil === "function",
          requestKeys: Object.keys(request).slice(0, 20),
          cwd: (() => {
            try {
              return process.cwd();
            } catch {
              return "(unavailable)";
            }
          })(),
        });
      },
    },
  },
});