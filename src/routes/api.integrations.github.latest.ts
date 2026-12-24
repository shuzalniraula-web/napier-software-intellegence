import { createFileRoute } from "@tanstack/react-router";
import { githubError, githubToken, githubUser, json } from "@/lib/integrations/github";

export const Route = createFileRoute("/api/integrations/github/latest")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        // The stored analysis is readable without a connection (the evidence
        // and pre-commit guard endpoints read it the same way), so a missing
        // or dead GitHub connection falls back to the latest stored ingestion
        // instead of hiding the data. connectionProblem tells the client the
        // connection is still not available, so it can say so.
        let user;
        let connectionProblem = null;
        const token = githubToken(request);
        if (!token) {
          connectionProblem = { code: "github_not_connected", error: "Connect GitHub first." };
        } else {
          try {
            user = await githubUser(token);
          } catch {
            // The token exists but GitHub rejects it (revoked/expired).
            connectionProblem = {
              code: "github_token_expired",
              error:
                "Your GitHub connection expired. Reconnect to load your saved repository analysis — nothing has been deleted.",
            };
          }
        }
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const base = supabaseAdmin
            .from("repository_ingestions")
            .select(
              "id, provider, provider_username, repository_full_name, status, payload, created_at",
            )
            .eq("provider", "github");
          // With a valid token, only that user's ingestion is returned.
          // Without one, the latest stored ingestion is used.
          const query = user ? base.eq("provider_user_id", String(user.id)) : base;
          const { data, error } = await query
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          if (error) throw new Error(`Could not load repository snapshot: ${error.message}`);
          const body: { ingestion: unknown; connectionProblem?: { code: string; error: string } } = {
            ingestion: data,
          };
          if (connectionProblem) body.connectionProblem = connectionProblem;
          return json(body);
        } catch (error) {
          return githubError(error);
        }
      },
    },
  },
});
