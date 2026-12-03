import { createFileRoute } from "@tanstack/react-router";
import { loadLoopStatus } from "@/lib/loop-status.server";
import { cachedRead } from "@/lib/read-cache";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { callerKey, rateLimited } from "@/lib/public-api-limit";

/**
 * The loop, read from real events. Works without a session: a first-time
 * visitor sees the chain for the most recently analysed repository rather than
 * a login wall.
 */
export const Route = createFileRoute("/api/loop")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        const url = new URL(request.url);
        const requested = url.searchParams.get("repository") ?? "";
        let repository = requested;
        if (!repository) {
          const latest = await supabaseAdmin
            .from("repository_ingestions")
            .select("repository_full_name")
            .eq("provider", "github")
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          repository = String(latest.data?.repository_full_name ?? "");
        }
        if (!repository)
          return Response.json(
            { error: "No repository has been analysed yet." },
            { status: 404 },
          );
        try {
          return Response.json(await cachedRead(`loop:${repository}`, () => loadLoopStatus(repository)));
        } catch (error) {
          return Response.json(
            { error: error instanceof Error ? error.message : "Could not read the loop." },
            { status: 500 },
          );
        }
      },
    },
  },
});