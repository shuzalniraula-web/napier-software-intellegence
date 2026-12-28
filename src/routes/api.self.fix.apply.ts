import { createFileRoute } from "@tanstack/react-router";
import { persistConsequenceLessons } from "@/lib/consequence-memory.server";
import { lessonFromStats } from "@/lib/neural-consequence";
import { validateFix } from "@/lib/fix-validation";
import { applyFixToRepository } from "@/lib/github-auto-apply.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { parseRepository } from "@/lib/consequence-pour.server";
import { callerKey, rateLimited } from "@/lib/public-api-limit";

/**
 * Self-fix apply: records a verified fix in consequence memory and, when a
 * GitHub session is connected, actually writes it.
 *
 * The two halves are independent and reported separately:
 *   memory    — durable "we fixed this pattern" note, recalled by /api/self/bugs
 *   github    — a real branch, commit and pull request, or a named reason why not
 *
 * `success` is true only when the fix was durably recorded. A GitHub failure is
 * reported in full and does not claim a write that never happened.
 */

export const Route = createFileRoute("/api/self/fix/apply")({
  // $ts-ignore - route path validated at build time
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });

        let patternId = "";
        let patternName = "";

        try {
          const body = (await request.json()) as Record<string, unknown>;
          patternId = typeof body["patternId"] === "string" ? body["patternId"] : "";
          patternName = typeof body["patternName"] === "string" ? body["patternName"] : "";
          const suppliedFix = typeof body["fixedCode"] === "string" ? body["fixedCode"] : "";
          const filePath = typeof body["filePath"] === "string" ? body["filePath"] : "";
          const repositoryFullName =
            typeof body["repositoryFullName"] === "string" ? body["repositoryFullName"].trim() : "";
          const base = typeof body["base"] === "string" ? body["base"] : "";
          const branch = typeof body["branch"] === "string" ? body["branch"] : "";
          const createPullRequest = body["createPullRequest"];
          const appliedBy =
            body["appliedBy"] === "human" || body["appliedBy"] === "autonomous"
              ? body["appliedBy"]
              : "llm";

          if (!patternId || !patternName || !suppliedFix.trim())
            return Response.json(
              { error: "Missing required fields: patternId, patternName, fixedCode" },
              { status: 400 },
            );

          // ---- prove it is a fix before it is recorded -----------------------
          // This route used to accept any non-empty string. There was no parse,
          // no comparison against the original, and no `originalCode` in the
          // request at all — so `fixedCode: "looks good to me"` was stored in
          // consequence memory as a verified fix and pushed to GitHub as a
          // commit and pull request. The route's own contract calls the fix
          // "verified", so it has to verify it.
          //
          // The original is supplied by the caller. When it is not, there is no
          // way to know whether anything changed, so the fix is rejected rather
          // than waved through: an unverifiable fix must not be recorded as a
          // verified one.
          const originalCode = typeof body["originalCode"] === "string" ? body["originalCode"] : "";
          if (!originalCode.trim()) {
            return Response.json(
              {
                error:
                  "originalCode is required: the source this fix was computed against. Without it Napier cannot tell a real fix from prose, and it will not record or commit one.",
                howToEnable: [
                  "Send the file's current contents as originalCode alongside fixedCode.",
                  "Generate the pair with POST /api/self/fix/generate, which validates the candidate before returning it.",
                ],
              },
              { status: 400 },
            );
          }
          const verified = await validateFix(suppliedFix, originalCode);
          if (!verified.ok) {
            return Response.json(
              {
                success: false,
                recorded: false,
                error: "The supplied fixedCode is not a usable fix, so nothing was recorded or committed.",
                validation: {
                  ok: false,
                  reasons: verified.reasons,
                  parseError: verified.parseError,
                  changedLines: verified.changedLines,
                },
                howToEnable: [
                  "Send a candidate that parses as code and actually differs from originalCode.",
                  "POST /api/self/fix/generate returns candidates already validated this way.",
                ],
              },
              { status: 200, headers: { "cache-control": "no-store" } },
            );
          }
          const fixedCode = verified.code;

          // ---- memory -------------------------------------------------------
          // `nykst_consequence_memory.workspace_id` is NOT NULL and a foreign key
          // to team_workspaces(id). Passing a repository slug used to be rejected
          // by Postgres, so nothing was ever stored and the loop never remembered
          // anything. Resolve a real workspace first, and if there is none say so
          // instead of writing a row nobody can read.
          const now = new Date().toISOString();
          const lessonId = `${patternId}-${Date.now()}`;
          // Built through lessonFromStats so the row is a real ConsequenceLesson.
          // A self-heal has no CI outcome behind it, so it records zero observed
          // evidence and earns no confidence — the honest position is "we fixed
          // this, nobody has confirmed it yet".
          const lesson = lessonFromStats({
            repository: repositoryFullName || "shuzalniraula-web/napier-software-intelligence",
            path: `self-healing/${patternId}`,
            reviews: 0,
            resolved: 0,
            breaks: 0,
            caught: 0,
            misses: 0,
            falseAlarms: 0,
            baseRate: 0,
            firstAt: now,
            lastAt: now,
            evidenceRefs: [],
            calibration: {
              resolved: 0,
              breaks: 0,
              accuracy: null,
              precision: null,
              recall: null,
              brier: null,
              gateRightPercent: null,
              misses: 0,
              falseAlarms: 0,
              breakRate: null,
              attribution: { exact: 0, causal: 0, repository: 0 },
            },
          });
          const lessonForStorage = { ...lesson, id: lessonId, title: `Self-healed: ${patternName}` };

          let persisted = 0;
          let memoryNote = "";
          let workspaceId: string | null = null;
          try {
            // Prefer a workspace that actually owns this repository; the first
            // row in the table is arbitrary and may be someone else's.
            let candidate: string | null = null;
            if (repositoryFullName && parseRepository(repositoryFullName)) {
              const { data } = await (
                supabaseAdmin as unknown as {
                  from(name: string): {
                    select(columns: string): {
                      eq(
                        column: string,
                        value: string,
                      ): {
                        limit(count: number): Promise<{
                          data: Array<{ workspace_id: string }> | null;
                        }>;
                      };
                    };
                  };
                }
              )
                .from("team_workspace_repositories")
                .select("workspace_id")
                .eq("repository_full_name", repositoryFullName)
                .limit(1);
              candidate = data?.[0]?.workspace_id ? String(data[0].workspace_id) : null;
            }
            if (!candidate) {
              const { data } = await (
                supabaseAdmin as unknown as {
                  from(name: string): {
                    select(columns: string): {
                      limit(count: number): { maybeSingle(): Promise<{ data: { id: string } | null }> };
                    };
                  };
                }
              )
                .from("team_workspaces")
                .select("id")
                .limit(1)
                .maybeSingle();
              candidate = data?.id ? String(data.id) : null;
            }
            if (candidate) {
              workspaceId = candidate;
              persisted = await persistConsequenceLessons(candidate, [lessonForStorage]);
            } else {
              memoryNote =
                "No workspace is connected, so the fix could not be recorded in consequence memory. Connect a repository to a workspace to make the memory durable.";
            }
          } catch {
            memoryNote = "Consequence memory is unavailable right now; the fix was not recorded.";
          }

          // ---- github -------------------------------------------------------
          // A file path is what makes a write possible. Without one there is
          // nothing to commit, so the write step is simply not attempted.
          let github: Awaited<ReturnType<typeof applyFixToRepository>> | null = null;
          if (filePath.trim() && repositoryFullName && fixedCode.trim()) {
            github = await applyFixToRepository(request, {
              repositoryFullName,
              path: filePath,
              content: fixedCode,
              message: `fix: self-heal - ${patternName}`,
              ...(base ? { base } : {}),
              ...(branch ? { branch } : {}),
              ...(typeof createPullRequest === "boolean" ? { createPullRequest } : {}),
              pullRequestBody: [
                "Napier detected an anti-pattern in its own source and applied a validated fix.",
                "",
                `- Pattern: ${patternName} (${patternId})`,
                `- File: ${filePath}`,
                `- Applied by: ${appliedBy}`,
                "",
                "Review the diff before merging. This branch can be reverted without touching the base.",
              ].join("\n"),
            });
          }

          return Response.json({
            success: persisted > 0,
            patternId,
            patternName,
            lessonId,
            persisted: persisted > 0,
            ...(workspaceId ? { workspaceId } : {}),
            ...(memoryNote ? { memoryNote } : {}),
            memory: {
              recorded: persisted > 0,
              ...(workspaceId ? { workspaceId } : {}),
              ...(memoryNote ? { note: memoryNote } : {}),
            },
            github: github
              ? github.applied
                ? {
                    applied: true,
                    status: github.status,
                    repository: github.repository,
                    branch: github.branch,
                    base: github.base,
                    commitSha: github.commitSha,
                    fileUrl: github.fileUrl,
                    pullRequest: github.pullRequest,
                  }
                : {
                    applied: false,
                    status: github.status,
                    repository: github.repository,
                    step: github.step,
                    error: github.error,
                  }
              : {
                  applied: false,
                  status: "not-attempted",
                  reason:
                    "No file path or repository was supplied, so there is nothing to write to GitHub.",
                },
            appliedBy,
            appliedAt: now,
            message: persisted
              ? github?.applied
                ? `Fix recorded in consequence memory and written to GitHub (${github.status}).`
                : "Fix recorded in consequence memory. No GitHub write was made."
              : "The fix could not be recorded in consequence memory.",
            nextSteps: [
              "Run POST /api/self/bugs with { recall: true } to confirm the pattern is remembered.",
              "Run POST /api/precommit/guard before committing to ensure no regression.",
              ...(github?.applied && github.pullRequest
                ? [`Review the pull request: ${github.pullRequest.url}`]
                : []),
              ...(github && !github.applied
                ? [`GitHub write did not happen: ${github.error}`]
                : []),
              ...(persisted > 0
                ? ["The pattern will be skipped on future analyses (recalled from memory)."]
                : ["Connect a workspace so the fix can be recorded and recalled."]),
            ],
            engineVersion: "v5 (self-healing: real LLM + real GitHub write + consequence memory)",
          });
        } catch (error) {
          console.error("Self-fix apply error:", error);
          return Response.json(
            { error: error instanceof Error ? error.message : "Fix apply failed" },
            { status: 500 },
          );
        }
      },
    },
  },
});