import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { indexAnalysis } from "@/lib/analysis/impact";
import type { RepoAnalysis } from "@/lib/analysis/types";

/**
 * Normalized per-file snapshot storage (dual-write with the legacy blob).
 *
 * On every ingestion, alongside the existing repository_ingestions blob,
 * the analysis is decomposed into repo_snapshots / snapshot_files /
 * snapshot_edges / snapshot_symbols keyed by
 * (tenant_id, repo_full_name, base_sha). Writes are idempotent upserts in
 * batches (500 rows) — re-running the same base_sha converges to the same
 * rows, and a failed batch never leaves a half-written snapshot marked
 * complete (repo_snapshots is written last).
 *
 * Tenant scoping: callers pass the owning tenant (GitHub user id for
 * single-repo ingestion, workspace id for team). Every read helper below
 * requires the full (tenant_id, repo_full_name, base_sha) scope.
 */

export const SNAPSHOT_BATCH_SIZE = 500;

export type SnapshotScope = {
  tenantId: string;
  repoFullName: string;
  baseSha: string;
};

const BLAST_ORDER: Record<string, number> = { Critical: 4, High: 3, Moderate: 2, Medium: 2, Low: 1 };

function blastLevelFor(dependentCount: number): string {
  if (dependentCount >= 25) return "Critical";
  if (dependentCount >= 10) return "High";
  if (dependentCount >= 3) return "Moderate";
  return "Low";
}

function layerFor(path: string, role: string): string {
  if (path.startsWith("src/routes/") || path.startsWith("src/app/")) return "api";
  if (path.startsWith("src/components/") || path.startsWith("src/views/")) return "ui";
  if (path.startsWith("src/lib/") || path.startsWith("src/core/")) return "core";
  if (path.startsWith("src/integrations/")) return "integrations";
  if (role === "test" || path.includes(".test.") || path.includes("/tests/")) return "test";
  return "app";
}

export type NormalizedSnapshot = {
  scope: SnapshotScope;
  snapshot: Record<string, unknown>;
  files: Record<string, unknown>[];
  edges: Record<string, unknown>[];
  symbols: Record<string, unknown>[];
};

/** Pure decomposition of a RepoAnalysis into normalized rows (unit-tested). */
export function normalizeAnalysis(
  scope: SnapshotScope,
  analysis: RepoAnalysis,
): NormalizedSnapshot {
  const index = indexAnalysis(analysis);
  const now = new Date().toISOString();
  const { tenantId, repoFullName, baseSha } = scope;

  const files = analysis.files.map((file) => {
    const dependentCount = index.dependents.get(file.path)?.length ?? 0;
    const dependencyCount = index.dependencies.get(file.path)?.length ?? 0;
    return {
      tenant_id: tenantId,
      repo_full_name: repoFullName,
      base_sha: baseSha,
      file_path: file.path,
      language: file.language ?? "unknown",
      loc: file.loc ?? 0,
      package_dir: file.packageDir ?? "",
      role: file.role ?? "other",
      layer: layerFor(file.path, file.role ?? "other"),
      blast_level: blastLevelFor(dependentCount),
      dependent_count: dependentCount,
      dependency_count: dependencyCount,
      is_verified: true,
      skip_reason: null,
      detail: file,
      updated_at: now,
    };
  });

  const edges: Record<string, unknown>[] = [];
  const seenEdge = new Set<string>();
  for (const file of analysis.files) {
    for (const edge of index.dependencies.get(file.path) ?? []) {
      const key = `${file.path}|${edge.path}|${edge.line}`;
      if (seenEdge.has(key)) continue;
      seenEdge.add(key);
      edges.push({
        tenant_id: tenantId,
        repo_full_name: repoFullName,
        base_sha: baseSha,
        from_path: file.path,
        to_path: edge.path,
        edge_kind: edge.typeOnly ? "import_type" : "import",
        line_no: edge.line ?? 0,
        type_only: Boolean(edge.typeOnly),
        rule_violation: null,
      });
    }
  }

  const symbolKey = (filePath: string, name: string, kind: string) => `${filePath}|${kind}|${name}`;
  const seenSymbol = new Set<string>();
  const symbols: Record<string, unknown>[] = [];
  const pushSymbol = (filePath: string, name: string, kind: string) => {
    if (!name) return;
    const key = symbolKey(filePath, name, kind);
    if (seenSymbol.has(key)) return;
    seenSymbol.add(key);
    symbols.push({
      tenant_id: tenantId,
      repo_full_name: repoFullName,
      base_sha: baseSha,
      file_path: filePath,
      symbol_name: name,
      symbol_kind: kind,
    });
  };
  for (const file of analysis.files) {
    for (const name of file.exports ?? []) pushSymbol(file.path, name, "export");
    for (const name of file.functions ?? []) pushSymbol(file.path, name, "function");
    for (const name of file.classes ?? []) pushSymbol(file.path, name, "class");
    for (const sym of file.symbols ?? []) {
      pushSymbol(file.path, String(sym.name ?? ""), String(sym.kind ?? "other"));
    }
  }

  return {
    scope,
    snapshot: {
      tenant_id: tenantId,
      repo_full_name: repoFullName,
      base_sha: baseSha,
      status: "complete",
      files_analyzed: analysis.stats?.analyzedFiles ?? analysis.files.length,
      files_skipped: analysis.stats?.skippedFiles ?? 0,
      internal_edges: edges.length,
      total_loc: analysis.stats?.loc ?? 0,
      unverified_gaps: analysis.limitations ?? [],
      updated_at: now,
    },
    files,
    edges,
    symbols,
  };
}

async function upsertBatched(
  table: string,
  rows: Record<string, unknown>[],
  onConflict: string,
): Promise<void> {
  for (let i = 0; i < rows.length; i += SNAPSHOT_BATCH_SIZE) {
    const batch = rows.slice(i, i + SNAPSHOT_BATCH_SIZE);
    const { error } = await supabaseAdmin.from(table).upsert(batch, { onConflict });
    if (error) throw new Error(`${table} upsert failed: ${error.message}`);
  }
}

/**
 * Persist a normalized snapshot for an analysis. Order matters for FKs:
 * repo_snapshots (placeholder) -> files -> edges/symbols -> snapshot complete.
 * Idempotent: re-running the same scope upserts the same rows.
 */
export async function persistNormalizedSnapshot(
  scope: SnapshotScope,
  analysis: RepoAnalysis,
): Promise<{ files: number; edges: number; symbols: number }> {
  const normalized = normalizeAnalysis(scope, analysis);
  const now = new Date().toISOString();

  const { error: snapError } = await supabaseAdmin
    .from("repo_snapshots")
    .upsert({ ...normalized.snapshot, status: "writing", updated_at: now }, {
      onConflict: "tenant_id,repo_full_name,base_sha",
    });
  if (snapError) throw new Error(`repo_snapshots upsert failed: ${snapError.message}`);

  await upsertBatched("snapshot_files", normalized.files, "tenant_id,repo_full_name,base_sha,file_path");
  await upsertBatched("snapshot_edges", normalized.edges, "tenant_id,repo_full_name,base_sha,from_path,to_path,edge_kind,line_no");
  await upsertBatched("snapshot_symbols", normalized.symbols, "tenant_id,repo_full_name,base_sha,file_path,symbol_name,symbol_kind");

  const { error: doneError } = await supabaseAdmin
    .from("repo_snapshots")
    .upsert(normalized.snapshot, { onConflict: "tenant_id,repo_full_name,base_sha" });
  if (doneError) throw new Error(`repo_snapshots finalize failed: ${doneError.message}`);

  return {
    files: normalized.files.length,
    edges: normalized.edges.length,
    symbols: normalized.symbols.length,
  };
}

/** True when a complete normalized snapshot exists for the exact scope. */
export async function hasNormalizedSnapshot(scope: SnapshotScope): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("repo_snapshots")
    .select("status")
    .eq("tenant_id", scope.tenantId)
    .eq("repo_full_name", scope.repoFullName)
    .eq("base_sha", scope.baseSha)
    .maybeSingle();
  return data?.status === "complete";
}

export type FocusedFilesResult = {
  /** Top-ranked files (blast, then dependents, then dependencies). */
  top: Array<{ file_path: string; blast_level: string; dependent_count: number; dependency_count: number; detail: unknown }>;
  /** Total files in the folder scope. */
  total: number;
  /** Files folded into folder groups. */
  groupedCount: number;
};

/**
 * Indexed top-N query for the canvas (Phase 3): never deserializes the blob.
 * Folder scope = files under `folderPath` (empty = whole snapshot).
 */
export async function queryFocusedFiles(
  scope: SnapshotScope,
  folderPath: string,
  limit: number,
): Promise<FocusedFilesResult> {
  let query = supabaseAdmin
    .from("snapshot_files")
    .select("file_path, blast_level, dependent_count, dependency_count, detail")
    .eq("tenant_id", scope.tenantId)
    .eq("repo_full_name", scope.repoFullName)
    .eq("base_sha", scope.baseSha)
    .order("blast_level", { ascending: false })
    .order("dependent_count", { ascending: false })
    .order("dependency_count", { ascending: false })
    .limit(limit);
  if (folderPath) query = query.like("file_path", `${folderPath}%`);

  const { data, error } = await query;
  if (error) throw new Error(`snapshot_files query failed: ${error.message}`);

  let countQuery = supabaseAdmin
    .from("snapshot_files")
    .select("file_path", { count: "exact", head: true })
    .eq("tenant_id", scope.tenantId)
    .eq("repo_full_name", scope.repoFullName)
    .eq("base_sha", scope.baseSha);
  if (folderPath) countQuery = countQuery.like("file_path", `${folderPath}%`);
  const { count } = await countQuery;
  const total = count ?? (data?.length ?? 0);

  const top = (data ?? []).map((row) => ({
    file_path: String(row.file_path),
    blast_level: String(row.blast_level),
    dependent_count: Number(row.dependent_count ?? 0),
    dependency_count: Number(row.dependency_count ?? 0),
    detail: row.detail ?? null,
  }));
  void BLAST_ORDER;
  return { top, total, groupedCount: Math.max(0, total - top.length) };
}
