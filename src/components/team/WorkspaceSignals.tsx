import { useCallback, useEffect, useState } from "react";
import { Activity, RefreshCw } from "lucide-react";

type Signal = {
  id: string;
  source: string;
  source_id: string | null;
  repository_full_name: string | null;
  path: string | null;
  actor: string | null;
  severity: string;
  title: string;
  summary: string;
  occurred_at: string;
};

export type Feed = {
  signals: Signal[];
  source: "rpc" | "context";
  counts: Record<string, number>;
  total: number;
};

const SOURCES = ["All", "github", "gmail", "deploy", "system"] as const;
const SOURCE_COLOR: Record<string, string> = {
  github: "var(--primary)",
  gmail: "var(--data)",
  deploy: "var(--attention)",
  system: "var(--node-capability)",
  jira: "var(--node-service)",
  slack: "var(--node-module)",
};

function timeAgo(value: string) {
  const delta = Date.now() - Date.parse(value);
  if (!Number.isFinite(delta)) return "";
  const minutes = Math.round(delta / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export function WorkspaceSignals({
  workspaceId,
  initialFeed,
}: {
  workspaceId: string;
  initialFeed?: Feed | null;
}) {
  const [feed, setFeed] = useState<Feed | null>(initialFeed ?? null);
  const [filter, setFilter] = useState<(typeof SOURCES)[number]>("All");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/signals`);
      const data = (await response.json()) as Feed & { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Could not load signals.");
      setFeed(data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load signals.");
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    if (initialFeed) {
      setFeed(initialFeed);
      return;
    }
    void load();
  }, [load, initialFeed]);

  const sync = async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/team/workspaces/${encodeURIComponent(workspaceId)}/signals/sync`,
        { method: "POST" },
      );
      const data = (await response.json()) as { error?: string; imported?: number };
      if (!response.ok) throw new Error(data.error ?? "Could not sync sources.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sync sources.");
      setLoading(false);
    }
  };

  const visible = feed?.signals.filter(
    (signal) => filter === "All" || signal.source === filter,
  ) ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-primary text-[10px] font-mono tracking-[0.2em] uppercase">
            Company nervous system
          </p>
          <h2 className="mt-1 text-lg font-semibold tracking-tight">Signals</h2>
          <p className="text-muted-foreground mt-0.5 text-xs">
            Everything happening across the workspace, in one place.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void sync()}
            disabled={loading}
            className="bg-primary text-primary-foreground hover:bg-primary-glow rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-50"
          >
            Sync sources
          </button>
          <button
            type="button"
            onClick={() => void load()}
            className="border-border bg-surface hover:bg-surface-2 inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>
      </div>

      {error && <p className="text-destructive text-xs">{error}</p>}

      {feed && (
        <>
          <div className="flex flex-wrap gap-2">
            {SOURCES.map((source) => (
              <button
                key={source}
                type="button"
                onClick={() => setFilter(source)}
                aria-pressed={filter === source}
                className={`rounded-full border px-3 py-1 text-[11px] font-medium capitalize transition-colors ${
                  filter === source
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border bg-surface text-muted-foreground hover:text-foreground"
                }`}
              >
                {source} {source === "All" ? feed.total : (feed.counts[source] ?? 0)}
              </button>
            ))}
          </div>

          <div className="border-border bg-card/60 rounded-2xl border p-4">
            {visible.length === 0 ? (
              <div className="text-center">
                <Activity className="text-muted-foreground/50 mx-auto size-7" />
                <p className="text-muted-foreground mt-2 text-xs">
                  No signals here yet. Connect a repository or Gmail to start the nervous system.
                </p>
              </div>
            ) : (
              <ul className="space-y-1">
                {visible.map((signal) => (
                  <li
                    key={signal.id}
                    className="border-border/70 flex flex-wrap items-start gap-x-3 gap-y-1 border-b py-3 text-xs last:border-0"
                  >
                    <span
                      className="mt-1.5 size-1.5 shrink-0 rounded-full"
                      style={{
                        background:
                          signal.severity === "error" || signal.severity === "critical"
                            ? "var(--break)"
                            : (SOURCE_COLOR[signal.source] ?? "var(--muted-foreground)"),
                      }}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{signal.title}</p>
                      <p className="text-muted-foreground mt-0.5 line-clamp-2 text-[11px]">
                        {signal.summary}
                      </p>
                      <p className="text-muted-foreground mt-1 flex flex-wrap gap-2 font-mono text-[10px]">
                        <span className="capitalize">{signal.source}</span>
                        {signal.repository_full_name && <span>{signal.repository_full_name}</span>}
                        {signal.path && <span>{signal.path}</span>}
                        {signal.actor && <span>@{signal.actor}</span>}
                      </p>
                    </div>
                    <span className="text-muted-foreground shrink-0 text-[10px]">
                      {timeAgo(signal.occurred_at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="text-muted-foreground text-[10px]">
            {feed.source === "rpc"
              ? "Live workspace signal feed"
              : "Derived from saved repository context — apply 20261127100000_workspace_signals.sql for the live feed."}
          </p>
        </>
      )}
    </div>
  );
}
