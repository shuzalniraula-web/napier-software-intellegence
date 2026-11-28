import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { githubToken, githubUser, json } from "@/lib/integrations/github";
import { assertSameOrigin } from "@/lib/team-workspaces.server";

const EVENT = /^[a-z][a-z0-9_]{1,47}$/;
const SESSION = /^[A-Za-z0-9_-]{16,64}$/;

export const Route = createFileRoute("/api/analytics/event")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          assertSameOrigin(request);
          const length = Number(request.headers.get("content-length") ?? 0);
          if (length > 8_192) return json({ error: "Event too large." }, { status: 413 });
          const body = (await request.json()) as {
            event?: string;
            sessionId?: string;
            props?: unknown;
            path?: string;
          };
          if (!body.event || !EVENT.test(body.event) || !body.sessionId || !SESSION.test(body.sessionId))
            return json({ error: "Invalid activation event." }, { status: 400 });

          let userId: string | null = null;
          try {
            const token = githubToken(request);
            if (token) userId = String((await githubUser(token)).id);
          } catch {
            /* anonymous visitors still count */
          }
          const props =
            body.props && typeof body.props === "object" && !Array.isArray(body.props)
              ? (body.props as Record<string, unknown>)
              : {};
          const table = (
            supabaseAdmin as unknown as {
              from(name: string): {
                insert(row: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
              };
            }
          ).from("nykst_activation_events");
          const { error: insertError } = await table.insert({
            session_id: body.sessionId,
            github_user_id: userId,
            event: body.event,
            props,
            path: typeof body.path === "string" ? body.path.slice(0, 240) : null,
          });
          if (insertError)
            return json(
              { error: "Apply 20261126130000_activation_events.sql first." },
              { status: 503 },
            );
          return json({ ok: true });
        } catch {
          return json({ ok: false }, { status: 400 });
        }
      },
    },
  },
});
