import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { reviewChange } from "@/lib/change-intelligence";
import { buildRepositoryGraph, type RepositorySnapshot } from "@/lib/repository-graph";
import { githubCommit, githubContent, json } from "@/lib/integrations/github";
import { isSafeCoworkSourcePath } from "@/lib/cowork";
import { evaluatePolicy } from "@/lib/workspace-policy";
import { loadWorkspacePolicy } from "@/lib/workspace-policy.server";
import { loadWorkspaceLedger } from "@/lib/workspace-ledger.server";
import { loadLearnedBudgets } from "@/lib/guard-learning.server";
import { consequenceForecast } from "@/lib/consequence-memory.server";
import { retuneScore } from "@/lib/neural-consequence";
import { appendDecision } from "@/lib/decision-ledger.server";
import { hashGraphSlice } from "@/lib/graph-slice-hash";
import { requireWorkspacePermission } from "@/lib/workspace-permissions.server";
import { effectiveBudget, tunePolicy } from "@/lib/self-tuning-policy";
import {
  apiError,
  containsSecretMaterial,
  diffFileContent,
  getTeamIdentity,
  loadWorkspaceContext,
  readTeamJson,
} from "@/lib/team-workspaces.server";

const REPOSITORY_NAME = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

function object(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Act with a guard: artifact code -> reviewed draft, or a hard block. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/drafts/act")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        try {
          const { identity, token } = await getTeamIdentity(request);
          const body = await readTeamJson<Record<string, unknown>>(request, 520_000);
          const repository = typeof body["repository"] === "string" ? body["repository"].trim() : "";
          const path = typeof body["path"] === "string" ? body["path"].trim() : "";
          const prompt = typeof body["prompt"] === "string" ? body["prompt"].trim() : "";
          const after = typeof body["after"] === "string" ? body["after"] : "";
          if (!REPOSITORY_NAME.test(repository) || !isSafeCoworkSourcePath(path))
            throw new Error("Choose a safe file in a repository shared with this workspace.");
          if (!prompt || prompt.length > 4000) throw new Error("Describe the proposed change first.");
          if (!after || after.length > 220_000) throw new Error("This artifact is too large to act on.");
          if (containsSecretMaterial(after))
            throw new Error("The artifact contains credential-like data and cannot be saved.");
          await requireWorkspacePermission(params.workspaceId, identity, "draft", {
            repository,
            path,
          });

          const { data: linked, error: linkError } = await supabaseAdmin
            .from("team_workspace_repositories")
            .select("repository_full_name")
            .eq("workspace_id", params.workspaceId)
            .eq("repository_full_name", repository)
            .maybeSingle();
          if (linkError || !linked)
            throw new Error("This repository is not shared with the workspace.");

          const rows = await loadWorkspaceContext(params.workspaceId, [repository]);
          const row = rows[0];
          if (!row) throw new Error("Refresh this repository's analysis before acting on it.");
          const context = object(object(row)["context"]);
          const repoInfo = object(context["repository"]);
          const snapshot = {
            ...context,
            repository: {
              ...repoInfo,
              full_name: String(object(row)["repository_full_name"] ?? repository),
            },
          } as unknown as RepositorySnapshot;
          const root = buildRepositoryGraph(snapshot);
          // An edit carries the whole team's context, not just this repository:
          // importers in sibling repos and shared contracts are checked before
          // the verdict is issued, the same way a team reviews a change together.
          let teamSnapshots: RepositorySnapshot[] = [];
          try {
            const allRows = await loadWorkspaceContext(params.workspaceId);
            teamSnapshots = (Array.isArray(allRows) ? allRows : [])
              .map((item) => {
                const itemContext = object(object(item)["context"]);
                const itemRepo = object(itemContext["repository"]);
                const fullName = String(object(item)["repository_full_name"] ?? "");
                if (!fullName || fullName === repository || !itemContext["analysis"]) return null;
                return {
                  ...itemContext,
                  repository: { ...itemRepo, full_name: fullName },
                } as unknown as RepositorySnapshot;
              })
              .filter((item): item is RepositorySnapshot => item !== null);
          } catch {
            // A missing sibling analysis must not block the edit's own review.
          }
          const review = reviewChange({ code: after, node: root, snapshot, path, teamSnapshots });
          const policy = await loadWorkspacePolicy(params.workspaceId);
          const [ledger, learned, consequence] = await Promise.all([
            loadWorkspaceLedger(params.workspaceId).catch(() => null),
            loadLearnedBudgets(params.workspaceId),
            consequenceForecast(params.workspaceId, repository, path).catch(() => null),
          ]);
          // Neural consequence layer: real outcome history adjusts the score
          // before policy is evaluated, so the guard learns per path.
          const guardedScore = consequence ? retuneScore(review.score, consequence) : review.score;
          const tuned = learned.budgets.length
            ? {
                ...learned,
                budgets: learned.budgets.map((budget) => ({
                  ...budget,
                  score: Math.max(20, Math.min(95, policy.maxRiskScore + budget.delta)),
                })),
              }
            : tunePolicy(ledger?.risk.areas ?? [], policy.maxRiskScore);
          const budget = effectiveBudget(tuned, path, policy.maxRiskScore);
          const policyVerdict = evaluatePolicy(
            { ...policy, maxRiskScore: budget.score },
            {
              path,
              score: guardedScore,
              verdict: review.verdict,
              highBlast: review.parts.some((part) => part.health < 45),
            },
          );
          const allReasons = [
            ...review.reasons,
            ...(budget.source === "learned" ? [budget.reason] : []),
            ...(consequence?.lesson && consequence.lesson.kind !== "unproven"
              ? [consequence.lesson.lesson]
              : []),
            ...policyVerdict.reasons,
          ];

          const predict = async (ref: string) => {
            try {
              const events = supabaseAdmin as unknown as {
                from(name: string): {
                  insert(value: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
                };
              };
              await events.from("nykst_activation_events").insert({
                session_id: `artifact-${ref}`,
                github_user_id: identity.id,
                event: "change_reviewed",
                props: {
                  repository,
                  path,
                  verdict: review.verdict,
                  score: guardedScore,
                  rawScore: review.score,
                  ...(consequence?.lesson
                    ? {
                        consequenceKind: consequence.lesson.kind,
                        consequenceConfidence: consequence.lesson.confidence,
                        consequenceMultiplier: consequence.riskMultiplier,
                      }
                    : {}),
                  reasons: allReasons.slice(0, 8),
                  ref,
                  ...(() => {
                    const graphSliceHash = hashGraphSlice(snapshot.analysis, [path]);
                    return graphSliceHash ? { graphSliceHash } : {};
                  })(),
                  source: "artifact",
                },
                path: `/api/team/workspaces/${params.workspaceId}/drafts/${ref}`,
                created_at: new Date().toISOString(),
              });
            } catch {
              // Prediction logging must never block the user's act decision.
            }
          };

          const record = async (subject: string, payload: Record<string, unknown>) => {
            try {
              await appendDecision({
                workspaceId: params.workspaceId,
                actor: identity.login,
                eventType: "change_guarded",
                subject,
                payload,
              });
            } catch {
              // The ledger migration is optional; never break the act flow.
            }
          };

          if (!review.deployable || policyVerdict.blocked) {
            const ref = crypto.randomUUID();
            await predict(ref);
            await record(path, {
              repository,
              ref,
              verdict: review.verdict,
              score: review.score,
              blocked: true,
              reasons: allReasons.slice(0, 5),
              budget: budget.score,
              budgetSource: budget.source,
            });
            return json({
              blocked: true,
              ref,
              review: {
                verdict: review.verdict,
                score: review.score,
                deployable: false,
                reasons: allReasons.slice(0, 8),
                limits: review.limits.slice(0, 4),
              },
            });
          }

          const [owner, repo] = repository.split("/");
          const branch =
            typeof repoInfo["default_branch"] === "string" ? repoInfo["default_branch"] : "main";
          const commit = await githubCommit(token, owner!, repo!, branch);
          const baseSha = commit.sha;
          if (!/^[a-f0-9]{40}$/i.test(baseSha)) throw new Error("GitHub did not return a valid baseline.");
          const file = await githubContent(token, owner!, repo!, path, baseSha);
          if (file.type !== "file" || !file.content)
            throw new Error("GitHub could not verify the baseline file.");
          const before = Buffer.from(file.content.replace(/\n/g, ""), "base64").toString("utf8");
          const diff = diffFileContent(before, after, path);
          if (diff.length > 450_000) throw new Error("The guarded diff is too large to share.");

          const { data, error } = await supabaseAdmin
            .from("team_workspace_code_drafts")
            .insert({
              workspace_id: params.workspaceId,
              repository_full_name: repository,
              path,
              base_branch: branch,
              base_sha: baseSha,
              prompt,
              before_content: before,
              after_content: after,
              diff,
              created_by_github_user_id: identity.id,
              created_by_github_login: identity.login,
              review_status:
                review.verdict === "safe" && !policyVerdict.requiresReview
                  ? "reviewed"
                  : "changes_requested",
              review_note: `Napier guard: ${review.verdict} · score ${review.score} · budget ${budget.score} (${budget.source}).${policyVerdict.owner ? ` Owner: ${policyVerdict.owner}.` : ""}${policyVerdict.requiresReview ? " Owner review required." : ""} CI is authoritative; no file was changed.`.slice(0, 2000),
              reviewed_by_github_user_id: identity.id,
              reviewed_by_github_login: identity.login,
            })
            .select(
              "id, repository_full_name, path, base_branch, base_sha, prompt, review_status, review_note, created_at",
            )
            .single();
          if (error || !data) throw new Error("Could not save the guarded draft.");

          await predict(data.id);
          await record(path, {
            repository,
            draftId: data.id,
            verdict: review.verdict,
            score: review.score,
            blocked: false,
            reviewStatus: data.review_status,
            budget: budget.score,
            budgetSource: budget.source,
            reasons: allReasons.slice(0, 5),
          });
          return json({
            blocked: false,
            draft: data,
            review: {
              verdict: review.verdict,
              score: review.score,
              deployable: true,
              reasons: review.reasons.slice(0, 8),
              limits: review.limits.slice(0, 4),
            },
          });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});
