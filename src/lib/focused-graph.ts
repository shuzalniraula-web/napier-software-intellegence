import type { GraphNode } from "@/lib/graph-data";

/**
 * Focused graph capping for huge domains (real data, no invented nodes).
 *
 * A center node with hundreds of children must never flood the canvas.
 * This ranks children by real impact signals already on the node
 * (dependents count, blast level/files), keeps the top N visible, and
 * groups the overflow into ONE synthetic summary node per containing
 * folder ("+N more in src/lib") — carrying true totals, never fake files.
 * The synthetic node's id is namespaced so drill-down logic ignores it
 * (it is not expandable).
 */

export const FOCUSED_CANVAS_LIMIT = 16;

const BLAST_RANK: Record<string, number> = {
  Critical: 4,
  High: 3,
  Moderate: 2,
  Medium: 2,
  Low: 1,
};

export function nodeRank(node: GraphNode): number {
  const dependents = node.dependents?.length ?? 0;
  const dependencies = node.dependencies?.length ?? 0;
  const blast = BLAST_RANK[node.blast?.level ?? "Low"] ?? 1;
  const files = node.blast?.files ?? node.analysisRef?.paths.length ?? 0;
  // Blast tier dominates, then real connection counts, then size.
  return blast * 1_000_000 + dependents * 1_000 + dependencies * 10 + files;
}

function folderOf(node: GraphNode): string {
  const path =
    node.analysisRef?.paths?.[0] ??
    node.detail?.path ??
    node.label ??
    "";
  const clean = String(path).replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = clean.split("/").filter(Boolean);
  if (parts.length <= 1) return "(root)";
  return parts.slice(0, -1).join("/");
}

export type FocusedChildren = {
  /** Top-ranked real children to render (plus group summaries appended). */
  visible: GraphNode[];
  /** True when the full set exceeded the cap. */
  capped: boolean;
  /** Real total child count (always honest, shown in the UI). */
  total: number;
  /** How many real children are folded into group summaries. */
  groupedCount: number;
};

export function focusedChildren(
  children: GraphNode[],
  limit: number = FOCUSED_CANVAS_LIMIT,
): FocusedChildren {
  const total = children.length;
  if (total <= limit) {
    return { visible: children, capped: false, total, groupedCount: 0 };
  }

  const ranked = [...children].sort((a, b) => nodeRank(b) - nodeRank(a) || a.id.localeCompare(b.id));
  const keep = ranked.slice(0, limit);
  const overflow = ranked.slice(limit);

  const byFolder = new Map<string, GraphNode[]>();
  for (const node of overflow) {
    const folder = folderOf(node);
    const list = byFolder.get(folder) ?? [];
    list.push(node);
    byFolder.set(folder, list);
  }

  const summaries: GraphNode[] = [...byFolder.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([folder, nodes]) => ({
      id: `__group__:${folder}`,
      label: `+${nodes.length} in ${folder}`,
      kind: "module" as GraphNode["kind"],
      summary: `${nodes.length} more node(s) in ${folder} — click to browse them in the system tree.`,
      owners: [],
      dependencies: [],
      dependents: [],
      blast: { services: 0, modules: 0, files: nodes.length, teams: 0, level: "Low" as const },
      // Clickable in the canvas: the graph page routes group ids to the
      // tree (which lists every child), so the cap never dead-ends.
      expandable: false,
    }));

  return {
    visible: [...keep, ...summaries],
    capped: true,
    total,
    groupedCount: overflow.length,
  };
}
