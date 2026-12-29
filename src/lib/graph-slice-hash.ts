import { createHash } from "node:crypto";
import type { RepoAnalysis } from "@/lib/analysis/types";

/**
 * Deterministic hash of the graph slice a verdict was computed against:
 * the changed files plus their direct importers (the blast slice), each
 * with sorted import targets and exports, pinned to the analysis ref.
 * Same slice + same ref => same hash; any edge/export change inside the
 * slice changes it. Returns null when there is no analysis to hash —
 * callers record that honestly as "not recorded", never a placeholder.
 */
export function hashGraphSlice(
  analysis: Pick<RepoAnalysis, "ref" | "files"> | null | undefined,
  focusPaths: string[],
): string | null {
  if (!analysis?.files?.length || !focusPaths.length) return null;
  const byPath = new Map(analysis.files.map((f) => [f.path, f]));
  const focus = new Set(focusPaths.filter((p) => byPath.has(p)));
  if (!focus.size) return null;
  const slice = new Set<string>(focus);
  for (const file of analysis.files) {
    // One hop downstream: files the focus imports.
    if (focus.has(file.path))
      for (const imp of file.imports ?? []) if (imp.target && byPath.has(imp.target)) slice.add(imp.target);
    // One hop upstream: files that import the focus.
    const importsFocus = (file.imports ?? []).some(
      (imp) => imp.target && focus.has(imp.target),
    );
    if (importsFocus) slice.add(file.path);
  }
  const canonical = {
    ref: analysis.ref ?? "",
    files: [...slice].sort().map((path) => {
      const file = byPath.get(path)!;
      return {
        path,
        imports: [...new Set((file.imports ?? []).map((imp) => imp.target ?? imp.specifier))].sort(),
        exports: [...(file.exports ?? [])].sort(),
      };
    }),
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex").slice(0, 32);
}
