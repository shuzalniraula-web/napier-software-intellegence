import { createFileRoute } from "@tanstack/react-router";
import { loadSafetyTrend } from "@/lib/safety-trend.server";
import { cachedRead } from "@/lib/read-cache";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { callerKey, rateLimited } from "@/lib/public-api-limit";

/** Is this company measurably getting safer? Read from stored events. */
export const Route = createFileRoute("/api/safer")({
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
          return Response.json({ error: "No repository has been analysed yet." }, { status: 404 });
        try {
          return Response.json(
            await cachedRead(`safer:${repository}`, () => loadSafetyTrend(repository)),
          );
        } catch (error) {
          return Response.json(
            { error: error instanceof Error ? error.message : "Could not measure safety." },
            { status: 500 },
          );
        }
      },
    },
  },
});