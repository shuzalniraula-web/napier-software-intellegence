import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { useNavigate } from "@tanstack/react-router";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Brain,
  Building2,
  Check,
  Code2,
  Command,
  Copy,
  GitBranch,
  LoaderCircle,
  Play,
  Search,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { GUIDES, PRODUCTION_ORIGIN } from "@/lib/mcp-guides";
import { NapierTeamPanel } from "@/components/team/NapierTeamPanel";
import { NapierHealthPanel } from "@/components/health/NapierHealthPanel";
import { LegacyRiskCard } from "@/components/evidence/LegacyRiskCard";
import type { EvidenceReport } from "@/lib/evidence";
import { EVIDENCE_GROUPS, FEATURE_ABOUT, FEATURE_TECHNICAL } from "@/lib/board-copy";
import { cn } from "@/lib/utils";
import { tactile } from "@/lib/motion";

/**
 * Napier's feature board. The same board lives in the floating dock and in a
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
  {
    id: "map",
    title: "The Map",
    detail: "See what connects to what, across every repository.",
    icon: GitBranch,
    to: "/graph",
    keywords: "graph architecture code map dependencies",
  },
  {
    id: "understand",
    title: "Check before changing",
    detail:
      "Quick summary: Napier analyzes your code changes against the compiler-based map of your repository plus the company's shared consequence memory — before you deploy.\n\nConsequence memory note: The consequence memory data sits in its dedicated place and will be available whenever you need it — it doesn't block your view here. Our promise: you will understand things before you even deploy. Other places in Napier have their own data (the graph, team memory, evidence reports) and will work independently. If you need the detailed consequence analysis, it's available in the Memory section or via the /mcp tools in your agent.\n\nHow it works: Napier reads the real code and answers one question: does this break anyone? It names the exact file and line that breaks — or gives you the green light.",
    icon: ShieldCheck,
    to: "/graph",
    keywords: "impact blast radius guard preflight before change",
  },
    {
    id: "agents",
    title: "Co Work agents",
    detail: "Ask a question — agents answer from real company evidence.",
    icon: Users,
    to: "/graph",
    keywords: "agents cowork ask team run agents",
  },
  {
    id: "coding",
    title: "Virtual Coding",
    detail:
      "Before a single line is written, Napier shows the code that made this part what it is, the files behind it, the real dependencies, and the pull request and commit it came from. Then it writes the change — code that already understands what it touches.",
    icon: Code2,
    to: "/team",
    keywords:
      "virtual coding write code before writing show previous code dependencies pull request commit context-aware edit",
  },
  {
    id: "memory",
    title: "Consequence Memory",
    detail: "What actually happened on each path, and what we learned.",
    icon: Brain,
    to: "/team",
    keywords: "consequence lessons memory outcomes break rate",
  },
  {
    id: "report",
    title: "The Scorecard",
    detail: "How well the guard is doing, measured against CI.",
    icon: Activity,
    to: "/company/report",
    keywords: "report scorecard evaluation accuracy calibration",
  },
  {
    id: "mcp",
    title: "Connect an agent",
    detail: "Claude Code, Cursor, Codex, OpenCode and more — one click.",
    icon: Command,
    to: "/mcp",
    keywords: "mcp claude cursor codex opencode agent connect",
  },
  {
    id: "demo",
    title: "See how it works",
    detail: "Click through five real steps — the map, impact, issue detail, past errors and healing.",
    icon: Play,
    to: "/demo",
    keywords: "demo walkthrough see how it works guide tutorial",
  },
  {
    id: "heal",
    title: "Heal my system",
    detail: "Find bugs in your own repository and fix them from remembered evidence.",
    icon: ShieldCheck,
    to: "/heal",
    keywords: "self heal fix bugs errors repository generate solution llm",
  },
];

/** Tracks navigation history for the "back" button. */
type NavEntry = "features" | "team" | "evidence" | string;

export const TEAM_FEATURES: Feature[] = [
  {
    id: "one-system",
    title: "One system for everyone",
    detail: "Every person and repository in one living model — not separate tools.",
    icon: Building2,
    to: "/team",
    keywords: "team system people repos",
  },
  {
    id: "team-guard",
    title: "Whole-team guard",
    detail: "Every change is checked against the other repositories your team owns.",
    icon: ShieldCheck,
    to: "/team",
    keywords: "guard cross repo check change",
  },
  {
    id: "shared-memory",
    title: "Shared consequence memory",
    detail: "One lesson, learned once from a real outcome and inherited by everyone.",
    icon: Brain,
    to: "/team",
    keywords: "memory lessons outcomes shared",
  },
  {
    id: "team-agents",
    title: "Co Work with team context",
    detail: "Agents answer from your company's code, history and outcomes — with role lenses.",
    icon: Users,
    to: "/team",
    keywords: "agents cowork roles context",
  },
  {
    id: "team-work",
    title: "Your team's work",
    detail: "See who touched what, which areas are active, and what moved recently.",
    icon: GitBranch,
    to: "/team",
    keywords: "work contributors activity areas",
  },
  {
    id: "company-report",
    title: "The company scorecard",
    detail: "How well the guard is really doing, measured against what CI went on to say.",
    icon: Activity,
    to: "/company/report",
    keywords: "report scorecard accuracy company",
  },
];

export function NapierBoard({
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
  const [section, setSection] = useState<"features" | "team" | "evidence">(
    variant === "dashboard" ? "features" : "features",
  );
  const [selectedGuide, setSelectedGuide] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [evidencePath, setEvidencePath] = useState(initialPath);
  const [evidence, setEvidence] = useState<EvidenceReport | null>(null);
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  /** Team workspace layout: single list, or Company beside Map & More. */
  const [twoColumn, setTwoColumn] = useState<boolean>(false);
  /** Where the user has been, so Back can return them. */
  const [navigationHistory, setNavigationHistory] = useState<NavEntry[]>([]);
  const navigate = useNavigate();

  /** Record where we are so a later Back returns here. Keeps the last 5. */
  const pushHistory = (entry: NavEntry) => {
    setNavigationHistory((prev) => {
      const next = prev.slice(-4).concat(entry);
      return next.length > 5 ? next.slice(next.length - 5) : next;
    });
  };

  /** Return to the previous view and drop it from history. */
  const popHistory = (): NavEntry | null => {
    let last: NavEntry | null = null;
    setNavigationHistory((prev) => {
      if (!prev.length) return prev;
      last = prev[prev.length - 1]!;
      return prev.slice(0, -1);
    });
    return last;
  };
  // In the floating board, a tap explains the feature instead of navigating —
  // the knowledge is available without connecting GitHub first.
  const [explainId, setExplainId] = useState<string | null>(null);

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
        body: JSON.stringify({ label: "Napier companion" }),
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
      aria-label="Napier feature board"
      className={cn(
        "premium-panel flex flex-col overflow-hidden rounded-2xl border shadow-2xl backdrop-blur-xl",
        columns
          ? "max-h-[92vh] border-white/10 bg-[#0a0c11]/95"
          : "max-h-[92vh] border-border bg-card/95",
        standalone
          ? "mx-auto h-full w-full max-w-xl"
          : columns
            ? "w-[min(760px,calc(100vw-2.5rem))]"
            : "w-[min(420px,calc(100vw-2.5rem))]",
      )}
    >
      <div
        className={cn(
          "flex items-center gap-2 border-b px-4 py-3",
          columns ? "border-white/10" : "border-border",
        )}
      >
        <span className="bg-primary size-2 rounded-full shadow-[0_0_12px_var(--primary)]" />
        <span className={cn("text-sm font-semibold tracking-normal", columns && "text-[#f0f3f7]")}>
          Napier
        </span>
        {standalone && (
          <span
            className={cn("ml-2 text-[10px]", columns ? "text-[#8f97a3]" : "text-muted-foreground")}
          >
            {variant === "dashboard" ? "Dashboard" : "Companion"}
          </span>
        )}
        <span
          className={cn(
            "ml-auto text-[10px]",
            columns ? "text-[#8f97a3]" : "text-muted-foreground",
          )}
        >
          ⌘ K
        </span>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Napier board"
            className={cn(
              "rounded-md p-1",
              columns
                ? "text-[#8f97a3] hover:text-[#f0f3f7]"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <X className="size-4" />
          </button>
        )}
        {/* ── Back: return to where the user was ───────────────────────── */}
        {navigationHistory.length > 0 && (
          <button
            type="button"
            onClick={() => {
              const last = popHistory();
              if (!last) return;
              if (last === "features" || last === "team" || last === "evidence")
                setSection(last);
              else if (!standalone) void navigate({ to: last as never });
            }}
            aria-label="Go back one step"
            className="bg-primary/10 hover:bg-primary/20 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold text-primary"
          >
            <ArrowLeft className="size-3" /> Back
          </button>
        )}
        {/* ── Team layout: one list, or Company beside Map & More ──────── */}
        {section === "team" && (
          <button
            type="button"
            onClick={() => setTwoColumn((current) => !current)}
            aria-label="Toggle two-column layout"
            className="bg-primary/10 hover:bg-primary/20 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold text-primary"
          >
            {twoColumn ? "Single column" : "Two column"}
          </button>
        )}
      </div>

      {/* Three rows at once: everything, the team, and the evidence. The
          narrow popover keeps the tabs instead. A row opens what is inside
          it, so the board stays a list until you ask. */}
      {columns ? (
        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
          {explainId && <FeatureExplain id={explainId} onBack={() => setExplainId(null)} />}
          {!explainId &&
            (
              [
                { name: "Everything", items: FEATURES },
                { name: "Team", items: TEAM_FEATURES },
              ] as const
            ).map((row) => (
              <section key={row.name}>
                <p className="mb-2 text-[10px] font-semibold tracking-[0.2em] text-white/40 uppercase">
                  {row.name}
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {row.items.map((feature) => {
                    const Icon = feature.icon;
                    return (
                      <motion.button
                        key={feature.id}
                        type="button"
                        onClick={() => {
                          // "See how it works" is a live walkthrough, not a
                          // card to explain — open the demo page itself.
                          if (feature.id === "demo") {
                            void navigate({ to: "/demo" });
                            onClose?.();
                            return;
                          }
                          setExplainId(feature.id);
                        }}
                        aria-label={
                          feature.id === "demo"
                            ? "Open the live walkthrough"
                            : `What ${feature.title} does and how it works`
                        }
                        {...tactile}
                        className="group flex items-center gap-2.5 rounded-2xl border border-white/10 bg-white/4 px-3 py-2 text-left hover:border-cyan-300/40 hover:bg-white/7 hover:shadow-[0_0_24px_-8px_rgba(34,211,238,0.45)]"
                      >
                        <FeatureGlyph feature={feature} />
                        <span className="text-xs leading-tight font-medium text-[#f0f3f7]">
                          {feature.title}
                        </span>
                      </motion.button>
                    );
                  })}
                </div>
              </section>
            ))}

          {!explainId && (
            <section>
              <p className="mb-2 text-[10px] font-semibold tracking-[0.2em] text-white/40 uppercase">
                Evidence
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {EVIDENCE_GROUPS.map((group) => {
                  const evidenceFeature: Feature = {
                    id: `evidence:${group.title}`,
                    title: group.title,
                    detail: group.blurb,
                    icon: EVIDENCE_ICONS[group.title] ?? GitBranch,
                    to: "",
                    keywords: "",
                  };
                  return (
                    <motion.button
                      key={group.title}
                      type="button"
                      onClick={() => setExplainId(evidenceFeature.id)}
                      aria-label={`What ${group.title} evidence shows and how it works`}
                      {...tactile}
                      className="group flex items-center gap-2.5 rounded-2xl border border-white/10 bg-white/4 px-3 py-2 text-left hover:border-cyan-300/40 hover:bg-white/7 hover:shadow-[0_0_24px_-8px_rgba(34,211,238,0.45)]"
                    >
                      <FeatureGlyph feature={evidenceFeature} />
                      <span className="text-xs leading-tight font-medium text-[#f0f3f7]">
                        {group.title}
                      </span>
                    </motion.button>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      ) : (
        <div className="flex gap-1 border-b border-border px-3 py-2">
          {(["features", "team", "evidence"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => {
                pushHistory(section);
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
              {tab === "features"
                ? variant === "dashboard"
                  ? "Napier"
                  : "Everything"
                : tab === "team"
                  ? "Team"
                  : "Evidence"}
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
              aria-label="Search Napier features"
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
            twoColumn ? (
              /* Company beside Map & More, so a lead sees both angles at once. */
              <div className="grid gap-3 md:grid-cols-2">
                <section>
                  <p className="mb-2 text-[10px] font-semibold tracking-[0.2em] text-white/40 uppercase">
                    Company
                  </p>
                  <div className="space-y-1">
                    {TEAM_FEATURES.map((feature) => {
                      const Icon = feature.icon;
                      return (
                        <div
                          key={feature.id}
                          className="rounded-xl border border-white/10 bg-white/5 p-3"
                        >
                          <Icon className="text-primary size-4 shrink-0" />
                          <span className="block text-xs font-semibold">{feature.title}</span>
                          <span className="text-muted-foreground block text-[11px] leading-relaxed">
                            {feature.detail}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </section>
                <section>
                  <p className="mb-2 text-[10px] font-semibold tracking-[0.2em] text-white/40 uppercase">
                    Map & More
                  </p>
                  <div className="space-y-1">
                    {FEATURES.map((feature) => {
                      const Icon = feature.icon;
                      return (
                        <div
                          key={feature.id}
                          className="rounded-xl border border-white/10 bg-white/5 p-3"
                        >
                          <Icon className="text-primary size-4 shrink-0" />
                          <span className="block text-xs font-semibold">{feature.title}</span>
                          <span className="text-muted-foreground block text-[11px] leading-relaxed">
                            {feature.detail}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>
            ) : (
              <>
                <p className="text-muted-foreground px-1 text-[11px] leading-relaxed">
                  Everything a team gets that a single repository cannot: one system, one memory, one
                  guard.
                </p>
                <div className="space-y-1">
                  {TEAM_FEATURES.map((feature) => {
                    const Icon = feature.icon;
                    return (
                      <div key={feature.id}>
                        <button
                          type="button"
                          aria-expanded={expanded === feature.id}
                          onClick={() => setExpanded(expanded === feature.id ? null : feature.id)}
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
            )
          ) : (
            <>
              <NapierTeamPanel />
              <NapierHealthPanel />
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
            What Napier cannot see — tests, traffic or cost — it says plainly instead of guessing.
          </p>
        </div>
      ) : !columns ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-3">
          <p className="text-muted-foreground text-[11px] leading-relaxed">
            Choose a file. Napier shows facts and evidence — never a story.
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
                const response = await fetch(`/api/napier/evidence?${params}`);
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
              {/* Legacy/history leads with one scannable card, not a wall of text. */}
              {section.title === "Risk" && evidence?.legacy && (
                <div className="mt-2">
                  <LegacyRiskCard legacy={evidence.legacy} />
                </div>
              )}
              <div className="mt-2 space-y-1.5">
                {section.lines.length ? (
                  section.lines.map((line, i) => (
                    <div key={i}>
                      <p className="text-[11px] leading-relaxed">· {line.text}</p>
                      {line.detail && (
                        <p className="text-muted-foreground mt-0.5 text-[10px]">{line.detail}</p>
                      )}
                    </div>
                  ))
                ) : (
                  !(section.title === "Risk" && evidence?.legacy) && (
                    <p className="text-muted-foreground text-[10px]">{section.empty}</p>
                  )
                )}
              </div>
            </section>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The living-system palette from the brand reference: each feature is a node
 * with its own colour, glowing on the dark panel — the way a system graph reads
 * at a glance instead of a uniform list.
 */
const FEATURE_ACCENTS: Record<string, string> = {
  map: "#22d3ee",
  understand: "#fbbf24",
  impact: "#fb7185",
  agents: "#a78bfa",
  coding: "#e879f9",
  memory: "#60a5fa",
  report: "#c084fc",
  mcp: "#22d3ee",
  "one-system": "#a78bfa",
  "team-guard": "#fbbf24",
  "shared-memory": "#60a5fa",
  "team-agents": "#e879f9",
  "team-work": "#c084fc",
  "company-report": "#22d3ee",
  "evidence:Risk": "#fbbf24",
  "evidence:Contracts": "#60a5fa",
  "evidence:Structure": "#a78bfa",
  "evidence:Operations": "#22d3ee",
};

const EVIDENCE_ICONS: Record<string, typeof GitBranch> = {
  Risk: ShieldCheck,
  Contracts: GitBranch,
  Structure: Building2,
  Operations: Activity,
};

const EVIDENCE_LIMITS: Record<string, string> = {
  Risk: "Only outcomes tied to a real file count. A complex looking file is not called risky without evidence.",
  Contracts: "Runtime-only links that never appear in imports or config may be missing.",
  Structure: "The graph describes the stored analysis, not every dependency resolved at runtime.",
  Operations:
    "Costs, versions and vulnerabilities are not connected. Check your own tools for those.",
};

/** A feature's icon in its node colour, with a soft glow so it reads as a node. */
function FeatureGlyph({ feature }: { feature: Feature }) {
  const Icon = feature.icon;
  const accent = FEATURE_ACCENTS[feature.id] ?? "#22d3ee";
  return (
    <Icon
      className="size-4 shrink-0"
      strokeWidth={1.75}
      style={{ color: accent, filter: `drop-shadow(0 0 5px ${accent}66)` }}
    />
  );
}

/**
 * The in-board explainer: one tap on a tile in the floating board opens what
 * the feature does and how it works, technically, without navigating and
 * without connecting GitHub. Every line traces to real code in this repository.
 */
function FeatureExplain({ id, onBack }: { id: string; onBack: () => void }) {
  const evidence = EVIDENCE_GROUPS.find((group) => `evidence:${group.title}` === id);
  const feature = evidence
    ? {
        id,
        title: evidence.title,
        detail: evidence.blurb,
        icon: EVIDENCE_ICONS[evidence.title] ?? GitBranch,
        to: "",
        keywords: "",
      }
    : [...FEATURES, ...TEAM_FEATURES].find((item) => item.id === id);
  const technical = evidence
    ? {
        what: evidence.blurb,
        how: evidence.items.map((item) => `${item.label}: ${item.about}`),
        source:
          "Real commits, imports, service links, check runs and the consequence ledger attached to this path.",
        limits:
          EVIDENCE_LIMITS[evidence.title] ?? "Only evidence from the stored analysis is shown.",
      }
    : FEATURE_TECHNICAL[id];
  if (!feature || !technical) return null;
  const Icon = feature.icon;

  return (
    <div className="animate-rise flex min-h-0 flex-1 flex-col">
      <button
        type="button"
        onClick={onBack}
        className="text-[#8f97a3] hover:text-[#f0f3f7] mb-2.5 inline-flex items-center gap-1.5 self-start rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors"
      >
        <ArrowLeft className="size-3.5" /> All features
      </button>

      <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto pr-0.5">
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-2xl border border-white/10 bg-white/5">
            <Icon
              className="size-4.5 shrink-0"
              strokeWidth={1.75}
              style={{
                color: FEATURE_ACCENTS[feature.id] ?? "#22d3ee",
                filter: `drop-shadow(0 0 5px ${FEATURE_ACCENTS[feature.id] ?? "#22d3ee"}66)`,
              }}
            />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-[#f0f3f7]">{feature.title}</span>
            <span className="block text-[11px] leading-relaxed text-[#8f97a3]">
              {feature.detail}
            </span>
          </span>
        </div>

        <section>
          <h3 className="mb-1 text-[10px] font-semibold tracking-[0.2em] text-white/40 uppercase">
            What it does
          </h3>
          <p className="text-[11px] leading-relaxed text-[#f0f3f7]">{technical.what}</p>
        </section>

        <section>
          <h3 className="mb-1.5 text-[10px] font-semibold tracking-[0.2em] text-white/40 uppercase">
            How it works
          </h3>
          <ul className="space-y-1.5">
            {technical.how.map((step, index) => (
              <li key={step} className="flex gap-2 text-[11px] leading-relaxed text-[#f0f3f7]">
                <span className="mt-0.5 shrink-0 font-mono text-[10px] text-cyan-300/80">
                  {index + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h3 className="mb-1 text-[10px] font-semibold tracking-[0.2em] text-white/40 uppercase">
            Where the data comes from
          </h3>
          <p className="text-[11px] leading-relaxed text-[#f0f3f7]">{technical.source}</p>
        </section>

        <section>
          <h3 className="mb-1 text-[10px] font-semibold tracking-[0.2em] text-white/40 uppercase">
            What it cannot see
          </h3>
          <p className="text-[11px] leading-relaxed text-[#8f97a3]">{technical.limits}</p>
        </section>

        <p className="border-t border-white/10 pt-2.5 text-[10px] leading-relaxed text-[#8f97a3]">
          No GitHub login needed to read any of this. Connect GitHub only when you want Napier to
          analyse your own repositories.
        </p>
      </div>
    </div>
  );
}
