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
import { NykstHealthPanel } from "@/components/health/NykstHealthPanel";
import type { EvidenceReport } from "@/lib/evidence";
import { EVIDENCE_GROUPS, FEATURE_ABOUT } from "@/lib/board-copy";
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

export const TEAM_FEATURES: Feature[] = [
  { id: "one-system", title: "One system for everyone", detail: "Every person and repository in one living model — not separate tools.", icon: Building2, to: "/team", keywords: "team system people repos" },
  { id: "team-guard", title: "Whole-team guard", detail: "Every change is checked against the other repositories your team owns.", icon: ShieldCheck, to: "/team", keywords: "guard cross repo check change" },
  { id: "shared-memory", title: "Shared consequence memory", detail: "One lesson, learned once from a real outcome and inherited by everyone.", icon: Brain, to: "/team", keywords: "memory lessons outcomes shared" },
  { id: "team-agents", title: "Co Work with team context", detail: "Agents answer from your company's code, history and outcomes — with role lenses.", icon: Sparkles, to: "/team", keywords: "agents cowork roles context" },
  { id: "team-work", title: "Your team's work", detail: "See who touched what, which areas are active, and what moved recently.", icon: GitBranch, to: "/team", keywords: "work contributors activity areas" },
  { id: "company-report", title: "The company scorecard", detail: "How well the guard is really doing, measured against what CI went on to say.", icon: Activity, to: "/company/report", keywords: "report scorecard accuracy company" },
];

export function NykstBoard({
  onClose,
  standalone = false,
  initialPath = "",
  initialRepository = "",
  variant = "agent",
  columns = false,
}: {
  onClose?: () => void;
  standalone?: boolean;
  variant?: "agent" | "dashboard";
  initialPath?: string;
  initialRepository?: string;
  /** Show Everything, Team and Evidence as three columns at once. */
  columns?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [section, setSection] = useState<"features" | "team" | "evidence">(variant === "dashboard" ? "features" : "features");
  const [selectedGuide, setSelectedGuide] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [evidencePath, setEvidencePath] = useState(initialPath);
  const [evidence, setEvidence] = useState<EvidenceReport | null>(null);
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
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
        columns
          ? "max-h-[76vh] w-[min(760px,calc(100vw-2.5rem))]"
          : standalone
            ? "mx-auto h-full w-full max-w-xl"
            : "max-h-[70vh] w-[min(420px,calc(100vw-2.5rem))]",
      )}
    >
      <div className="border-border flex items-center gap-2 border-b px-4 py-3">
        <span className="bg-primary size-2 rounded-full shadow-[0_0_12px_var(--primary)]" />
        <span className="text-sm font-semibold tracking-normal">NYKST</span>
        {standalone && (
          <span className="text-muted-foreground ml-2 text-[10px]">
          {variant === "dashboard" ? "Dashboard" : "Companion"}
        </span>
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

      {/* Three columns at once: everything, the team, and the evidence — one screen,
          no tab hunting. The narrow popover keeps the tabs instead. */}
      {columns ? (
        <div className="grid min-h-0 flex-1 grid-cols-3 divide-x divide-border overflow-hidden">
          <section className="min-h-0 overflow-y-auto p-3">
            <p className="text-muted-foreground mb-2 text-[10px] font-semibold">Everything</p>
            <div className="space-y-0.5">
              {FEATURES.map((feature) => (
                <button
                  key={feature.id}
                  type="button"
                  onClick={() => {
                    onClose?.();
                    void navigate({ to: feature.to as never });
                  }}
                  className="hover:bg-surface-2 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors"
                >
                  <feature.icon className="text-primary size-3.5 shrink-0" strokeWidth={1.5} />
                  <span className="min-w-0 flex-1 truncate text-[11px] font-medium">
                    {feature.title}
                  </span>
                </button>
              ))}
            </div>
          </section>
          <section className="min-h-0 overflow-y-auto p-3">
            <p className="text-muted-foreground mb-2 text-[10px] font-semibold">Team</p>
            <div className="space-y-0.5">
              {TEAM_FEATURES.map((feature) => (
                <button
                  key={feature.id}
                  type="button"
                  onClick={() => {
                    void navigate({ to: feature.to as never });
                  }}
                  className="hover:bg-surface-2 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors"
                >
                  <feature.icon className="text-primary size-3.5 shrink-0" strokeWidth={1.5} />
                  <span className="min-w-0 flex-1 truncate text-[11px] font-medium">
                    {feature.title}
                  </span>
                </button>
              ))}
            </div>
          </section>
          <section className="min-h-0 overflow-y-auto p-3">
            <p className="text-muted-foreground mb-2 text-[10px] font-semibold">Evidence</p>
            <p className="text-muted-foreground mb-3 text-[10px] leading-relaxed">
              Name a file. Nykst answers with facts — risk, contracts, structure, operations.
            </p>
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                if (!evidencePath.trim()) return;
                setEvidenceLoading(true);
                setEvidence(null);
                try {
                  const params = new URLSearchParams({
                    path: evidencePath.trim(),
                    ...(initialRepository ? { repository: initialRepository } : {}),
                  });
                  const response = await fetch(`/api/nykst/evidence?${params}`);
                  const data = await response.json();
                  if (!response.ok) throw new Error(data.error ?? "No evidence found.");
                  setEvidence(data as EvidenceReport);
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : "No evidence found.");
                } finally {
                  setEvidenceLoading(false);
                }
              }}
              className="flex gap-1.5"
            >
              <input
                value={evidencePath}
                onChange={(event) => setEvidencePath(event.target.value)}
                placeholder="src/lib/billing.ts"
                aria-label="File to inspect"
                className="border-border bg-background min-w-0 flex-1 rounded-md border px-2 py-1.5 font-mono text-[10px] outline-none"
              />
              <button
                type="submit"
                className="bg-primary text-primary-foreground rounded-md px-2.5 text-[10px] font-semibold"
              >
                Look
              </button>
            </form>
            <div className="mt-3 space-y-2">
              {(evidence?.sections ?? []).map((section) => (
                <div key={section.title} className="border-border rounded-md border p-2">
                  <p className="text-[10px] font-semibold">{section.title}</p>
                  {section.lines.slice(0, 2).map((line, index) => (
                    <p key={index} className="text-muted-foreground mt-1 text-[10px] leading-relaxed">
                      · {line.text}
                    </p>
                  ))}
                  {!section.lines.length && (
                    <p className="text-muted-foreground mt-1 text-[10px]">{section.empty}</p>
                  )}
                </div>
              ))}
              {evidenceLoading && (
                <p className="text-muted-foreground text-[10px]">Reading the real analysis…</p>
              )}
            </div>
          </section>
        </div>
      ) : (
      <div className="flex gap-1 border-b border-border px-3 py-2">
        {(["features", "team", "evidence"] as const).map((tab) => (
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
            {tab === "features" ? (variant === "dashboard" ? "Nykst" : "Everything") : tab === "team" ? "Team" : "Evidence"}
          </button>
        ))}
      </div>
      )}

      {!columns && section === "features" ? (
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
            {(variant === "dashboard" ? FEATURES : features).map((feature) => {
              const Icon = feature.icon;
              return (
                <div key={feature.id}>
                  <button
                    type="button"
                    aria-expanded={expanded === feature.id}
                    onClick={() => {
                      if (variant === "agent") {
                        onClose?.();
                        void navigate({ to: feature.to as never });
                      } else setExpanded(expanded === feature.id ? null : feature.id);
                    }}
                    className="border border-transparent hover:border-primary/30 hover:bg-primary/5 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors"
                  >
                    <Icon className="text-primary size-4 shrink-0" />
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold">{feature.title}</span>
                      <span className="text-muted-foreground block text-[11px] leading-relaxed">
                        {feature.detail}
                      </span>
                    </span>
                    {variant === "agent" ? (
                      <ArrowRight className="text-muted-foreground ml-auto size-3.5 shrink-0" />
                    ) : (
                      <span className="text-muted-foreground ml-auto text-[10px]">
                        {expanded === feature.id ? "−" : "+"}
                      </span>
                    )}
                  </button>
                  {variant === "dashboard" && expanded === feature.id && (
                    <p className="text-muted-foreground border-primary/20 mx-3 mb-2 border-l pl-3 text-[11px] leading-relaxed">
                      {FEATURE_ABOUT[feature.id]}
                    </p>
                  )}
                </div>
              );
            })}
            {!features.length && (
              <p className="text-muted-foreground p-4 text-center text-xs">
                Nothing matches — try “agent”, “impact” or “report”.
              </p>
            )}
          </div>
        </>
      ) : !columns && section === "team" ? (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          {variant === "dashboard" ? (
            <>
              <p className="text-muted-foreground px-1 text-[11px] leading-relaxed">
                Everything a team gets that a single repository cannot: one system, one memory, one guard.
              </p>
              <div className="space-y-1">
                {TEAM_FEATURES.map((feature) => {
                  const Icon = feature.icon;
                  return (
                    <div key={feature.id}>
                      <button
                        type="button"
                        aria-expanded={expanded === feature.id}
                        onClick={() => {
                          if (variant === "agent") void navigate({ to: feature.to as never });
                          else setExpanded(expanded === feature.id ? null : feature.id);
                        }}
                        className="hover:bg-primary/5 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors"
                      >
                        <Icon className="text-primary size-4 shrink-0" />
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold">{feature.title}</span>
                          <span className="text-muted-foreground block text-[11px] leading-relaxed">
                            {feature.detail}
                          </span>
                        </span>
                        <span className="text-muted-foreground ml-auto text-[10px]">
                          {expanded === feature.id ? "−" : "+"}
                        </span>
                      </button>
                      {expanded === feature.id && (
                        <p className="text-muted-foreground border-primary/20 mx-3 mb-2 border-l pl-3 text-[11px] leading-relaxed">
                          {FEATURE_ABOUT[feature.id]}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <NykstTeamPanel />
              <NykstHealthPanel />
            </>
          )}
        </div>
      ) : !columns && variant === "dashboard" ? (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <p className="text-muted-foreground px-1 text-[11px] leading-relaxed">
            Click a group to see exactly what it shows. Inside your coding agent this view looks up
            any file; here it explains the four groups.
          </p>
          {EVIDENCE_GROUPS.map((group) => (
            <section key={group.title} className="border-border rounded-xl border p-3">
              <button
                type="button"
                aria-expanded={expanded === group.title}
                onClick={() => setExpanded(expanded === group.title ? null : group.title)}
                className="flex w-full items-center justify-between text-left"
              >
                <span className="text-xs font-semibold">{group.title}</span>
                <span className="text-muted-foreground text-[10px]">
                  {expanded === group.title ? "−" : "+"}
                </span>
              </button>
              <p className="text-muted-foreground mt-0.5 text-[10px]">{group.blurb}</p>
              {expanded === group.title && (
                <div className="mt-3 space-y-2.5">
                  {group.items.map((item) => (
                    <div key={item.label} className="border-border border-l pl-3">
                      <p className="text-[11px] font-medium">{item.label}</p>
                      <p className="text-muted-foreground mt-0.5 text-[10px] leading-relaxed">
                        {item.about}
                      </p>
                      <p className="text-primary mt-1 font-mono text-[10px]">{item.example}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ))}
          <p className="text-muted-foreground px-1 text-[10px]">
            What Nykst cannot see — tests, traffic or cost — it says plainly instead of guessing.
          </p>
        </div>
            ) : !columns ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-3">
          <p className="text-muted-foreground text-[11px] leading-relaxed">
            Choose a file. Nykst shows facts and evidence — never a story.
          </p>
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              if (!evidencePath.trim()) return;
              setEvidenceLoading(true);
              setEvidence(null);
              try {
                const params = new URLSearchParams({
                  path: evidencePath.trim(),
                  ...(initialRepository ? { repository: initialRepository } : {}),
                });
                const response = await fetch(`/api/nykst/evidence?${params}`);
                const data = await response.json();
                if (!response.ok) throw new Error(data.error ?? "No evidence found.");
                setEvidence(data as EvidenceReport);
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : "No evidence found.");
              } finally {
                setEvidenceLoading(false);
              }
            }}
            className="flex gap-2"
          >
            <input
              value={evidencePath}
              onChange={(event) => setEvidencePath(event.target.value)}
              placeholder="src/lib/billing.ts"
              aria-label="File to inspect"
              className="border-border bg-background min-w-0 flex-1 rounded-lg border px-3 py-2 font-mono text-[11px] outline-none"
            />
            <button
              type="submit"
              className="bg-primary text-primary-foreground rounded-lg px-3 text-[11px] font-semibold"
            >
              Look
            </button>
          </form>
          {evidenceLoading && (
            <p className="text-muted-foreground flex items-center gap-2 text-[11px]">
              <LoaderCircle className="size-3.5 animate-spin" /> Reading the real analysis…
            </p>
          )}
          {error && <p className="text-[11px] text-rose-400">{error}</p>}
          {evidence?.sections.map((section) => (
            <section key={section.title} className="border-border rounded-xl border p-3">
              <h3 className="text-xs font-semibold">{section.title}</h3>
              <p className="text-muted-foreground mt-0.5 text-[10px]">{section.blurb}</p>
              <div className="mt-2 space-y-1.5">
                {section.lines.length ? (
                  section.lines.map((line, i) => (
                    <div key={i}>
                      <p className="text-[11px] leading-relaxed">· {line.text}</p>
                      {line.detail && (
                        <p className="text-muted-foreground mt-0.5 truncate text-[10px]">
                          {line.detail}
                        </p>
                      )}
                    </div>
                  ))
                ) : (
                  <p className="text-muted-foreground text-[10px]">{section.empty}</p>
                )}
              </div>
            </section>
          ))}
        </div>
      ) : null}
    </div>
  );
}