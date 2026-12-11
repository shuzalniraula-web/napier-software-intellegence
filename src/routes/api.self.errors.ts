import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { loadStoredLessons } from "@/lib/consequence-memory.server";
import { decodeSelfHealFix } from "@/lib/self-heal/memory";
import { callerKey, rateLimited } from "@/lib/public-api-limit";

/**
 * Every real error Napier has recorded about its own system, with its fix state.
 *
 * This is not a count and not a trend. It is the row-level list:
 *
 *   what broke        — the outcome's summary and severity
 *   where it broke    — the paths the outcome actually touched
 *   who reported it   — the repository / agent / tool in the event's props
 *   is it fixed       — matched against a remembered self-healing fix for
 *                       the same path; `fixed: false` is shown red in the UI
 *   what the fix was  — origin (memory / deterministic / model), provider,
 *                       lines changed, and when it was recorded
 *
 * An unmatched error is reported as unfixed. Nothing is inferred to be clean.
 */

type EventRow = { event: string; props: Record<string, unknown> | null; created_at: string };
type WorkspaceRow = { id: string };

type RecordedError = {
  id: string;
  at: string;
  summary: string;
  severity: string;
  repository: string;
  source: string;
  paths: string[];
  fixed: boolean;
  fix: null | {
    filePath: string;
    origin: string;
    provider: string | null;
    changedLines: number;
    reuseCount: number;
    at: string;
  };
  codeLinks: Array<{ path: string; url: string }>;
};

function str(value: unknown, fallback = "") {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function pathsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string" && item.trim().length > 0))].slice(0, 12);
}

function isBreak(props: Record<string, unknown>) {
  const severity = str(props["severity"]).toLowerCase();
  if (severity === "error" || severity === "critical") return true;
  const summary = str(props["summary"]);
  return /fail|error|break|rollback|incident|crash/i.test(summary);
}

export const Route = createFileRoute("/api/self/errors")({
  // $ts-ignore - route path validated at build time
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });

        try {
          const { data, error } = await (
            supabaseAdmin as unknown as {
              from(name: string): {
                select(columns: string): {
                  order(column: string, options: { ascending: boolean }): {
                    limit(count: number): Promise<{ data: EventRow[] | null; error: { message: string } | null }>;
                  };
                };
              };
            }
          )
            .from("nykst_activation_events")
            .select("event, props, created_at")
            .order("created_at", { ascending: false })
            .limit(400);
          if (error) throw new Error(error.message);

          const scope = new URL(request.url).searchParams.get("repository")?.trim() ?? "";
          const breaks = (data ?? []).filter((row) => {
            const props = row.props ?? {};
            if (row.event !== "change_outcome" || !isBreak(props)) return false;
            // A single-repo or team issue view asks for its own repository's
            // history. With no scope, show the whole system.
            return !scope || str(props["repository"]) === scope;
          });

          // The fix memory belongs to a workspace. Pick the one that owns the
          // repository named by an error; fall back to the first workspace.
          let workspaceId = "";
          const firstRepository = str(breaks[0]?.props?.["repository"]);
          try {
            if (firstRepository) {
              const linked = await (
                supabaseAdmin as unknown as {
                  from(name: string): {
                    select(columns: string): {
                      eq(column: string, value: string): {
                        limit(count: number): Promise<{ data: Array<{ workspace_id: string }> | null }>;
                      };
                    };
                  };
                }
              )
                .from("team_workspace_repositories")
                .select("workspace_id")
                .eq("repository_full_name", firstRepository)
                .limit(1);
              workspaceId = str(linked.data?.[0]?.workspace_id);
            }
            if (!workspaceId) {
              const first = await (
                supabaseAdmin as unknown as {
                  from(name: string): {
                    select(columns: string): { limit(count: number): Promise<{ data: WorkspaceRow[] | null }> };
                  };
                }
              )
                .from("team_workspaces")
                .select("id")
                .limit(1);
              workspaceId = str(first.data?.[0]?.id);
            }
          } catch {
            workspaceId = "";
          }

          const fixByPath = new Map<string, ReturnType<typeof decodeSelfHealFix>>();
          let memoryNote = "";
          if (workspaceId) {
            try {
              const lessons = await loadStoredLessons(workspaceId);
              for (const lesson of lessons) {
                const fix = decodeSelfHealFix(lesson);
                if (fix && fix.filePath && !fixByPath.has(fix.filePath)) fixByPath.set(fix.filePath, fix);
              }
            } catch {
              memoryNote = "Fix memory could not be read; errors are shown as unfixed.";
            }
          } else {
            memoryNote = "No workspace is connected, so no remembered fixes could be matched.";
          }

          const errors: RecordedError[] = breaks.map((row, index) => {
            const props = row.props ?? {};
            const repository = str(props["repository"]);
            const paths = pathsOf(props["paths"]);
            const source =
              str(props["source"]) ||
              str(props["appliedBy"]) ||
              str(props["agent"]) ||
              str(props["provider"]) ||
              repository ||
              "unknown source";
            const best = paths.find((path) => fixByPath.has(path));
            const fix = best ? fixByPath.get(best) ?? null : null;
            const [owner, repo] = repository.split("/");
            return {
              id: `${row.created_at}-${index}`,
              at: row.created_at,
              summary: str(props["summary"], "An error was recorded without a summary."),
              severity: str(props["severity"], "error"),
              repository,
              source,
              paths,
              fixed: Boolean(fix),
              fix: fix
                ? {
                    filePath: fix.filePath,
                    origin: fix.origin,
                    provider: fix.provider,
                    changedLines: fix.changedLines,
                    reuseCount: fix.reuseCount,
                    at: fix.lastAt,
                  }
                : null,
              codeLinks: paths
                .filter((path) => owner && repo)
                .map((path) => ({
                  path,
                  url: `https://github.com/${encodeURIComponent(owner ?? "")}/${encodeURIComponent(repo ?? "")}/blob/main/${path.split("/").map(encodeURIComponent).join("/")}`,
                })),
            };
          });

          const unfixed = errors.filter((error) => !error.fixed).length;
          return Response.json(
            {
              success: true,
              total: errors.length,
              fixed: errors.length - unfixed,
              unfixed,
              ...(memoryNote ? { memoryNote } : {}),
              errors,
              analysedAt: new Date().toISOString(),
            },
            { status: 200, headers: { "cache-control": "no-store" } },
          );
        } catch (cause) {
          console.error("Self errors error:", cause);
          return Response.json(
            {
              success: false,
              error: cause instanceof Error ? cause.message : "Could not read recorded errors.",
            },
            { status: 500 },
          );
        }
      },
    },
  },
});
