import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import {
  getTeamIdentity,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import { loadRepoFacts, provenanceFor } from "@/lib/pillars.server";
import { pillarEnvelope, pillarErrorEnvelope } from "@/lib/pillar-envelope";

export const Route = createFileRoute("/api/teams/$teamId/pillars/history")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const fallbackProvenance = {
          source: "stored GitHub history from workspace context (repo_commits backfill pending)",
          syncedAt: new Date().toISOString(),
          repoCount: 0,
          coverage: 0,
          isEstimated: false,
        };
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.teamId, identity);
          const facts = await loadRepoFacts(params.teamId);
          const provenance = provenanceFor(facts, fallbackProvenance.source);
          const byFile = new Map<
            string,
            { repository: string; path: string; changes: number; fixes: number; reverts: number; firstAt: string; lastAt: string }
          >();
          const commitsByDay = new Map<string, Set<string>>();
          for (const fact of facts) {
            for (const commit of fact.commits) {
              if (commit.date) {
                const day = commit.date.slice(0, 10);
                const repos = commitsByDay.get(day) ?? new Set<string>();
                repos.add(fact.repository);
                commitsByDay.set(day, repos);
              }
              for (const path of commit.files) {
                const key = `${fact.repository}::${path}`;
                const entry =
                  byFile.get(key) ??
                  { repository: fact.repository, path, changes: 0, fixes: 0, reverts: 0, firstAt: commit.date, lastAt: commit.date };
                entry.changes += 1;
                if (/fix|bug|patch/i.test(commit.message)) entry.fixes += 1;
                if (/revert/i.test(commit.message)) entry.reverts += 1;
                if (commit.date && (!entry.firstAt || commit.date < entry.firstAt)) entry.firstAt = commit.date;
                if (commit.date && commit.date > entry.lastAt) entry.lastAt = commit.date;
                byFile.set(key, entry);
              }
            }
          }
          const repos = facts.map((fact) => {
            const dates = fact.commits.map((c) => c.date).filter(Boolean).sort();
            return {
              repository: fact.repository,
              analyzed: fact.analyzed,
              commits: fact.commits.length,
              pullRequests: fact.pullRequests.length,
              oldestCommitAt: dates[0] ?? null,
              newestCommitAt: dates.at(-1) ?? null,
              fixes: fact.commits.filter((c) => /fix|bug|patch/i.test(c.message)).length,
              reverts: fact.commits.filter((c) => /revert/i.test(c.message)).length,
              hasHistory: fact.commits.length > 0,
            };
          });
          const data = {
            repos,
            isComplete: facts.length > 0 && facts.every((f) => f.commits.length > 0),
            legacyFiles: [...byFile.values()]
              .sort((a, b) => b.changes - a.changes || a.firstAt.localeCompare(b.firstAt))
              .slice(0, 100),
            sameDayRepoChanges: [...commitsByDay.entries()]
              .filter(([, repos]) => repos.size >= 2)
              .map(([day, repos]) => ({ day, repositories: [...repos].sort() }))
              .sort((a, b) => b.day.localeCompare(a.day))
              .slice(0, 25),
          };
          const status = !facts.length
            ? "empty"
            : data.isComplete && facts.every((f) => f.analyzed)
              ? "ok"
              : "partial";
          return json(
            pillarEnvelope(status, data, provenance),
          );
        } catch (error) {
          if (error instanceof Response) return error;
          const failure =
            error instanceof Error ? error : new Error("History pillar failed.");
          return json(
            pillarErrorEnvelope("history_failed", failure.message, true, fallbackProvenance),
            { status: 500 },
          );
        }
      },
    },
  },
});
