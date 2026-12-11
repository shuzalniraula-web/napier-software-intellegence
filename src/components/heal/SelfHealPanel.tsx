import { useCallback, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Brain,
  CheckCircle2,
  ChevronDown,
  CircleDot,
  Cpu,
  FileCode2,
  GitBranch,
  LoaderCircle,
  Play,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Heal my system — the one button inside Napier that runs the whole loop.
 *
 * The user never sends source. They name a repository (or use the connected
 * one), press the shield, and Napier:
 *
 *   reads the repository  → one tarball, Rust wasm traverses impact
 *   finds the bugs        → deterministic rules with file, line and evidence
 *   remembers fixes       → a fix already recorded for this exact file is reused
 *   fixes what is safe    → mechanical edits, no key and no model
 *   asks a model          → only for what needs judgement, and validates the answer
 *   writes it             → a reviewable branch and pull request, when asked
 *
 * Nothing here claims a fix that was not produced. A finding with no fix says
 * `needs a model` and shows why — it is never quietly counted as clean.
 */

type Finding = {
  patternId: string;
  patternName: string;
  severity: "low" | "medium" | "high" | "critical";
  category: string;
  path: string;
  line: number;
  endLine: number;
  snippet: string;
  evidence: string;
  fixSource: "memory" | "deterministic" | "llm" | "llm-needed";
  fixedCode?: string;
  changedLines?: number;
  fixError?: string;
  recurrence: number;
  reused?: { timesApplied: number; provider: string | null; firstAt: string };
  provider?: string | null;
};

type Report = {
  success: boolean;
  error?: string;
  howToEnable?: string[];
  repository?: string;
  walked?: {
    repository: string;
    branch: string;
    commitSha: string | null;
    available: number;
    read: number;
    truncated: boolean;
    omitted: { generated: number; tooLarge: number; notSource: number };
  };
  boundedRunNote?: string;
  scanned?: { files: number; findings: number; mechanical: number; needingModel: number };
  fixed?: number;
  stillNeedsHelp?: number;
  escalated?: number;
  findings?: Finding[];
  recurrence?: Array<{ patternId: string; patternName: string; count: number; severity: string }>;
  memory?: {
    recallWorked: boolean;
    patternsRemembered: number;
    reusedCount: number;
    note: string;
  };
  escalationNote?: string;
  summary?: string;
  written?: number;
  writes?: Array<{
    path: string;
    applied: boolean;
    branch?: string;
    commitSha?: string;
    pullRequest?: { url: string; number: string } | null;
    error?: string;
    deferred?: number;
  }>;
  verifiedNext?: string[];
  engineVersion?: string;
};

const SEVERITY: Record<string, string> = {
  critical: "border-rose-500/40 bg-rose-500/10 text-rose-400",
  high: "border-orange-500/40 bg-orange-500/10 text-orange-400",
  medium: "border-amber-500/40 bg-amber-500/10 text-amber-400",
  low: "border-emerald-500/40 bg-emerald-500/10 text-emerald-400",
};

const SOURCE: Record<Finding["fixSource"], { label: string; tone: string }> = {
  memory: { label: "Fixed from memory", tone: "border-violet-500/40 bg-violet-500/10 text-violet-300" },
  deterministic: { label: "Fixed locally · no model", tone: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" },
  llm: { label: "Fixed by model · review the diff", tone: "border-cyan-500/40 bg-cyan-500/10 text-cyan-300" },
  "llm-needed": { label: "Needs a model or a human", tone: "border-amber-500/40 bg-amber-500/10 text-amber-300" },
};

async function readJson<T>(response: Response): Promise<T> {
  const data = await response.json();
  if (!response.ok && data?.error) throw new Error(String(data.error));
  return data as T;
}

export function SelfHealPanel() {
  const [repository, setRepository] = useState("");
  const [generating, setGenerating] = useState(false);
  const [applying, setApplying] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);

  const useConnected = useCallback(async () => {
    setError("");
    try {
      const response = await fetch("/api/integrations/github/latest");
      const data = await response.json();
      const name = data?.ingestion?.repository_full_name;
      if (typeof name === "string" && name) setRepository(name);
      else setError("No connected repository was found. Connect GitHub from the dashboard first.");
    } catch {
      setError("Could not read the connected repository.");
    }
  }, []);

  const run = useCallback(
    async (apply: boolean) => {
      if (!repository.trim()) {
        setError("Name a repository, or use the connected one.");
        return;
      }
      if (apply) setApplying(true);
      else setGenerating(true);
      setError("");
      setReport(null);
      try {
        const data = await readJson<Report>(
          await fetch("/api/self/heal", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              repositoryFullName: repository.trim(),
              generate: true,
              ...(apply ? { apply: true, createPullRequest: true } : {}),
            }),
          }),
        );
        setReport(data);
        if (!data.success && data.error) setError(data.error);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "The heal run failed.");
      } finally {
        setGenerating(false);
        setApplying(false);
      }
    },
    [repository],
  );

  const grouped = new Map<string, Finding[]>();
  for (const finding of report?.findings ?? []) {
    const list = grouped.get(finding.patternId) ?? [];
    list.push(finding);
    grouped.set(finding.patternId, list);
  }

  return (
    <div className="space-y-5">
      {/* input */}
      <div className="border-border bg-card rounded-xl border p-4">
        <label className="text-[10px] font-semibold tracking-wide uppercase" htmlFor="heal-repo">
          Repository to heal
        </label>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input
            id="heal-repo"
            value={repository}
            onChange={(event) => setRepository(event.target.value)}
            placeholder="owner/repository"
            className="border-border bg-background min-w-0 flex-1 rounded-lg border px-3 py-2 font-mono text-xs outline-none focus:border-primary"
          />
          <button
            type="button"
            onClick={() => void useConnected()}
            className="border-border bg-surface text-foreground hover:bg-surface-2 rounded-lg border px-3 py-2 text-xs font-semibold"
          >
            Use connected
          </button>
        </div>

        <button
          type="button"
          onClick={() => void run(false)}
          disabled={generating || applying}
          className="bg-primary text-primary-foreground mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold disabled:opacity-50"
        >
          {generating ? (
            <LoaderCircle className="size-4 animate-spin" />
          ) : (
            <ShieldCheck className="size-4" />
          )}
          {generating ? "Reading your repository…" : "Heal my system"}
        </button>
        <p className="text-muted-foreground mt-2 text-[11px] leading-relaxed">
          One tarball read — no upload of files you choose. The Rust engine traverses impact, the
          rules find bugs, remembered fixes are reused first, a model is called only for what needs
          judgement.
        </p>
      </div>

      {error && (
        <p role="alert" className="text-sm text-rose-400">
          {error}
          {report?.howToEnable && (
            <span className="text-muted-foreground mt-1 block text-[11px]">
              {report.howToEnable.join(" · ")}
            </span>
          )}
        </p>
      )}

      {generating && (
        <div className="border-border bg-card space-y-2 rounded-xl border p-5 text-xs">
          {([
            [FileCode2, "Reading every source file from the repository"],
            [Cpu, "Rust engine is traversing dependency impact"],
            [CircleDot, "Rules are naming bugs with file and line"],
            [Brain, "Remembered fixes are checked before any model call"],
            [Sparkles, "Generating fixes only for what needs judgement"],
          ] as const).map(([Icon, label], i) => (
            <p key={i} className="text-muted-foreground flex items-center gap-2">
              <Icon className="size-3.5" /> {label}
            </p>
          ))}
        </div>
      )}

      {report?.success && (
        <>
          {/* verdict */}
          <div className="border-border bg-card grid grid-cols-2 gap-3 rounded-xl border p-4 sm:grid-cols-4">
            <Stat label="Files read" value={report.walked?.read ?? report.scanned?.files ?? 0} />
            <Stat label="Bugs found" value={report.scanned?.findings ?? 0} />
            <Stat label="Fixes ready" value={report.fixed ?? 0} tone="text-emerald-400" />
            <Stat label="Need judgement" value={report.stillNeedsHelp ?? 0} tone="text-amber-400" />
          </div>
          <p className="text-sm leading-relaxed">{report.summary}</p>

          {report.walked && (
            <p className="text-muted-foreground font-mono text-[10px]">
              {report.walked.branch} · {report.walked.commitSha?.slice(0, 10) ?? "sha unavailable"} ·{" "}
              {report.walked.available} source file(s) available · {report.walked.omitted.generated}{" "}
              generated skipped
            </p>
          )}
          {report.boundedRunNote && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[11px] text-amber-300">
              {report.boundedRunNote}
            </p>
          )}
          {report.memory && !report.memory.recallWorked && (
            <p className="text-muted-foreground text-[11px]">{report.memory.note}</p>
          )}
          {report.memory && report.memory.reusedCount > 0 && (
            <p className="inline-flex items-center gap-1.5 rounded-full border border-violet-500/40 bg-violet-500/10 px-3 py-1 text-[11px] text-violet-300">
              <Brain className="size-3" /> {report.memory.reusedCount} fix(es) came from memory — no
              model call
            </p>
          )}
          {report.escalationNote && (
            <p className="text-muted-foreground text-[11px]">{report.escalationNote}</p>
          )}

          {/* findings grouped by root cause */}
          <div className="space-y-3">
            {[...grouped.entries()].map(([patternId, items]) => {
              const head = items[0]!;
              const key = patternId;
              const isOpen = expanded === key;
              return (
                <div key={key} className="border-border bg-card overflow-hidden rounded-xl border">
                  <button
                    type="button"
                    onClick={() => setExpanded(isOpen ? null : key)}
                    className="flex w-full items-start gap-3 p-4 text-left"
                  >
                    <AlertTriangle className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">{head.patternName}</span>
                        <span className={cn("rounded-full border px-2 py-0.5 text-[9px] font-bold", SEVERITY[head.severity])}>
                          {head.severity}
                        </span>
                        <span className="text-muted-foreground rounded-full border border-border px-2 py-0.5 text-[9px]">
                          {items.length} occurrence(s)
                        </span>
                      </div>
                      <p className="text-muted-foreground mt-1 truncate font-mono text-[10px]">
                        {head.evidence}
                      </p>
                    </div>
                    <ChevronDown
                      className={cn("text-muted-foreground size-4 shrink-0 transition-transform", isOpen && "rotate-180")}
                    />
                  </button>
                  {isOpen && (
                    <div className="border-border space-y-2 border-t p-4">
                      <p className="text-[10px] font-semibold tracking-wide uppercase">
                        Where and why
                      </p>
                      {items.slice(0, 8).map((finding, i) => (
                        <div key={i} className="border-border/60 bg-background/40 rounded-lg border p-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[11px]">
                              {finding.path}:{finding.line}
                              {finding.endLine > finding.line ? `–${finding.endLine}` : ""}
                            </span>
                            <span className={cn("rounded-full border px-2 py-0.5 text-[9px]", SOURCE[finding.fixSource].tone)}>
                              {SOURCE[finding.fixSource].label}
                            </span>
                            {finding.changedLines ? (
                              <span className="text-muted-foreground text-[9px]">
                                {finding.changedLines} line(s) changed
                              </span>
                            ) : null}
                            {finding.reused ? (
                              <span className="text-violet-300 text-[9px]">
                                reused #{finding.reused.timesApplied}
                              </span>
                            ) : null}
                          </div>
                          <pre className="text-muted-foreground mt-1 overflow-x-auto font-mono text-[10px] whitespace-pre-wrap">
                            {finding.snippet || finding.fixError}
                          </pre>
                          {finding.fixedCode && (
                            <details className="mt-2">
                              <summary className="text-primary cursor-pointer text-[10px]">
                                Preview corrected file
                              </summary>
                              <pre className="border-border mt-1 max-h-52 overflow-auto rounded-lg border bg-black/20 p-2 font-mono text-[10px]">
                                {finding.fixedCode}
                              </pre>
                            </details>
                          )}
                        </div>
                      ))}
                      {items.length > 8 && (
                        <p className="text-muted-foreground text-[10px]">
                          +{items.length - 8} more occurrence(s)
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {report.fixed === 0 && (
            <p className="text-muted-foreground text-[11px]">
              Nothing could be fixed automatically in this run. The named patterns above are still
              findings — an empty fix list is not a clean bill of health.
            </p>
          )}

          {/* apply */}
          {(report.fixed ?? 0) > 0 && (
            <div className="border-primary/25 bg-primary/5 rounded-xl border p-4">
              <div className="flex items-center gap-2">
                <Wrench className="text-primary size-4" />
                <p className="text-sm font-semibold">Apply {report.fixed} fix(es)</p>
              </div>
              <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
                Writes a branch and a pull request on {report.walked?.repository ?? repository}.
                Every fix is reviewable and reversible — nothing is pushed to the base branch.
              </p>
              <button
                type="button"
                onClick={() => void run(true)}
                disabled={applying}
                className="bg-primary text-primary-foreground mt-3 inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {applying ? <LoaderCircle className="size-3.5 animate-spin" /> : <GitBranch className="size-3.5" />}
                {applying ? "Opening the pull request…" : "Apply and open a PR"}
              </button>
              {report.writes && (
                <div className="mt-3 space-y-1.5">
                  {report.writes.map((write, i) => (
                    <p key={i} className="text-[11px]">
                      <span className={cn("font-mono", write.applied ? "text-emerald-400" : "text-rose-400")}>
                        {write.path}
                      </span>{" "}
                      {write.applied ? (
                        <>
                          → {write.branch}
                          {write.pullRequest ? (
                            <a href={write.pullRequest.url} target="_blank" rel="noreferrer" className="text-primary ml-1 inline-flex items-center">
                              PR #{write.pullRequest.number} <ArrowRight className="size-3" />
                            </a>
                          ) : null}
                        </>
                      ) : (
                        `→ ${write.error ?? "not applied"}`
                      )}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}

          {report.verifiedNext && (
            <div className="text-muted-foreground space-y-1 border-t border-border pt-3 text-[11px]">
              <p className="font-semibold text-foreground">Prove it is really fixed</p>
              {report.verifiedNext.map((step, i) => (
                <p key={i}>· {step}</p>
              ))}
            </div>
          )}

          <p className="text-muted-foreground font-mono text-[10px]">
            {report.engineVersion} · {report.repository}
          </p>
        </>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: string;
}) {
  return (
    <div>
      <p className={cn("font-display text-2xl font-semibold", tone)}>{value}</p>
      <p className="text-muted-foreground text-[10px] uppercase">{label}</p>
    </div>
  );
}
