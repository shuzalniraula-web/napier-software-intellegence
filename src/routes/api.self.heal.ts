import { createFileRoute } from "@tanstack/react-router";
import { applyFixToRepository } from "@/lib/github-auto-apply.server";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { parseRepository } from "@/lib/consequence-pour.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { apiError } from "@/lib/team-workspaces.server";
import { json } from "@/lib/integrations/github";
import { requireGithubToken, githubUser } from "@/lib/integrations/github";
import { runSelfHeal, type HealFile, type HealFinding } from "@/lib/self-heal/orchestrator";
import { readRepositorySources, DEFAULT_MAX_FILES, MAX_RUN_FILES } from "@/lib/self-heal/repository";
import { storeSelfHealFix } from "@/lib/self-heal/memory";
import { generateModelFix } from "@/lib/self-heal/generate";
import type { StoredKey } from "@/lib/byok.server";

/**
 * Self-heal: one call that understands, finds, remembers, fixes, and says what
 * it could not fix.
 *
 *   POST /api/self/heal  { files: [{ path, source }] }              → run the loop
 *   POST /api/self/heal  { repositoryFullName }                     → walk the repo itself
 *   POST /api/self/heal  { files: [...], generate: true }           → ask a model too
 *   POST /api/self/heal  { repositoryFullName, apply: true, ... }   → + real GitHub write
 *
 * Either input works. Supplying `files` scans exactly what you send — useful
 * when you have an uncommitted change and want it checked before you commit.
 * Supplying only `repositoryFullName` makes Napier fetch the repository's own
 * source itself and walk it, so it finds bugs in itself without being handed
 * anything.
 *
 * The loop runs in a fixed order, and the order is the product:
 *
 *   understand   the real rule engine reads every file
 *   find         findings carry a file, a line range and their evidence
 *   remember     a fix already recorded for the same pattern in the same file is
 *                reused — and only when the file still reads as it did then
 *   fix          mechanical patterns are fixed locally, with no model and no key
 *   escalate     everything else goes to a real provider, whose answer is
 *                validated before it is called anything
 *
 * Nothing here invents a fix. A pattern with no deterministic edit, no remembered
 * one and no key comes back as `llm-needed` with a reason — the run still reports
 * everything it found instead of blocking.
 *
 * `apply` writes the fixed files through the same GitHub path every other Napier
 * write uses, so a healed file becomes a reviewable branch and pull request
 * rather than a silent mutation of someone's repository.
 */

/** Files one request will read. Beyond this the caller is asked to batch. */
const MAX_FILES = 60;

type Row = { workspace_id: string };

/** Resolves the workspace that owns a repository, so memory writes are scoped. */
async function workspaceForRepository(repositoryFullName: string): Promise<string | null> {
  if (!repositoryFullName.trim() || !parseRepository(repositoryFullName)) return null;
  try {
    const { data } = await (
      supabaseAdmin as unknown as {
        from(name: string): {
          select(columns: string): {
            eq(column: string, value: string): { limit(count: number): Promise<{ data: Row[] | null }> };
          };
        };
      }
    )
      .from("team_workspace_repositories")
      .select("workspace_id")
      .eq("repository_full_name", repositoryFullName)
      .limit(1);
    const id = data?.[0]?.workspace_id;
    return id ? String(id) : null;
  } catch {
    return null;
  }
}

function readFiles(body: Record<string, unknown>): { files: HealFile[]; error?: string } {
  const raw = body["files"];
  if (!Array.isArray(raw) || raw.length === 0) {
    // No files supplied is not an error on its own: the repository walk fills
    // this in, and the handler decides which input mode is in play.
    return { files: [] };
  }
  if (raw.length > MAX_FILES) {
    return { files: [], error: `A run reads at most ${MAX_FILES} files; batch the rest.` };
  }
  const files: HealFile[] = [];
  for (const item of raw as unknown[]) {
    if (!item || typeof item !== "object") continue;
    const path = (item as Record<string, unknown>)["path"];
    const source = (item as Record<string, unknown>)["source"];
    if (typeof path === "string" && path.trim() && typeof source === "string") {
      files.push({ path: path.trim(), source });
    }
  }
  return { files };
}

export const Route = createFileRoute("/api/self/heal")({
  // $ts-ignore - route path validated at build time
  server: {
    handlers: {
      POST: async ({ request, params, context }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });

        try {
          const token = requireGithubToken(request);
          await githubUser(token); // validate token

          const env = (context as any).env as any;
          const queue = (env.NAPIER_SELF_HEAL ?? env.NYKST_SELF_HEAL);
          const jobTracker = env.JOB_TRACKER;

          const body = (await request.json()) as Record<string, unknown>;
          const { files: supplied, error: filesError } = readFiles(body);
          if (filesError) return Response.json({ error: filesError }, { status: 400 });

          const repositoryFullName =
            typeof body["repositoryFullName"] === "string" ? body["repositoryFullName"].trim() : "";
          const maxFiles =
            typeof body["maxFiles"] === "number" && Number.isFinite(body["maxFiles"])
              ? Math.max(1, Math.min(Math.floor(body["maxFiles"]), MAX_RUN_FILES))
              : DEFAULT_MAX_FILES;
          const paths = Array.isArray(body["paths"])
            ? (body["paths"] as unknown[]).filter((p): p is string => typeof p === "string")
            : undefined;
          const workspaceId =
            typeof body["workspaceId"] === "string" && body["workspaceId"].trim()
              ? body["workspaceId"].trim()
              : null;
          const createPullRequest = body["createPullRequest"] === true;
          const apply = body["apply"] === true;
          const escalate = body["generate"] !== false;

          // If a repository is specified (and no inline files), enqueue a background
          // job so repo walks never time out the Workers CPU budget.
          if (repositoryFullName && !supplied.length) {
            if (!queue || !jobTracker) {
              return json(
                { error: "Background job system not configured." },
                { status: 503 },
              );
            }

            const jobId = crypto.randomUUID();
            const now = new Date().toISOString();

            const doId = jobTracker.idFromName(jobId);
            const stub = jobTracker.get(doId);
            await stub.fetch("http://do/internal/job", {
              method: "PUT",
              body: JSON.stringify({
                id: jobId,
                status: "queued",
                createdAt: now,
                updatedAt: now,
              }),
            });

            await queue.send({
              jobId,
              workspaceId: workspaceId || undefined,
              repository: repositoryFullName,
              filePath: undefined,
              token,
              createPullRequest,
              apply,
              escalate,
              maxFiles,
              ...(paths?.length ? { paths } : {}),
            });

            return json({ jobId, status: "queued", repository: repositoryFullName }, { status: 202 });
          }

          // Direct file uploads: run inline (fast, small payloads).
          let files = supplied;
          let walked: Awaited<ReturnType<typeof readRepositorySources>> | null = null;
          if (!files.length) {
            if (!repositoryFullName) {
              return Response.json(
                {
                  error:
                    "Nothing to read: send files: [{ path, source }] to scan specific source, or repositoryFullName to have Napier walk the repository itself.",
                },
                { status: 400 },
              );
            }
            try {
              walked = await readRepositorySources(request, repositoryFullName, {
                maxFiles,
                ...(paths?.length ? { paths } : {}),
              });
              files = walked.files;
            } catch (error) {
              const walkError = error instanceof Error ? error.message : "The repository could not be read.";
              return Response.json(
                {
                  success: false,
                  error: walkError,
                  howToEnable: [
                    "Connect GitHub in Napier so a self-heal has a repository to read.",
                    "Then re-run with only repositoryFullName — Napier fetches the source itself.",
                  ],
                },
                { status: 200, headers: { "cache-control": "no-store" } },
              );
            }
            if (!files.length) {
              return Response.json(
                {
                  success: true,
                  walked: {
                    repository: repositoryFullName,
                    branch: walked.branch,
                    commitSha: walked.commitSha,
                    available: walked.available,
                    omitted: walked.omitted,
                  },
                  scanned: { files: 0, findings: 0, mechanical: 0, needingModel: 0 },
                  findings: [],
                  summary: walked.available
                    ? `Read ${walked.branch} at ${walked.commitSha ?? "an unrecorded commit"}: ${walked.available} source file(s) exist, but none were within this run's file ceiling. Send maxFiles or paths to widen the selection.`
                    : "No source files were found in this repository to read.",
                  analysedAt: new Date().toISOString(),
                },
                { status: 200, headers: { "cache-control": "no-store" } },
              );
            }
          }

          // Workspace first: without one there is no memory to recall from.
          let resolvedWorkspaceId = workspaceId;
          if (!resolvedWorkspaceId && repositoryFullName) {
            resolvedWorkspaceId = await workspaceForRepository(repositoryFullName);
          }

          // ---- understand → find → remember → fix locally --------------------
          const report = await runSelfHeal({ files, workspaceId: resolvedWorkspaceId });
          const findings: HealFinding[] = [...report.findings];

          // ---- escalate to a model, when one is configured ------------------
          let escalated = 0;
          let escalationNote = "";
          const pending = findings.filter((f) => f.fixSource === "llm-needed");
          if (pending.length && escalate) {
            const { currentUserId, loadUserKey, platformGeminiKey } = await import(
              "@/lib/byok.server"
            );
            const userId = await currentUserId(request);
            const storedKey = userId ? await loadUserKey(userId) : null;
            const model: StoredKey | null = storedKey ?? platformGeminiKey();

            if (!model) {
              escalationNote =
                "No AI provider key is configured, so the remaining issues were not escalated. Add one in API Settings to generate real fixes for them.";
            } else if (model.local) {
              escalationNote = `The configured provider (${model.provider}) runs on your own machine and cannot be reached from this server, so the remaining issues were not escalated.`;
            } else {
              const sourceByPath = new Map(files.map((f) => [f.path, f.source]));
              for (const finding of pending) {
                const source = sourceByPath.get(finding.path) ?? "";
                if (!source.trim()) continue;
                const generated = await generateModelFix(model, {
                  patternId: finding.patternId,
                  patternName: finding.patternName,
                  severity: finding.severity,
                  filePath: finding.path,
                  codeContext: source,
                });
                if (!generated.ok || !generated.fixedCode) continue;
                const index = findings.findIndex(
                  (f) =>
                    f.path === finding.path &&
                    f.patternId === finding.patternId &&
                    f.line === finding.line,
                );
                if (index < 0) continue;
                const { fixError: staleReason, ...base } = findings[index]!;
                void staleReason;
                const patched: HealFinding = {
                  ...base,
                  fixSource: "llm",
                  fixedCode: generated.fixedCode,
                  provider: generated.provider ?? model.provider,
                  ...(generated.changedLines === undefined
                    ? {}
                    : { changedLines: generated.changedLines }),
                };
                findings[index] = patched;
                escalated += 1;
                if (resolvedWorkspaceId) {
                  await storeSelfHealFix(resolvedWorkspaceId, {
                    patternId: finding.patternId,
                    patternName: finding.patternName,
                    severity: finding.severity,
                    filePath: finding.path,
                    originalCode: source,
                    fixedCode: generated.fixedCode,
                    origin: "llm",
                    provider: generated.provider ?? model.provider,
                    changedLines: generated.changedLines ?? 0,
                    firstAt: new Date().toISOString(),
                    lastAt: new Date().toISOString(),
                    reuseCount: 0,
                  });
                }
              }
            }
          }

          const fixed = findings.filter((f) => f.fixedCode !== undefined).length;
          const stillNeedsHelp = findings.length - fixed;

          // ---- write, when asked --------------------------------------------
          const perPath = new Map<string, HealFinding[]>();
          for (const finding of findings) {
            if (!finding.fixedCode) continue;
            const list = perPath.get(finding.path) ?? [];
            list.push(finding);
            perPath.set(finding.path, list);
          }

          const results: Array<{ path: string; applied: boolean; deferred?: number } & (
            | { applied: true; status: string; repository: string; branch: string }
            | { applied: false; reason: string }
          )> = [];

          if (apply && repositoryFullName) {
            for (const [path, findingsForPath] of perPath) {
              const first = findingsForPath[0];
              if (!first || !first.fixedCode) continue;
              try {
                const commit = await applyFixToRepository(request, {
                  repositoryFullName,
                  path,
                  content: first.fixedCode,
                  message: `fix: Napier self-heal: ${first.patternName}`,
                  base: typeof body["base"] === "string" ? body["base"] : "",
                  branch: typeof body["branch"] === "string" ? body["branch"] : "",
                  createPullRequest,
                });
                if (commit.applied) {
                  results.push({
                    path,
                    applied: true,
                    status: commit.status,
                    repository: commit.repository,
                    branch: (commit as { branch?: string }).branch ?? "",
                  });
                } else {
                  results.push({
                    path,
                    applied: false,
                    reason: commit.error,
                  });
                }
              } catch (err) {
                results.push({
                  path,
                  applied: false,
                  reason: err instanceof Error ? err.message : "Unknown error",
                });
              }
            }
          }

          return Response.json(
            {
              success: true,
              repository: repositoryFullName,
              scanned: {
                files: files.length,
                findings: findings.length,
                mechanical: findings.filter((f) => f.fixSource === "deterministic").length,
                needingModel: findings.filter((f) => f.fixSource === "llm-needed").length,
              },
              findings,
              escalated,
              escalationNote,
              applied: results.filter((r) => r.applied).length,
              results,
              analysedAt: new Date().toISOString(),
            },
            { status: 200, headers: { "cache-control": "no-store" } },
          );
        } catch (error) {
          return apiError(error);
        }
      },
      GET: async ({ request, context }) => {
        try {
          const token = requireGithubToken(request);
          await githubUser(token);

          const env = (context as any).env as any;
          const jobTracker = env.JOB_TRACKER;

          if (!jobTracker) {
            return json({ error: "Background job system not configured." }, { status: 503 });
          }

          const jobId = new URL(request.url).searchParams.get("jobId") as string;
          if (!jobId) {
            return json({ error: "jobId is required." }, { status: 400 });
          }

          const doId = jobTracker.idFromName(jobId);
          const stub = jobTracker.get(doId);
          const state = await stub.fetch(`http://do/internal/job?id=${jobId}`);

          if (state.status === 404) {
            return json({ error: "Job not found." }, { status: 404 });
          }

          return state.json();
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});
