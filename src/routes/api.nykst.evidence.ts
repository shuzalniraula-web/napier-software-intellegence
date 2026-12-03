import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { buildEvidence } from "@/lib/evidence";
import { loadConsequenceLessons } from "@/lib/consequence-memory.server";
import type { RepoAnalysis, RepoHistory } from "@/lib/analysis/types";

/** Plain-language evidence for one file, from real stored analysis and outcomes. */
export const Route = createFileRoute("/api/nykst/evidence")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const repository = url.searchParams.get("repository") ?? "";
        const path = url.searchParams.get("path") ?? "";
        if (!path)
          return Response.json({ error: "Pass a path." }, { status: 400 });

        // With no repository chosen, use the most recently analysed one —
        // the same default Nykst's MCP tools use.
        let repoName = repository;
        if (!repoName) {
          const latest = await supabaseAdmin
            .from("repository_ingestions")
            .select("repository_full_name")
            .eq("provider", "github")
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          repoName = String(latest.data?.repository_full_name ?? "");
        }
        if (!repoName)
          return Response.json({ error: "No repository has been analysed yet." }, { status: 404 });

        const { data, error } = await supabaseAdmin
          .from("repository_ingestions")
          .select("payload")
          .eq("provider", "github")
          .eq("repository_full_name", repoName)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error || !data?.payload)
          return Response.json({ error: "No analysis found for this repository." }, { status: 404 });
        const payload = data.payload as { analysis?: RepoAnalysis; history?: RepoHistory };
        if (!payload.analysis)
          return Response.json({ error: "This repository has no code analysis yet." }, { status: 404 });

        const links = await supabaseAdmin
          .from("team_workspace_repositories")
          .select("workspace_id")
          .eq("repository_full_name", repoName)
          .limit(20);
        const workspaceIds = [...new Set((links.data ?? []).map((row) => String(row.workspace_id)))];
        const [lessons, outcomeRows] = await Promise.all([
          Promise.all(
            workspaceIds.slice(0, 3).map((id) => loadConsequenceLessons(id).catch(() => [])),
          ).then((lists) => lists.flat()),
          supabaseAdmin
            .from("nykst_activation_events")
            .select("props, created_at")
            .eq("event", "change_outcome")
            .order("created_at", { ascending: false })
            .limit(400)
            .then((result) => result.data ?? []),
        ]);
        const outages = outcomeRows
          .filter((row) => {
            const props = row.props as Record<string, unknown>;
            const paths = Array.isArray(props["paths"]) ? (props["paths"] as string[]) : [];
            const error =
              String(props["severity"] ?? "") === "error" ||
              String(props["severity"] ?? "") === "critical" ||
              /fail|error|rollback|incident/i.test(String(props["summary"] ?? ""));
            // Only outcomes that actually name a file can be tied to this
            // area — a repository-wide failure is not evidence about a path.
            const leaf = path.split("/").pop() ?? "";
            return error && paths.length > 0 && paths.some((item) => item.includes(leaf));
          })
          .slice(0, 4)
          .map((row) => {
            const props = row.props as Record<string, unknown>;
            return { summary: String(props["summary"] ?? "A failure was observed"), at: String(row.created_at) };
          });

        return Response.json(
          buildEvidence({ ...payload, repository: repoName, path, lessons, outages }),
        );
      },
    },
  },
});