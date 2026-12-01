import { createFileRoute } from "@tanstack/react-router";
import { buildCoworkContext } from "@/lib/cowork-context";
import { COWORK_PILLARS, type CoworkAgentProfile, type CoworkPillarId } from "@/lib/cowork";
import { buildRepositoryGraph } from "@/lib/repository-graph";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  loadWorkspaceContext,
  readTeamJson,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import type { RepositorySnapshot } from "@/lib/repository-graph";
import { loadConsequenceLessons } from "@/lib/consequence-memory.server";

type AgentInput = { id: string; name: string; task: string; pillars: CoworkPillarId[] };

function object(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Provider-free five-pillar evidence for unlimited team agents. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/cowork-offline")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const body = await readTeamJson<Record<string, unknown>>(request, 8_000_000);
          const question = typeof body["question"] === "string" ? body["question"].trim().slice(0, 4000) : "";
          const rawNames = body["repositoryNames"];
          const repositoryNames = Array.isArray(rawNames)
            ? rawNames.filter((name): name is string => typeof name === "string").slice(0, 100)
            : [];
          const agents: AgentInput[] = Array.isArray(body["agents"])
            ? (body["agents"] as unknown[]).slice(0, 1000).map((entry, index) => {
                const record = object(entry);
                return {
                  id: typeof record["id"] === "string" ? record["id"] : `agent-${index}`,
                  name: typeof record["name"] === "string" ? record["name"] : `Agent ${index + 1}`,
                  task: typeof record["task"] === "string" ? record["task"] : "",
                  pillars: Array.isArray(record["pillars"])
                    ? record["pillars"].filter((pillar): pillar is CoworkPillarId =>
                        COWORK_PILLARS.some((item) => item.id === pillar),
                      )
                    : [],
                };
              })
            : [];
          if (!question || !repositoryNames.length || !agents.length)
            return json({ error: "A question, repositories and at least one agent are required." }, { status: 400 });

          const rows = await loadWorkspaceContext(params.workspaceId, repositoryNames);
          const consequenceLessons = await loadConsequenceLessons(params.workspaceId).catch(() => []);
          const pillarContexts: Record<string, string[]> = {};
          const sourcePaths: string[] = [];
          for (const row of rows) {
            const record = object(row);
            const context = object(record["context"]);
            const repository = object(context["repository"]);
            const fullName =
              typeof record["repository_full_name"] === "string"
                ? record["repository_full_name"]
                : typeof repository["full_name"] === "string"
                  ? repository["full_name"]
                  : "";
            if (!fullName) continue;
            const snapshot = {
              ...context,
              repository: { ...repository, full_name: fullName },
            } as unknown as RepositorySnapshot;
            const root = buildRepositoryGraph(snapshot);
            const projected = buildCoworkContext({
              node: root,
              related: [],
              snapshot,
              question,
              agents: agents as CoworkAgentProfile[],
              memoryTurns: [],
              consequenceLessons,
            });
            sourcePaths.push(...projected.sourcePaths);
            for (const [pillar, value] of Object.entries(projected.pillarContexts)) {
              pillarContexts[pillar] = pillarContexts[pillar] ?? [];
              pillarContexts[pillar]!.push(`REPOSITORY ${fullName}\n${value}`);
            }
          }

          const merged: Record<string, string> = {};
          for (const [pillar, values] of Object.entries(pillarContexts))
            merged[pillar] = values.join("\n\n").slice(0, 30_000);

          return json({
            pillarContexts: merged,
            sourcePaths: [...new Set(sourcePaths)].slice(0, 80),
            repositories: rows.map((row) => String(object(row)["repository_full_name"] ?? "")).filter(Boolean),
          });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});
