import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { openApiSettings } from "@/lib/ai-client";
import {
  NVIDIA_MODELS,
  OPENCODE_FREE_MODELS,
  OPENCODE_FREE_SHORTLIST,
  OPENROUTER_FREE_MODELS,
  type CatalogModel,
} from "@/lib/model-catalog";

/**
 * Free Model Library — the OpenCode-style picker, Napier-simple.
 *
 * One searchable list, grouped by what it costs you:
 *   1. Free in Napier today (no key): OpenCode's $0 models. "Use free"
 *      preselects that model in Buildspace — no signup, no card.
 *   2. Free with a free API key (60-second signup): OpenRouter's $0 models,
 *      NVIDIA, Google AI Studio, Groq, Mistral. "Connect key" opens the
 *      provider connection UI (workspace) / API Settings (dashboard).
 *
 * Catalog data is a dated snapshot (src/lib/model-catalog.ts); rows state
 * the access honestly — a model listed here is never implied free in
 * Napier unless the group says no-key.
 */

type Row = {
  id: string;
  name: string;
  context: number | null;
  badge: string;
  badgeTone: "free" | "key";
  actionLabel: string;
  action: "use-free" | "connect" | "external";
  url?: string;
};

function formatContext(context: number | null): string {
  if (!context) return "";
  if (context >= 1_000_000) return `${(context / 1_000_000).toFixed(1).replace(/\.0$/, "")}M ctx`;
  if (context >= 1000) return `${Math.round(context / 1000)}K ctx`;
  return `${context} ctx`;
}

const FREE_KEY_PROVIDERS: Row[] = [
  {
    id: "google-ai-studio",
    name: "Google AI Studio — Gemini free tier",
    context: null,
    badge: "Free key",
    badgeTone: "key",
    actionLabel: "Get key",
    action: "external",
    url: "https://aistudio.google.com/apikey",
  },
  {
    id: "groq",
    name: "Groq — fast inference free tier",
    context: null,
    badge: "Free key",
    badgeTone: "key",
    actionLabel: "Get key",
    action: "external",
    url: "https://console.groq.com/keys",
  },
  {
    id: "mistral",
    name: "Mistral — free tier",
    context: null,
    badge: "Free key",
    badgeTone: "key",
    actionLabel: "Get key",
    action: "external",
    url: "https://console.mistral.ai/",
  },
  {
    id: "nvidia-nim",
    name: "NVIDIA NIM — free API credits",
    context: null,
    badge: "Free key",
    badgeTone: "key",
    actionLabel: "Get key",
    action: "external",
    url: "https://build.nvidia.com/",
  },
];

function RowButton({
  row,
  onUseFreeModel,
  onOpenConnect,
}: {
  row: Row;
  onUseFreeModel?: ((modelId: string) => void) | undefined;
  onOpenConnect?: (() => void) | undefined;
}) {
  const label = row.actionLabel;
  const cls =
    row.action === "use-free"
      ? "bg-primary text-primary-foreground shrink-0 rounded-lg px-2.5 py-1 text-[10px] font-semibold"
      : "border-border hover:border-primary/40 shrink-0 rounded-lg border px-2.5 py-1 text-[10px] font-medium";
  const content = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12px] font-medium">{row.name}</span>
        <span className="text-muted-foreground block truncate font-mono text-[9px]">
          {row.id}
          {row.context ? ` · ${formatContext(row.context)}` : ""}
        </span>
      </span>
      <span
        className={cn(
          "shrink-0 rounded-full border px-1.5 py-0.5 font-mono text-[8px] font-semibold",
          row.badgeTone === "free"
            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
            : "border-amber-400/30 bg-amber-400/10 text-amber-200",
        )}
      >
        {row.badge}
      </span>
    </>
  );
  if (row.action === "external") {
    return (
      <div className="flex items-center gap-2 py-1.5">
        {content}
        <a href={row.url} target="_blank" rel="noreferrer" className={cls}>
          {label}
        </a>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 py-1.5">
      {content}
      <button
        type="button"
        className={cls}
        onClick={() => {
          if (row.action === "use-free") onUseFreeModel?.(row.id);
          else if (onOpenConnect) onOpenConnect();
          else openApiSettings();
        }}
      >
        {label}
      </button>
    </div>
  );
}

export function FreeModelLibrary({
  onUseFreeModel,
  onOpenConnect,
  compact = false,
}: {
  /** Defaults to intent + navigate to /graph when omitted. */
  onUseFreeModel?: (modelId: string) => void;
  onOpenConnect?: () => void;
  compact?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [showAllNoKey, setShowAllNoKey] = useState(false);
  const [showAllKey, setShowAllKey] = useState(false);

  const useFree = (modelId: string) => {
    if (onUseFreeModel) {
      onUseFreeModel(modelId);
      return;
    }
    try {
      localStorage.setItem(
        "napier.model-intent",
        JSON.stringify({ agent: "opencode", provider: "opencode-free", model: modelId }),
      );
    } catch {
      // Intent is a hint; navigation still lands in the workspace.
    }
    window.location.assign("/graph");
  };

  const noKeyRows: Row[] = useMemo(() => {
    const shortlistRank = new Map(OPENCODE_FREE_SHORTLIST.map((id, i) => [id, i]));
    const ordered = [...OPENCODE_FREE_MODELS].sort((a, b) => {
      const ra = shortlistRank.get(a.id) ?? 999;
      const rb = shortlistRank.get(b.id) ?? 999;
      return ra !== rb ? ra - rb : a.id.localeCompare(b.id);
    });
    return ordered.map((m: CatalogModel) => ({
      id: m.id,
      name: m.name,
      context: m.context,
      badge: "FREE · no key",
      badgeTone: "free" as const,
      actionLabel: "Use free",
      action: "use-free" as const,
    }));
  }, []);

  const keyRows: Row[] = useMemo(() => {
    const orRows: Row[] = OPENROUTER_FREE_MODELS.map((m) => ({
      id: m.id,
      name: m.name,
      context: m.context,
      badge: "FREE key",
      badgeTone: "key" as const,
      actionLabel: "Connect key",
      action: "connect" as const,
    }));
    const nvRows: Row[] = NVIDIA_MODELS.map((m) => ({
      id: m.id,
      name: m.name,
      context: m.context,
      badge: m.free ? "FREE key" : "NIM key",
      badgeTone: "key" as const,
      actionLabel: "Connect key",
      action: "connect" as const,
    }));
    return [...FREE_KEY_PROVIDERS, ...orRows, ...nvRows];
  }, []);

  const q = query.trim().toLowerCase();
  const filter = (rows: Row[]) =>
    q ? rows.filter((r) => `${r.name} ${r.id}`.toLowerCase().includes(q)) : rows;
  const noKeyFiltered = filter(noKeyRows);
  const keyFiltered = filter(keyRows);
  const noKeyLimit = compact ? 8 : 12;
  const keyLimit = compact ? 6 : 10;
  const noKeyVisible = showAllNoKey || q ? noKeyFiltered : noKeyFiltered.slice(0, noKeyLimit);
  const keyVisible = showAllKey || q ? keyFiltered : keyFiltered.slice(0, keyLimit);

  return (
    <div className="space-y-5">
      <label className="border-border bg-surface-2 focus-within:border-primary/50 flex items-center gap-2 rounded-xl border px-3 py-2.5">
        <Search className="text-muted-foreground size-4 shrink-0" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search free models — try “deepseek”, “nvidia”, “muse”…"
          aria-label="Search free models"
          spellCheck={false}
          className="w-full bg-transparent text-[13px] outline-none"
        />
      </label>

      <section className="space-y-1">
        <div className="flex items-baseline gap-2">
          <h3 className="text-[13px] font-semibold">Free in Napier — no key needed</h3>
          <span className="text-muted-foreground text-[10px]">
            OpenCode&apos;s $0 models · {noKeyRows.length} available · rate-limited by OpenCode
          </span>
        </div>
        <div className={cn(!compact && "sm:grid sm:grid-cols-2 sm:gap-x-6")}>
          {noKeyVisible.map((row) => (
            <RowButton
              key={row.id}
              row={row}
              onUseFreeModel={useFree}
              onOpenConnect={onOpenConnect}
            />
          ))}
        </div>
        {noKeyFiltered.length === 0 && (
          <p className="text-muted-foreground py-2 text-[11px]">
            No no-key model matches “{query}”.
          </p>
        )}
        {!q && noKeyFiltered.length > noKeyLimit && (
          <button
            type="button"
            onClick={() => setShowAllNoKey((v) => !v)}
            className="text-primary text-[11px] font-semibold hover:underline"
          >
            {showAllNoKey ? "Show fewer" : `Show all ${noKeyFiltered.length} free models`}
          </button>
        )}
      </section>

      <section className="space-y-1">
        <div className="flex items-baseline gap-2">
          <h3 className="text-[13px] font-semibold">Free with a free API key</h3>
          <span className="text-muted-foreground text-[10px]">
            60-second signup · connect once in API Settings — Buildspace picks it up automatically
          </span>
        </div>
        <div className={cn(!compact && "sm:grid sm:grid-cols-2 sm:gap-x-6")}>
          {keyVisible.map((row) => (
            <RowButton
              key={row.id}
              row={row}
              onUseFreeModel={useFree}
              onOpenConnect={onOpenConnect}
            />
          ))}
        </div>
        {keyFiltered.length === 0 && (
          <p className="text-muted-foreground py-2 text-[11px]">
            No free-key model matches “{query}”.
          </p>
        )}
        {!q && keyFiltered.length > keyLimit && (
          <button
            type="button"
            onClick={() => setShowAllKey((v) => !v)}
            className="text-primary text-[11px] font-semibold hover:underline"
          >
            {showAllKey ? "Show fewer" : `Show all ${keyFiltered.length}`}
          </button>
        )}
      </section>
    </div>
  );
}
