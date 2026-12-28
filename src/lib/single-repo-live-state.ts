import { computePartHealth, pathMatches, type PartHealth } from "@/lib/part-health";
import type { RepositorySnapshot } from "@/lib/repository-graph";

/**
 * Live state for a single repository, without a team workspace.
 * Derived from the connected snapshot's real commits, PRs and issues.
 */

function recordPaths(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => {
      if (typeof entry === "string") return entry;
      if (entry && typeof entry === "object") {
        const record = entry as Record<string, unknown>;
        return typeof record["path"] === "string"
          ? record["path"]
          : typeof record["filename"] === "string"
            ? record["filename"]
            : "";
      }
      return "";
    })
    .filter(Boolean);
}

function severityForMessage(message: string) {
  if (/revert/i.test(message)) return "critical";
  if (/fix|bug|patch/i.test(message)) return "warning";
  return "info";
}

function severityForLabels(labels: unknown) {
  const values = (Array.isArray(labels) ? labels : [])
    .map((label) =>
      typeof label === "string" ? label : ((label as { name?: string })?.name ?? ""),
    )
    .join(" ")
    .toLowerCase();
  if (/critical|blocker|sev1|p0/.test(values)) return "critical";
  if (/bug|high|error/.test(values)) return "warning";
  return "info";
}

function issuePath(body: string, paths: string[]) {
  const lower = body.toLowerCase();
  return paths.find((path) => {
    const base = path.split("/").pop()?.replace(/\.[^.]+$/, "") ?? "";
    return base.length > 3 && lower.includes(base.toLowerCase());
  }) ?? null;
}

/** Weakest node-scoped state from the repository snapshot, or null if no path. */
export function liveStateFromSnapshot(
  snapshot: RepositorySnapshot,
  paths: string[],
  now = Date.now(),
): PartHealth | null {
  const seeds = [...new Set(paths.filter(Boolean))].slice(0, 40);
  if (!seeds.length) return null;

  const signals: Array<{
    path: string;
    repository: string | null;
    severity: string;
    occurred_at: string;
    source: string;
  }> = [];

  const addCommit = (commit: Record<string, unknown>, fallbackPath?: string) => {
    const files = recordPaths(commit["files"]);
    const matched = files.find((file) => seeds.some((seed) => pathMatches(file, seed)));
    // Legacy snapshots carry commits without file lists. The commit is real
    // repo activity with an unknown path — attribute it to the first seed
    // (the caller's top area for whole-repo health) instead of dropping it,
    // so single-repo health still measures something.
    const effectiveFallback = fallbackPath ?? (!files.length ? seeds[0] : undefined);
    if (!matched && !effectiveFallback) return;
    const message = String(commit["message"] ?? commit["title"] ?? "");
    signals.push({
      path: matched ?? effectiveFallback!,
      repository: snapshot.repository?.full_name ?? null,
      severity: severityForMessage(message),
      occurred_at:
        String(commit["date"] ?? commit["occurred_at"] ?? commit["created_at"] ?? "") ||
        new Date(now).toISOString(),
      source: "repository",
    });
  };

  for (const commit of snapshot.history?.commits ?? []) addCommit(commit as unknown as Record<string, unknown>);
  if (!(snapshot.history?.commits ?? []).length)
    for (const commit of snapshot.commits ?? []) addCommit(commit);

  for (const pull of snapshot.history?.pullRequests ?? []) {
    const files = pull.files ?? [];
    const matched = files.find((file) => seeds.some((seed) => pathMatches(file, seed)));
    // PRs without a file list are still real repo activity (see addCommit).
    const effectivePath = matched ?? (!files.length ? seeds[0] : undefined);
    if (!effectivePath) continue;
    signals.push({
      path: effectivePath,
      repository: snapshot.repository?.full_name ?? null,
      severity: "info",
      occurred_at: pull.mergedAt || new Date(now).toISOString(),
      source: "repository",
    });
  }

  for (const issue of snapshot.issues ?? []) {
    const record = issue as Record<string, unknown>;
    const body = `${String(record["title"] ?? "")} ${String(record["body"] ?? "")}`;
    const path = issuePath(body, seeds);
    if (!path) continue;
    signals.push({
      path,
      repository: snapshot.repository?.full_name ?? null,
      severity: severityForLabels(record["labels"]),
      occurred_at:
        String(record["updated_at"] ?? record["created_at"] ?? "") || new Date(now).toISOString(),
      source: "repository",
    });
  }

  const parts = computePartHealth(signals, seeds, now).map((part) => ({
    ...part,
    source: "repository" as const,
  }));
  return parts.reduce<PartHealth | null>(
    (weakest, part) => (!weakest || part.score < weakest.score ? part : weakest),
    null,
  );
}
