import { createFileRoute } from "@tanstack/react-router";
import { retuneWorkspacesForRepository } from "@/lib/guard-learning.server";
import {
  contributeIndustryMemory,
  refreshConsequenceMemory,
} from "@/lib/consequence-memory.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { normalizeGithubWebhook, verifyGithubWebhookSignature } from "@/lib/production-signals";
import { insertWorkspaceSignal, workspacesForRepository } from "@/lib/workspace-signals.server";
import { githubAppConfigured } from "@/lib/github-app-auth";
import {
  readInstallationEvent,
  syncInstallationEvent,
} from "@/lib/github-app-installations.server";
import { gatePullRequest, readPrEvent } from "@/lib/pr-gate";
import { recordGithubRunConsequence } from "@/lib/consequence-records.server";
import {
  extractPushTarget,
  latestIngestionAt,
  runAutoReanalysis,
  shouldAutoReanalyze,
} from "@/lib/auto-reanalysis.server";

export const Route = createFileRoute("/api/webhooks/github")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const rawBody = await request.text();
        if (!verifyGithubWebhookSignature(rawBody, request.headers.get("x-hub-signature-256")))
          return Response.json({ error: "Invalid webhook signature." }, { status: 401 });
        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(rawBody) as Record<string, unknown>;
        } catch {
          return Response.json({ error: "Webhook payload must be valid JSON." }, { status: 400 });
        }
        const event = request.headers.get("x-github-event");
        // Installation lifecycle: these carry no repository, so they must
        // never enter the signal tables — they maintain the installation
        // registry the install flow binds to workspaces. Fail-soft: the
        // webhook still answers 200 even if persistence hiccups.
        if (event === "installation" || event === "installation_repositories") {
          const parsed = readInstallationEvent(event, payload);
          if (parsed) await syncInstallationEvent(parsed);
          return Response.json({
            accepted: true,
            deliveryId: request.headers.get("x-github-delivery") ?? "",
          });
        }
        // The write channel: a pull request is gated before it can merge.
        // Inert until GITHUB_APP_ID + GITHUB_APP_PRIVATE_KEY are configured.
        // GitHub drops any webhook that answers after 10s, so the gate runs in
        // the background and this returns immediately.
        if (event === "pull_request" && githubAppConfigured()) {
          const prEvent = readPrEvent(payload);
          if (prEvent && ["opened", "synchronize", "reopened"].includes(prEvent.action)) {
            const run = gatePullRequest(prEvent).catch((error) =>
              console.error("[pr-gate] failed", error instanceof Error ? error.message : error),
            );
            const keepAlive = (request as { waitUntil?: (task: Promise<unknown>) => void })
              .waitUntil;
            if (keepAlive) keepAlive(run);
            else await run;
          }
        }
        const signal = normalizeGithubWebhook(
          event,
          request.headers.get("x-github-delivery"),
          payload,
        );
        // Only the table's columns: the normalized signal also carries paths/ref,
        // which drive the consequence ledger but have no column here.
        const { error } = await supabaseAdmin.from("production_signals").upsert(
          {
            source: signal.source,
            event_type: signal.event_type,
            delivery_id: signal.delivery_id,
            repository_full_name: signal.repository_full_name,
            occurred_at: signal.occurred_at,
            severity: signal.severity,
            title: signal.title,
            summary: signal.summary,
            fingerprint: signal.fingerprint,
            payload: signal.payload,
          },
          { onConflict: "source,delivery_id", ignoreDuplicates: true },
        );
        if (error) {
          console.error("[production-signals] insert failed", error.message);
          return Response.json({ error: "Could not persist webhook signal." }, { status: 500 });
        }
        // One webhook becomes one signal per workspace that shares the repo.
        if (signal.repository_full_name) {
          const workspaceIds = await workspacesForRepository(signal.repository_full_name);
          await Promise.all(
            workspaceIds.map((workspaceId) =>
              insertWorkspaceSignal({
                workspace_id: workspaceId,
                source: "github",
                source_id: signal.delivery_id,
                repository_full_name: signal.repository_full_name,
                path: null,
                actor: null,
                severity: signal.severity,
                title: signal.title,
                summary: signal.summary,
                occurred_at: signal.occurred_at,
                payload: { event_type: signal.event_type },
              }),
            ),
          );
        }

        // Consequence ledger: record the observed outcome so predictions can
        // later be scored against what actually happened after merge/deploy.
        // Napier's own check run is a prediction, never an outcome — recording
        // it would resolve a prediction against itself.
        const ownCheckRun =
          event === "check_run" &&
          (() => {
            const run = (payload["check_run"] ?? {}) as Record<string, unknown>;
            const name = String(run["name"] ?? "");
            const app = (run["app"] ?? {}) as Record<string, unknown>;
            const appId = process.env["GITHUB_APP_ID"]?.trim();
            return name.startsWith("Napier") || Boolean(appId && String(app["id"] ?? "") === appId);
          })();
        if (signal.repository_full_name && !ownCheckRun) {
          const events = (
            supabaseAdmin as unknown as {
              from(name: string): {
                insert(
                  row: Record<string, unknown>,
                ): Promise<{ error: { message: string } | null }>;
              };
            }
          ).from("nykst_activation_events");
          const { error: ledgerError } = await events.insert({
            session_id: `webhook-${signal.fingerprint.slice(0, 40)}`,
            github_user_id: null,
            event: "change_outcome",
            props: {
              repository: signal.repository_full_name,
              eventType: signal.event_type,
              severity: signal.severity,
              summary: signal.summary.slice(0, 400),
              deliveryId: signal.delivery_id,
              // The exact files the event touched. Lets Napier attribute a CI
              // failure to the reviewed path instead of guessing by clock time.
              ...(signal.paths.length ? { paths: signal.paths.slice(0, 50) } : {}),
              // The commit this outcome is about. A gate prediction records the
              // same ref, so the ledger joins them exactly — same sha.
              ...(signal.ref ? { ref: signal.ref } : {}),
              // Newer rows carry run metadata; historical rows stay null.
              ...(signal.branch ? { branch: signal.branch } : {}),
              ...(typeof signal.durationMs === "number" ? { durationMs: signal.durationMs } : {}),
              ...(signal.logExcerpt ? { logExcerpt: signal.logExcerpt } : {}),
              // PR number fallback for squash merges (the head SHA is
              // rewritten on merge, the PR number survives).
              ...(() => {
                const pr = payload["pull_request"] as { number?: unknown } | undefined;
                if (typeof pr?.number === "number") return { prNumber: pr.number };
                const run = (payload["check_run"] ?? payload["workflow_run"]) as
                  | { pull_requests?: Array<{ number?: unknown }> }
                  | undefined;
                const n = run?.pull_requests?.[0]?.number;
                return typeof n === "number" ? { prNumber: n } : {};
              })(),
            },
            path: "/api/webhooks/github",
            created_at: signal.occurred_at,
          });
          if (ledgerError) console.error("[consequence-ledger] insert failed", ledgerError.message);
          const durable = (process.env["NAPIER_DURABLE_WORKER"] ?? process.env["NYKST_DURABLE_WORKER"])?.trim() === "1";
          if (durable) {
            try {
              const jobs = (
                supabaseAdmin as unknown as {
                  from(name: string): {
                    insert(
                      row: Record<string, unknown>,
                    ): Promise<{ error: { message: string } | null }>;
                  };
                }
              ).from("nykst_worker_jobs");
              const { error: jobError } = await jobs.insert({
                repository: signal.repository_full_name,
                status: "pending",
                attempts: 0,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              });
              if (jobError) console.error("[durable-worker] enqueue failed", jobError.message);
            } catch (error) {
              console.error("[durable-worker] enqueue failed", error);
            }
          }
          // Always retune locally so a missing/absent worker cannot stall learning.
          // The durable queue is an additional reliability layer, not a replacement.
          // These re-derivations MUST outlive the response: as floating `void`
          // promises the runtime is free to freeze the isolate on return and
          // the lesson refresh simply never persisted — stored memory then
          // shadowed fresher ledger outcomes indefinitely. Register them with
          // waitUntil (the PR-gate pattern above) so they run to completion.
          const background = Promise.allSettled([
            retuneWorkspacesForRepository(signal.repository_full_name)
              .then((applied) => {
                if (applied.length)
                  console.info("[guard-learning] retuned", applied.length, "path(s)");
              })
              .catch((error) => console.error("[guard-learning] failed", error)),
            // Neural consequence layer: re-derive lessons from the new outcome.
            refreshConsequenceMemory(signal.repository_full_name)
              .then((stored) => {
                if (stored) console.info("[consequence-memory] stored", stored, "lesson(s)");
              })
              .catch((error) => console.error("[consequence-memory] failed", error)),
            // The industry flywheel: this outcome also improves the anonymised
            // benchmark every other company reads.
            contributeIndustryMemory(signal.repository_full_name)
              .then((buckets) => {
                if (buckets) console.info("[industry-memory] contributed", buckets, "bucket(s)");
              })
              .catch(() => undefined),
            // Causal consequence records: failing/passing CI runs upsert the
            // evidence chain (fail -> open -> fix -> solved -> regressed).
            // Fail-soft: never blocks or fails the webhook response.
            (async () => {
              const ids = await workspacesForRepository(signal.repository_full_name!);
              await recordGithubRunConsequence({
                context: undefined,
                event: event ?? "",
                payload,
                workspaceIds: ids,
              });
            })().catch((error) =>
              console.error(
                "[consequence-records] pipeline failed",
                error instanceof Error ? error.message : String(error),
              ),
            ),
            // Freshness loop: a default-branch push re-runs server-side
            // analysis so every stored graph tracks HEAD without a manual
            // re-analyze. Coalesced to one run per minute per repo; skips
            // honestly (logged) when no installation token can read it.
            ...(event === "push"
              ? [
                  (async () => {
                    const target = extractPushTarget(payload);
                    if (!target) return;
                    const last = await latestIngestionAt(target.repository);
                    if (!shouldAutoReanalyze(target, last)) return;
                    const result = await runAutoReanalysis(target.repository);
                    console.info("[auto-reanalysis]", target.repository, result);
                  })().catch((error) =>
                    console.error(
                      "[auto-reanalysis] failed",
                      error instanceof Error ? error.message : String(error),
                    ),
                  ),
                ]
              : []),
          ]);
          const keepAlive = (request as { waitUntil?: (task: Promise<unknown>) => void })
            .waitUntil;
          if (keepAlive) keepAlive(background);
          else void background;
        }
        return Response.json({ accepted: true, deliveryId: signal.delivery_id });
      },
    },
  },
});
