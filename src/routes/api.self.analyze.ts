import { createFileRoute } from "@tanstack/react-router";
import { analyzeRepository, type AnalyzeInput } from "@/lib/analysis/engine.server";
import { asError, readRepositorySources } from "@/lib/self-heal/repository";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { githubFetch, requireGithubToken } from "@/lib/integrations/github";

/**
 * Self-analysis: run Napier's own analysis engine over Napier's own source.
 *
 * The version before this one was fiction. It built a list of file names, never
 * read a single one, and assigned each a placeholder string —
 * `// File: engine.server.ts / Self-analysis content loaded by engine` — then
 * resolved a hardcoded object: `lessonsLearned: 4`, `outcomesExplained: 12`,
 * `dependencyCycles: 0`, an `externalServiceCount` that was really just the
 * length of the file list, and a `detectedServices` array typed by hand. It
 * claimed "Napier knows its own structure" while knowing nothing at all.
 *
 * Now it does the thing it describes: fetch this repository's source (one
 * tarball request), hand it to the same `analyzeRepository` engine that
 * ingestion uses for every customer repository, and report what that engine
 * actually found. The numbers in the reply are measured, not written.
 *
 *   POST /api/self/analyze { repositoryFullName? }
 *
 * `repositoryFullName` defaults to Napier's own repository, so "analyze yourself"
 * needs no argument at all.
 */

const SELF_REPOSITORY = "shuzalniraula-web/napier-software-intelligence";

export const Route = createFileRoute("/api/self/analyze")({
  // $ts-ignore - route path validated at build time
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });

        let repository = SELF_REPOSITORY;
        try {
          const body = (await request.json()) as Record<string, unknown>;
          if (typeof body["repositoryFullName"] === "string" && body["repositoryFullName"].trim()) {
            repository = body["repositoryFullName"].trim();
          }
        } catch {
          // No body is fine: analyze Napier itself.
        }

        try {
          // A session is required, and saying so is better than analyzing
          // nothing and reporting it as success.
          const token = requireGithubToken(request);

          // The full tree, not a curated list: which files count as Napier's
          // source is a fact about the repository, not a hand-written array.
          const repo = await githubFetch<{
            full_name?: string;
            default_branch?: string;
          }>(token, `/repos/${escapePath(repository)}`);
          if (repo.full_name) repository = repo.full_name;
          const ref = repo.default_branch?.trim() || "main";

          const tree = await githubFetch<{
            tree?: Array<{ path?: string; type?: string; size?: number }>;
          }>(token, `/repos/${escapePath(repository)}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
          const allPaths = (tree.tree ?? [])
            .filter((item) => item.type === "blob" && typeof item.path === "string")
            .map((item) => item.path!);

          // Bounded the same way the self-heal walk is bounded, and reported the
          // same way: a short run must never read as a complete one.
          const read = await readRepositorySources(request, repository, { maxFiles: 200 });
          const input: AnalyzeInput = {
            ref:
              read.commitSha ??
              `${repository}@${ref} (commit sha not recorded in the tarball header)`,
            paths: allPaths,
            contents: new Map(read.files.map((file) => [file.path, file.source])),
            skipped: Math.max(0, read.available - read.files.length),
          };

          const analysis = await analyzeRepository(input);
          const files = analysis.files ?? [];

          const languages = new Map<string, number>();
          for (const file of files) {
            const language = file.language ?? "unknown";
            languages.set(language, (languages.get(language) ?? 0) + 1);
          }

          return Response.json(
            {
              success: true,
              repository,
              branch: read.branch,
              commitSha: read.commitSha,
              analysed: {
                filesInTree: allPaths.length,
                sourceFilesRead: read.files.length,
                sourceFilesAvailable: read.available,
                filesAnalyzed: files.length,
                internalEdges: analysis.stats?.internalEdges ?? 0,
                skippedOverLimit: input.skipped,
                omitted: read.omitted,
              },
              structure: {
                languages: [...languages.entries()]
                  .map(([language, count]) => ({ language, count }))
                  .sort((a, b) => b.count - a.count),
                services: (analysis.services ?? [])
                  .map((service) => ({
                    name: service.name,
                    category: service.category,
                    packages: service.packages.length,
                    files: service.files.length,
                  }))
                  .sort((a, b) => b.files - a.files),
                resources: (analysis.resources ?? []).map((resource) => ({
                  kind: resource.kind,
                  name: resource.name,
                  service: resource.service,
                })),
                envVars: (analysis.envVars ?? []).map((env) => ({
                  name: env.name,
                  files: env.files.length,
                })),
                cycles: (analysis.cycles ?? []).slice(0, 40).map((cycle) => cycle.join(" → ")),
                roles: countBy(files, (file) => file.role),
                packages: (analysis.packages ?? []).map((pkg) => ({
                  name: pkg.name,
                  dir: pkg.dir,
                })),
                // What the engine could not see is part of the result: a map
                // without its holes is a claim, not a measurement.
                limitations: analysis.limitations ?? [],
              },
              verified: {
                engine: "analyzeRepository — the same engine ingestion runs on every customer repository",
                parser: "TypeScript compiler via analysis/parse",
                input: "the repository's real tarball, fetched for this request",
                // Stated plainly so a reader knows how far the result reaches.
                bounded: read.truncated,
              },
              ...(read.truncated
                ? {
                    boundedRunNote: `${read.files.length} of ${read.available} source files were analyzed. Send maxFiles or paths through /api/self/heal to widen the selection; the absent findings in the unread files are unknown, not clean.`,
                  }
                : {}),
              analyzedAt: new Date().toISOString(),
              engineVersion: "self-analyze v6 (real engine over the real tarball)",
            },
            { status: 200, headers: { "cache-control": "no-store" } },
          );
        } catch (cause) {
          // Napier's GitHub helpers throw a Response for "not connected"; without
          // unwrapping it every failure here reads as "self-analysis failed".
          const error = await asError(cause);
          const message = error.message;
          const notConnected = /connect github first/i.test(message);
          return Response.json(
            {
              success: false,
              error: message,
              ...(notConnected
                ? {
                    howToEnable: [
                      "Connect GitHub in Napier so self-analysis has a repository to read.",
                      "Then re-run — no arguments needed, Napier analyzes itself.",
                    ],
                  }
                : {}),
            },
            { status: notConnected ? 200 : 500, headers: { "cache-control": "no-store" } },
          );
        }
      },
    },
  },
});

/** Repository names are used in URL paths, so their metacharacters must not be. */
function escapePath(repository: string) {
  return repository
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
}

function countBy<T>(items: T[], key: (item: T) => string) {
  const out = new Map<string, number>();
  for (const item of items) {
    const name = key(item);
    out.set(name, (out.get(name) ?? 0) + 1);
  }
  return [...out.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
}