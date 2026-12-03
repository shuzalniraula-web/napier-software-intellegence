import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  Activity,
  ArrowRight,
  Brain,
  Building2,
  Check,
  Code2,
  Command,
  Copy,
  GitBranch,
  LoaderCircle,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { GUIDES, PRODUCTION_ORIGIN } from "@/lib/mcp-guides";
import { NykstTeamPanel } from "@/components/team/NykstTeamPanel";
import { cn } from "@/lib/utils";

/**
 * Nykst's feature board. The same board lives in the floating dock and in a
 * standalone companion window, so it sits beside any coding agent — terminal
 * or IDE — without needing a UI plugin inside that agent.
 */

export type Feature = {
  id: string;
  title: string;
  detail: string;
  icon: typeof GitBranch;
  to: string;
  keywords: string;
};

export const FEATURES: Feature[] = [
  { id: "map", title: "The Map", detail: "See what connects to what, across every repository.", icon: GitBranch, to: "/graph", keywords: "graph architecture code map dependencies" },
  { id: "understand", title: "Check before changing", detail: "Understand the consequences before you touch a file.", icon: ShieldCheck, to: "/graph", keywords: "impact blast radius guard preflight before change" },
  { id: "agents", title: "Co Work agents", detail: "Ask a question — agents answer from real company evidence.", icon: Sparkles, to: "/graph", keywords: "agents cowork ask team run agents" },
  { id: "coding", title: "Make a change", detail: "Review an edit against the whole team's context.", icon: Code2, to: "/team", keywords: "virtual coding draft review edit deploy" },
  { id: "memory", title: "Consequence Memory", detail: "What actually happened on each path, and what we learned.", icon: Brain, to: "/team", keywords: "consequence lessons memory outcomes break rate" },
  { id: "report", title: "The Scorecard", detail: "How well the guard is doing, measured against CI.", icon: Activity, to: "/company/report", keywords: "report scorecard evaluation accuracy calibration" },
  { id: "team", title: "Team Workspace", detail: "One system for every person and repository.", icon: Building2, to: "/team", keywords: "team workspace company people repos" },
  { id: "mcp", title: "Connect an agent", detail: "Claude Code, Cursor, Codex, OpenCode and more — one click.", icon: Command, to: "/mcp", keywords: "mcp claude cursor codex opencode agent connect" },
];

export function NykstBoard({ onClose, standalone = false }: { onClose?: () => void; standalone?: boolean }) {
  const [query, setQuery] = useState("");
  const [section, setSection] = useState<"features" | "team">("features");
  const [selectedGuide, setSelectedGuide] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const navigate = useNavigate();

  const features = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return FEATURES;
    return FEATURES.filter(
      (feature) =>
        feature.title.toLowerCase().includes(q) ||
        feature.detail.toLowerCase().includes(q) ||
        feature.keywords.includes(q),
    );
  }, [query]);

  const guide = GUIDES.find((item) => item.id === selectedGuide) ?? null;
  const snippet = guide?.snippets[0];

  const connect = async (id: string) => {
    setError("");
    setCopied(false);
    setSelectedGuide(id);
    setToken(null);
    setWorking(true);
    try {
      const response = await fetch("/api/mcp-tokens", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label: "Nykst companion" }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.token) throw new Error(data.error ?? "Could not create a token.");
      setToken(data.token as string);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create a token.");
    } finally {
      setWorking(false);
    }
  };

  const copyCommand = async () => {
    if (!snippet || !token) return;
    const text = snippet.code({ url: `${PRODUCTION_ORIGIN}/api/mcp`, token });
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setError("Copy failed — select the text below instead.");
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Nykst feature board"
      className={cn(
        "border-border bg-card/95 flex flex-col overflow-hidden rounded-2xl border shadow-2xl backdrop-blur-xl",
        standalone ? "mx-auto h-full w-full max-w-xl" : "max-h-[70vh] w-[min(420px,calc(100vw-2.5rem))]",
      )}
    >
      <div className="border-border flex items-center gap-2 border-b px-4 py-3">
        <span className="bg-primary size-2 rounded-full shadow-[0_0_12px_var(--primary)]" />
        <span className="text-sm font-semibold tracking-[0.16em]">NYKST</span>
        {standalone && (
          <span className="text-muted-foreground ml-2 text-[10px]">Companion</span>
        )}
        <span className="text-muted-foreground ml-auto text-[10px]">⌘ K</span>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Nykst board"
            className="text-muted-foreground hover:text-foreground rounded-md p-1"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      <div className="flex gap-1 border-b border-border px-3 py-2">
        {(["features", "connect"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => {
              setSection(tab);
              setQuery("");
            }}
            className={cn(
              "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
              section === tab
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
            )}
          >
            {tab === "features" ? "Everything Nykst does" : "Team"}
          </button>
        ))}
      </div>

      {section === "features" ? (
        <>
          <div className="border-border flex items-center gap-2 border-b px-4 py-2.5">
            <Search className="text-muted-foreground size-3.5 shrink-0" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search everything…"
              aria-label="Search Nykst features"
              className="w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground"
            />
          </div>
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
            {features.map((feature) => {
              const Icon = feature.icon;
              return (
                <button
                  key={feature.id}
                  type="button"
                  onClick={() => {
                    onClose?.();
                    void navigate({ to: feature.to as never });
                  }}
                  className="border border-transparent hover:border-primary/30 hover:bg-primary/5 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors"
                >
                  <Icon className="text-primary size-4 shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold">{feature.title}</span>
                    <span className="text-muted-foreground block truncate text-[11px]">{feature.detail}</span>
                  </span>
                  <ArrowRight className="text-muted-foreground ml-auto size-3.5 shrink-0" />
                </button>
              );
            })}
            {!features.length && (
              <p className="text-muted-foreground p-4 text-center text-xs">
                Nothing matches — try “agent”, “impact” or “report”.
              </p>
            )}
          </div>
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <NykstTeamPanel />
        </div>      )}
    </div>
  );
}