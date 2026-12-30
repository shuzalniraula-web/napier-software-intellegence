import { timingSafeEqual } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { retuneWorkspacesForRepository } from "@/lib/guard-learning.server";
import { json } from "@/lib/integrations/github";

function authorized(request: Request) {
  const expected =
    (process.env["NAPIER_INTERNAL_SECRET"] ?? process.env["NYKST_INTERNAL_SECRET"])?.trim() || (process.env["NAPIER_BYOK_SECRET"] ?? process.env["NYKST_BYOK_SECRET"])?.trim() || "";
  const received = (request.headers.get("x-napier-internal") ?? request.headers.get("x-nykst-internal")) ?? "";
  if (!expected || !received) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Internal endpoint for the durable Go worker. Never called from browsers. */
export const Route = createFileRoute("/api/internal/retune")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!authorized(request)) return json({ error: "Unauthorized." }, { status: 401 });
        try {
          const raw = await request.text();
          if (raw.length > 16_384) return json({ error: "Payload too large." }, { status: 413 });
          const body = JSON.parse(raw) as { repository?: unknown };
          const repository = typeof body.repository === "string" ? body.repository.trim() : "";
          if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repository))
            return json({ error: "Invalid repository." }, { status: 400 });
          const applied = await retuneWorkspacesForRepository(repository);
          return json({ applied: applied.length });
        } catch (error) {
          return json(
            { error: error instanceof Error ? error.message : "Retune failed." },
            { status: 500 },
          );
        }
      },
    },
  },
});
