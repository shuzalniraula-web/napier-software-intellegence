import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

/** Artifact lookup by unguessable capability id. */
export const Route = createFileRoute("/api/artifact/$id")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const { data, error } = await (
          supabaseAdmin as unknown as {
            from(name: string): {
              select(columns: string): {
                eq(column: string, value: string): {
                  maybeSingle(): Promise<{
                    data: { props: Record<string, unknown>; created_at: string } | null;
                    error: unknown;
                  }>;
                };
              };
            };
          }
        )
          .from("nykst_activation_events")
          .select("props, created_at")
          .eq("session_id", `artifact-${params.id}`)
          .maybeSingle();
        if (error || !data?.props)
          return Response.json({ error: "This artifact was not found." }, { status: 404 });
        return Response.json({ artifact: data.props, createdAt: data.created_at });
      },
    },
  },
});