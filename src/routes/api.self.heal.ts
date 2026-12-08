import { createFileRoute } from "@tanstack/react-router";
import { applyFixToRepository } from "@/lib/github-auto-apply.server";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { parseRepository } from "@/lib/consequence-pour.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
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
 * Supplying only `repositoryFullName` makes Nykst fetch the repository's own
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
 * `apply` writes the fixed files through the same GitHub path every other Nykst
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
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });

        try {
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

          // Which input mode: handed source, or fetch the repository's own.
          let files = supplied;
          let walked: Awaited<ReturnType<typeof readRepositorySources>> | null = null;
          let walkError = "";
          if (!files.length) {
            if (!repositoryFullName) {
              return Response.json(
                {
                  error:
                    "Nothing to read: send files: [{ path, source }] to scan specific source, or repositoryFullName to have Nykst walk the repository itself.",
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
              walkError = error instanceof Error ? error.message : "The repository could not be read.";
              // A missing GitHub session is the ordinary case and has an ordinary
              // answer, so it is not reported as a failure of the loop.
              return Response.json(
                {
                  success: false,
                  error: walkError,
                  howToEnable: [
                    "Connect GitHub in Nykst so a self-heal has a repository to read.",
                    "Then re-run with only repositoryFullName — Nykst fetches the source itself.",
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
          const base = typeof body["base"] === "string" ? body["base"] : "";
          const branch = typeof body["branch"] === "string" ? body["branch"] : "";
          const createPullRequest = body["createPullRequest"];
          const apply = body["apply"] === true;
          const escalate = body["generate"] !== false;

          // Workspace first: without one there is no memory to recall from, and
          // the loop says so instead of silently forgetting every fix it made.
          let workspaceId =
            typeof body["workspaceId"] === "string" && body["workspaceId"].trim()
              ? body["workspaceId"].trim()
              : null;
          if (!workspaceId && repositoryFullName) {
            workspaceId = await workspaceForRepository(repositoryFullName);
          }

          // ---- understand → find → remember → fix locally --------------------
          const report = await runSelfHeal({ files, workspaceId });
          const findings: HealFinding[] = [...report.findings];

          // ---- escalate to a model, when one is configured ------------------
          // Only findings the deterministic and memory paths could not resolve
          // reach here, so a run with no key still completes and reports.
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
                // The stale "no safe automatic fix" reason goes: a fix now exists, and
// carrying both would read as a contradiction to a reviewer.
const { fixError: staleReason, ...base } = findings[index]!;
void staleReason;
                const patched: HealFinding = {
                  ...base,
                  // A model fix is its own source of truth: it is never filed
                  // under "deterministic", so a reviewer knows to read the diff.
                  fixSource: "llm",
                  fixedCode: generated.fixedCode,
                  provider: generated.provider ?? model.provider,
                  ...(generated.changedLines === undefined
                    ? {}
                    : { changedLines: generated.changedLines }),
                };
                findings[index] = patched;
                escalated += 1;
                if (workspaceId) {
                  await storeSelfHealFix(workspaceId, {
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
          // One write per file. When a file has several findings, the first fix
          // in line order is written and the rest are deferred rather than
          // stacked blindly: each fix is a whole-file replacement computed
          // against the original, and stacking them is how an edited file
          // reverts a fix applied one line earlier.
          const perPath = new Map<string, HealFinding[]>();
          for (const finding of findings) {
            if (!finding.fixedCode) continue;
            const list = perPath.get(finding.path) ?? [];
            list.push(finding);
            perPath.set(finding.path, list);
          }

          type WriteRow = { path: string; applied: boolean; deferred?: number } & (
            | {
                applied: true;
                status: string;
                repository: string;
                branch: string;
                base: string;
                commitSha: string | null;
                fileUrl: string | null;
                pullRequest: { number: number; url: string; title: string } | null;
              }
            | { applied: false; status: string; repository: string; error: string; step: string }
          );
          const writes: WriteRow[] = [];

          if (apply) {
            if (!repositoryFullName) {
              writes.push({
                path: files[0]?.path ?? "",
                applied: false,
                status: "rejected",
                repository: "",
                error: "apply needs repositoryFullName so Nykst knows which repository to write to.",
                step: "input",
              });
            } else {
              for (const [path, list] of perPath) {
                const ordered = [...list].sort((a, b) => a.line - b.line);
                const head = ordered[0]!;
                const deferred = ordered.length - 1;
                const result = await applyFixToRepository(request, {
                  repositoryFullName,
                  path,
                  content: head.fixedCode!,
                  message: "fix: self-heal — Nykst removed anti-patterns from its own source",
                  ...(base ? { base } : {}),
                  ...(branch ? { branch } : {}),
                  ...(typeof createPullRequest === "boolean" ? { createPullRequest } : {}),
                  pullRequestBody: [
                    "Nykst read its own source, found anti-patterns, and applied the fixes it could verify.",
                    "",
                    `- ${head.patternName} (${head.patternId}) at ${head.path}:${head.line} — fixed via ${
                      head.fixSource === "memory"
                        ? "consequence memory"
                        : head.fixSource === "llm"
                          ? `model (${head.provider ?? "unreported"})`
                          : "deterministic edit"
                    }`,
                    ...(deferred
                      ? [
                          "",
                          `${deferred} further fix(es) in this file are deferred to the next run, because each fix is a whole-file replacement computed against the original.`,
                        ]
                      : []),
                    "",
                    "Review the diff before merging.",
                  ].join("\n"),
                });
                writes.push(
                  result.applied
                    ? {
                        path,
                        applied: true,
                        deferred,
                        status: result.status,
                        repository: result.repository,
                        branch: result.branch,
                        base: result.base,
                        commitSha: result.commitSha,
                        fileUrl: result.fileUrl,
                        pullRequest: result.pullRequest,
                      }
                    : {
                        path,
                        applied: false,
                        deferred,
                        status: result.status,
                        repository: result.repository,
                        error: result.error,
                        step: result.step,
                      },
                );
              }
            }
          }

          const summary = stillNeedsHelp
            ? `${report.summary} ${escalated ? `${escalated} produced by the model. ` : ""}${stillNeedsHelp} still need a human decision.`
            : `${report.summary}${escalated ? ` ${escalated} produced by the model.` : ""}`;

          return Response.json(
            {
              success: true,
              ...(walked
                ? {
                    walked: {
                      repository: repositoryFullName,
                      branch: walked.branch,
                      commitSha: walked.commitSha,
                      available: walked.available,
                      read: walked.files.length,
                      truncated: walked.truncated,
                      omitted: walked.omitted,
                    },
                    // A bounded run has to say it is bounded, or the absence of
                    // a finding in the unread files reads as an absence of bugs.
                    ...(walked.truncated
                      ? {
                          boundedRunNote: `This run read ${walked.files.length} of ${walked.available} source file(s). Send maxFiles up to 200, or paths, to cover the rest.`,
                        }
                      : {}),
                  }
                : {}),
              scanned: report.scanned,
              fixed,
              stillNeedsHelp,
              escalated,
              findings,
              recurrence: report.recurrence,
              memory: report.memory,
              ...(escalationNote ? { escalationNote } : {}),
              ...(apply
                ? writes.length
                  ? { writes, written: writes.filter((w) => w.applied).length }
                  : {
                      written: 0,
                      writeNote:
                        "Nothing was written: no file in this run had a verified fix.",
                    }
                : {}),
              summary,
              verifiedNext: [
                "POST /api/self/scan with the fixed source to confirm the patterns are gone from the file.",
                "POST /api/precommit/guard with the file you are about to change.",
                "POST /api/self/bugs with { recall: true } to confirm the fixes are remembered.",
              ],
              analysedAt: report.analysedAt,
              engineVersion: report.engineVersion,
            },
            { status: 200, headers: { "cache-control": "no-store" } },
          );
        } catch (error) {
          console.error("Self-heal error:", error);
          return Response.json(
            { success: false, error: error instanceof Error ? error.message : "Self-heal failed." },
            { status: 500 },
          );
        }
      },
    },
  },
});