import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { githubUser, requireGithubToken } from "@/lib/integrations/github";
import {
  authorizeRepoAccess,
  loadRepoScorecard,
  REPOSITORY_RE,
} from "@/lib/scorecard-ledger.server";
import { outcomeBreak } from "@/lib/consequence-ledger";
import { parseLessonArtifactId, redactSecrets } from "@/lib/scorecard-explorer";

/**
 * Artifact lookup by id, two families:
 *  1. MCP artifacts (`artifact-<id>` capability rows) — unchanged, no auth,
 *     the id itself is the unguessable capability agents were given.
 *  2. Scorecard explorer records (ledger session ids + lesson stable ids) —
 *     GitHub sign-in required, then the same (tenant, repo) authorization
 *     as /api/scorecard/inspect; another tenant's record is 403, never data.
 */
type Row = {
  event?: string;
  props: Record<string, unknown>;
  created_at: string;
  session_id?: string | null;
};

const rowClient = () =>
  supabaseAdmin as unknown as {
    from(name: string): {
      select(columns: string): {
        eq(column: string, value: string): {
          maybeSingle(): Promise<{ data: Row | null; error: unknown }>;
        };
      };
    };
  };

export const Route = createFileRoute("/api/artifact/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const id = params.id;
        // 1) MCP capability artifacts — existing behavior, zero regression.
        const { data: mcpRow } = await rowClient()
          .from("nykst_activation_events")
          .select("props, created_at")
          .eq("session_id", `artifact-${id}`)
          .maybeSingle();
        if (mcpRow?.props && typeof mcpRow.props["artifactId"] === "string")
          return Response.json({ artifact: mcpRow.props, createdAt: mcpRow.created_at });

        // 2) Scorecard records require a signed-in user + repo access.
        let user: { id: number; login: string };
        try {
          user = await githubUser(requireGithubToken(request));
        } catch {
          return Response.json(
            { error: "Connect GitHub to view this artifact." },
            { status: 401 },
          );
        }

        const { data: row } = await rowClient()
          .from("nykst_activation_events")
          .select("event, props, created_at, session_id")
          .eq("session_id", id)
          .maybeSingle();
        if (row?.props) {
          const repository = typeof row.props["repository"] === "string" ? row.props["repository"] : "";
          if (!REPOSITORY_RE.test(repository))
            return Response.json({ error: "This artifact was not found." }, { status: 404 });
          const access = await authorizeRepoAccess(String(user.id), repository);
          if (!access.ok)
            return Response.json(
              { error: "You don't have access to this repository's artifacts." },
              { status: 403 },
            );
          const payload = redactSecrets(row.props) as Record<string, unknown>;
          const metric = row.event === "change_outcome" ? "ci-outcomes" : "predictions";
          // Enrich with the real joined pair (verdict → CI outcome) when
          // this record participates in one — the artifact page renders
          // exactly that, nothing derived or decorative.
          let joined: Record<string, unknown> | null = null;
          try {
            const scorecard = await loadRepoScorecard(
              String(user.id),
              repository,
              access.workspaceIds,
            );
            const entry = scorecard.rollup.joined.find(
              (e) => e.predictionSessionId === id || e.outcomeSessionId === id,
            );
            if (entry)
              joined = redactSecrets({
                prediction: entry.prediction,
                predictionAt: entry.at,
                outcome: entry.outcome,
                outcomeAt: entry.outcomeAt ?? null,
                attribution: entry.attribution,
                broke: outcomeBreak(entry.outcome),
              }) as Record<string, unknown>;
          } catch {
            joined = null; // the record itself still renders below
          }
          return Response.json({
            artifact: {
              artifactId: id,
              tool: "scorecard-explorer",
              repository,
              path: typeof row.props["path"] === "string" ? row.props["path"] : "",
              title:
                typeof row.props["path"] === "string"
                  ? `${row.event ?? "record"} · ${row.props["path"]}`
                  : (row.event ?? "Scorecard record"),
              payload: {
                ...payload,
                event: row.event ?? null,
                joined,
                explorerUrl: `/scorecard/${metric}?repo=${encodeURIComponent(repository)}`,
                limitations: [
                  "Scorecard ledger record. Fields captured at ingestion (branch, duration, log excerpt, graph slice hash) appear when recorded; older rows honestly show not-recorded nulls.",
                ],
              },
            },
            createdAt: row.created_at,
          });
        }

        // 3) Lesson stable ids: enc(repo)|enc(path)|kind
        const parsed = parseLessonArtifactId(id);
        if (parsed) {
          const access = await authorizeRepoAccess(String(user.id), parsed.repository);
          if (!access.ok)
            return Response.json(
              { error: "You don't have access to this repository's artifacts." },
              { status: 403 },
            );
          const data = await loadRepoScorecard(String(user.id), parsed.repository, access.workspaceIds);
          const lesson = data.lessons.find((l) => l.id === id);
          if (!lesson)
            return Response.json({ error: "This artifact was not found." }, { status: 404 });
          const payload = redactSecrets({
            verdict: lesson.kind,
            reasons: [lesson.lesson],
            explorerUrl: lesson.path
              ? `/scorecard/paths/${encodeURIComponent(lesson.path)}?repo=${encodeURIComponent(parsed.repository)}`
              : `/scorecard/lessons?repo=${encodeURIComponent(parsed.repository)}`,
            limitations: [
              `Lesson labels require at least 3 resolved outcomes (this path: ${lesson.resolved}).`,
            ],
            lesson,
            relatedEntries: data.rollup.joined
              .filter(
                (e) =>
                  e.prediction.path === lesson.path ||
                  (e.prediction.paths ?? []).includes(lesson.path ?? ""),
              )
              .slice(0, 10)
              .map((e) => ({
                at: e.at,
                verdict: e.prediction.verdict ?? null,
                ref: e.prediction.ref ?? null,
                prNumber: e.prediction.prNumber ?? null,
                attribution: e.attribution,
                broke: outcomeBreak(e.outcome),
                outcomeSummary: e.outcome?.summary ?? null,
                outcomeAt: e.outcomeAt ?? null,
              })),
          }) as Record<string, unknown>;
          return Response.json({
            artifact: {
              artifactId: id,
              tool: "scorecard-lesson",
              repository: parsed.repository,
              path: lesson.path ?? "",
              title: lesson.title,
              payload,
            },
            createdAt: lesson.lastAt,
          });
        }

        return Response.json({ error: "This artifact was not found." }, { status: 404 });
      },
    },
  },
});
