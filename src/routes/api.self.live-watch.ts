import { createFileRoute } from "@tanstack/react-router";
import { githubFetch, requireGithubToken } from "@/lib/integrations/github";
import { checkRunOutcome } from "@/lib/consequence-ledger";
import { asError } from "@/lib/self-heal/repository";
import { callerKey, rateLimited } from "@/lib/public-api-limit";

/**
 * Live watchdog for one repository — the Datadog/Sentry-style check that
 * needs no GitHub App install: read GitHub directly with the connected
 * session cookie and report what changed since the last look.
 *
 * Returns the default branch's latest commit and the open PRs with their
 * CI state (from check runs on each PR head). The client polls this every
 * 30s while Napier is open, compares `signature`, and only then reloads
 * the snapshot/scorecard — so a new commit or a finished CI run shows up
 * within one tick without reopening the repo, and unchanged ticks cost
 * the page nothing but the check itself.
 *
 * This is the tab-open half of "live". The tab-closed half is the webhook
 * path (ensureRepositoryWebhook / GitHub App), which records outcomes
 * server-side the instant GitHub fires them.
 */

type WatchPull = {
  number: number;
  title: string;
  headSha: string;
  updatedAt: string;
  ci: "failure" | "success" | "pending" | "none";
};

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export const Route = createFileRoute("/api/self/live-watch")({
  // $ts-ignore - route path validated at build time
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });

        try {
          const token = requireGithubToken(request);
          const repo = new URL(request.url).searchParams.get("repo")?.trim() ?? "";
          const [owner, name] = repo.split("/");
          if (!owner || !name)
            return Response.json({ error: "Pass repo=owner/name." }, { status: 400 });

          const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
          const [commitsRaw, pullsRaw] = await Promise.all([
            githubFetch<unknown[]>(token, `${base}/commits?per_page=1`),
            githubFetch<unknown[]>(token, `${base}/pulls?state=open&per_page=10&sort=updated&direction=desc`),
          ]);

          const latest = record(Array.isArray(commitsRaw) ? commitsRaw[0] : undefined);
          const latestCommit = {
            sha: text(latest["sha"]),
            message: text(record(latest["commit"])["message"]).split("\n")[0] ?? "",
            date: text(record(record(latest["commit"])["author"])["date"]),
          };

          const pulls: WatchPull[] = [];
          const rawPulls = Array.isArray(pullsRaw) ? pullsRaw.slice(0, 3) : [];
          for (const item of rawPulls) {
            const pull = record(item);
            const headSha = text(record(pull["head"])["sha"]);
            let ci: WatchPull["ci"] = "none";
            if (headSha) {
              try {
                const runs = record(
                  await githubFetch<unknown>(
                    token,
                    `${base}/commits/${encodeURIComponent(headSha)}/check-runs?per_page=30`,
                  ),
                );
                const list = Array.isArray(runs["check_runs"]) ? runs["check_runs"] : [];
                if (list.length) {
                  const outcome = checkRunOutcome(
                    list.map((run) => {
                      const r = record(run);
                      return {
                        status: typeof r["status"] === "string" ? r["status"] : null,
                        conclusion: typeof r["conclusion"] === "string" ? r["conclusion"] : null,
                      };
                    }),
                  );
                  ci = outcome === "break" ? "failure" : outcome === "clean" ? "success" : "pending";
                }
              } catch {
                ci = "none";
              }
            }
            pulls.push({
              number: Number(pull["number"] ?? 0) || 0,
              title: text(pull["title"]).slice(0, 120),
              headSha,
              updatedAt: text(pull["updated_at"]),
              ci,
            });
          }

          const signature = [
            latestCommit.sha,
            ...pulls.map((p) => `${p.number}:${p.headSha}:${p.ci}`),
          ].join("|");

          return Response.json(
            {
              success: true,
              repository: repo,
              checkedAt: new Date().toISOString(),
              latestCommit,
              openPulls: pulls,
              signature,
              source: "github-live-watch",
            },
            { status: 200, headers: { "cache-control": "no-store" } },
          );
        } catch (cause) {
          const message = (await asError(cause)).message;
          const needsLogin = /connect github first/i.test(message);
          return Response.json(
            { success: false, error: message },
            { status: needsLogin ? 200 : 500, headers: { "cache-control": "no-store" } },
          );
        }
      },
    },
  },
});
