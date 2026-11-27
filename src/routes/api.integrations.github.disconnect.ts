import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";

/** Explicit manual removal of this browser's GitHub connection. */
export const Route = createFileRoute("/api/integrations/github/disconnect")({
  server: {
    handlers: {
      POST: async () =>
        json(
          { ok: true },
          {
            headers: {
              "set-cookie":
                "nykst_github_token=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
            },
          },
        ),
    },
  },
});
