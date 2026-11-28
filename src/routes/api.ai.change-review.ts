import { createFileRoute } from "@tanstack/react-router";
import { currentUserId } from "@/lib/byok.server";
import { reviewChange } from "@/lib/change-intelligence";
import { buildCoworkContext } from "@/lib/cowork-context";
import { DEFAULT_COWORK_AGENTS, isSafeCoworkSourcePath } from "@/lib/cowork";
import type { GraphNode } from "@/lib/graph-data";
import { buildRepositoryGraph, type RepositorySnapshot } from "@/lib/repository-graph";
import { buildSystemGraph } from "@/lib/system-graph";

const MAX_BODY_BYTES = 220_000;
const REPOSITORY_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

function findGraphNode(root: GraphNode, id: string): GraphNode | null {
  const pending = [root];
  const visited = new Set<string>();
  while (pending.length) {
    const node = pending.pop()!;
    if (node.id === id) return node;
    if (visited.has(node.id)) continue;
    visited.add(node.id);
    pending.push(...(node.children ?? []));
  }
  return null;
}

function clean(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export const Route = createFileRoute("/api/ai/change-review")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const origin = request.headers.get("origin");
        if (origin) {
          try {
            if (new URL(origin).origin !== new URL(request.url).origin)
              return jsonError("Cross-origin change reviews are not allowed.", 403);
          } catch {
            return jsonError("The request origin is invalid.", 403);
          }
        } else if (request.headers.get("sec-fetch-site") === "cross-site") {
          return jsonError("Cross-origin change reviews are not allowed.", 403);
        }

        // This endpoint is deliberately provider-free: the five-pillar evidence
        // and the safety verdict must work before anyone connects an API key.
        const userId = await currentUserId(request);
        if (!userId)
          return jsonError("Connect your GitHub account to review a code change.", 401);

        const declaredLength = Number(request.headers.get("content-length"));
        if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES)
          return jsonError("Change review request is too large.", 413);
        let body: Record<string, unknown>;
        try {
          const parsed: unknown = await request.json();
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
            return jsonError("Invalid change review request.", 400);
          body = parsed as Record<string, unknown>;
        } catch {
          return jsonError("Invalid change review request.", 400);
        }

        const action = clean(body["action"], 12) || "brief";
        if (action !== "brief" && action !== "review")
          return jsonError("Unknown change review action.", 400);
        const repositoryFullName = clean(body["repositoryFullName"], 220);
        const nodeId = clean(body["nodeId"], 4096);
        const objective = clean(body["objective"], 4000);
        const requestedPath = clean(body["path"], 300);
        const code = typeof body["code"] === "string" ? body["code"].slice(0, 120_000) : "";
        if (!REPOSITORY_NAME.test(repositoryFullName) || !nodeId)
          return jsonError("A connected repository and selected graph node are required.", 400);
        if (requestedPath && !isSafeCoworkSourcePath(requestedPath))
          return jsonError("That file path cannot be reviewed safely.", 400);
        if (action === "review" && !code.trim())
          return jsonError("Generate or write code before reviewing the change.", 400);

        const rawRelated = body["relatedNodeIds"];
        if (rawRelated !== undefined && (!Array.isArray(rawRelated) || rawRelated.length > 30))
          return jsonError("The selected graph scope is invalid.", 400);
        const relatedNodeIds = Array.isArray(rawRelated)
          ? rawRelated.filter((id): id is string => typeof id === "string").slice(0, 30)
          : [];

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: ingestion, error: ingestionError } = await supabaseAdmin
          .from("repository_ingestions")
          .select("repository_full_name, payload")
          .eq("provider", "github")
          .eq("provider_user_id", userId)
          .eq("repository_full_name", repositoryFullName)
          .eq("status", "complete")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (ingestionError)
          return jsonError("Could not load this repository's connected snapshot.", 500);
        if (!ingestion?.payload)
          return jsonError(
            "This repository is not in your connected GitHub snapshots. Refresh the graph and try again.",
            403,
          );
        const snapshot = ingestion.payload as unknown as RepositorySnapshot;
        if (snapshot.repository?.full_name !== repositoryFullName)
          return jsonError("The stored repository snapshot does not match this repository.", 403);

        const repoRoot = buildRepositoryGraph(snapshot);
        const systemRoot = buildSystemGraph(repositoryFullName, snapshot);
        const node =
          findGraphNode(repoRoot, nodeId) ??
          (systemRoot ? findGraphNode(systemRoot, nodeId) : null);
        if (!node)
          return jsonError("The selected graph node is not in your connected snapshot.", 409);
        const childById = new Map((node.children ?? []).map((child) => [child.id, child]));
        const related: GraphNode[] = [];
        for (const id of relatedNodeIds) {
          const child = childById.get(id);
          if (!child)
            return jsonError("The selected graph scope is stale. Refresh the graph.", 409);
          related.push(child);
        }

        const repository = snapshot.repository.full_name;
        const branch = snapshot.repository.default_branch || "main";

        if (action === "brief") {
          const context = buildCoworkContext({
            node,
            related,
            snapshot,
            question: objective || "Prepare a safe code change in this scope",
            agents: DEFAULT_COWORK_AGENTS,
            memoryTurns: [],
          });
          const brief = [
            `GRAPH SCOPE\n${context.scope}`,
            ...Object.entries(context.pillarContexts)
              .filter(([, value]) => Boolean(value))
              .map(([pillar, value]) => `${pillar.toUpperCase()} EVIDENCE\n${value}`),
            `SOURCE FILES IN SCOPE\n${context.sourcePaths.join("\n") || "none"}`,
          ].join("\n\n");
          return Response.json({
            action,
            repository,
            branch,
            scope: context.scope,
            brief,
            pillarContexts: context.pillarContexts,
            sourcePaths: context.sourcePaths,
            suggestedPath: node.detail?.path ?? node.analysisRef?.paths[0] ?? null,
          });
        }

        const review = reviewChange({
          code,
          node,
          snapshot,
          path: requestedPath || undefined,
          related,
          objective,
        });
        return Response.json({
          action,
          repository,
          branch,
          review,
          suggestedPath: review.path,
        });
      },
    },
  },
});
