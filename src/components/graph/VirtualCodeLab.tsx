import { useMemo, useRef, useState, useEffect, useCallback } from "react";
import { childrenOf, type GraphNode } from "@/lib/graph-data";
import { askNykstAi } from "@/lib/ai-client";
import { reviewChange, type ChangeReview } from "@/lib/change-intelligence";
import type { RepositorySnapshot } from "@/lib/repository-graph";
import {
  generateCode,
  runVirtualCheck,
  simulateExecution,
  type CodeFinding,
  type ExecResult,
  type VirtualRun,
} from "@/lib/virtual-code";
import { cn } from "@/lib/utils";
import { track } from "@/lib/analytics";
import {
  CheckCircle2,
  CircleAlert,
  FileCode2,
  Play,
  TerminalSquare,
  XCircle,
  Eye,
  Loader2,
  PenLine,
  X,
  ShieldCheck,
  GitPullRequest,
} from "lucide-react";

type Tab = "code" | "terminal" | "files" | "preview";

const SAMPLE_PROMPT = "Add retry with exponential backoff to the API call";

type PillarBrief = { text: string; scope: string; sourcePaths: string[] };

export function VirtualCodeLab({
  node,
  snapshot,
  teamSnapshots = [],
  teamBrief,
}: {
  node: GraphNode;
  snapshot?: RepositorySnapshot;
  teamSnapshots?: RepositorySnapshot[];
  teamBrief?: string;
}) {
  const repositoryFullName = snapshot?.repository?.full_name ?? node.repo ?? null;
  const branch = snapshot?.repository?.default_branch || "main";
  const relatedIds = useMemo(
    () =>
      childrenOf(node)
        .slice(0, 30)
        .map((c) => c.id),
    [node],
  );
  const suggestedPath = node.detail?.path ?? node.analysisRef?.paths[0] ?? null;
  const [prompt, setPrompt] = useState(SAMPLE_PROMPT);
  const [code, setCode] = useState("");
  const [streamingCode, setStreamingCode] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [run, setRun] = useState<VirtualRun | null>(null);
  const [exec, setExec] = useState<ExecResult | null>(null);
  const [tab, setTab] = useState<Tab>("code");
  const [generating, setGenerating] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);
  const [brief, setBrief] = useState<PillarBrief | null>(null);
  const [targetPath, setTargetPath] = useState(suggestedPath ?? "");
  const [review, setReview] = useState<ChangeReview | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [showReview, setShowReview] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [deployResult, setDeployResult] = useState<string | null>(null);
  const [deployError, setDeployError] = useState<string | null>(null);

  // What Napier reads BEFORE a line is written: the current file, the commits
  // and pull requests that made it, what imports it and what it imports, and
  // the lessons recorded on that path. All from stored analysis + GitHub.
  const [preflight, setPreflight] = useState<{
    code: string;
    commits: Array<{ message: string; sha: string; date: string; url: string; files: string[] }>;
    pullRequests: Array<{ number: string; title: string; url: string; state: string }>;
    importers: string[];
    imports: string[];
    rootCause: string;
    repository: string;
    path: string;
  } | null>(null);
  const [preflightLoading, setPreflightLoading] = useState(false);
  const streamRef = useRef<number | null>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  const context = useMemo(() => runVirtualCheck("", node).context, [node]);

  // The five pillars are assembled server-side from the connected snapshot before
  // any code is written. No provider key is involved in this pre-flight step.
  useEffect(() => {
    setBrief(null);
    if (!repositoryFullName) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch("/api/ai/change-review", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "brief",
            repositoryFullName,
            nodeId: node.id,
            relatedNodeIds: relatedIds,
          }),
          signal: controller.signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          brief?: string;
          scope?: string;
          sourcePaths?: string[];
          suggestedPath?: string | null;
        };
        if (controller.signal.aborted || !data.brief) return;
        setBrief({
          text: data.brief,
          scope: data.scope ?? node.label,
          sourcePaths: data.sourcePaths ?? [],
        });
        if (!targetPath && data.suggestedPath) setTargetPath(data.suggestedPath);
      } catch {
        // Offline mode: the deterministic local review still works below.
      }
    })();
    return () => controller.abort();
  }, [repositoryFullName, node.id, node.label, relatedIds, targetPath]);

  // Read the target file before writing anything about it.
  useEffect(() => {
    const path = targetPath || suggestedPath;
    if (!repositoryFullName || !path) {
      setPreflight(null);
      return;
    }
    let alive = true;
    setPreflightLoading(true);
    const [owner, repo] = repositoryFullName.split("/");
    const fileUrl = `/api/integrations/github/file-evidence?${new URLSearchParams({
      owner: owner ?? "",
      repo: repo ?? "",
      path,
      branch,
    })}`;
    const evidenceUrl = `/api/nykst/evidence?${new URLSearchParams({
      repository: repositoryFullName,
      path,
    })}`;
    void Promise.allSettled([
      fetch(fileUrl).then((r) => (r.ok ? r.json() : null)),
      fetch(evidenceUrl).then((r) => (r.ok ? r.json() : null)),
    ]).then(([fileResult, evidenceResult]) => {
      if (!alive) return;
      const fileData = fileResult.status === "fulfilled" ? fileResult.value : null;
      const evData = evidenceResult.status === "fulfilled" ? evidenceResult.value : null;
      const root = (evData?.sections ?? []).find((s: { title?: string }) =>
        /root cause/i.test(s.title ?? ""),
      );
      setPreflight({
        code: fileData?.evidence?.content ?? "",
        commits: (fileData?.evidence?.commits ?? [])
          .slice(0, 8)
          .map((c: Record<string, unknown>) => ({
            message: String(c["message"] ?? ""),
            sha: String(c["sha"] ?? ""),
            date: String(c["date"] ?? ""),
            url: String(c["url"] ?? ""),
            files: Array.isArray(c["files"]) ? (c["files"] as string[]) : [],
          })),
        pullRequests: (evData?.pullRequests ?? [])
          .slice(0, 8)
          .map((p: Record<string, unknown>) => ({
            number: String(p["number"] ?? ""),
            title: String(p["title"] ?? ""),
            url: String(p["url"] ?? ""),
            state: String(p["state"] ?? ""),
          })),
        importers: (evData?.dependents ?? [])
          .map((d: { path?: string }) => String(d?.path ?? ""))
          .filter(Boolean),
        imports: (fileData?.evidence?.imports ?? [])
          .map((i: { target?: string }) => String(i?.target ?? ""))
          .filter(Boolean),
        rootCause: (root?.lines ?? []).join(" ") || "No recorded root cause for this path.",
        repository: repositoryFullName,
        path,
      });
      setPreflightLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [repositoryFullName, targetPath, suggestedPath, branch]);

  const reviewDraft = useCallback(
    async (source: string, preferredPath?: string) => {
      if (!source.trim()) return;
      setReviewing(true);
      setReview(null);
      setShowReview(false);
      setDeployResult(null);
      setDeployError(null);
      let next: ChangeReview;
      if (teamSnapshots.length > 0) {
        // Dual-context review: this repository plus the whole team's repos.
        next = reviewChange({
          code: source,
          node,
          snapshot: snapshot ?? null,
          path: preferredPath || targetPath || undefined,
          related: childrenOf(node).slice(0, 10),
          teamSnapshots,
        });
        setReviewing(false);
        setReview(next);
        track("change_reviewed", {
          verdict: next.verdict,
          score: next.score,
          repository: repositoryFullName,
          path: next.path,
          teamRepos: teamSnapshots.length,
          reasons: next.reasons.slice(0, 8),
        });
        if (next.verdict !== "safe")
          track("risk_caught", {
            verdict: next.verdict,
            path: next.path,
            teamRepos: teamSnapshots.length,
          });
        return;
      }
      if (repositoryFullName) {
        try {
          const res = await fetch("/api/ai/change-review", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              action: "review",
              repositoryFullName,
              nodeId: node.id,
              relatedNodeIds: relatedIds,
              code: source,
              path: preferredPath || targetPath || undefined,
              objective: prompt.trim(),
            }),
          });
          const data = (await res.json()) as {
            review?: ChangeReview;
            suggestedPath?: string;
            error?: string;
          };
          if (!res.ok || !data.review)
            throw new Error(data.error ?? "Could not review this change.");
          next = data.review;
          setTargetPath(data.suggestedPath || preferredPath || targetPath);
        } catch {
          next = reviewChange({
            code: source,
            node,
            snapshot: snapshot ?? null,
            path: preferredPath || targetPath || undefined,
            related: childrenOf(node).slice(0, 10),
          });
        }
      } else {
        next = reviewChange({
          code: source,
          node,
          path: preferredPath || targetPath || undefined,
        });
      }
      setReview(next);
      track("change_reviewed", {
        verdict: next.verdict,
        score: next.score,
        repository: repositoryFullName,
        path: next.path,
        teamRepos: teamSnapshots.length,
        reasons: next.reasons.slice(0, 8),
      });
      if (next.verdict !== "safe")
        track("risk_caught", {
          verdict: next.verdict,
          path: next.path,
          teamRepos: teamSnapshots.length,
        });
      setReviewing(false);
    },
    [repositoryFullName, node, snapshot, relatedIds, targetPath, prompt, teamSnapshots],
  );

  useEffect(() => {
    return () => {
      if (streamRef.current) window.clearInterval(streamRef.current);
    };
  }, []);

  useEffect(() => {
    if (showPrompt && promptRef.current) {
      promptRef.current.focus();
    }
  }, [showPrompt]);

  const streamCode = useCallback((full: string) => {
    if (streamRef.current) window.clearInterval(streamRef.current);
    setStreamingCode("");
    setIsStreaming(true);
    let i = 0;
    const chunk = Math.max(1, Math.ceil(full.length / 120));
    streamRef.current = window.setInterval(() => {
      i += chunk;
      if (i >= full.length) {
        setStreamingCode(full);
        setIsStreaming(false);
        if (streamRef.current) window.clearInterval(streamRef.current);
      } else {
        setStreamingCode(full.slice(0, i));
      }
    }, 16);
  }, []);

  const generate = async () => {
    const text = prompt.trim();
    if (!text) return;
    setGenerating(true);
    setGenerationError(null);
    setReview(null);
    setDeployResult(null);
    setDeployError(null);
    setShowPrompt(false);
    setTab("code");
    const localFallback = generateCode(text, node);
    const pillarContext = [
      brief?.text ??
        [
          `Selected graph node: ${node.label}`,
          `Scope: ${context.scope}`,
          `Node summary: ${node.summary}`,
          "Five-pillar evidence: unavailable â€” graph structure only.",
        ].join("\n"),
      ...(teamBrief
        ? [
            `SECOND CONTEXT â€” THE WHOLE TEAM (use it to avoid breaking other repositories):\n${teamBrief}`,
          ]
        : []),
      ...(preflight
        ? [
            [
              `BEFORE YOU WRITE â€” THE CODE THAT MADE THIS PART WHAT IT IS (${preflight.path}):`,
              preflight.code || "Current source was not returned â€” do not assume its contents.",
              "",
              `COMMITS THAT TOUCHED IT: ${preflight.commits.map((c) => `${c.sha.slice(0, 8)} ${c.message}`).join(" | ") || "none stored"}`,
              `PULL REQUESTS: ${preflight.pullRequests.map((p) => `#${p.number} ${p.title} (${p.state})`).join(" | ") || "none stored"}`,
              `USERS OF THIS FILE: ${preflight.importers.join(", ") || "none stored"}`,
              `WHAT THIS FILE IMPORTS: ${preflight.imports.join(", ") || "none stored"}`,
              `RECORDED ROOT CAUSE ON THIS PATH: ${preflight.rootCause}`,
            ].join("\n"),
          ]
        : []),
    ].join("\n\n");
    try {
      const result = await askNykstAi(
        `Create a reviewable TypeScript code suggestion for this request: ${text}. Before writing, check the five pillars in the supplied repository context AND the supplied whole-team context: code analysis, architecture, impact, history and memory. Verify that this change cannot break any other repository in the team. Preserve exports, use only declared dependencies, never read secrets at module scope, and never write an unbounded loop. Return only the proposed code, with no markdown fences. Do not claim that it was applied.`,
        `${pillarContext}\nExisting local draft:\n${localFallback}`,
        { mode: "code" },
      );
      const generated =
        result.ok && result.answer.trim()
          ? result.answer
              .replace(/^```(?:typescript|ts|javascript|js)?\s*/, "")
              .replace(/\s*```$/, "")
              .trim()
          : localFallback;
      if (!result.ok) {
        setGenerationError(
          result.needsKey
            ? "No AI provider connected and free generation is unavailable on this deployment â€” this is an offline deterministic draft. Connect AI Providers for model-generated code."
            : result.error,
        );
      }
      setCode(generated);
      streamCode(generated);
      void reviewDraft(generated);
    } catch {
      setGenerationError(
        "Napier could not reach the connected provider. The local draft is shown below.",
      );
      setCode(localFallback);
      streamCode(localFallback);
      void reviewDraft(localFallback);
    } finally {
      setGenerating(false);
    }
  };

  const check = (source = code) => {
    const result = runVirtualCheck(source, node);
    setRun(result);
    setDeployResult(null);
    if (source.trim()) void reviewDraft(source);
    return result;
  };

  const runCode = () => {
    if (!code.trim()) return;
    setRunning(true);
    setTab("terminal");
    window.setTimeout(() => {
      const result = check(code);
      const execution = simulateExecution(code, node, result);
      setExec(execution);
      setRunning(false);
    }, 900);
  };

  const applyFix = (f: CodeFinding) => {
    const next = f.apply(code);
    setCode(next);
    const result = check(next);
    if (exec) setExec(simulateExecution(next, node, result));
  };

  const applyAll = () => {
    let next = code;
    for (const f of run?.findings ?? []) next = f.apply(next);
    setCode(next);
    const result = check(next);
    if (exec) setExec(simulateExecution(next, node, result));
  };

  const deploy = async () => {
    if (!review?.deployable || !repositoryFullName || !code.trim()) return;
    track("deploy_clicked", {
      verdict: review.verdict,
      path: review.path,
      teamRepos: teamSnapshots.length,
    });
    const [owner, repo] = repositoryFullName.split("/");
    if (!owner || !repo) return;
    setDeploying(true);
    setDeployError(null);
    setDeployResult(null);
    const common = { owner, repo, path: targetPath || review.path, base: branch };
    try {
      const prepareRes = await fetch("/api/integrations/github/coding", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "prepare-known", ...common, after: code }),
      });
      const preview = (await prepareRes.json()) as { baseSha?: string; error?: string };
      if (!prepareRes.ok || !preview.baseSha)
        throw new Error(preview.error ?? "Could not prepare the production change.");
      const prRes = await fetch("/api/integrations/github/coding", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "create-pr",
          ...common,
          after: code,
          baseSha: preview.baseSha,
          branch: `nykst/change-${Date.now()}`,
          title: `Napier: ${prompt.trim().slice(0, 80)}`,
          commitMessage: `Napier virtual coding: ${prompt.trim().slice(0, 80)}`,
          description: `Five-pillar pre-change review passed (${review.score}/100 safety score, ${review.verdict} verdict). Affected parts: ${review.affected.join(", ")}. Napier did not run tests; repository CI is authoritative.`,
        }),
      });
      const created = (await prRes.json()) as {
        pullRequest?: { html_url?: string; url?: string };
        branch?: string;
        error?: string;
      };
      if (!prRes.ok)
        throw new Error(created.error ?? "Could not open the production pull request.");
      const url = created.pullRequest?.html_url ?? created.pullRequest?.url;
      setDeployResult(
        `Deployed for production review${url ? `: ${url}` : ` on branch ${created.branch ?? "the new branch"}`}. Repository CI must pass before merge.`,
      );
    } catch (error) {
      setDeployError(
        error instanceof Error ? error.message : "The change could not be deployed safely.",
      );
    } finally {
      setDeploying(false);
    }
  };

  const verdict = exec ?? (run ? { passed: run.fits, steps: [], output: [], durationMs: 0 } : null);

  const displayedCode = isStreaming ? streamingCode : code;

  return (
    <div className="flex h-full flex-col">
      {/* tab bar */}
      <div className="border-border bg-surface/40 flex items-center gap-1 border-b px-3 py-1.5">
        {(
          [
            ["code", "Code", FileCode2],
            ["terminal", "Terminal", TerminalSquare],
            ["files", "Files", FileCode2],
            ["preview", "Preview", Eye],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors",
              tab === id
                ? "bg-secondary text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="size-3.5" />
            {label}
          </button>
        ))}
        <div className="flex-1" />
        <button
          onClick={() => setShowPrompt(true)}
          disabled={generating || isStreaming}
          className="border-border bg-surface hover:bg-surface-2 flex items-center gap-1.5 rounded-md border px-3 py-1 text-[11px] font-medium transition-colors disabled:opacity-50"
        >
          <PenLine className="size-3.5" />
          Write
        </button>
        <button
          onClick={() => {
            track("before_change_opened", { path: review?.path });
            setShowReview(true);
          }}
          disabled={!review || reviewing}
          className="border-border bg-surface hover:bg-surface-2 flex items-center gap-1.5 rounded-md border px-3 py-1 text-[11px] font-medium transition-colors disabled:opacity-50"
        >
          {reviewing ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <ShieldCheck className="size-3.5" />
          )}
          Before You Change
        </button>
        <button
          onClick={runCode}
          disabled={running || !code.trim() || isStreaming}
          className="bg-primary text-primary-foreground hover:bg-primary-glow flex items-center gap-1.5 rounded-md px-3 py-1 text-[11px] font-semibold transition-colors disabled:opacity-50"
        >
          {running ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
          {running ? "Runningâ€¦" : "Run"}
        </button>
      </div>

      {/* prompt overlay */}
      {showPrompt && (
        <div className="border-border bg-surface/80 border-b px-4 py-4">
          {/* What Napier reads before writing a single line. Shown first so the
              person can see the previous code, what made it and what it touches. */}
          <div className="border-border bg-background/40 mb-4 rounded-xl border p-3">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold">
              <Eye className="text-primary size-3.5" /> Read before writing
              <span className="text-muted-foreground ml-auto font-mono text-[9px] font-normal">
                {preflight?.path ?? targetPath ?? suggestedPath ?? "no file selected"}
              </span>
            </p>
            {preflightLoading ? (
              <p className="text-muted-foreground mt-2 flex items-center gap-1.5 text-[10px]">
                <Loader2 className="size-3 animate-spin" /> Reading the file, its commits and its
                dependenciesâ€¦
              </p>
            ) : preflight ? (
              <div className="mt-2 space-y-2 text-[10px]">
                {preflight.code ? (
                  <details open className="border-border rounded-lg border">
                    <summary className="text-muted-foreground cursor-pointer px-2 py-1 font-semibold">
                      Previous code Â· {preflight.code.split("\n").length} lines
                    </summary>
                    <pre className="border-border max-h-32 overflow-auto border-t bg-black/20 p-2 font-mono text-[10px] whitespace-pre-wrap">
                      {preflight.code}
                    </pre>
                  </details>
                ) : (
                  <p className="text-muted-foreground">
                    No source was returned for this file â€” Napier will not assume its contents.
                  </p>
                )}
                <div>
                  <p className="font-semibold">What made it</p>
                  {preflight.commits.length ? (
                    preflight.commits.slice(0, 4).map((commit) => (
                      <p key={commit.sha} className="text-muted-foreground truncate font-mono">
                        {commit.sha.slice(0, 8)} Â· {commit.message}
                      </p>
                    ))
                  ) : (
                    <p className="text-muted-foreground">No stored commit touched this file.</p>
                  )}
                  {preflight.pullRequests.map((pull) => (
                    <a
                      key={pull.number}
                      href={pull.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-primary inline-flex items-center gap-1 hover:underline"
                    >
                      <GitPullRequest className="size-2.5" /> #{pull.number} {pull.title} Â·{" "}
                      {pull.state}
                    </a>
                  ))}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  <p>
                    <span className="font-semibold">Importers: </span>
                    <span className="text-muted-foreground font-mono">
                      {preflight.importers.slice(0, 4).join(", ") || "none stored"}
                    </span>
                  </p>
                  <p>
                    <span className="font-semibold">It imports: </span>
                    <span className="text-muted-foreground font-mono">
                      {preflight.imports.slice(0, 4).join(", ") || "none stored"}
                    </span>
                  </p>
                </div>
                <p>
                  <span className="font-semibold">Recorded root cause: </span>
                  <span className="text-muted-foreground">{preflight.rootCause}</span>
                </p>
              </div>
            ) : (
              <p className="text-muted-foreground mt-2 text-[10px]">
                Connect a repository to read the code before writing.
              </p>
            )}
          </div>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <PenLine className="text-primary size-4" />
              <span className="text-[12px] font-medium">Write a prompt</span>
            </div>
            <button
              onClick={() => setShowPrompt(false)}
              className="text-muted-foreground hover:text-foreground transition-colors"
            >
              <X className="size-4" />
            </button>
          </div>
          <textarea
            ref={promptRef}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                generate();
              }
            }}
            placeholder="Describe what you want the code to doâ€¦  e.g. 'Add retry with exponential backoff to the API call'"
            rows={3}
            className="border-border bg-surface-2 mt-3 w-full resize-none rounded-lg border p-3 text-[13px] leading-relaxed outline-none placeholder:text-muted-foreground/50"
          />
          <div className="mt-2.5 flex items-center justify-between">
            <p className="text-muted-foreground text-[10px] leading-relaxed">
              Before writing a line, Napier reads the code that made this part what it is â€” the
              earlier file, the pull request and commit behind it, what imports it and what it
              reaches, and the lessons recorded on that path. The edit is written from all of that,
              then reviewed.
            </p>
            <button
              onClick={generate}
              disabled={generating || !prompt.trim()}
              className="bg-primary text-primary-foreground hover:bg-primary-glow flex shrink-0 items-center gap-1.5 rounded-lg px-4 py-2 text-[12px] font-medium transition-colors disabled:opacity-50"
            >
              {generating ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <PenLine className="size-3.5" />
              )}
              Generate
            </button>
          </div>
        </div>
      )}

      {/* content */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "code" && (
          <div className="flex h-full flex-col">
            <div className="border-border bg-surface flex items-center justify-between border-b px-3 py-1.5 text-[10px]">
              <span className="text-muted-foreground font-mono">
                {node.label.toLowerCase().replace(/\s+/g, "-")}.ts
              </span>
              {isStreaming && (
                <span className="text-primary flex items-center gap-1.5 text-[10px]">
                  <Loader2 className="size-3 animate-spin" />
                  generatingâ€¦
                </span>
              )}
              {run && run.findings.length > 0 && !isStreaming && (
                <button
                  onClick={applyAll}
                  className="border-border bg-surface-2 hover:bg-secondary rounded-md border px-2 py-0.5 text-[10px] transition-colors"
                >
                  Apply all fixes
                </button>
              )}
            </div>
            {displayedCode.trim() ? (
              <div className="relative min-h-0 flex-1">
                {generationError && !isStreaming && (
                  <div className="border-border bg-[color-mix(in_oklab,var(--primary)_10%,transparent)] border-b px-3 py-2 text-[10px] leading-relaxed">
                    <span className="font-semibold">Generation note: </span>
                    {generationError} Any draft below is shown for review only; it was not applied.
                  </div>
                )}
                <pre className="bg-surface-2 h-full overflow-auto p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">
                  {displayedCode}
                  {isStreaming && (
                    <span className="text-primary inline-block w-2 animate-pulse">â–‹</span>
                  )}
                </pre>
                {!isStreaming && (
                  <textarea
                    value={code}
                    onChange={(e) => {
                      setCode(e.target.value);
                      setRun(null);
                      setExec(null);
                      setReview(null);
                      setDeployResult(null);
                      setDeployError(null);
                    }}
                    spellCheck={false}
                    className="absolute inset-0 h-full w-full resize-none bg-transparent p-3 font-mono text-[11px] leading-relaxed text-transparent caret-white outline-none"
                    style={{ caretColor: "var(--foreground)" }}
                  />
                )}
              </div>
            ) : generating ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
                <Loader2 className="text-primary size-8 animate-spin" />
                <p className="text-muted-foreground text-sm">Generating code for {node.label}â€¦</p>
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
                <FileCode2 className="text-muted-foreground/40 size-10" />
                <p className="text-muted-foreground text-sm">
                  Click <span className="text-foreground font-medium">Write</span> to describe what
                  you want, then generate code for {node.label}.
                </p>
              </div>
            )}

            {/* findings */}
            {run && run.findings.length > 0 && !isStreaming && (
              <div className="border-border bg-surface/60 border-t px-3 py-2">
                <div className="space-y-1.5">
                  {run.findings.map((f) => (
                    <div
                      key={f.id}
                      className="border-border bg-surface rounded-md border px-2.5 py-2"
                    >
                      <div className="flex items-start gap-2">
                        <span
                          className="mt-1 size-1.5 shrink-0 rounded-full"
                          style={{
                            background:
                              f.severity === "error" ? "var(--primary)" : "var(--node-module)",
                          }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] font-medium">
                            Line {f.line} Â· {f.title}
                          </div>
                          <p className="text-muted-foreground mt-0.5 text-[10px] leading-relaxed">
                            {f.why}
                          </p>
                          <div className="mt-1.5 flex items-center gap-2">
                            <span className="text-[10px]">Fix: {f.fix}</span>
                            <button
                              onClick={() => applyFix(f)}
                              className="border-border bg-surface-2 hover:bg-secondary rounded border px-2 py-0.5 text-[10px] transition-colors"
                            >
                              Apply
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "terminal" && (
          <div className="bg-surface-2 h-full p-3 font-mono text-[11px] leading-relaxed">
            {running ? (
              <div className="text-muted-foreground flex items-center gap-2">
                <Loader2 className="size-3.5 animate-spin" />
                Running virtual check against {node.label}â€¦
              </div>
            ) : !exec ? (
              <p className="text-muted-foreground">
                No run yet. Press Run to execute the code against {node.label}.
              </p>
            ) : (
              <div className="space-y-2">
                <div className="text-muted-foreground">
                  $ nykst run --node "{node.label}" --virtual
                </div>
                {exec.output.map((line, i) => (
                  <div
                    key={i}
                    className={cn(
                      "animate-ticker",
                      line.startsWith("âœ“") && "text-[var(--node-file)]",
                      line.startsWith("âœ—") && "text-[var(--primary)]",
                      line.startsWith("âš ") && "text-[var(--node-module)]",
                    )}
                    style={{ animationDelay: `${i * 40}ms` }}
                  >
                    {line}
                  </div>
                ))}
                <div className="text-muted-foreground pt-1">
                  â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
                </div>
                {exec.steps.map((s, i) => (
                  <div
                    key={i}
                    className="animate-ticker flex items-center gap-2"
                    style={{ animationDelay: `${(exec.output.length + i) * 40}ms` }}
                  >
                    {s.status === "ok" && (
                      <CheckCircle2
                        className="size-3.5 shrink-0"
                        style={{ color: "var(--node-file)" }}
                      />
                    )}
                    {s.status === "fail" && (
                      <XCircle className="size-3.5 shrink-0" style={{ color: "var(--primary)" }} />
                    )}
                    {s.status === "warn" && (
                      <CircleAlert
                        className="size-3.5 shrink-0"
                        style={{ color: "var(--node-module)" }}
                      />
                    )}
                    {s.status === "pending" && (
                      <div className="size-3.5 shrink-0 rounded-full border border-current opacity-30" />
                    )}
                    <span className="text-[11px]">{s.label}</span>
                    {s.detail && (
                      <span className="text-muted-foreground text-[10px]">â€” {s.detail}</span>
                    )}
                  </div>
                ))}
                <div className="text-muted-foreground pt-1">Completed in {exec.durationMs}ms</div>
              </div>
            )}
          </div>
        )}

        {tab === "files" && (
          <div className="p-3">
            <div className="text-muted-foreground mb-2 text-[10px] tracking-normal">
              Files in scope of {context.scope}
            </div>
            {context.knownFiles.length === 0 ? (
              <p className="text-muted-foreground text-[11px]">No files tracked under this node.</p>
            ) : (
              <ul className="space-y-1">
                {context.knownFiles.map((f) => (
                  <li
                    key={f}
                    className="border-border bg-surface flex items-center gap-2 rounded-md border px-2.5 py-1.5"
                  >
                    <FileCode2 className="text-muted-foreground size-3.5 shrink-0" />
                    <span className="font-mono text-[11px]">{f}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="text-muted-foreground mt-4 text-[10px] tracking-normal">Owners</div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {context.owners.map((o) => (
                <span
                  key={o}
                  className="border-border bg-surface rounded-md border px-2 py-1 font-mono text-[10px]"
                >
                  {o}
                </span>
              ))}
            </div>
            <div className="text-muted-foreground mt-4 text-[10px] tracking-normal">
              Blast radius
            </div>
            <p className="mt-1 text-[11px]">{context.blast}</p>
          </div>
        )}

        {tab === "preview" && (
          <div className="flex h-full flex-col">
            {code.trim() ? (
              <pre className="bg-surface-2 h-full overflow-auto p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">
                {code}
              </pre>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
                <Eye className="text-muted-foreground/40 size-10" />
                <p className="text-muted-foreground text-sm">
                  Generate code first, then preview it here before running.
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* verdict bar â€” the production gate */}
      {(review || reviewing || verdict) && (
        <div
          className={cn(
            "border-border border-t px-4 py-3",
            review?.verdict === "safe"
              ? "bg-[color-mix(in_oklab,var(--positive)_10%,transparent)]"
              : review?.verdict === "risk"
                ? "bg-[color-mix(in_oklab,var(--attention)_10%,transparent)] animate-risk-pulse"
                : review?.verdict === "breaking"
                  ? "bg-[color-mix(in_oklab,var(--break)_12%,transparent)] animate-risk-pulse"
                  : "bg-[color-mix(in_oklab,var(--primary)_10%,transparent)]",
          )}
        >
          <div className="flex items-center gap-2.5">
            {reviewing ? (
              <Loader2 className="text-primary size-5 shrink-0 animate-spin" />
            ) : review?.verdict === "safe" ? (
              <ShieldCheck className="size-5 shrink-0" style={{ color: "var(--node-file)" }} />
            ) : (
              <CircleAlert
                className="size-5 shrink-0"
                style={{
                  color: review?.verdict === "breaking" ? "var(--break)" : "var(--attention)",
                }}
              />
            )}
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-semibold">
                {reviewing
                  ? "Checking dependencies, architecture, impact and historyâ€¦"
                  : review?.verdict === "safe"
                    ? `Production-safe â€” ${review.score}/100`
                    : review?.verdict === "risk"
                      ? "Review required â€” risk detected"
                      : review?.verdict === "breaking"
                        ? "Would break production â€” deploy blocked"
                        : verdict?.passed
                          ? `No static issue found in ${context.scope}`
                          : `Does not fit ${context.scope}`}
              </div>
              <p className="text-muted-foreground text-[10px] leading-relaxed">
                {review
                  ? `${review.affected.length} affected part(s) Â· ${review.reasons.length} finding(s) Â· ${review.path}`
                  : verdict?.passed
                    ? "All structural checks passed. The five-pillar review is still running."
                    : `${run?.findings.filter((f) => f.severity === "error").length ?? 0} structural error(s) must be resolved before deploy.`}
              </p>
            </div>
            {review && (
              <button
                onClick={() => setShowReview(true)}
                className="border-border bg-surface hover:bg-surface-2 shrink-0 rounded-lg border px-3 py-1.5 text-[11px] font-medium transition-colors"
              >
                See review
              </button>
            )}
            {review?.deployable && (
              <button
                onClick={deploy}
                disabled={deploying || !repositoryFullName}
                className="bg-primary text-primary-foreground hover:bg-primary-glow flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-50"
              >
                {deploying ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <GitPullRequest className="size-3.5" />
                )}
                {deploying ? "Deployingâ€¦" : "Deploy to production"}
              </button>
            )}
            {review?.verdict === "breaking" &&
              run?.findings.some((f) => f.severity === "error") && (
                <button
                  onClick={applyAll}
                  className="border-border bg-surface hover:bg-surface-2 shrink-0 rounded-lg border px-3 py-1.5 text-[11px] font-medium transition-colors"
                >
                  Apply all fixes
                </button>
              )}
          </div>
          {(deployResult || deployError) && (
            <p
              className={cn(
                "mt-2 break-words text-[10px] leading-relaxed",
                deployError ? "text-[var(--primary)]" : "text-[var(--node-file)]",
              )}
            >
              {deployError ?? deployResult}
            </p>
          )}
        </div>
      )}

      {/* Before You Change â€” the full five-pillar report */}
      {showReview && review && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setShowReview(false)}
        >
          <div
            className="border-border bg-card flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
            aria-label="Before You Change"
          >
            <div className="border-border flex items-center justify-between border-b px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="text-primary size-5" />
                <div>
                  <h2 className="text-[13px] font-semibold">Before You Change</h2>
                  <p className="text-muted-foreground text-[10px]">
                    Evidence gathered before a single line was written
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowReview(false)}
                className="text-muted-foreground hover:text-foreground transition-colors"
                aria-label="Close review"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
              <div className="border-border bg-surface flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border px-4 py-3 text-[11px]">
                <span
                  className="font-semibold capitalize"
                  style={{
                    color:
                      review.verdict === "safe"
                        ? "var(--positive)"
                        : review.verdict === "risk"
                          ? "var(--attention)"
                          : "var(--break)",
                  }}
                >
                  {review.verdict}
                </span>
                <span>Safety score: {review.score}/100</span>
                <span className="font-mono">{review.path}</span>
                <span className="text-muted-foreground">Scope: {review.scope}</span>
                <span className="text-muted-foreground">
                  Target: {repositoryFullName ?? "not connected"}
                </span>
                {teamSnapshots.length > 0 && (
                  <span className="text-primary">
                    Team context: {teamSnapshots.length} repo(s) checked
                  </span>
                )}
              </div>

              {(review.contracts?.touched.length || review.simulation?.commands.length) && (
                <section className="border-border bg-surface/60 rounded-xl border p-3">
                  <h3 className="text-muted-foreground mb-2 text-[10px] tracking-normal">
                    Contracts & simulation gate
                  </h3>
                  {review.contracts?.touched.length ? (
                    <div className="flex flex-wrap gap-1.5">
                      {review.contracts.touched.slice(0, 8).map((contract) => (
                        <span
                          key={contract.id}
                          className="border-border bg-surface rounded-full border px-2 py-1 font-mono text-[10px]"
                        >
                          {contract.kind}: {contract.name}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-muted-foreground text-[10px]">
                      No registered contract is touched.
                    </p>
                  )}
                  {review.simulation?.commands.length ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {review.simulation.commands.slice(0, 6).map((command) => (
                        <code
                          key={command}
                          className="bg-surface-2 rounded px-1.5 py-0.5 text-[10px]"
                        >
                          {command}
                        </code>
                      ))}
                    </div>
                  ) : null}
                  <p className="text-muted-foreground mt-2 text-[10px] leading-relaxed">
                    {review.simulation?.note}
                  </p>
                </section>
              )}

              <section>
                <h3 className="text-muted-foreground mb-2 text-[10px] tracking-normal">
                  Five pillars checked first
                </h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  {review.prerequisites.map((pillar) => (
                    <div
                      key={pillar.id}
                      className="border-border bg-surface rounded-lg border px-3 py-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold">{pillar.label}</span>
                        <span
                          className="text-[9px] font-mono"
                          style={{
                            color:
                              pillar.status === "verified"
                                ? "var(--node-file)"
                                : pillar.status === "limited"
                                  ? "var(--node-module)"
                                  : "var(--primary)",
                          }}
                        >
                          {pillar.status}
                        </span>
                      </div>
                      <ul className="text-muted-foreground mt-1.5 space-y-0.5 text-[10px] leading-relaxed">
                        {pillar.findings.map((finding, index) => (
                          <li key={index}>{finding}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </section>

              <section>
                <h3 className="text-muted-foreground mb-2 text-[10px] tracking-normal">
                  What Napier read before writing this code
                </h3>
                <ul className="space-y-1.5">
                  {review.checks.map((item) => (
                    <li key={item.label} className="flex items-start gap-2 text-[11px]">
                      {item.passed ? (
                        <CheckCircle2
                          className="mt-0.5 size-3.5 shrink-0"
                          style={{ color: "var(--node-file)" }}
                        />
                      ) : (
                        <XCircle
                          className="mt-0.5 size-3.5 shrink-0"
                          style={{ color: "var(--primary)" }}
                        />
                      )}
                      <div className="min-w-0">
                        <span className="font-medium">{item.label}</span>
                        <span className="text-muted-foreground"> â€” {item.detail}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>

              <section>
                <h3 className="text-muted-foreground mb-2 text-[10px] tracking-normal">
                  Affected parts and their health
                </h3>
                <ul className="space-y-2">
                  {review.parts.map((item) => (
                    <li
                      key={`${item.kind}-${item.part}`}
                      className="border-border bg-surface rounded-lg border px-3 py-2"
                    >
                      <div className="flex items-center justify-between gap-3 text-[11px]">
                        <span className="min-w-0 truncate font-mono">{item.part}</span>
                        <span className="shrink-0 font-semibold">{item.health}/100</span>
                      </div>
                      <div className="bg-surface-2 mt-1.5 h-1.5 overflow-hidden rounded-full">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${item.health}%`,
                            background:
                              item.health >= 80
                                ? "var(--node-file)"
                                : item.health >= 60
                                  ? "var(--node-module)"
                                  : "var(--primary)",
                          }}
                        />
                      </div>
                      <p className="text-muted-foreground mt-1 text-[10px] leading-relaxed">
                        {item.kind} Â· {item.reason}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>

              {review.reasons.length > 0 && (
                <section>
                  <h3 className="mb-2 text-[10px] tracking-normal text-[var(--primary)]">
                    Why this change is not production-safe
                  </h3>
                  <ul className="space-y-1 text-[10px] leading-relaxed">
                    {review.reasons.map((reason, index) => (
                      <li
                        key={index}
                        className="border-border bg-surface rounded-md border px-2.5 py-1.5"
                      >
                        {reason}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <section>
                <h3 className="text-muted-foreground mb-2 text-[10px] tracking-normal">
                  Limits of this prediction
                </h3>
                <ul className="text-muted-foreground list-inside list-disc space-y-1 text-[10px] leading-relaxed">
                  {review.limits.map((limit, index) => (
                    <li key={index}>{limit}</li>
                  ))}
                </ul>
              </section>
            </div>

            <div className="border-border flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3">
              <button
                onClick={() => setShowReview(false)}
                className="border-border bg-surface hover:bg-surface-2 rounded-lg border px-3 py-1.5 text-[11px] font-medium transition-colors"
              >
                Close
              </button>
              {review.verdict === "breaking" &&
                run?.findings.some((finding) => finding.severity === "error") && (
                  <button
                    onClick={() => {
                      applyAll();
                      setShowReview(false);
                    }}
                    className="border-border bg-surface hover:bg-surface-2 rounded-lg border px-3 py-1.5 text-[11px] font-medium transition-colors"
                  >
                    Apply all fixes
                  </button>
                )}
              {review.deployable && (
                <button
                  onClick={deploy}
                  disabled={deploying || !repositoryFullName}
                  className="bg-primary text-primary-foreground hover:bg-primary-glow flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-50"
                >
                  {deploying ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <GitPullRequest className="size-3.5" />
                  )}
                  Deploy to production
                </button>
              )}
              {(deployResult || deployError) && (
                <p
                  className={cn(
                    "w-full break-words text-[10px] leading-relaxed",
                    deployError ? "text-[var(--primary)]" : "text-[var(--node-file)]",
                  )}
                >
                  {deployError ?? deployResult}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}


