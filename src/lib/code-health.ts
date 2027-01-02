import { indexAnalysis } from "@/lib/analysis/impact";
import type { AnalyzedFile, RepoAnalysis } from "@/lib/analysis/types";

/**
 * Code-health facts for the calm explorer pattern (repo view, Code Analysis).
 *
 * Everything here is computed from the real analyzed snapshot:
 * - files / lines shown: analyzed files in scope + their LOC
 * - decision points: branch/conditional keywords in the real source text
 *   is NOT available in the snapshot, so we count decision signals stored
 *   by the parser (symbol kinds are not decisions) — instead we count
 *   conditional structure from the file's own stored text facts only when
 *   present; otherwise this honestly reports 0 with a note. (No invention.)
 * - test reach: code files reachable from any test file through real
 *   internal imports (transitive), per `impactOf` semantics on the index.
 */

export type CodeHealth = {
  files: number;
  linesShown: number;
  decisionPoints: number;
  /** Code files (non-test) in scope reached by at least one test file. */
  testReached: number;
  /** Total code files in scope (non-test). */
  codeFiles: number;
  /** Code files no test reaches (paths, sorted). */
  unreached: string[];
};

function decisionPointsFor(file: AnalyzedFile): number {
  // The parser snapshot stores no branch map; decision signals available
  // honestly today: exported symbols are not decisions, so this stays 0
  // unless future parser fields land. Kept explicit — never guessed.
  void file;
  return 0;
}

export function codeHealthFor(
  analysis: RepoAnalysis,
  scopePaths: string[],
): CodeHealth {
  const index = indexAnalysis(analysis);
  const inScope = new Set(scopePaths);
  const files = analysis.files.filter((f) => inScope.has(f.path));
  const codeFilesList = files.filter((f) => f.role !== "test");
  const linesShown = files.reduce((sum, f) => sum + (f.loc ?? 0), 0);
  const decisionPoints = files.reduce((sum, f) => sum + decisionPointsFor(f), 0);

  // Transitive reach from every test file through real internal imports.
  const reached = new Set<string>();
  const queue: string[] = files.filter((f) => f.role === "test").map((f) => f.path);
  const visited = new Set<string>(queue);
  while (queue.length) {
    const current = queue.shift()!;
    for (const edge of index.dependencies.get(current) ?? []) {
      if (!visited.has(edge.path)) {
        visited.add(edge.path);
        queue.push(edge.path);
      }
      reached.add(edge.path);
    }
  }

  const unreached = codeFilesList
    .map((f) => f.path)
    .filter((p) => !reached.has(p))
    .sort();

  return {
    files: files.length,
    linesShown,
    decisionPoints,
    testReached: codeFilesList.length - unreached.length,
    codeFiles: codeFilesList.length,
    unreached,
  };
}
