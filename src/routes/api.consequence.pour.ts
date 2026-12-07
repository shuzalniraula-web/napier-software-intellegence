import { createFileRoute } from "@tanstack/react-router";
import {
  consequenceLedgerCounts,
  pourConsequenceRecords,
  parseRepository,
  type PouredOutcome,
  type PouredReview,
} from "@/lib/consequence-pour.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { workspacesForRepository } from "@/lib/workspace-signals.server";
import { callerKey, rateLimited } from "@/lib/public-api-limit";

/**
 * Consequence learning: pour real data in, and read back what the ledger holds.
 *
 *   POST /api/consequence/pour   — record prediction/outcome pairs
 *   GET  /api/consequence/pour   — row-level counts for one workspace
 *
 * Every number this returns comes from `nykst_activation_events`. Nothing is
 * estimated: if the ledger is empty, the endpoint says so.
 */

const MAX_BODY = 400_000;

type Poured = {
  repositoryFullName: string;
  reviews?: PouredReview[];
  outcomes?: PouredOutcome[];
  source?: string;
};

function badRequest(message: string) {
  return Response.json({ error: message }, { status: 400 });
}

export const Route = createFileRoute("/api/consequence/pour")({
  // $ts-ignore - route path validated at build time
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return badRequest("Too many requests. Try again shortly.");

        const declared = Number(request.headers.get("content-length") ?? 0);
        if (Number.isFinite(declared) && declared > MAX_BODY) return badRequest("Payload too large.");

        let body: Poured;
        try {
          body = (await request.json()) as Poured;
        } catch {
          return badRequest("Request body must be valid JSON.");
        }

        const repository = typeof body.repositoryFullName === "string" ? body.repositoryFullName.trim() : "";
        if (!repository) return badRequest("repositoryFullName is required.");
        if (!parseRepository(repository))
          return badRequest("repositoryFullName must be in owner/repo form.");

        const reviews = Array.isArray(body.reviews) ? body.reviews : undefined;
        const outcomes = Array.isArray(body.outcomes) ? body.outcomes : undefined;
        if (!reviews?.length && !outcomes?.length)
          return badRequest("Provide at least one review or one outcome.");

        const result = await pourConsequenceRecords({
          repository,
          ...(reviews ? { reviews } : {}),
          ...(outcomes ? { outcomes } : {}),
          ...(typeof body.source === "string" ? { source: body.source } : {}),
        });

        return Response.json({
          success: result.reviewsRecorded > 0 || result.outcomesRecorded > 0,
          ...result,
          pouredAt: new Date().toISOString(),
        });
      },

      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return badRequest("Too many requests. Try again shortly.");

        const url = new URL(request.url);
        const repository = (url.searchParams.get("repository") ?? "").trim();

        // With a repository: resolve its workspaces and report the ledger behind
        // it. Without one: report the first workspace the current user can see,
        // which is what a single-repo user expects.
        let workspaceIds: string[] = [];
        if (repository) {
          if (!parseRepository(repository)) return badRequest("repository must be in owner/repo form.");
          workspaceIds = await workspacesForRepository(repository).catch(() => []);
        } else {
          const { data } = await (
            supabaseAdmin as unknown as {
              from(name: string): {
                select(columns: string): {
                  limit(count: number): {
                    maybeSingle(): Promise<{ data: { id: string } | null }>;
                  };
                };
              };
            }
          )
            .from("team_workspaces")
            .select("id")
            .limit(1)
            .maybeSingle()
            .catch(() => ({ data: null }));
          if (data?.id) workspaceIds = [String(data.id)];
        }

        if (!workspaceIds.length)
          return Response.json({
            success: true,
            workspaceId: null,
            available: false,
            reviews: 0,
            outcomes: 0,
            message: "No workspace is connected to this repository yet.",
          });

        // Read the first workspace; every workspace that owns the repository has
        // the same rows because the pour writes one of each per workspace.
        const counts = await consequenceLedgerCounts(workspaceIds[0]!);
        return Response.json({
          success: true,
          workspaceId: workspaceIds[0],
          ...counts,
          recent: counts.recent.map((row) => ({
            event: row.event,
            at: row.created_at,
            repository: typeof row.props["repository"] === "string" ? row.props["repository"] : null,
            path: typeof row.props["path"] === "string" ? row.props["path"] : null,
            verdict: typeof row.props["verdict"] === "string" ? row.props["verdict"] : null,
            severity: typeof row.props["severity"] === "string" ? row.props["severity"] : null,
            ref: typeof row.props["ref"] === "string" ? row.props["ref"] : null,
            source: typeof row.props["source"] === "string" ? row.props["source"] : null,
          })),
        });
      },
    },
  },
});