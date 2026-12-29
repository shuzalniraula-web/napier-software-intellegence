import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import { computePartHealth } from "@/lib/part-health";
import {
  apiError,
  getTeamIdentity,
  loadWorkspaceContext,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import { loadWorkspaceLedger } from "@/lib/workspace-ledger.server";
import { loadConsequenceLessons } from "@/lib/consequence-memory.server";
import { consequenceSummary } from "@/lib/neural-consequence";

function object(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Phase 2 completion: live health per part + calibrated prediction risk. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/phase2")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);

          const repoParam = new URL(request.url).searchParams.get("repo")?.trim() || null;
          const repository =
            repoParam && /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repoParam)
              ? repoParam
              : null;
          const [{ healthSignals, risk, learning, signals, repositories }, contextRows, allLessons] =
            await Promise.all([
              loadWorkspaceLedger(params.workspaceId, repository ?? undefined),
              loadWorkspaceContext(params.workspaceId),
              loadConsequenceLessons(params.workspaceId).catch(() => []),
            ]);
          const lessons = repository
            ? allLessons.filter(
                (lesson) => lesson.repository.toLowerCase() === repository.toLowerCase(),
              )
            : allLessons;

          const paths = new Set<string>();
          for (const signal of signals) if (signal.path) paths.add(signal.path);
          for (const row of contextRows) {
            const analysis = object(object(row)["context"])["analysis"];
            const files = object(analysis)["files"];
            if (Array.isArray(files)) {
              for (const file of files.slice(0, 400)) {
                const path = object(file)["path"];
                if (typeof path === "string" && path) paths.add(path);
              }
            }
          }

          return json({
            health: computePartHealth(healthSignals, [...paths].slice(0, 500)),
            risk,
            learning,
            repositories: [...repositories],
            signalSource: signals.length ? "rpc" : "context",
            consequence: {
              lessons: lessons.slice(0, 200),
              summary: consequenceSummary(lessons),
            },
            generatedAt: new Date().toISOString(),
          });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});
