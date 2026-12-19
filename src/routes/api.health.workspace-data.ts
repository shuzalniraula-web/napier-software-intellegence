import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { loadWorkspaceContext } from "@/lib/team-workspaces.server";

/**
 * Aggregate-only diagnostic for one workspace: how much REAL evidence is
 * available to the Team Graph pillars. Counts only — no paths, no repo
 * names, no secrets. Uses the worker's real credentials.
 */
export const Route = createFileRoute("/api/health/workspace-data")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const workspaceId = new URL(request.url).searchParams.get("workspaceId") ?? "";
          if (!/^[0-9a-f-]{36}$/i.test(workspaceId))
            return json({ error: "A workspaceId is required." }, { status: 400 });
          const rows = await loadWorkspaceContext(workspaceId);
          let analyzed = 0;
          let files = 0;
          let services = 0;
          let resources = 0;
          let envVars = 0;
          let exports = 0;
          let historyCommits = 0;
          let pullRequests = 0;
          let internalEdges = 0;
          for (const row of rows as Array<{ context?: unknown }>) {
            const ctx =
              row.context && typeof row.context === "object" && !Array.isArray(row.context)
                ? (row.context as Record<string, unknown>)
                : {};
            const analysis =
              ctx["analysis"] && typeof ctx["analysis"] === "object"
                ? (ctx["analysis"] as Record<string, unknown>)
                : {};
            const analysisFiles = Array.isArray(analysis["files"]) ? analysis["files"] : [];
            if (analysisFiles.length) analyzed += 1;
            files += analysisFiles.length;
            services += Array.isArray(analysis["services"]) ? analysis["services"].length : 0;
            resources += Array.isArray(analysis["resources"]) ? analysis["resources"].length : 0;
            envVars += Array.isArray(analysis["envVars"]) ? analysis["envVars"].length : 0;
            for (const raw of analysisFiles) {
              const file = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
              exports += Array.isArray(file["exports"]) ? file["exports"].length : 0;
              internalEdges += Array.isArray(file["imports"])
                ? (file["imports"] as unknown[]).filter((imp) => {
                    const i = imp && typeof imp === "object" ? (imp as Record<string, unknown>) : {};
                    return i["kind"] === "internal";
                  }).length
                : 0;
            }
            const history =
              ctx["history"] && typeof ctx["history"] === "object"
                ? (ctx["history"] as Record<string, unknown>)
                : {};
            historyCommits += Array.isArray(history["commits"]) ? history["commits"].length : 0;
            pullRequests += Array.isArray(history["pullRequests"]) ? history["pullRequests"].length : 0;
          }
          const signals = await supabaseAdmin
            .from("workspace_signals")
            .select("id", { count: "exact", head: true })
            .eq("workspace_id", workspaceId);
          const lessons = await supabaseAdmin
            .from("nykst_consequence_memory")
            .select("id", { count: "exact", head: true })
            .eq("workspace_id", workspaceId);
          const incidents = await supabaseAdmin
            .from("consequence_memories")
            .select("id", { count: "exact", head: true })
            .eq("workspace_id", workspaceId);
          return json({
            contextRows: rows.length,
            analyzedRepos: analyzed,
            analysisFiles: files,
            exports,
            internalEdges,
            services,
            resources,
            envVars,
            historyCommits,
            pullRequests,
            signals: signals.count ?? 0,
            lessons: lessons.count ?? 0,
            incidents: incidents.count ?? 0,
            note: "Counts only; no repository identifiers or paths exposed.",
          });
        } catch (error) {
          return json({
            error: error instanceof Error ? error.message : "unavailable",
          });
        }
      },
    },
  },
});
