import { timingSafeEqual } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import { recordMetering, recordObservation } from "@/lib/observability.server";
import { isWorkspaceId } from "@/lib/team-workspaces.server";

function authorized(request: Request) {
  const expected =
    (process.env["NAPIER_INTERNAL_SECRET"] ?? process.env["NYKST_INTERNAL_SECRET"])?.trim() || (process.env["NAPIER_BYOK_SECRET"] ?? process.env["NYKST_BYOK_SECRET"])?.trim() || "";
  const received = (request.headers.get("x-napier-internal") ?? request.headers.get("x-nykst-internal")) ?? "";
  if (!expected || !received) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Internal observation sink for the Worker and the Go learning worker. */
export const Route = createFileRoute("/api/internal/observe")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!authorized(request)) return json({ error: "Unauthorized." }, { status: 401 });
        try {
          const raw = await request.text();
          if (raw.length > 16_384) return json({ error: "Payload too large." }, { status: 413 });
          const body = JSON.parse(raw) as {
            workspaceId?: unknown;
            service?: unknown;
            durationMs?: unknown;
            ok?: unknown;
            metric?: unknown;
            quantity?: unknown;
            unit?: unknown;
          };
          const workspaceId = typeof body.workspaceId === "string" ? body.workspaceId : "";
          if (!isWorkspaceId(workspaceId))
            return json({ error: "Invalid workspace." }, { status: 400 });
          const service = typeof body.service === "string" ? body.service : "unknown";
          const durationMs = Number(body.durationMs ?? 0);
          const ok = body.ok !== false;
          const observed = await recordObservation({ workspaceId, service, durationMs, ok });
          let metered = false;
          if (typeof body.metric === "string" && body.metric) {
            metered = await recordMetering({
              workspaceId,
              metric: body.metric,
              quantity: Number(body.quantity ?? 0),
              unit: typeof body.unit === "string" ? body.unit : "count",
            });
          }
          return json({ observed, metered });
        } catch {
          return json({ error: "Invalid observation." }, { status: 400 });
        }
      },
    },
  },
});
