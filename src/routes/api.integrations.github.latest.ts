import { createFileRoute } from "@tanstack/react-router";
import { githubError, githubToken, githubUser, json } from "@/lib/integrations/github";

export const Route = createFileRoute("/api/integrations/github/latest")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        // A missing or dead connection is reported distinctly from "no data yet":
        // the client needs to know to offer a reconnect instead of reporting
        // that nothing is connected.
        const token = githubToken(request);
        if (!token)
          return json(
            { error: "Connect GitHub first.", code: "github_not_connected" },
            { status: 401 },
          );
        let user;
        try {
          user = await githubUser(token);
        } catch {
          // The token exists but GitHub rejects it (revoked/expired). Say that
          // plainly: the stored analysis is still there, the connection is not.
          return json(
            {
              error:
                "Your GitHub connection expired. Reconnect to load your saved repository analysis — nothing has been deleted.",
              code: "github_token_expired",
            },
            { status: 409 },
          );
        }
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { data, error } = await supabaseAdmin
            .from("repository_ingestions")
            .select(
              "id, provider, provider_username, repository_full_name, status, payload, created_at",
            )
            .eq("provider", "github")
            .eq("provider_user_id", String(user.id))
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          if (error) throw new Error(`Could not load repository snapshot: ${error.message}`);
          return json({ ingestion: data });
        } catch (error) {
          return githubError(error);
        }
      },
    },
  },
});
