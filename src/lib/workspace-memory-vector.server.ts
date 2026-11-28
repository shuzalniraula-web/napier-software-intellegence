import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { vectorLiteral } from "@/lib/semantic-embedding";
import { embedWithRust } from "@/lib/semantic-engine";
import type { MemoryEvidence } from "@/lib/workspace-memory.server";
import { loadWorkspaceSignals } from "@/lib/workspace-signals.server";
import {
  makeVectorPoint,
  qdrantEnabled,
  qdrantSearch,
  qdrantUpsert,
} from "@/lib/vector-stores.server";

type VectorRow = {
  id: string;
  source: string;
  ref_id: string;
  title: string;
  detail: string;
  repository_full_name: string | null;
  path: string | null;
  similarity: number;
};

const vectorClient = () =>
  supabaseAdmin as unknown as {
    from(name: string): {
      upsert(
        value: Record<string, unknown>,
        options: { onConflict: string },
      ): Promise<{ error: { message: string } | null }>;
    };
    rpc(name: string, args: Record<string, unknown>): Promise<{
      data: VectorRow[] | null;
      error: { message: string } | null;
    }>;
  };

/** Bounded, idempotent indexing of the evidence already in workspace memory. */
export async function indexWorkspaceMemory(workspaceId: string) {
  try {
    const [{ signals }, runs] = await Promise.all([
      loadWorkspaceSignals(workspaceId, null, 500),
      supabaseAdmin
        .from("team_workspace_cowork_runs")
        .select("id, question, summary, created_at")
        .eq("workspace_id", workspaceId)
        .limit(200),
    ]);
    const rows = [
      ...signals.map((signal) => ({
        source: signal.source,
        ref_id: signal.id,
        title: signal.title,
        detail: signal.summary,
        repository_full_name: signal.repository_full_name,
        path: signal.path,
      })),
      ...(runs.data ?? []).map((run) => ({
        source: "decision",
        ref_id: String(run.id),
        title: String(run.question ?? ""),
        detail: String(run.summary ?? "").slice(0, 800),
        repository_full_name: null,
        path: null,
      })),
    ].filter((row) => row.title.trim());

    const prepared = await Promise.all(
      rows.slice(0, 500).map(async (row) => ({
        ...row,
        vector: (await embedWithRust(`${row.title}\n${row.detail}`)).vector,
      })),
    );

    if (qdrantEnabled()) {
      try {
        const points = prepared.map((row) =>
          makeVectorPoint(workspaceId, {
            source: row.source,
            ref_id: row.ref_id,
            title: row.title.slice(0, 400),
            detail: row.detail.slice(0, 2000),
            repository_full_name: row.repository_full_name,
            path: row.path,
            vector: row.vector,
          }),
        );
        const count = await qdrantUpsert(workspaceId, points);
        if (count) return { indexed: count, error: null };
      } catch {
        // Fall through to pgvector.
      }
    }

    for (const row of prepared) {
      const { error } = await vectorClient()
        .from("workspace_memory_vectors")
        .upsert(
          {
            workspace_id: workspaceId,
            source: row.source,
            ref_id: row.ref_id,
            title: row.title.slice(0, 400),
            detail: row.detail.slice(0, 2000),
            repository_full_name: row.repository_full_name,
            path: row.path,
            embedding: vectorLiteral(row.vector),
            created_at: new Date().toISOString(),
          },
          { onConflict: "workspace_id,source,ref_id" },
        );
      if (error) return { indexed: 0, error: error.message };
    }
    return { indexed: rows.length, error: null };
  } catch (cause) {
    return { indexed: 0, error: cause instanceof Error ? cause.message : "indexing failed" };
  }
}

/** Meaning-based memory recall. Returns [] before the migration is applied. */
export async function semanticMemorySearch(
  workspaceId: string,
  query: string,
  limit = 20,
): Promise<Array<MemoryEvidence & { similarity: number }>> {
  if (!query.trim()) return [];
  const vector = (await embedWithRust(query)).vector;
  if (qdrantEnabled()) {
    const remote = await qdrantSearch(workspaceId, vector, limit);
    if (remote.length)
      return remote.map((item) => ({
        source: item.source,
        title: item.title,
        detail: item.detail,
        repository: item.repository,
        path: item.path,
        actor: null,
        at: new Date().toISOString(),
        strength: "direct" as const,
        similarity: item.similarity,
      }));
  }
  try {
    const { data, error } = await vectorClient().rpc("team_workspace_semantic_search", {
      p_workspace_id: workspaceId,
      p_query: vectorLiteral(vector),
      p_limit: Math.max(1, Math.min(100, limit)),
    });
    if (error || !data) return [];
    return data.map((row) => ({
      source: row.source,
      title: row.title,
      detail: row.detail,
      repository: row.repository_full_name,
      path: row.path,
      actor: null,
      at: new Date().toISOString(),
      strength: "direct" as const,
      similarity: row.similarity,
    }));
  } catch {
    return [];
  }
}
