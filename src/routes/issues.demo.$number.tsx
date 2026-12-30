import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ImpactStyleIssue, type IssueView } from "@/components/issues/ImpactStyleIssue";
import { PastErrorsTab } from "@/components/issues/PastErrorsTab";
import { useLiveRefresh } from "@/lib/use-live-refresh";

/**
 * The demo issue page.
 *
 * The demo org has no connected repository, so it cannot ask GitHub for a
 * repository's code. It can still show the real thing: Napier's own repository is
 * public, its analysis is already stored, and the evidence and error endpoints
 * are public. So a demo click lands on the same detail template, filled with
 * real paths, real dependencies, real recorded history and real recorded
 * errors — not a mock.
 */

type Evidence = {
  path?: string;
  repository?: string;
  legacy?: {
    changeCount?: number;
    breakCount?: number;
    breakRate?: number;
    breakRatePercent?: number;
    riskLevel?: string;
    latestChange?: { message: string; sha: string; date: string } | null;
    outages?: Array<{ date: string; summary: string }>;
  } | null;
  dependents?: unknown[];
  cycles?: string[][];
  resources?: unknown[];
  services?: unknown[];
  entrypoints?: unknown[];
  commits?: unknown[];
};

type DemoIssue = {
  number: string;
  path: string;
  title: string;
  body: string;
  impactLevel: string;
};

const DEMO_REPO = "shuzalniraula-web/nykst-software-intellegence";

/** Real issues from Napier's own audit — real files, real problems, real history. */
const DEMO_ISSUES: DemoIssue[] = [
  {
    number: "1",
    path: "src/routes/api.precommit.guard.ts",
    title: "The pre-commit guard approved every commit it never checked",
    body: "It received file paths and no contents, and passed the same string as both before and after. Every commit was reported as allowed. This is the file where the guard reads its input.",
    impactLevel: "High",
  },
  {
    number: "2",
    path: "src/routes/api.self.analyze.ts",
    title: "Self-analysis reported numbers it never measured",
    body: "It assigned a placeholder string to every file and resolved a hardcoded object: lessonsLearned: 4, dependencyCycles: 0, and a service count equal to its own file list.",
    impactLevel: "High",
  },
  {
    number: "3",
    path: "src/lib/detection/rules.ts",
    title: "Detection rules read comments before code",
    body: "A file documenting an anti-pattern was flagged for containing it, because comment text was not blanked before the rules ran. This is the module that decides what a finding is.",
    impactLevel: "Medium",
  },
];

export const Route = createFileRoute("/issues/demo/$number")({
  head: () => ({
    meta: [
      { title: "Issue detail (demo) — Napier" },
      {
        name: "description",
        content:
          "A demo issue shown against Napier's own public repository: real paths, real dependencies, real recorded history and real recorded errors.",
      },
    ],
  }),
  component: DemoIssuePage,
});

function DemoIssuePage() {
  const { number } = Route.useParams();
  const issue = useMemo(
    () => DEMO_ISSUES.find((item) => item.number === number) ?? DEMO_ISSUES[0]!,
    [number],
  );
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastSyncAt, setLastSyncAt] = useState<Date | null>(null);
  const evidenceSigRef = useRef("");

  const loadEvidence = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const r = await fetch(
          `/api/napier/evidence?repository=${encodeURIComponent(DEMO_REPO)}&path=${encodeURIComponent(issue.path)}`,
          { cache: "no-store" },
        );
        const data = (r.ok ? await r.json() : null) as Evidence | null;
        setLastSyncAt(new Date());
        const sig = JSON.stringify(data ?? null);
        if (silent && sig === evidenceSigRef.current) return;
        evidenceSigRef.current = sig;
        setEvidence(data);
      } catch {
        // Fail soft: last evidence stays.
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [issue.path],
  );

  useEffect(() => {
    evidenceSigRef.current = "";
    void loadEvidence(false);
  }, [loadEvidence]);

  // Living demo issue: re-read the stored evidence every 30s (paused
  // while hidden) so newly recorded outcomes appear without a reload.
  useLiveRefresh(() => void loadEvidence(true), 30_000);

  const legacy = evidence?.legacy ?? null;
  const dependents = Array.isArray(evidence?.dependents) ? evidence!.dependents!.length : 0;
  const recurrence = legacy?.breakCount ?? 0;

  const view: IssueView = {
    repository: DEMO_REPO,
    number: issue.number,
    title: issue.title,
    body: issue.body,
    state: "open",
    url: `https://github.com/${DEMO_REPO}/blob/HEAD/${issue.path}`,
    paths: [issue.path],
    areas: [{ area: issue.path.split("/").slice(0, -1).join("/"), files: [issue.path] }],
    dependents: [],
    micro: [],
    tests: [],
    services: (evidence?.services ?? []).map((s) => String(s)),
    entrypoints: (evidence?.entrypoints ?? []).map((e) => String(e)),
    cycles: evidence?.cycles ?? [],
    commits: [],
    pulls: [],
    impactLevel: issue.impactLevel,
    dependentsCount: dependents,
    verdict: legacy
      ? `${legacy.changeCount ?? 0} change(s) to this path are recorded, ${legacy.breakCount ?? 0} break(s), break rate ${legacy.breakRatePercent ?? 0}%.`
      : "No outcome history is stored for this path yet.",
    rootCause: recurrence
      ? {
          title: `This path broke ${recurrence} time(s) before`,
          lesson: legacy
            ? `${legacy.changeCount ?? 0} changes here are recorded with a ${legacy.breakRatePercent ?? 0}% break rate — ${issue.body}`
            : issue.body,
          kind: legacy?.riskLevel ?? "unproven",
          confidence: 0,
          breakRate: legacy?.breakRate ?? 0,
        }
      : null,
    failures: (legacy?.outages ?? []).map((outage) => ({
      at: outage.date,
      summary: outage.summary,
      severity: "critical",
      eventType: "recorded-outcome",
      source: DEMO_REPO,
    })),
    recurrence,
    firstAt: legacy?.latestChange?.date ?? null,
    lastAt: legacy?.latestChange?.date ?? null,
    checklist: [
      `Open ${issue.path} — the file that reads the input this issue names.`,
      legacy?.latestChange
        ? `Last change: ${legacy.latestChange.message} (${legacy.latestChange.sha.slice(0, 8)}).`
        : "No stored change is recorded for this path.",
      `${dependents} file(s) are shown as depending on it in the stored analysis.`,
      "Run blast_radius with the exact before/after before committing.",
      "Record the real outcome after the change lands, so the loop learns from it.",
    ],
  };

  return (
    <main className="bg-background text-foreground min-h-screen">
      <header className="border-border bg-background/95 sticky top-0 z-10 flex items-center gap-3 border-b px-4 py-3 backdrop-blur sm:px-6">
        <Link to="/" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs">
          <ArrowLeft className="size-3" /> Napier
        </Link>
        <span className="text-muted-foreground font-mono text-[10px]">
          demo · {DEMO_REPO} #{issue.number}
        </span>
        {lastSyncAt && (
          <span className="flex items-center gap-1.5 text-[11px] text-emerald-300/90" aria-live="polite">
            <span className="inline-block size-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
            Live · synced {lastSyncAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
          </span>
        )}
        <span className="text-muted-foreground ml-auto text-[10px]">
          Demo data is Napier's own public repository — real analysis, not a mock.
        </span>
      </header>

      <div className="px-4 py-5 sm:px-6">
        {loading ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <LoaderCircle className="size-4 animate-spin" /> Reading the stored analysis for this path…
          </p>
        ) : (
          <div className="space-y-5">
            <ImpactStyleIssue view={view} />
            <PastErrorsTab repository={DEMO_REPO} />
          </div>
        )}
      </div>
    </main>
  );
}