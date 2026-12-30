import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { buildEvidence, type PeerRepo } from "@/lib/evidence";
import { aggregateImpacts, impactDetail } from "@/lib/impact-explorer";
import { loadConsequenceLessons } from "@/lib/consequence-memory.server";
import { cachedRead } from "@/lib/read-cache";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import type { RepoAnalysis, RepoHistory } from "@/lib/analysis/types";

/** Plain-language evidence for one file, from real stored analysis and outcomes. */

type SharedContextRow = {
  repository_full_name: string;
  context: {
    analysis?: {
      services?: Array<{ id?: string; files?: string[] }>;
      resources?: Array<{ id?: string; files?: string[] }>;
      cycles?: string[][];
    };
    commits?: Array<{ date?: string; sha?: string }>;
    history?: { commits?: Array<{ date?: string; sha?: string }> };
  } | null;
};

function asClient() {
  return supabaseAdmin as unknown as {
    rpc(
      name: string,
      args: Record<string, unknown>,
    ): Promise<{ data: SharedContextRow[] | null; error: { message: string } | null }>;
    from(name: string): {
      select(columns: string): any;
    };
  };
}

/** Each source is optional evidence: one failing read must not fail the page. */
async function attempt<T>(label: string, run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch (error) {
    console.error("[evidence] source failed", label, error instanceof Error ? error.message : error);
    return fallback;
  }
}

function peerFromRow(row: SharedContextRow): PeerRepo {
  const analysis = row.context?.analysis ?? {};
  const commits = [...(row.context?.commits ?? []), ...(row.context?.history?.commits ?? [])];
  return {
    repository: row.repository_full_name,
    services: (analysis.services ?? [])
      .map((service) => String(service.id ?? ""))
      .filter(Boolean),
    resources: (analysis.resources ?? [])
      .map((resource) => String(resource.id ?? ""))
      .filter(Boolean),
    envVars: [],
    commits: commits
      .filter((commit) => typeof commit.date === "string")
      .map((commit) => ({ date: String(commit.date), sha: commit.sha })),
  };
}

/** Shared handler, also mounted at the legacy /api/nykst/evidence path. */
export async function handleNapierEvidenceGet({ request }: { request: Request }) {
        // This endpoint is public and expensive: it reads the shared workspace
        // context and hundreds of outcomes. Throttle it like the others.
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        const url = new URL(request.url);
        const repository = url.searchParams.get("repository") ?? "";
        const path = url.searchParams.get("path") ?? "";
        // Impact mode lists every recorded failure, so a path is optional there.
        if (!path && url.searchParams.get("impact") !== "1")
          return Response.json({ error: "Pass a path." }, { status: 400 });

        // With no repository chosen, use the most recently analysed one — the
        // same default Napier's MCP tools use.
        let repoName = repository;
        const client = asClient();
        if (!repoName) {
          const latest = await client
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

        const { data, error } = await client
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

        const links = await attempt(
          "workspace links",
          () =>
            client
              .from("team_workspace_repositories")
              .select("workspace_id")
              .eq("repository_full_name", repoName)
              .order("workspace_id", { ascending: true })
              .limit(20),
          { data: null },
        );
        const workspaceIds = [
          ...new Set(
            ((links as { data: Array<Record<string, unknown>> | null }).data ?? []).map((row) =>
              String(row["workspace_id"]),
            ),
          ),
        ];
        const lessons = (
          await attempt(
            "consequence lessons",
            () =>
              Promise.all(
                workspaceIds.slice(0, 3).map((id) => loadConsequenceLessons(id).catch(() => [])),
              ),
            [[]],
          )
        ).flat();

        // The links an agent cannot see alone: which other team repositories
        // share the same service, table or shipping window.
        const peers: PeerRepo[] = [];
        for (const workspaceId of workspaceIds.slice(0, 2)) {
          if (peers.length >= 12) break;
          const shared = await attempt(
            "shared context",
            () =>
              client.rpc("team_workspace_shared_context", {
                p_workspace_id: workspaceId,
                p_repository_names: null,
              }),
            { data: null, error: null },
          );
          for (const row of (shared as { data: SharedContextRow[] | null }).data ?? [])
            if (row.repository_full_name && row.context) peers.push(peerFromRow(row));
        }

        const outcomeRows = await attempt<Array<{ props: unknown; created_at: string }>>(
          "outcomes",
          () =>
            client
              .from("nykst_activation_events")
              .select("props, created_at")
              .eq("event", "change_outcome")
              .order("created_at", { ascending: false })
              .limit(400)
              .then(
                (result: { data?: Array<{ props: unknown; created_at: string }> }) =>
                  result.data ?? [],
              ),
          [],
        );

        const outages = outcomeRows
          .filter((row) => {
            const props = row.props as Record<string, unknown>;
            const paths = Array.isArray(props["paths"]) ? (props["paths"] as string[]) : [];
            const severity = String(props["severity"] ?? "");
            const summary = String(props["summary"] ?? "");
            const failure =
              severity === "error" ||
              severity === "critical" ||
              /fail|error|rollback|incident/i.test(summary);
            // Only outcomes that actually name a file can be tied to this area.
            const leaf = path.split("/").pop() ?? "";
            return failure && paths.length > 0 && paths.some((item) => item.includes(leaf));
          })
          .slice(0, 4)
          .map((row) => {
            const props = row.props as Record<string, unknown>;
            return {
              summary: String(props["summary"] ?? "A failure was observed"),
              at: String(row.created_at),
            };
          });

        // Impact mode: every recorded failure, ranked, with the full story — root
        // cause, when, how, dependencies, PRs and commits. Same stored data,
        // one aggregate call, no AI key.
        if (url.searchParams.get("impact") === "1") {
          if (path) {
            const detail = impactDetail(
              payload.analysis!,
              lessons,
              outcomeRows as Array<{ props: Record<string, unknown>; created_at: string }>,
              repoName,
              path,
              payload.history,
              (payload as { pull_requests?: Array<Record<string, unknown>> }).pull_requests,
            );
            if (!detail) return Response.json({ error: "No impact recorded for this path." }, { status: 404 });
            return Response.json(detail);
          }
          const impacts = aggregateImpacts(
            payload.analysis!,
            lessons,
            outcomeRows as Array<{ props: Record<string, unknown>; created_at: string }>,
            repoName,
          );
          return Response.json({ impacts, repository: repoName });
        }

        return Response.json(
          await cachedRead(`evidence:${repoName}:${path}`, () =>
            Promise.resolve(
              buildEvidence({
                ...payload,
                analysis: payload.analysis!,
                repository: repoName,
                path,
                lessons,
                outages,
                peers: peers.filter((peer) => peer.repository !== repoName),
              }),
            ),
          ),
        );
}

export const Route = createFileRoute("/api/napier/evidence")({
  server: {
    handlers: {
      GET: handleNapierEvidenceGet,
    },
  },
});